package com.hanbay.hotel.quality.notify;

import com.hanbay.hotel.quality.config.QualityProperties;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class NotificationService {
    private final JdbcTemplate jdbc;
    private final QualityProperties config;
    private final List<QualityNotifier> notifiers;
    private final Clock clock;

    public void enqueue(UUID ticket) {
        jdbc.update(
                """
                INSERT INTO qm_notification_outbox(ticket_id,recipient_id)
                SELECT t.id,m.user_id FROM qm_ticket t JOIN qm_membership m
                  ON m.active AND (m.role IN ('QM_ADMIN','QM_MANAGER') OR (m.role='QM_DEPT_HEAD' AND m.department_id=t.department_id))
                JOIN users u ON u.id=m.user_id AND u.status='ACTIVE'
                JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                WHERE t.id=? AND NOT EXISTS (SELECT 1 FROM user_roles a JOIN roles ar ON ar.id=a.role_id WHERE a.user_id=u.id AND ar.code='ADMIN') ON CONFLICT DO NOTHING
                """,
                ticket);
    }

    public boolean emailConfigured() {
        return config.notificationsEnabled();
    }

    public boolean emailEnabled() {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT email_enabled FROM qm_notification_preferences WHERE singleton", Boolean.class));
    }

    @Scheduled(scheduler = "qualityTaskScheduler", cron = "${quality.notifications.cron:*/30 * * * * *}")
    public void dispatch() {
        if (!emailConfigured() || !emailEnabled()) return;
        UUID claim = UUID.randomUUID();
        var now = clock.instant();
        var deliveries = jdbc.query(
                """
                WITH pending AS (SELECT id FROM qm_notification_outbox WHERE status='PENDING'
                    AND next_attempt_at<=? AND (claim_token IS NULL OR claimed_until<=?)
                    ORDER BY next_attempt_at LIMIT 16 FOR UPDATE SKIP LOCKED)
                UPDATE qm_notification_outbox o SET claim_token=?,claimed_until=?
                FROM pending p WHERE o.id=p.id RETURNING o.id,o.ticket_id,o.recipient_id,o.channel,o.attempts
                """,
                (rs, n) -> new Delivery(
                        rs.getObject(1, UUID.class),
                        rs.getObject(2, UUID.class),
                        rs.getObject(3, UUID.class),
                        rs.getString(4),
                        rs.getInt(5)),
                Timestamp.from(now),
                Timestamp.from(now),
                claim,
                Timestamp.from(now.plusSeconds(120)));
        for (var delivery : deliveries) {
            int renewed = jdbc.update(
                    "UPDATE qm_notification_outbox SET claimed_until=? WHERE id=? AND claim_token=?",
                    Timestamp.from(clock.instant().plusSeconds(120)),
                    delivery.id(),
                    claim);
            if (renewed != 1) continue;
            try {
                var recipients = jdbc.query(
                        """
                        SELECT u.email,t.code FROM users u JOIN qm_membership m ON m.user_id=u.id
                        JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
                        JOIN qm_ticket t ON t.id=?
                        WHERE u.id=? AND u.status='ACTIVE' AND m.active AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                          AND NOT EXISTS (SELECT 1 FROM user_roles a JOIN roles ar ON ar.id=a.role_id WHERE a.user_id=u.id AND ar.code='ADMIN')
                          AND (m.role IN ('QM_ADMIN','QM_MANAGER') OR (m.role='QM_DEPT_HEAD' AND m.department_id=t.department_id))
                        """,
                        (rs, n) -> new String[] {rs.getString(1), rs.getString(2)},
                        delivery.ticket(),
                        delivery.user());
                String status = "SKIPPED";
                if (!recipients.isEmpty() && recipients.get(0)[0] != null) {
                    var target = recipients.get(0);
                    var notifier = notifiers.stream()
                            .filter(n -> n.channel().equals(delivery.channel()))
                            .findFirst();
                    if (notifier.isEmpty() || !notifier.get().send(target[0], target[1]))
                        throw new IllegalStateException("QM_NOTIFY_UNAVAILABLE");
                    status = "SENT";
                }
                jdbc.update(
                        "UPDATE qm_notification_outbox SET status=?,sent_at=?,claim_token=NULL,claimed_until=NULL,next_attempt_at=NULL WHERE id=? AND claim_token=?",
                        status,
                        status.equals("SENT") ? Timestamp.from(clock.instant()) : null,
                        delivery.id(),
                        claim);
            } catch (RuntimeException exception) {
                int attempts = delivery.attempts() + 1;
                jdbc.update(
                        "UPDATE qm_notification_outbox SET attempts=?,status=?,next_attempt_at=?,claim_token=NULL,claimed_until=NULL WHERE id=? AND claim_token=?",
                        attempts,
                        attempts >= 5 ? "FAILED" : "PENDING",
                        attempts >= 5
                                ? null
                                : Timestamp.from(
                                        clock.instant().plus(Duration.ofSeconds(30L << Math.min(attempts, 8)))),
                        delivery.id(),
                        claim);
                LoggerFactory.getLogger(getClass())
                        .atWarn()
                        .addKeyValue("quality_event", "notification_failed")
                        .addKeyValue("delivery_id", delivery.id())
                        .log("Gửi thông báo ticket thất bại");
            }
        }
    }

    private record Delivery(UUID id, UUID ticket, UUID user, String channel, int attempts) {}
}
