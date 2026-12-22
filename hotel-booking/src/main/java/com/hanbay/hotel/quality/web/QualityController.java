package com.hanbay.hotel.quality.web;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.common.response.ApiResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.service.*;
import jakarta.validation.Valid;
import java.time.Clock;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("${api.prefix:/api/v1}/quality")
@RequiredArgsConstructor
public class QualityController {
    private final QualityReviewService reviews;
    private final QualityTicketService tickets;
    private final QualityStatisticsService statistics;
    private final QualitySettingsService settings;
    private final QualityImportService imports;
    private final QualityReportService reports;
    private final Clock clock;

    @GetMapping("/me")
    public ApiResponse<Scope> capabilities() {
        return ApiResponse.success(settings.capabilities());
    }

    @GetMapping("/departments")
    public ApiResponse<?> departments() {
        return ApiResponse.success(settings.departments());
    }

    @GetMapping("/overview")
    public ApiResponse<Overview> overview(
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.overview(start(from, to), end(to)));
    }

    @GetMapping("/dashboard")
    public ApiResponse<Dashboard> dashboard(
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.dashboard(start(from, to), end(to)));
    }

    @GetMapping("/aspects/catalog")
    public ApiResponse<List<Catalog>> catalogForAnalytics() {
        return ApiResponse.success(statistics.catalog());
    }

    @GetMapping("/aspects/scores")
    public ApiResponse<List<Score>> scores(
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to,
            @RequestParam(defaultValue = "day") String groupBy,
            @RequestParam(required = false) UUID department) {
        return ApiResponse.success(statistics.scores(start(from, to), end(to), groupBy, department, null));
    }

    @GetMapping("/aspects/summary")
    public ApiResponse<List<AspectSummary>> aspectSummary(
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.aspectSummary(start(from, to), end(to)));
    }

    @GetMapping("/aspects/{code}")
    public ApiResponse<AspectDetail> aspect(
            @PathVariable String code,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.aspect(code, start(from, to), end(to)));
    }

    @GetMapping("/rooms/scores")
    public ApiResponse<List<RoomScore>> rooms(
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.rooms(start(from, to), end(to), null));
    }

    @GetMapping("/room-categories/scores")
    public ApiResponse<List<RoomCategoryScore>> roomCategories(
            @RequestParam(required = false) LocalDate from, @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(statistics.roomCategories(start(from, to), end(to)));
    }

    @GetMapping("/reviews")
    public ApiResponse<?> inbox(
            @RequestParam(required = false) Source source,
            @RequestParam(required = false) Sentiment sentiment,
            @RequestParam(required = false) String aspect,
            @RequestParam(required = false) UUID department,
            @RequestParam(required = false) Integer rating,
            @RequestParam(required = false) String q,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) UUID roomId,
            @RequestParam(defaultValue = "false") boolean includeSummary) {
        var filter = new QualityReviewService.Filter(
                source, sentiment, aspect, department, rating, q, from, to, page, size, roomId);
        return includeSummary ? ApiResponse.success(reviews.inbox(filter)) : ApiResponse.success(reviews.list(filter));
    }

    @GetMapping("/reviews/{id}")
    public ApiResponse<ReviewDetail> review(@PathVariable UUID id) {
        return ApiResponse.success(reviews.detail(id));
    }

    @PutMapping("/reviews/{id}/reply-draft")
    public ApiResponse<ReplyDraft> saveReplyDraft(@PathVariable UUID id, @Valid @RequestBody SaveReplyDraft request) {
        return ApiResponse.success(reviews.saveDraft(id, request));
    }

    @PostMapping("/reviews")
    public ApiResponse<Review> createReview(@Valid @RequestBody CreateReview request) {
        return ApiResponse.success(reviews.create(request));
    }

    @PostMapping(value = "/reviews/import", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<QualityImportService.ImportResult> importReviews(
            @RequestParam MultipartFile file, @RequestPart(required = false) Map<String, Integer> mapping) {
        return ApiResponse.success(imports.importFile(file, mapping));
    }

    @PostMapping(value = "/reviews/import/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ApiResponse<QualityImportService.ImportPreview> previewImport(@RequestParam MultipartFile file) {
        return ApiResponse.success(imports.preview(file));
    }

    @PostMapping("/reviews/{id}/reanalyze")
    public ApiResponse<Review> reanalyze(@PathVariable UUID id) {
        return ApiResponse.success(reviews.reanalyze(id));
    }

    @PatchMapping("/review-aspects/{id}")
    public ApiResponse<Aspect> correct(@PathVariable UUID id, @Valid @RequestBody Correction request) {
        return ApiResponse.success(reviews.correct(id, request.sentiment()));
    }

    @GetMapping("/tickets")
    public ApiResponse<?> tickets(
            @RequestParam(required = false) Status status,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to,
            @RequestParam(required = false) UUID department,
            @RequestParam(required = false) String aspect,
            @RequestParam(defaultValue = "false") boolean activeOnly,
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size) {
        return ApiResponse.success(tickets.list(status, page, size, from, to, department, aspect, activeOnly));
    }

    @GetMapping("/tickets/{id}")
    public ApiResponse<TicketDetail> ticket(@PathVariable UUID id) {
        return ApiResponse.success(tickets.detail(id));
    }

    @GetMapping("/tickets/{id}/assignees")
    public ApiResponse<List<StaffMember>> assignees(@PathVariable UUID id) {
        return ApiResponse.success(tickets.assignees(id));
    }

    @PostMapping("/tickets")
    public ApiResponse<Ticket> createTicket(@Valid @RequestBody CreateTicket request) {
        return ApiResponse.success(tickets.create(request));
    }

    @PatchMapping("/tickets/{id}")
    public ApiResponse<Ticket> patchTicket(@PathVariable UUID id, @Valid @RequestBody PatchTicket request) {
        return ApiResponse.success(tickets.patch(id, request));
    }

    @PostMapping("/tickets/{id}/dismiss")
    public ApiResponse<Ticket> dismissTicket(@PathVariable UUID id, @Valid @RequestBody DismissTicket request) {
        return ApiResponse.success(tickets.dismiss(id, request));
    }

    @PostMapping("/tickets/{id}/comments")
    public ApiResponse<List<TicketEvent>> comment(@PathVariable UUID id, @Valid @RequestBody Comment request) {
        return ApiResponse.success(tickets.comment(id, request.text()));
    }

    @GetMapping("/settings/aspects")
    public ApiResponse<List<Catalog>> catalog() {
        return ApiResponse.success(settings.catalog());
    }

    @PutMapping("/settings/aspects")
    public ApiResponse<List<Catalog>> patchCatalog(@Valid @RequestBody List<@Valid AspectSetting> request) {
        if (request.stream().anyMatch(java.util.Objects::isNull))
            throw QualityException.invalid("Mapping khía cạnh không hợp lệ");
        return ApiResponse.success(settings.updateCatalog(request));
    }

    @GetMapping("/settings/alert-rules")
    public ApiResponse<List<Rule>> rules() {
        return ApiResponse.success(settings.rules());
    }

    @PostMapping("/settings/alert-rules")
    public ApiResponse<Rule> createRule(@Valid @RequestBody RuleSetting request) {
        return ApiResponse.success(settings.save(null, request));
    }

    @PutMapping("/settings/alert-rules/{id}")
    public ApiResponse<Rule> updateRule(@PathVariable UUID id, @Valid @RequestBody RuleSetting request) {
        return ApiResponse.success(settings.save(id, request));
    }

    @PostMapping("/settings/alert-rules/preview")
    public ApiResponse<QualitySettingsService.RulePreview> previewRule(@Valid @RequestBody RuleSetting request) {
        return ApiResponse.success(settings.preview(request));
    }

    @GetMapping("/settings/notifications")
    public ApiResponse<QualitySettingsService.NotificationPreferences> notificationPreferences() {
        return ApiResponse.success(settings.notificationPreferences());
    }

    @PutMapping("/settings/notifications")
    public ApiResponse<QualitySettingsService.NotificationPreferences> updateNotifications(
            @Valid @RequestBody NotificationSetting request) {
        return ApiResponse.success(settings.updateNotificationPreferences(request.emailEnabled()));
    }

    @GetMapping("/settings/health")
    public ApiResponse<?> modelHealth() {
        return ApiResponse.success(settings.health());
    }

    @GetMapping("/reports")
    public ApiResponse<QualityReportService.Report> report(
            @RequestParam(defaultValue = "weekly") String type,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        return ApiResponse.success(reports.report(type, from, end(to)));
    }

    @GetMapping("/reports/export")
    public ResponseEntity<byte[]> export(
            @RequestParam(defaultValue = "weekly") String type,
            @RequestParam String format,
            @RequestParam(required = false) LocalDate from,
            @RequestParam(required = false) LocalDate to) {
        var file = reports.export(type, format, from, end(to));
        return ResponseEntity.ok()
                .contentType(file.type())
                .header(
                        HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment()
                                .filename(file.filename())
                                .build()
                                .toString())
                .body(file.content());
    }

    private LocalDate end(LocalDate to) {
        return to == null ? LocalDate.now(clock) : to;
    }

    private LocalDate start(LocalDate from, LocalDate to) {
        return from == null ? end(to).minusDays(29) : from;
    }
}
