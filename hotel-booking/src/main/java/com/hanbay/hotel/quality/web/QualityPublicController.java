package com.hanbay.hotel.quality.web;

import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.common.response.ApiResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.service.QualityIngestionService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("${api.prefix:/api/v1}/quality")
@RequiredArgsConstructor
public class QualityPublicController {
    private static final String SURVEY_HEADER = "X-Quality-Survey-Token";
    private final QualityIngestionService ingestion;

    @PostMapping(value = "/webhooks/{source}", consumes = MediaType.APPLICATION_JSON_VALUE)
    public ApiResponse<Map<String, UUID>> webhook(
            @PathVariable String source,
            @RequestHeader(value = "X-Quality-Signature", required = false) String signature,
            HttpServletRequest request)
            throws IOException {
        int max = QualityIngestionService.MAX_WEBHOOK_BYTES;
        if (request.getContentLengthLong() > max) throw QualityException.invalid("Nội dung webhook vượt 64 KiB");
        byte[] bytes = request.getInputStream().readNBytes(max + 1);
        if (bytes.length > max) throw QualityException.invalid("Nội dung webhook vượt 64 KiB");
        return ApiResponse.success(Map.of("id", ingestion.webhook(source, signature, bytes)));
    }

    @GetMapping("/public/surveys/{token}")
    public ResponseEntity<ApiResponse<SurveyForm>> survey(@PathVariable String token) {
        return privateResponse(ApiResponse.success(ingestion.survey(token)));
    }

    @GetMapping("/public/surveys")
    public ResponseEntity<ApiResponse<SurveyForm>> surveyWithHeader(@RequestHeader(SURVEY_HEADER) String token) {
        return survey(token);
    }

    @PostMapping("/public/surveys/{token}")
    public ResponseEntity<ApiResponse<Void>> submit(
            @PathVariable String token, @Valid @RequestBody SurveySubmission request) {
        ingestion.submitSurvey(token, request);
        return privateResponse(ApiResponse.success("Cảm ơn bạn đã gửi đánh giá", null));
    }

    @PostMapping("/public/surveys")
    public ResponseEntity<ApiResponse<Void>> submitWithHeader(
            @RequestHeader(SURVEY_HEADER) String token, @Valid @RequestBody SurveySubmission request) {
        return submit(token, request);
    }

    private static <T> ResponseEntity<T> privateResponse(T response) {
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .header("Referrer-Policy", "no-referrer")
                .body(response);
    }
}
