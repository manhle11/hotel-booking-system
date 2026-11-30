package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.quality.exception.QualityException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.PushbackReader;
import java.io.UncheckedIOException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.DuplicateHeaderMode;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.DateUtil;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;

@Service
@RequiredArgsConstructor
public class QualityImportService {
    private static final int MAX_ROWS = 1000;
    private static final int MAX_BYTES = 1024 * 1024;
    private static final int MAX_COLUMNS = 32;
    private final QualityAccess access;
    private final QualityReviewService reviews;

    public record ImportResult(int processed) {}

    @Transactional
    public ImportResult importFile(MultipartFile file) {
        if (!access.require().global()) throw QualityException.forbidden();
        if (file.isEmpty() || file.getSize() > MAX_BYTES)
            throw QualityException.invalid("Tệp phải từ 1 byte đến 1 MiB");
        String name = file.getOriginalFilename();
        if (name == null) throw QualityException.invalid("Cần tệp CSV, XLS hoặc XLSX");
        name = name.toLowerCase(Locale.ROOT);
        List<Map<String, String>> rows;
        byte[] bytes;
        try {
            bytes = file.getBytes();
            if (name.endsWith(".csv")) rows = csv(bytes);
            else if (name.endsWith(".xlsx") || name.endsWith(".xls")) rows = excel(bytes);
            else throw QualityException.invalid("Cần tệp CSV, XLS hoặc XLSX");
        } catch (IOException | UncheckedIOException | IllegalArgumentException exception) {
            throw QualityException.invalid("Không đọc được tệp đánh giá");
        }
        if (rows.isEmpty()) throw QualityException.invalid("Tệp chưa có dữ liệu đánh giá");
        String fileHash = QualityIngestionService.sha256(bytes);
        for (int i = 0; i < rows.size(); i++) {
            try {
                importRow(rows.get(i), fileHash + "-" + (i + 1));
            } catch (QualityException | IllegalArgumentException | DateTimeParseException exception) {
                throw QualityException.invalid("Dữ liệu không hợp lệ tại bản ghi " + (i + 1));
            }
        }
        return new ImportResult(rows.size());
    }

    private void importRow(Map<String, String> row, String defaultId) {
        String sourceName = value(row, "source");
        Source source = sourceName == null ? Source.CSV : Source.valueOf(sourceName.toUpperCase(Locale.ROOT));
        if (source == Source.SURVEY || source == Source.PMS_REVIEW)
            throw QualityException.invalid("Nguồn nhập không hợp lệ");
        String date = value(row, "stay_date");
        String rating = value(row, "rating");
        String id = value(row, "external_id");
        reviews.createInternal(
                new CreateReview(
                        null,
                        id == null ? defaultId : id,
                        null,
                        null,
                        value(row, "room_no"),
                        date == null ? null : LocalDate.parse(date),
                        rating == null ? null : Integer.valueOf(rating),
                        value(row, "lang"),
                        value(row, "text"),
                        value(row, "guest_name")),
                source);
    }

    private static String value(Map<String, String> row, String key) {
        String value = row.get(key);
        return value == null || value.isBlank() ? null : value.strip();
    }

    private static List<Map<String, String>> csv(byte[] bytes) throws IOException {
        var decoder = StandardCharsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT);
        var format = CSVFormat.DEFAULT
                .builder()
                .setHeader()
                .setSkipHeaderRecord(true)
                .setTrim(true)
                .setDuplicateHeaderMode(DuplicateHeaderMode.DISALLOW)
                .get();
        try (var reader = new PushbackReader(new InputStreamReader(new ByteArrayInputStream(bytes), decoder))) {
            int first = reader.read();
            if (first != -1 && first != 0xFEFF) reader.unread(first);
            try (var parser = format.parse(reader)) {
                validateHeader(parser.getHeaderNames());
                List<Map<String, String>> rows = new ArrayList<>();
                for (var record : parser) {
                    if (rows.size() == MAX_ROWS || !record.isConsistent()) {
                        throw QualityException.invalid("Tệp chỉ hỗ trợ tối đa 1.000 bản ghi có đủ cột");
                    }
                    rows.add(record.toMap());
                }
                return rows;
            }
        }
    }

    private static List<Map<String, String>> excel(byte[] bytes) throws IOException {
        try (var workbook = WorkbookFactory.create(new ByteArrayInputStream(bytes))) {
            var sheet = workbook.getSheetAt(0);
            var headerRow = sheet.getRow(0);
            if (headerRow == null || sheet.getLastRowNum() > MAX_ROWS || headerRow.getLastCellNum() > MAX_COLUMNS) {
                throw QualityException.invalid("Excel cần hàng tiêu đề và tối đa 1.000 bản ghi");
            }
            var formatter = new DataFormatter(Locale.ROOT);
            List<String> headers = new ArrayList<>();
            for (int i = 0; i < headerRow.getLastCellNum(); i++) {
                headers.add(cellText(headerRow.getCell(i), formatter).strip());
            }
            validateHeader(headers);
            List<Map<String, String>> rows = new ArrayList<>();
            for (int rowIndex = 1; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
                var row = sheet.getRow(rowIndex);
                if (row == null) continue;
                if (row.getLastCellNum() > headers.size()) throw QualityException.invalid("Dữ liệu vượt số cột");
                Map<String, String> values = new LinkedHashMap<>();
                for (int i = 0; i < headers.size(); i++) {
                    values.put(headers.get(i), cellText(row.getCell(i), formatter));
                }
                if (values.values().stream().anyMatch(value -> !value.isBlank())) rows.add(values);
            }
            return rows;
        }
    }

    private static String cellText(Cell cell, DataFormatter formatter) {
        if (cell == null) return "";
        if (cell.getCellType() == CellType.FORMULA || cell.getCellType() == CellType.ERROR) {
            throw QualityException.invalid("Tệp đánh giá không hỗ trợ ô công thức hoặc ô lỗi");
        }
        if (cell.getCellType() == CellType.NUMERIC && DateUtil.isCellDateFormatted(cell)) {
            return cell.getLocalDateTimeCellValue().toLocalDate().toString();
        }
        return formatter.formatCellValue(cell);
    }

    private static void validateHeader(List<String> headers) {
        if (headers.size() > MAX_COLUMNS
                || headers.stream().anyMatch(String::isBlank)
                || headers.stream().distinct().count() != headers.size()
                || !headers.contains("text") && !headers.contains("rating")) {
            throw QualityException.invalid("Tiêu đề tệp cần cột text hoặc rating và mỗi cột có tên riêng");
        }
    }
}
