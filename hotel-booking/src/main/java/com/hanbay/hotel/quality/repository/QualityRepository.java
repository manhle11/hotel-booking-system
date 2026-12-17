package com.hanbay.hotel.quality.repository;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.service.QualityTextSanitizer;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

@Repository
@RequiredArgsConstructor
public class QualityRepository {
    private final NamedParameterJdbcTemplate jdbc;
    private final ObjectMapper json;
    private final QualityTextSanitizer text;

    public NamedParameterJdbcTemplate jdbc() {
        return jdbc;
    }

    public String json(Object value) {
        return json.writeValueAsString(value);
    }

    public Map<String, Object> object(String value) {
        return json.readValue(value, new TypeReference<>() {});
    }

    public MapSqlParameterSource params(Scope scope) {
        return new MapSqlParameterSource()
                .addValue("global", scope.global())
                .addValue("staff", scope.staff())
                .addValue("user", scope.userId())
                .addValue("dept", scope.departmentId());
    }

    public static String reviewScope() {
        return """
                (:global OR (:staff AND EXISTS (SELECT 1 FROM qm_ticket st WHERE (st.review_id=r.id
                    OR EXISTS (SELECT 1 FROM qm_ticket_review sr WHERE sr.ticket_id=st.id AND sr.review_id=r.id))
                    AND st.assignee_id=:user AND st.department_id=:dept))
                 OR (NOT :staff AND (EXISTS (SELECT 1 FROM qm_review_aspect sa JOIN qm_aspect_catalog sc
                    ON sc.code=sa.aspect_code WHERE sa.review_id=r.id AND sc.department_id=:dept)
                    OR EXISTS(SELECT 1 FROM qm_ticket dt WHERE (dt.review_id=r.id
                        OR EXISTS (SELECT 1 FROM qm_ticket_review dr WHERE dr.ticket_id=dt.id AND dr.review_id=r.id))
                        AND dt.department_id=:dept))))
                """;
    }

    public static String ticketScope() {
        return "(:global OR (t.department_id=:dept AND (NOT :staff OR t.assignee_id=:user)))";
    }

    public Review review(UUID id, Scope scope) {
        return first(jdbc.query(
                "SELECT r.* FROM qm_review r WHERE r.id=:id AND " + reviewScope(),
                params(scope).addValue("id", id),
                reviewMapper()));
    }

    public void lockReview(UUID id) {
        jdbc.queryForObject("SELECT id FROM qm_review WHERE id=:id FOR UPDATE", Map.of("id", id), UUID.class);
    }

    public List<Review> reviews(MapSqlParameterSource filter, String where, int offset, int size) {
        filter.addValue("limit", size).addValue("offset", offset);
        return jdbc.query(
                "SELECT r.* FROM qm_review r WHERE " + reviewScope() + where
                        + " ORDER BY r.created_at DESC,r.id LIMIT :limit OFFSET :offset",
                filter,
                reviewMapper());
    }

    public long reviewCount(MapSqlParameterSource filter, String where) {
        return jdbc.queryForObject(
                "SELECT count(*) FROM qm_review r WHERE " + reviewScope() + where, filter, Long.class);
    }

    public List<Aspect> aspects(UUID reviewId, Scope scope) {
        return aspects(List.of(reviewId), scope);
    }

    public List<Aspect> aspects(List<UUID> reviewIds, Scope scope) {
        return jdbc.query(
                """
                SELECT a.*,c.label_vi,c.department_id,c.is_critical FROM qm_review_aspect a
                JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                WHERE a.review_id IN (:ids) AND (:global OR c.department_id=:dept) ORDER BY c.model_index
                """,
                params(scope).addValue("ids", reviewIds),
                aspectMapper());
    }

    public record ReviewTicketStatus(UUID reviewId, Status status) {}

    public List<ReviewTicketStatus> ticketStatuses(List<UUID> ids, Scope scope) {
        return jdbc.query(
                "SELECT DISTINCT r.id AS review_id,t.status FROM qm_review r JOIN qm_ticket t ON (t.review_id=r.id"
                        + " OR EXISTS (SELECT 1 FROM qm_ticket_review tr WHERE tr.ticket_id=t.id AND tr.review_id=r.id))"
                        + " WHERE r.id IN (:ids) AND " + ticketScope()
                        + " ORDER BY t.status",
                params(scope).addValue("ids", ids),
                (rs, n) -> new ReviewTicketStatus(uuid(rs, "review_id"), Status.valueOf(rs.getString("status"))));
    }

    public ReplyDraft replyDraft(UUID id) {
        return jdbc.queryForObject(
                """
                SELECT guest_reply_draft,guest_reply_saved_at,guest_reply_version FROM qm_review WHERE id=:id
                """,
                Map.of("id", id),
                (rs, n) -> new ReplyDraft(
                        rs.getString("guest_reply_draft"),
                        instant(rs, "guest_reply_saved_at"),
                        rs.getLong("guest_reply_version")));
    }

    public List<Aspect> routingAspects(UUID reviewId) {
        return jdbc.query(
                """
                SELECT a.*,c.label_vi,c.department_id,c.is_critical
                FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                JOIN qm_department d ON d.id=c.department_id
                WHERE a.review_id=:id AND c.active AND d.active ORDER BY c.model_index
                """,
                Map.of("id", reviewId),
                aspectMapper());
    }

    public String departmentName(UUID id) {
        return jdbc.queryForObject("SELECT name_vi FROM qm_department WHERE id=:id", Map.of("id", id), String.class);
    }

    public Map<String, Object> departmentChange(UUID previous, UUID department) {
        return Map.of(
                "previousDepartmentId",
                previous,
                "previousDepartment",
                departmentName(previous),
                "departmentId",
                department,
                "department",
                departmentName(department));
    }

    public UUID managementDepartment() {
        return jdbc.queryForObject("SELECT id FROM qm_department WHERE code='MANAGEMENT'", Map.of(), UUID.class);
    }

    public List<Catalog> catalog() {
        return jdbc.query(
                "SELECT * FROM qm_aspect_catalog ORDER BY model_index",
                Map.of(),
                (rs, n) -> new Catalog(
                        rs.getString("code"),
                        rs.getInt("model_index"),
                        text.clean(rs.getString("label_vi")),
                        uuid(rs, "department_id"),
                        rs.getBoolean("is_critical"),
                        rs.getBoolean("active")));
    }

    public Ticket ticket(UUID id, Scope scope, boolean lock) {
        return first(jdbc.query(
                "SELECT t.* FROM qm_ticket t WHERE t.id=:id AND " + ticketScope() + (lock ? " FOR UPDATE" : ""),
                params(scope).addValue("id", id),
                ticketMapper()));
    }

    public List<Ticket> tickets(Scope scope, UUID reviewId, Status status, int limit, int offset) {
        return jdbc.query(
                "SELECT t.* FROM qm_ticket t WHERE " + ticketScope()
                        + (reviewId == null
                                ? ""
                                : " AND (t.review_id=:review OR EXISTS (SELECT 1 FROM qm_ticket_review tr WHERE tr.ticket_id=t.id AND tr.review_id=:review))")
                        + (status == null ? "" : " AND t.status=:status")
                        + " ORDER BY t.created_at DESC,t.id LIMIT :limit OFFSET :offset",
                params(scope)
                        .addValue("review", reviewId)
                        .addValue("status", status == null ? null : status.name())
                        .addValue("limit", limit)
                        .addValue("offset", offset),
                ticketMapper());
    }

    public List<TicketEvent> events(UUID ticketId) {
        return jdbc.query(
                "SELECT * FROM qm_ticket_event WHERE ticket_id=:id ORDER BY created_at,id",
                Map.of("id", ticketId),
                (rs, n) -> new TicketEvent(
                        uuid(rs, "id"),
                        uuid(rs, "actor_id"),
                        rs.getString("type"),
                        object(rs.getString("payload")),
                        instant(rs, "created_at")));
    }

    public List<Rule> rules() {
        return jdbc.query(
                "SELECT * FROM qm_alert_rule ORDER BY code",
                Map.of(),
                (rs, n) -> new Rule(
                        uuid(rs, "id"),
                        rs.getString("code"),
                        text.clean(rs.getString("name")),
                        RuleType.valueOf(rs.getString("type")),
                        object(rs.getString("params")),
                        Severity.valueOf(rs.getString("severity")),
                        rs.getBoolean("enabled")));
    }

    public void event(UUID ticket, UUID actor, String type, Object payload, Instant now) {
        jdbc.update(
                "INSERT INTO qm_ticket_event(ticket_id,actor_id,type,payload,created_at) VALUES (:ticket,:actor,:type,CAST(:payload AS jsonb),:now)",
                new MapSqlParameterSource()
                        .addValue("ticket", ticket)
                        .addValue("actor", actor)
                        .addValue("type", type)
                        .addValue("payload", json(payload))
                        .addValue("now", Timestamp.from(now)));
    }

    public List<String> guestNames(UUID booking) {
        if (booking == null) return List.of();
        return jdbc.queryForList(
                """
                SELECT full_name FROM booking_guests WHERE booking_id=:id AND full_name IS NOT NULL
                UNION SELECT u.full_name FROM users u JOIN bookings b ON b.booked_by=u.id
                WHERE b.id=:id AND u.full_name IS NOT NULL
                UNION SELECT o.contact_name FROM booking_orders o JOIN bookings b ON b.order_id=o.id WHERE b.id=:id
                """,
                Map.of("id", booking),
                String.class);
    }

    public RowMapper<Review> reviewMapper() {
        return (rs, n) -> new Review(
                uuid(rs, "id"),
                Source.valueOf(rs.getString("source")),
                externalId(rs),
                uuid(rs, "booking_id"),
                uuid(rs, "room_id"),
                rs.getString("room_no"),
                rs.getObject("stay_date", LocalDate.class),
                rs.getObject("rating", Integer.class),
                rs.getString("lang"),
                text.clean(rs.getString("text_clean")),
                rs.getString("status"),
                rs.getInt("retry_count"),
                instant(rs, "analyzed_at"),
                instant(rs, "created_at"),
                rs.getLong("version"));
    }

    private String externalId(ResultSet rs) throws SQLException {
        String value = rs.getString("external_id");
        // A PMS review UUID can contain digit runs that resemble a guest phone number.
        if ("PMS_REVIEW".equals(rs.getString("source"))
                && value != null
                && value.matches("(?i)[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}")) return value;
        return text.clean(value);
    }

    private RowMapper<Aspect> aspectMapper() {
        return (rs, n) -> new Aspect(
                uuid(rs, "id"),
                uuid(rs, "review_id"),
                rs.getString("aspect_code"),
                text.clean(rs.getString("label_vi")),
                uuid(rs, "department_id"),
                rs.getBoolean("is_critical"),
                Sentiment.valueOf(rs.getString("sentiment")),
                rs.getDouble("confidence"),
                rs.getString("model_version"),
                rs.getString("corrected_sentiment") == null
                        ? null
                        : Sentiment.valueOf(rs.getString("corrected_sentiment")),
                uuid(rs, "corrected_by"),
                instant(rs, "corrected_at"));
    }

    public RowMapper<Ticket> ticketMapper() {
        return (rs, n) -> new Ticket(
                uuid(rs, "id"),
                rs.getString("code"),
                text.clean(rs.getString("title")),
                uuid(rs, "review_id"),
                rs.getString("aspect_code"),
                uuid(rs, "department_id"),
                uuid(rs, "assignee_id"),
                Severity.valueOf(rs.getString("severity")),
                Status.valueOf(rs.getString("status")),
                instant(rs, "sla_due_at"),
                text.clean(rs.getString("root_cause")),
                text.clean(rs.getString("action_taken")),
                text.clean(rs.getString("dismissal_reason")),
                text.clean(rs.getString("guest_reply")),
                instant(rs, "created_at"),
                instant(rs, "resolved_at"),
                rs.getLong("version"),
                text.clean(rs.getString("contact_note")),
                text.clean(rs.getString("verification_note")));
    }

    public List<Review> ticketReviews(UUID ticket, Scope scope) {
        return jdbc.query(
                "SELECT r.* FROM qm_review r WHERE " + reviewScope()
                        + " AND (EXISTS (SELECT 1 FROM qm_ticket_review tr WHERE tr.ticket_id=:ticket AND tr.review_id=r.id)"
                        + " OR EXISTS (SELECT 1 FROM qm_ticket t WHERE t.id=:ticket AND t.review_id=r.id))"
                        + " ORDER BY r.created_at DESC,r.id LIMIT 50",
                params(scope).addValue("ticket", ticket),
                reviewMapper());
    }

    public static UUID uuid(ResultSet rs, String name) throws SQLException {
        return rs.getObject(name, UUID.class);
    }

    public static Instant instant(ResultSet rs, String name) throws SQLException {
        var value = rs.getTimestamp(name);
        return value == null ? null : value.toInstant();
    }

    public static <T> T first(List<T> rows) {
        return rows.stream().findFirst().orElseThrow(QualityException::missing);
    }
}
