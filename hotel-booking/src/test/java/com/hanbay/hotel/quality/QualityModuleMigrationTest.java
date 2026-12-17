package com.hanbay.hotel.quality;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers(disabledWithoutDocker = true)
class QualityModuleMigrationTest {
    private static final String BASE_VERSION = "202611241000";
    // Bound historical upgrade checks to this Quality release, independently of later PMS migrations.
    private static final String QUALITY_SCHEMA_VERSION = "202612111800";
    private static final String CLEANLINESS = "ROOMS#CLEANLINESS";
    private static final String MODEL = "visobert-absa-hotel@91153b139fdd48e90a097c8b083d9e64a6a25a3d";

    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("pgvector/pgvector:pg17").withDatabaseName("quality_test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() {
        flyway(POSTGRES.getJdbcUrl(), null).migrate();
        jdbc = template(POSTGRES.getJdbcUrl());
    }

    @BeforeEach
    void resetQualityData() {
        jdbc.execute(
                "TRUNCATE qm_ticket_review, qm_notification_outbox, qm_survey_token, qm_ticket_event, qm_ticket, qm_review_aspect, qm_review, qm_membership");
        jdbc.execute("REFRESH MATERIALIZED VIEW mv_qm_aspect_daily");
    }

    @Test
    void schemaAndSeedMatchPinnedModelAndVietnameseCatalog() throws Exception {
        var expectedTables = List.of(
                "qm_department",
                "qm_membership",
                "qm_aspect_catalog",
                "qm_review",
                "qm_review_aspect",
                "qm_alert_rule",
                "qm_ticket",
                "qm_ticket_event",
                "qm_ticket_review",
                "qm_survey_token",
                "qm_notification_outbox",
                "qm_survey_invitation",
                "qm_notification_preferences");
        assertThat(jdbc.queryForList(
                        "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'qm_%'",
                        String.class))
                .containsExactlyInAnyOrderElementsOf(expectedTables);
        var pattern = Pattern.compile("\"([A-Z_&]+#[A-Z_&]+)\"");
        var catalogPath = Path.of(System.getProperty("basedir", "."), "..", "absa-service", "app", "catalog.py");
        var matcher = pattern.matcher(Files.readString(catalogPath));
        List<String> expectedAspects = new ArrayList<>();
        while (matcher.find()) expectedAspects.add(matcher.group(1));
        assertThat(expectedAspects).hasSize(34);
        assertThat(jdbc.queryForList("SELECT code FROM qm_aspect_catalog ORDER BY model_index", String.class))
                .containsExactlyElementsOf(expectedAspects);
        assertThat(jdbc.queryForList(
                        "SELECT model_index::int FROM qm_aspect_catalog ORDER BY model_index", Integer.class))
                .containsExactlyElementsOf(IntStream.range(0, 34).boxed().toList());
        assertThat(jdbc.queryForObject(
                        "SELECT label_vi FROM qm_aspect_catalog WHERE code = ?", String.class, CLEANLINESS))
                .isEqualTo("Vệ sinh – Phòng");
        assertThat(jdbc.queryForList("SELECT code FROM qm_aspect_catalog WHERE is_critical", String.class))
                .containsExactlyInAnyOrder(
                        CLEANLINESS,
                        "ROOM_AMENITIES#CLEANLINESS",
                        "ROOM_AMENITIES#QUALITY",
                        "FOOD&DRINKS#QUALITY",
                        "SERVICE#GENERAL");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM qm_department", Integer.class))
                .isEqualTo(6);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM qm_membership", Integer.class))
                .isZero();
        assertThat(jdbc.queryForList("SELECT code FROM qm_alert_rule WHERE enabled", String.class))
                .containsExactlyInAnyOrder("LOW_RATING", "CRITICAL_NEGATIVE", "MULTI_NEGATIVE");
        assertThat(departmentFor("HOTEL#CLEANLINESS")).isEqualTo("HOUSEKEEPING");
        assertThat(departmentFor("FOOD&DRINKS#PRICES")).isEqualTo("REVENUE");
        assertThat(departmentFor("FOOD&DRINKS#MISCELLANEOUS")).isEqualTo("FOOD_BEVERAGE");
        assertThat(departmentFor("FACILITIES#GENERAL")).isEqualTo("MANAGEMENT");
        assertThat(flyway(POSTGRES.getJdbcUrl(), null).migrate().migrationsExecuted)
                .isZero();
        flyway(POSTGRES.getJdbcUrl(), null).validate();
    }

    @Test
    void upgradePreservesExistingPmsRowsRolesAndMigrationChecksums() {
        jdbc.execute("CREATE DATABASE quality_upgrade");
        String url = POSTGRES.getJdbcUrl().replace("/quality_test", "/quality_upgrade");
        flyway(url, BASE_VERSION).migrate();
        var old = template(url);
        UUID actor = UUID.randomUUID();
        old.update("INSERT INTO users(id, full_name) VALUES (?, 'Nhân sự kiểm thử')", actor);
        old.update("INSERT INTO user_roles(user_id, role_id) SELECT ?, id FROM roles WHERE code = 'MANAGER'", actor);
        UUID type = old.queryForObject("SELECT id FROM room_types ORDER BY id LIMIT 1", UUID.class);
        old.update(
                """
                INSERT INTO bookings(id, booking_code, booked_by, room_type_id, check_in_date, check_out_date,
                    status, total_amount, created_at)
                VALUES (?, 'QM-UPGRADE', ?, ?, '2026-11-01', '2026-11-02', 'CHECKED_OUT', 1000000,
                    '2026-10-31 10:00:00')
                """,
                UUID.randomUUID(),
                actor,
                type);
        List<String> tables = List.of(
                "users",
                "roles",
                "user_roles",
                "refresh_tokens",
                "rooms",
                "room_types",
                "bookings",
                "booking_status_histories",
                "room_allocations",
                "room_type_reviews",
                "payment_transactions");
        var before = snapshots(old, tables);
        var checksums = old.queryForList("SELECT version, checksum FROM flyway_schema_history ORDER BY installed_rank");
        var migration = flyway(url, QUALITY_SCHEMA_VERSION);
        assertThat(migration.migrate().migrationsExecuted).isEqualTo(9);
        assertThat(snapshots(old, tables)).isEqualTo(before);
        assertThat(old.queryForList(
                        "SELECT version, checksum FROM flyway_schema_history WHERE version <= ? ORDER BY installed_rank",
                        BASE_VERSION))
                .isEqualTo(checksums);
        assertThat(old.queryForObject("SELECT COUNT(*) FROM qm_membership", Integer.class))
                .isZero();
        assertThat(migration.migrate().migrationsExecuted).isZero();
        migration.validate();
    }

    @Test
    void backfillsDepartmentIdsOnExistingTransferEvents() {
        jdbc.execute("CREATE DATABASE quality_transfer_upgrade");
        String url = POSTGRES.getJdbcUrl().replace("/quality_test", "/quality_transfer_upgrade");
        flyway(url, "202612021400").migrate();
        var old = template(url);
        UUID event = old.queryForObject(
                """
                WITH ticket AS (
                    INSERT INTO qm_ticket(title,department_id,severity,sla_due_at)
                    SELECT 'Kiểm tra phòng',id,'MEDIUM',now()+interval '1 day'
                    FROM qm_department WHERE code='HOUSEKEEPING' RETURNING id
                )
                INSERT INTO qm_ticket_event(ticket_id,type,payload)
                SELECT id,'UPDATED','{"previousDepartment":"Lễ tân / Dịch vụ","department":"Buồng phòng"}' FROM ticket
                RETURNING id
                """,
                UUID.class);

        assertThat(flyway(url, QUALITY_SCHEMA_VERSION).migrate().migrationsExecuted)
                .isOne();
        assertThat(old.queryForMap(
                        """
                        SELECT previous.code AS source,target.code AS destination,e.payload->>'previousDepartment' AS name
                        FROM qm_ticket_event e
                        JOIN qm_department previous ON previous.id=(e.payload->>'previousDepartmentId')::uuid
                        JOIN qm_department target ON target.id=(e.payload->>'departmentId')::uuid
                        WHERE e.id=?
                        """,
                        event))
                .containsEntry("source", "FRONT_DESK")
                .containsEntry("destination", "HOUSEKEEPING")
                .containsEntry("name", "Lễ tân / Dịch vụ");
    }

    @Test
    void reviewsAreIdempotentBySourceAndExternalIdButManualNullIdsCanRepeat() {
        jdbc.update("INSERT INTO qm_review(source, external_id, text_clean) VALUES ('GOOGLE', 'same', 'Phòng sạch')");
        assertSqlState(
                "23505", "INSERT INTO qm_review(source, external_id, text_clean) VALUES ('GOOGLE', 'same', 'Khác')");
        jdbc.update("INSERT INTO qm_review(source, external_id, text_clean) VALUES ('AGODA', 'same', 'Phòng sạch')");
        review("Phòng sạch");
        review("Phòng sạch");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM qm_review", Integer.class))
                .isEqualTo(4);
        assertSqlState("23514", "INSERT INTO qm_review(source, rating) VALUES ('MANUAL', 0)");
        assertSqlState("23514", "INSERT INTO qm_review(source, rating) VALUES ('MANUAL', 6)");
        assertSqlState("23514", "INSERT INTO qm_review(source, text_clean) VALUES ('UNKNOWN', 'Phòng sạch')");
        assertSqlState("23514", "INSERT INTO qm_review(source) VALUES ('MANUAL')");
        jdbc.update("INSERT INTO qm_review(source, rating, status) VALUES ('SURVEY', 2, 'SKIPPED')");
    }

    @Test
    void aspectConfidenceCorrectionAuditAndForeignKeysAreEnforced() {
        UUID review = review("Phòng bẩn");
        UUID aspect = aspect(review, CLEANLINESS, "NEGATIVE");
        assertSqlState(
                "23505",
                "INSERT INTO qm_review_aspect(review_id, aspect_code, sentiment, confidence, model_version) VALUES (?, ?, 'POSITIVE', .8, ?)",
                review,
                CLEANLINESS,
                MODEL);
        for (String invalid : List.of("-0.1", "1.1", "NaN")) {
            assertSqlState(
                    "23514", "UPDATE qm_review_aspect SET confidence = ?::numeric WHERE id = ?", invalid, aspect);
        }
        assertSqlState("23514", "UPDATE qm_review_aspect SET corrected_sentiment = 'POSITIVE' WHERE id = ?", aspect);
        assertSqlState(
                "23503",
                "UPDATE qm_review_aspect SET corrected_sentiment = 'POSITIVE', corrected_by = ?, corrected_at = CURRENT_TIMESTAMP WHERE id = ?",
                UUID.randomUUID(),
                aspect);
        assertSqlState("23503", "UPDATE qm_review SET booking_id = ? WHERE id = ?", UUID.randomUUID(), review);
        assertSqlState("23503", "UPDATE qm_review SET room_id = ? WHERE id = ?", UUID.randomUUID(), review);
        assertSqlState("23503", "UPDATE qm_review_aspect SET aspect_code = 'UNKNOWN#GENERAL' WHERE id = ?", aspect);
    }

    @Test
    void membershipScopeAndTicketAssigneeMustBelongToTicketDepartment() {
        UUID actor = staff();
        UUID housekeeping = department("HOUSEKEEPING");
        UUID engineering = department("ENGINEERING");
        assertSqlState("23514", "INSERT INTO qm_membership(user_id, role) VALUES (?, 'QM_STAFF')", actor);
        assertSqlState(
                "23514",
                "INSERT INTO qm_membership(user_id, role, department_id) VALUES (?, 'QM_ADMIN', ?)",
                actor,
                housekeeping);
        jdbc.update(
                "INSERT INTO qm_membership(user_id, role, department_id) VALUES (?, 'QM_STAFF', ?)",
                actor,
                housekeeping);
        UUID ticket = ticket(null, null, housekeeping);
        jdbc.update("UPDATE qm_ticket SET assignee_id = ? WHERE id = ?", actor, ticket);
        assertSqlState("23503", "UPDATE qm_ticket SET department_id = ? WHERE id = ?", engineering, ticket);
        assertSqlState(
                "23505",
                "INSERT INTO qm_membership(user_id, role, department_id) VALUES (?, 'QM_DEPT_HEAD', ?)",
                actor,
                housekeeping);
    }

    @Test
    void ticketDeduplicationIncludesNullAspectAndSurvivesResolution() {
        UUID review = review("Phòng bẩn và ồn");
        UUID department = department("HOUSEKEEPING");
        UUID summary = ticket(review, null, department);
        assertThatThrownBy(() -> ticket(review, null, department)).isInstanceOf(DataAccessException.class);
        UUID specific = ticket(review, CLEANLINESS, department);
        assertThatThrownBy(() -> ticket(review, CLEANLINESS, department)).isInstanceOf(DataAccessException.class);
        jdbc.update(
                "UPDATE qm_ticket SET status='CLOSED', root_cause='Đã xác nhận', action_taken='Đã khắc phục', resolved_at=CURRENT_TIMESTAMP WHERE id=?",
                summary);
        assertThatThrownBy(() -> ticket(review, null, department)).isInstanceOf(DataAccessException.class);
        assertThat(specific).isNotEqualTo(summary);
        ticket(null, null, department);
        ticket(null, null, department);
    }

    @Test
    void periodicRulesDeduplicateTheSameWindowAndAllowNextWindow() {
        UUID department = department("HOUSEKEEPING");
        UUID rule = jdbc.queryForObject("SELECT id FROM qm_alert_rule WHERE code = 'FREQUENCY'", UUID.class);
        String sql =
                """
                INSERT INTO qm_ticket(title, aspect_code, department_id, rule_id, period_start, period_end,
                    severity, sla_due_at)
                VALUES ('Cảnh báo lặp lại', ?, ?, ?, ?::date, ?::date, 'HIGH', CURRENT_TIMESTAMP + INTERVAL '1 day')
                """;
        jdbc.update(sql, CLEANLINESS, department, rule, "2026-11-01", "2026-11-08");
        assertSqlState("23505", sql, CLEANLINESS, department, rule, "2026-11-01", "2026-11-08");
        jdbc.update(sql, CLEANLINESS, department, rule, "2026-11-02", "2026-11-09");
    }

    @Test
    void ticketCompletionRequiresAResultOrALabelDismissalAndEventsRequireObjects() {
        UUID department = department("HOUSEKEEPING");
        UUID ticket = ticket(null, null, department);
        assertSqlState(
                "23514", "UPDATE qm_ticket SET status='RESOLVED', resolved_at=CURRENT_TIMESTAMP WHERE id=?", ticket);
        assertSqlState(
                "23514",
                "UPDATE qm_ticket SET status='RESOLVED', action_taken=' ', resolved_at=CURRENT_TIMESTAMP WHERE id=?",
                ticket);
        String dismiss =
                "UPDATE qm_ticket SET status='CLOSED', dismissal_reason=?, resolved_at=CURRENT_TIMESTAMP WHERE id=?";
        assertSqlState("23514", dismiss, "Nhãn sai", ticket);
        UUID mislabeled = ticket(review("Phòng sạch."), CLEANLINESS, department);
        assertSqlState("23514", dismiss, " ", mislabeled);
        jdbc.update(dismiss, "Nhãn sai", mislabeled);
        jdbc.update(
                "UPDATE qm_ticket SET status='RESOLVED', action_taken='Thay đường ống', resolved_at=CURRENT_TIMESTAMP WHERE id=?",
                ticket);
        jdbc.update(
                "INSERT INTO qm_ticket_event(ticket_id, type, payload) VALUES (?, 'COMMENT', '{\"text\":\"Đã kiểm tra\"}')",
                ticket);
        assertSqlState(
                "23514", "INSERT INTO qm_ticket_event(ticket_id, type, payload) VALUES (?, 'COMMENT', '[]')", ticket);
        assertSqlState("23514", "UPDATE qm_alert_rule SET params='[]' WHERE code='LOW_RATING'");
    }

    @Test
    void materializedViewUsesHotelDayEffectiveLabelsAndConcurrentRefresh() {
        UUID actor = staff();
        var labels = new ArrayList<UUID>();
        for (String sentiment : List.of("POSITIVE", "NEGATIVE", "NEUTRAL")) {
            UUID review = review("Phòng được đánh giá");
            jdbc.update(
                    "UPDATE qm_review SET status='ANALYZED', analyzed_at=CURRENT_TIMESTAMP, created_at='2026-11-28 18:30:00+00' WHERE id=?",
                    review);
            labels.add(aspect(review, CLEANLINESS, sentiment));
        }
        aspect(review("Chưa phân tích"), CLEANLINESS, "NEGATIVE");
        jdbc.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_qm_aspect_daily");
        assertCounts(1, 1, 1);
        jdbc.update(
                "UPDATE qm_review_aspect SET corrected_sentiment='POSITIVE', corrected_by=?, corrected_at=CURRENT_TIMESTAMP WHERE id=?",
                actor,
                labels.get(1));
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            try (var statement = connection.createStatement()) {
                statement.execute("SET TIME ZONE 'America/New_York'");
                statement.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_qm_aspect_daily");
            }
            return null;
        });
        assertCounts(2, 0, 1);
        assertThat(jdbc.queryForObject(
                        "SELECT (pos-neg)::numeric/NULLIF(pos+neg+neu,0) FROM mv_qm_aspect_daily", BigDecimal.class))
                .isCloseTo(
                        new BigDecimal("0.6666666667"),
                        org.assertj.core.data.Offset.offset(new BigDecimal("0.000001")));
        jdbc.update(
                "UPDATE qm_review_aspect SET corrected_sentiment='NONE', corrected_by=?, corrected_at=CURRENT_TIMESTAMP WHERE id=?",
                actor,
                labels.get(0));
        jdbc.execute("REFRESH MATERIALIZED VIEW CONCURRENTLY mv_qm_aspect_daily");
        assertCounts(1, 0, 1);
    }

    @Test
    void requiredIndexesExistAndEmptyScoreIsUnknown() {
        assertThat(jdbc.queryForList("SELECT indexname FROM pg_indexes WHERE schemaname='public'", String.class))
                .contains(
                        "idx_qm_review_status_created",
                        "idx_qm_review_aspect_sentiment",
                        "idx_qm_ticket_department_status",
                        "uq_mv_qm_aspect_daily",
                        "idx_qm_review_worker_due");
        assertThat(jdbc.queryForObject(
                        "SELECT (SUM(pos)-SUM(neg))::numeric/NULLIF(SUM(pos+neg+neu),0) FROM mv_qm_aspect_daily",
                        BigDecimal.class))
                .isNull();
    }

    @Test
    void workerBatchLocksSkipOtherWorkersAndLeaseCanBeRecovered() throws Exception {
        review("Một");
        review("Hai");
        review("Ba");
        UUID future = review("Chưa đến hạn");
        jdbc.update("UPDATE qm_review SET next_attempt_at=CURRENT_TIMESTAMP + INTERVAL '1 day' WHERE id=?", future);
        UUID terminal = review("Hết lượt thử");
        jdbc.update("UPDATE qm_review SET status='FAILED', retry_count=5, next_attempt_at=NULL WHERE id=?", terminal);
        try (var first = connection();
                var second = connection()) {
            first.setAutoCommit(false);
            second.setAutoCommit(false);
            var a = lockBatch(first);
            var b = lockBatch(second);
            assertThat(a).hasSize(2);
            assertThat(b).hasSize(1).doesNotContainAnyElementsOf(a);
            try (var claim = first.prepareStatement(
                    "UPDATE qm_review SET claim_token=?, claimed_until=CURRENT_TIMESTAMP+INTERVAL '1 minute' WHERE id=?")) {
                for (UUID id : a) {
                    claim.setObject(1, UUID.randomUUID());
                    claim.setObject(2, id);
                    claim.executeUpdate();
                }
            }
            first.commit();
            second.commit();
            assertThat(lockBatch(first)).hasSize(1);
            first.commit();
            jdbc.update(
                    "UPDATE qm_review SET claimed_until=CURRENT_TIMESTAMP-INTERVAL '1 minute' WHERE claim_token IS NOT NULL");
            assertThat(lockBatch(first)).hasSize(2);
            first.rollback();
        }
        assertSqlState("23514", "UPDATE qm_review SET claim_token=? WHERE id=?", UUID.randomUUID(), future);
    }

    @Test
    void surveyStoresOnlyHashAndConsumptionIsSingleUseAndExpiryAware() {
        UUID booking = booking();
        String hash = "a".repeat(64);
        jdbc.update(
                "INSERT INTO qm_survey_token(token_hash, booking_id, expires_at) VALUES (?, ?, CURRENT_TIMESTAMP+INTERVAL '7 days')",
                hash,
                booking);
        assertSqlState(
                "23505",
                "INSERT INTO qm_survey_token(token_hash, booking_id, expires_at) VALUES (?, ?, CURRENT_TIMESTAMP+INTERVAL '7 days')",
                "b".repeat(64),
                booking);
        assertSqlState("23514", "UPDATE qm_survey_token SET token_hash='raw-public-token' WHERE token_hash=?", hash);
        assertSqlState("23514", "UPDATE qm_survey_token SET used_at=CURRENT_TIMESTAMP WHERE token_hash=?", hash);
        UUID review = review("Khách khảo sát");
        String consume =
                "UPDATE qm_survey_token SET used_at=CURRENT_TIMESTAMP, review_id=? WHERE token_hash=? AND used_at IS NULL AND expires_at>CURRENT_TIMESTAMP";
        assertThat(jdbc.update(consume, review, hash)).isOne();
        assertThat(jdbc.update(consume, review, hash)).isZero();
        String expired = "c".repeat(64);
        jdbc.update(
                "INSERT INTO qm_survey_token(token_hash, booking_id, created_at, expires_at) VALUES (?, ?, CURRENT_TIMESTAMP-INTERVAL '2 days', CURRENT_TIMESTAMP-INTERVAL '1 day')",
                expired,
                booking());
        assertThat(jdbc.update(consume, review, expired)).isZero();
    }

    private static List<UUID> lockBatch(Connection connection) throws SQLException {
        try (var statement = connection.createStatement();
                var rows = statement.executeQuery(
                        """
                SELECT id FROM qm_review
                WHERE status IN ('PENDING','FAILED') AND next_attempt_at<=CURRENT_TIMESTAMP
                  AND (claim_token IS NULL OR claimed_until<=CURRENT_TIMESTAMP)
                ORDER BY created_at, id LIMIT 2 FOR UPDATE SKIP LOCKED
                """)) {
            var ids = new ArrayList<UUID>();
            while (rows.next()) ids.add(rows.getObject(1, UUID.class));
            return ids;
        }
    }

    private void assertCounts(long pos, long neg, long neu) {
        assertThat(jdbc.queryForMap(
                        "SELECT day::text, pos, neg, neu FROM mv_qm_aspect_daily WHERE aspect_code=?", CLEANLINESS))
                .isEqualTo(Map.of("day", "2026-11-29", "pos", pos, "neg", neg, "neu", neu));
    }

    private UUID review(String text) {
        return jdbc.queryForObject(
                "INSERT INTO qm_review(source, text_clean) VALUES ('MANUAL', ?) RETURNING id", UUID.class, text);
    }

    private UUID aspect(UUID review, String code, String sentiment) {
        return jdbc.queryForObject(
                "INSERT INTO qm_review_aspect(review_id, aspect_code, sentiment, confidence, model_version) VALUES (?, ?, ?, .9, ?) RETURNING id",
                UUID.class,
                review,
                code,
                sentiment,
                MODEL);
    }

    private UUID ticket(UUID review, String aspect, UUID department) {
        return jdbc.queryForObject(
                "INSERT INTO qm_ticket(title, review_id, aspect_code, department_id, severity, sla_due_at) VALUES ('Kiểm tra chất lượng', ?, ?, ?, 'HIGH', CURRENT_TIMESTAMP+INTERVAL '24 hours') RETURNING id",
                UUID.class,
                review,
                aspect,
                department);
    }

    private UUID department(String code) {
        return jdbc.queryForObject("SELECT id FROM qm_department WHERE code=?", UUID.class, code);
    }

    private String departmentFor(String aspect) {
        return jdbc.queryForObject(
                "SELECT d.code FROM qm_aspect_catalog a JOIN qm_department d ON d.id=a.department_id WHERE a.code=?",
                String.class,
                aspect);
    }

    private UUID staff() {
        UUID actor = jdbc.queryForObject(
                "INSERT INTO users(full_name) VALUES ('Nhân sự kiểm thử') RETURNING id", UUID.class);
        jdbc.update("INSERT INTO user_roles(user_id, role_id) SELECT ?, id FROM roles WHERE code='MANAGER'", actor);
        return actor;
    }

    private UUID booking() {
        UUID type = jdbc.queryForObject("SELECT id FROM room_types ORDER BY id LIMIT 1", UUID.class);
        return jdbc.queryForObject(
                "INSERT INTO bookings(booking_code, room_type_id, check_in_date, check_out_date, status, total_amount, created_at) VALUES (?, ?, '2026-11-01', '2026-11-02', 'CHECKED_OUT', 1000000, CURRENT_TIMESTAMP) RETURNING id",
                UUID.class,
                "QM-" + UUID.randomUUID(),
                type);
    }

    private void assertSqlState(String state, String sql, Object... params) {
        assertThatThrownBy(() -> jdbc.update(sql, params))
                .isInstanceOf(DataAccessException.class)
                .satisfies(error -> assertThat(
                                ((SQLException) ((DataAccessException) error).getMostSpecificCause()).getSQLState())
                        .isEqualTo(state));
    }

    private static List<String> snapshots(JdbcTemplate template, List<String> tables) {
        return tables.stream()
                .map(table -> template.queryForObject(
                        "SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]')::text FROM " + table
                                + " t",
                        String.class))
                .toList();
    }

    private Connection connection() throws SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private static JdbcTemplate template(String url) {
        return new JdbcTemplate(new DriverManagerDataSource(url, POSTGRES.getUsername(), POSTGRES.getPassword()));
    }

    private static Flyway flyway(String url, String target) {
        var config = Flyway.configure().dataSource(url, POSTGRES.getUsername(), POSTGRES.getPassword());
        if (target != null) config.target(target);
        return config.load();
    }
}
