package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.exception.QualityException;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import lombok.RequiredArgsConstructor;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType0Font;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class QualityReportService {
    private static final MediaType XLSX =
            MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    private final QualityStatisticsService statistics;

    public record Report(String type, LocalDate from, LocalDate to, Overview overview, List<Score> scores) {}

    public record Download(String filename, MediaType type, byte[] content) {}

    public Report report(String type, LocalDate start, LocalDate to) {
        LocalDate defaultFrom =
                switch (type) {
                    case "weekly" -> to.minusDays(6);
                    case "monthly" -> to.withDayOfMonth(1);
                    default -> throw QualityException.invalid("Loại báo cáo chỉ nhận weekly hoặc monthly");
                };
        LocalDate from = start == null ? defaultFrom : start;
        return new Report(
                type,
                from,
                to,
                statistics.periodOverview(from, to),
                statistics.scores(from, to, type.equals("weekly") ? "week" : "month", null, null));
    }

    public Download export(String type, String format, LocalDate from, LocalDate to) {
        Report report = report(type, from, to);
        String name = "bao-cao-chat-luong-" + type + "-" + to;
        try {
            return switch (format) {
                case "xlsx" -> new Download(name + ".xlsx", XLSX, spreadsheet(report));
                case "pdf" -> new Download(name + ".pdf", MediaType.APPLICATION_PDF, pdf(report));
                default -> throw QualityException.invalid("Định dạng chỉ nhận xlsx hoặc pdf");
            };
        } catch (IOException exception) {
            throw new UncheckedIOException("Không thể tạo báo cáo", exception);
        }
    }

    private static byte[] spreadsheet(Report report) throws IOException {
        try (var workbook = new XSSFWorkbook();
                var output = new ByteArrayOutputStream()) {
            var summary = workbook.createSheet("Tổng quan");
            List<String> headlines = headlines(report);
            for (int i = 0; i < headlines.size(); i++)
                summary.createRow(i).createCell(0).setCellValue(headlines.get(i));
            summary.setColumnWidth(0, 80 * 256);

            var scores = workbook.createSheet("Điểm khía cạnh");
            var header = scores.createRow(0);
            var columns = List.of("Kỳ", "Khía cạnh", "Tích cực", "Tiêu cực", "Trung tính", "Điểm");
            for (int i = 0; i < columns.size(); i++) {
                header.createCell(i).setCellValue(columns.get(i));
                scores.setColumnWidth(i, (i == 1 ? 42 : 18) * 256);
            }
            int rowIndex = 1;
            for (var score : report.scores()) {
                var row = scores.createRow(rowIndex++);
                row.createCell(0).setCellValue(score.day().toString());
                row.createCell(1).setCellValue(score.label());
                row.createCell(2).setCellValue(score.pos());
                row.createCell(3).setCellValue(score.neg());
                row.createCell(4).setCellValue(score.neu());
                if (score.score() != null) row.createCell(5).setCellValue(score.score());
            }
            workbook.write(output);
            return output.toByteArray();
        }
    }

    private static byte[] pdf(Report report) throws IOException {
        try (var document = new PDDocument();
                var output = new ByteArrayOutputStream();
                var fontFile = new ClassPathResource("quality/NotoSans-Regular.ttf").getInputStream()) {
            var font = PDType0Font.load(document, fontFile);
            List<String> lines = new ArrayList<>(headlines(report));
            lines.add("");
            lines.add("Điểm khía cạnh (tích cực / tiêu cực / trung tính)");
            for (var score : report.scores()) {
                String line = score.day() + "   " + score.label() + "   " + score.pos() + " / " + score.neg() + " / "
                        + score.neu() + "   " + number(score.score());
                wrap(lines, font, line);
            }
            final int pageSize = 46;
            for (int i = 0; i < lines.size(); i += pageSize) {
                var page = new PDPage();
                document.addPage(page);
                try (var content = new PDPageContentStream(document, page)) {
                    content.setFont(font, 10);
                    content.beginText();
                    content.setLeading(15);
                    content.newLineAtOffset(48, 740);
                    for (String line : lines.subList(i, Math.min(lines.size(), i + pageSize))) {
                        content.showText(line);
                        content.newLine();
                    }
                    content.endText();
                }
            }
            document.save(output);
            return output.toByteArray();
        }
    }

    private static void wrap(List<String> lines, PDType0Font font, String value) throws IOException {
        StringBuilder line = new StringBuilder();
        double width = 0;
        for (int cp : value.codePoints().toArray()) {
            String character = new String(Character.toChars(cp));
            if (Character.isISOControl(cp)) character = " ";
            double next;
            try {
                next = font.getStringWidth(character) / 100;
            } catch (IllegalArgumentException missingGlyph) {
                character = "?";
                next = font.getStringWidth(character) / 100;
            }
            if (width + next > 500) {
                lines.add(line.toString());
                line.setLength(0);
                width = 0;
            }
            line.append(character);
            width += next;
        }
        lines.add(line.toString());
    }

    private static List<String> headlines(Report report) {
        Overview overview = report.overview();
        return List.of(
                "Báo cáo chất lượng " + (report.type().equals("weekly") ? "tuần" : "tháng"),
                "Từ " + report.from() + " đến " + report.to(),
                "Điểm chất lượng: " + number(overview.score()),
                "Số đánh giá: " + overview.reviews(),
                "Tỷ lệ đánh giá tiêu cực: " + number(overview.negativePercent()) + "%",
                "Ticket đang mở: " + overview.openTickets(),
                "Ticket quá hạn: " + overview.overdueTickets());
    }

    private static String number(Double value) {
        return value == null ? "—" : String.format(Locale.ROOT, "%.2f", value);
    }
}
