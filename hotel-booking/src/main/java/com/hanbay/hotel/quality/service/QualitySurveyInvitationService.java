package com.hanbay.hotel.quality.service;

import com.hanbay.hotel.quality.config.QualityProperties;
import com.hanbay.hotel.quality.config.QualitySurveyProperties;
import jakarta.mail.internet.AddressException;
import jakarta.mail.internet.InternetAddress;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import lombok.RequiredArgsConstructor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class QualitySurveyInvitationService {
    private static final Logger LOGGER = LoggerFactory.getLogger(QualitySurveyInvitationService.class);
    private static final Duration VALIDITY = Duration.ofDays(7);
    private static final Duration LEASE = Duration.ofMinutes(2);
    private final JdbcTemplate jdbc;
    private final QualitySurveyProperties surveys;
    private final QualityProperties quality;
    private final JavaMailSender mail;
    private final Clock clock;

    @Scheduled(scheduler = "qualityTaskScheduler", cron = "${quality.surveys.cron:*/30 * * * * *}")
    public void dispatch() {
        if (!surveys.enabled()) return;
        UUID claim = UUID.randomUUID();
        for (var delivery : claim(claim)) {
            if (jdbc.update(
                            """
                    UPDATE qm_survey_invitation SET claimed_until=? WHERE booking_id=? AND claim_token=?
                    """,
                            time(clock.instant().plus(LEASE)),
                            delivery.booking(),
                            claim)
                    != 1) continue;
            try {
                deliver(delivery, claim);
            } catch (RuntimeException exception) {
                retry(delivery, claim);
                LOGGER.atWarn()
                        .addKeyValue("quality_event", "survey_delivery_failed")
                        .addKeyValue("delivery_id", delivery.id())
                        .log("Gửi lời mời khảo sát thất bại");
            }
        }
    }

    private List<Delivery> claim(UUID claim) {
        Instant now = clock.instant();
        return jdbc.query(
                """
                WITH pending AS (
                    SELECT booking_id FROM qm_survey_invitation
                    WHERE status='PENDING' AND next_attempt_at<=? AND (claim_token IS NULL OR claimed_until<=?)
                    ORDER BY next_attempt_at,booking_id LIMIT 12 FOR UPDATE SKIP LOCKED
                )
                UPDATE qm_survey_invitation i SET claim_token=?,claimed_until=?
                FROM pending p WHERE i.booking_id=p.booking_id
                RETURNING i.booking_id,i.delivery_id,i.created_at,i.attempts
                """,
                (rs, i) -> new Delivery(
                        rs.getObject(1, UUID.class),
                        rs.getObject(2, UUID.class),
                        rs.getTimestamp(3).toInstant(),
                        rs.getInt(4)),
                time(now),
                time(now),
                claim,
                time(now.plus(LEASE)));
    }

    private void deliver(Delivery delivery, UUID claim) {
        Instant now = clock.instant();
        Instant expiry = delivery.createdAt().plus(VALIDITY);
        String email = recipient(delivery.booking());
        if (email == null || !expiry.isAfter(now)) {
            complete(delivery, claim, "SKIPPED");
            return;
        }
        String token = token(delivery.id());
        String hash = QualityIngestionService.sha256(token.getBytes(StandardCharsets.UTF_8));
        jdbc.update(
                """
                INSERT INTO qm_survey_token(token_hash,booking_id,expires_at,created_at,updated_at)
                VALUES (?,?,?,?,?) ON CONFLICT(booking_id) DO NOTHING
                """,
                hash,
                delivery.booking(),
                time(expiry),
                time(now),
                time(now));

        String state = jdbc.queryForObject(
                """
                SELECT CASE WHEN used_at IS NOT NULL THEN 'USED'
                            WHEN token_hash=? AND expires_at>? THEN 'OPEN'
                            ELSE 'OTHER' END
                FROM qm_survey_token WHERE booking_id=?
                """,
                String.class,
                hash,
                time(now),
                delivery.booking());
        if (!"OPEN".equals(state)) {
            complete(delivery, claim, "USED".equals(state) ? "SENT" : "SKIPPED");
            return;
        }
        var message = new SimpleMailMessage();
        message.setFrom(quality.mailFrom());
        message.setTo(email);
        message.setSubject("Mời đánh giá kỳ nghỉ tại Han Bay");
        message.setText(
                "Cảm ơn bạn đã lưu trú tại Han Bay. Bạn có thể gửi đánh giá một lần trong vòng 7 ngày kể từ khi trả phòng.\n\n"
                        + surveys.link(token));
        mail.send(message);
        complete(delivery, claim, "SENT");
    }

    private String recipient(UUID booking) {
        return jdbc
                .query(
                        """
                SELECT COALESCE(NULLIF(btrim(g.email), ''), NULLIF(btrim(o.contact_email), ''), NULLIF(btrim(u.email), ''))
                FROM bookings b
                LEFT JOIN LATERAL (
                    SELECT email FROM booking_guests
                    WHERE booking_id=b.id AND is_primary AND NULLIF(btrim(email), '') IS NOT NULL
                    ORDER BY created_at,id LIMIT 1
                ) g ON TRUE
                LEFT JOIN booking_orders o ON o.id=b.order_id
                LEFT JOIN users u ON u.id=b.booked_by
                    AND NOT EXISTS (SELECT 1 FROM user_roles ur WHERE ur.user_id=u.id)
                WHERE b.id=? AND b.status='CHECKED_OUT'
                """,
                        (rs, i) -> validEmail(rs.getString(1)),
                        booking)
                .stream()
                .filter(java.util.Objects::nonNull)
                .findFirst()
                .orElse(null);
    }

    private static String validEmail(String email) {
        if (email == null) return null;
        try {
            var address = new InternetAddress(email, true);
            address.validate();
            return email.equals(address.getAddress()) ? email : null;
        } catch (AddressException invalid) {
            return null;
        }
    }

    // A retry reconstructs the same bearer URL even if the first SMTP acknowledgement was lost.
    private String token(UUID delivery) {
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(surveys.signingKey().getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            byte[] bytes = mac.doFinal(("hanbay-quality-survey:" + delivery).getBytes(StandardCharsets.UTF_8));
            return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        } catch (GeneralSecurityException exception) {
            throw new IllegalStateException("Không thể tạo token khảo sát", exception);
        }
    }

    private void complete(Delivery delivery, UUID claim, String status) {
        jdbc.update(
                """
                UPDATE qm_survey_invitation SET status=?,sent_at=?,next_attempt_at=NULL,claimed_until=NULL,claim_token=NULL
                WHERE booking_id=? AND claim_token=?
                """,
                status,
                "SENT".equals(status) ? time(clock.instant()) : null,
                delivery.booking(),
                claim);
    }

    private void retry(Delivery delivery, UUID claim) {
        int attempts = delivery.attempts() + 1;
        Instant now = clock.instant();
        boolean terminal = attempts >= 5 || !delivery.createdAt().plus(VALIDITY).isAfter(now);
        jdbc.update(
                """
                UPDATE qm_survey_invitation SET attempts=?,status=?,next_attempt_at=?,claimed_until=NULL,claim_token=NULL
                WHERE booking_id=? AND claim_token=?
                """,
                attempts,
                terminal ? "FAILED" : "PENDING",
                terminal ? null : time(now.plusSeconds(30L << (attempts - 1))),
                delivery.booking(),
                claim);
    }

    private static Timestamp time(Instant at) {
        return Timestamp.from(at);
    }

    private record Delivery(UUID booking, UUID id, Instant createdAt, int attempts) {}
}
