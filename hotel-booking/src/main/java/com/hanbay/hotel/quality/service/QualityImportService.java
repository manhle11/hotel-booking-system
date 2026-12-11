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
import java.util.HashSet;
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
    private static final Map<String, String> ALIASES = Map.ofEntries(
            Map.entry("review", "text"),
            Map.entry("nhận xét", "text"),
            Map.entry("stars", "rating"),
            Map.entry("số sao", "rating"),
            Map.entry("date", "review_date"),
            Map.entry("ngày", "review_date"),
            Map.entry("nguồn", "source"));
    private static final List<String> FIELDS = List.of(
            "text", "rating", "review_date", "source", "stay_date", "external_id", "room_no", "lang", "guest_name");

    private final QualityAccess access;
    private final QualityReviewService reviews;
    private final QualityTextSanitizer sanitizer;

    public record ImportResult(int processed) {}

    public record ImportPreview(List<String> columns, int rows, Map<String, Integer> suggestedMapping) {}

    private record SheetData(List<String> headers, List<List<String>> rows) {}

    private record Upload(SheetData data, String hash) {}

    public ImportPreview preview(MultipartFile file) {
        requireImportAccess();
        SheetData data = read(file).data();
        var columns = data.headers().stream().map(sanitizer::clean).toList();
        return new ImportPreview(columns, data.rows().size(), suggested(data.headers(), true));
    }

    @Transactional
    public ImportResult importFile(MultipartFile file, Map<String, Integer> requestedMapping) {
        requireImportAccess();
        Upload upload = read(file);
        var sheet = upload.data();
        var mapping = requestedMapping == null ? suggested(sheet.headers(), false) : requestedMapping;
        validateMapping(mapping, sheet.headers().size());
        for (int i = 0; i < sheet.rows().size(); i++) {
            try {
                importRow(sheet.rows().get(i), mapping, upload.hash() + "-" + (i + 1));
            } catch (QualityException | IllegalArgumentException | DateTimeParseException exception) {
                throw QualityException.invalid("Dữ liệu không hợp lệ tại bản ghi " + (i + 1));
            }
        }
        return new ImportResult(sheet.rows().size());
    }

    private void requireImportAccess() {
        if (!access.require().global()) throw QualityException.forbidden();
    }

    private static Upload read(MultipartFile file) {
        if (file.isEmpty() || file.getSize() > MAX_BYTES)
            throw QualityException.invalid("Tệp phải từ 1 byte đến 1 MiB");
        String name = file.getOriginalFilename();
        if (name == null) throw QualityException.invalid("Cần tệp CSV, XLS hoặc XLSX");
        name = name.toLowerCase(Locale.ROOT);
        try {
            byte[] bytes = file.getBytes();
            SheetData data;
            if (name.endsWith(".csv")) data = csv(bytes);
            else if (name.endsWith(".xlsx") || name.endsWith(".xls")) data = excel(bytes);
            else throw QualityException.invalid("Cần tệp CSV, XLS hoặc XLSX");
            if (data.rows().isEmpty()) throw QualityException.invalid("Tệp chưa có dữ liệu đánh giá");
            return new Upload(data, QualityIngestionService.sha256(bytes));
        } catch (IOException | UncheckedIOException | IllegalArgumentException exception) {
            throw QualityException.invalid("Không đọc được tệp đánh giá");
        }
    }

    private static Map<String, Integer> suggested(List<String> headers, boolean aliases) {
        Map<String, Integer> mapping = new LinkedHashMap<>();
        for (int i = 0; i < headers.size(); i++) {
            String name = headers.get(i);
            if (FIELDS.contains(name)) mapping.put(name, i);
        }
        if (aliases) {
            for (int i = 0; i < headers.size(); i++) {
                String name = headers.get(i).toLowerCase(Locale.ROOT);
                String field = ALIASES.getOrDefault(name, name);
                if (FIELDS.contains(field)) mapping.putIfAbsent(field, i);
            }
        }
        return mapping;
    }

    private static void validateMapping(Map<String, Integer> mapping, int width) {
        var indices = new HashSet<Integer>();
        if ((!mapping.containsKey("text") && !mapping.containsKey("rating"))
                || mapping.entrySet().stream()
                        .anyMatch(entry -> !FIELDS.contains(entry.getKey())
                                || entry.getValue() == null
                                || entry.getValue() < 0
                                || entry.getValue() >= width
                                || !indices.add(entry.getValue()))) {
            throw QualityException.invalid("Hãy chọn cột nhận xét hoặc số sao. Mỗi cột chỉ được dùng một lần.");
        }
    }

    private void importRow(List<String> row, Map<String, Integer> mapping, String defaultId) {
        String sourceName = value(row, mapping, "source");
        Source source = sourceName == null ? Source.CSV : Source.valueOf(sourceName.toUpperCase(Locale.ROOT));
        if (source == Source.SURVEY || source == Source.PMS_REVIEW)
            throw QualityException.invalid("Nguồn nhập không hợp lệ");
        String stayDate = value(row, mapping, "stay_date");
        String reviewDate = value(row, mapping, "review_date");
        String rating = value(row, mapping, "rating");
        String id = value(row, mapping, "external_id");
        reviews.createInternal(
                new CreateReview(
                        null,
                        id == null ? defaultId : id,
                        null,
                        null,
                        value(row, mapping, "room_no"),
                        stayDate == null ? null : LocalDate.parse(stayDate),
                        rating == null ? null : Integer.valueOf(rating),
                        value(row, mapping, "lang"),
                        value(row, mapping, "text"),
                        value(row, mapping, "guest_name"),
                        reviewDate == null ? null : LocalDate.parse(reviewDate)),
                source);
    }

    private static String value(List<String> row, Map<String, Integer> mapping, String key) {
        var index = mapping.get(key);
        return index == null || row.get(index).isBlank() ? null : row.get(index).strip();
    }

    private static SheetData csv(byte[] bytes) throws IOException {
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
                var headers = parser.getHeaderNames();
                validateHeader(headers);
                List<List<String>> rows = new ArrayList<>();
                for (var record : parser) {
                    if (rows.size() == MAX_ROWS || !record.isConsistent()) {
                        throw QualityException.invalid("Tệp chỉ hỗ trợ tối đa 1.000 bản ghi có đủ cột");
                    }
                    rows.add(record.toList());
                }
                return new SheetData(headers, rows);
            }
        }
    }

    private static SheetData excel(byte[] bytes) throws IOException {
        try (var workbook = WorkbookFactory.create(new ByteArrayInputStream(bytes))) {
            if (workbook.getNumberOfSheets() == 0) throw QualityException.invalid("Tệp Excel chưa có bảng tính");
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
            List<List<String>> rows = new ArrayList<>();
            for (int rowIndex = 1; rowIndex <= sheet.getLastRowNum(); rowIndex++) {
                var row = sheet.getRow(rowIndex);
                if (row == null) continue;
                if (row.getLastCellNum() > headers.size()) throw QualityException.invalid("Dữ liệu vượt số cột");
                List<String> values = new ArrayList<>();
                for (int i = 0; i < headers.size(); i++) values.add(cellText(row.getCell(i), formatter));
                if (values.stream().anyMatch(value -> !value.isBlank())) rows.add(values);
            }
            return new SheetData(headers, rows);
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
        if (headers.isEmpty()
                || headers.size() > MAX_COLUMNS
                || headers.stream().anyMatch(header -> header.isBlank() || header.length() > 150)
                || headers.stream().distinct().count() != headers.size()) {
            throw QualityException.invalid("Tệp cần hàng tiêu đề, tối đa 32 cột có tên riêng");
        }
    }
}
