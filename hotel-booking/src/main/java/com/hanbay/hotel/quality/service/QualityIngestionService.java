package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.quality.config.QualityProperties;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.repository.QualityRepository;
import jakarta.validation.Validator;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.ObjectMapper;

@Service
@RequiredArgsConstructor
public class QualityIngestionService {
    public static final int MAX_WEBHOOK_BYTES = 64 * 1024;
    private final QualityProperties properties;
    private final QualityRepository store;
    private final QualityReviewService reviews;
    private final ObjectMapper json;
    private final Validator validator;
    private final Clock clock;

    public UUID webhook(String sourceName, String signature, byte[] body) {
        verify(sourceName, signature, body);
        Source source;
        try {
            source = Source.valueOf(sourceName.toUpperCase(Locale.ROOT));
        } catch (IllegalArgumentException exception) {
            throw QualityException.invalid("Nguồn webhook không hợp lệ");
        }
        if (!List.of(Source.OTA_BOOKING, Source.AGODA, Source.GOOGLE, Source.FACEBOOK, Source.ZALO)
                .contains(source)) {
            throw QualityException.invalid("Nguồn webhook không hợp lệ");
        }
        CreateReview request;
        try {
            request = json.readValue(body, CreateReview.class);
        } catch (RuntimeException exception) {
            throw QualityException.invalid("Nội dung webhook không đúng định dạng");
        }
        if (request == null
                || !validator.validate(request).isEmpty()
                || request.externalId() == null
                || request.source() != null && request.source() != source) {
            throw QualityException.invalid("Webhook cần mã đánh giá và dữ liệu hợp lệ");
        }
        return reviews.createInternal(request, source).id();
    }

    private void verify(String source, String signature, byte[] body) {
        if (properties.webhookSecret().isBlank() || signature == null || !signature.matches("sha256=[0-9a-fA-F]{64}")) {
            throw QualityException.forbidden();
        }
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(properties.webhookSecret().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            mac.update(source.getBytes(StandardCharsets.UTF_8));
            mac.update((byte) '\n');
            byte[] received = HexFormat.of().parseHex(signature.substring(7));
            if (!MessageDigest.isEqual(mac.doFinal(body), received)) {
                throw QualityException.forbidden();
            }
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("Không thể xác minh chữ ký webhook", exception);
        }
    }

    public SurveyForm survey(String token) {
        surveyBooking(tokenHash(token), false);
        return new SurveyForm("Đánh giá kỳ nghỉ", true, List.of("Phòng", "Vệ sinh", "Ăn sáng", "Nhân viên", "Vị trí"));
    }

    @Transactional
    public void submitSurvey(String token, SurveySubmission submission) {
        String hash = tokenHash(token);
        var booking = surveyBooking(hash, true);
        Review review = reviews.createInternal(
                new CreateReview(
                        null,
                        null,
                        booking.id(),
                        null,
                        null,
                        booking.stayDate(),
                        submission.rating(),
                        submission.lang(),
                        submission.text(),
                        null,
                        null),
                Source.SURVEY);
        store.jdbc()
                .update(
                        """
                UPDATE qm_survey_token SET review_id=:review,used_at=:now,updated_at=:now WHERE token_hash=:hash
                """,
                        Map.of("review", review.id(), "now", Timestamp.from(booking.submittedAt()), "hash", hash));
    }

    private record SurveyBooking(UUID id, LocalDate stayDate, java.time.Instant submittedAt) {}

    private SurveyBooking surveyBooking(String hash, boolean lock) {
        var now = clock.instant();
        return store
                .jdbc()
                .query(
                        """
                SELECT b.id, COALESCE((b.checked_out_at AT TIME ZONE :zone)::date, b.check_out_date)
                FROM qm_survey_token t JOIN bookings b ON b.id=t.booking_id
                WHERE t.token_hash=:hash AND t.expires_at>:now AND t.used_at IS NULL AND b.status='CHECKED_OUT'
                """
                                + (lock ? " FOR UPDATE OF t" : ""),
                        Map.of(
                                "hash",
                                hash,
                                "now",
                                Timestamp.from(now),
                                "zone",
                                clock.getZone().getId()),
                        (rs, i) ->
                                new SurveyBooking(rs.getObject(1, UUID.class), rs.getObject(2, LocalDate.class), now))
                .stream()
                .findFirst()
                .orElseThrow(QualityException::missing);
    }

    private static String tokenHash(String token) {
        if (!token.matches("[A-Za-z0-9_-]{43,128}")) throw QualityException.missing();
        return sha256(token.getBytes(StandardCharsets.UTF_8));
    }

    static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("Không thể tạo mã SHA-256", exception);
        }
    }
}
