package com.hanbay.hotel.quality;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.List;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers(disabledWithoutDocker = true)
class QualityRoomCatalogResetIntegrationTest {
    @Container
    static final PostgreSQLContainer POSTGRES =
            new PostgreSQLContainer("pgvector/pgvector:pg17").withDatabaseName("hotelbooking_db");

    private static JdbcTemplate jdbc;
    private static String script;

    @BeforeAll
    static void prepare() throws Exception {
        Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .load()
                .migrate();
        jdbc = new JdbcTemplate(
                new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
        script = Files.readString(Path.of("../scripts/reset-room-catalog.sql"));
    }

    @BeforeEach
    void emptyQuality() throws Exception {
        jdbc.execute(
                "TRUNCATE qm_ticket_review, qm_survey_invitation, qm_notification_outbox, qm_survey_token, qm_ticket_event, qm_ticket, qm_review_aspect, qm_review");
        jdbc.execute("REFRESH MATERIALIZED VIEW mv_qm_aspect_daily");
        execute(script);
    }

    @Test
    void emptyQualityAllowsResetAndPreservesCatalogRulesMembershipAndIdentity() throws Exception {
        UUID user = jdbc.queryForObject("INSERT INTO users(full_name) VALUES ('Kiểm thử') RETURNING id", UUID.class);
        jdbc.update("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code='MANAGER'", user);
        jdbc.update("INSERT INTO qm_membership(user_id,role) VALUES (?,'QM_ADMIN')", user);
        List<String> tables = List.of(
                "qm_department",
                "qm_aspect_catalog",
                "qm_alert_rule",
                "qm_membership",
                "users",
                "roles",
                "user_roles",
                "flyway_schema_history");
        var before = snapshot(tables);
        execute(script);
        execute(script);
        assertThat(snapshot(tables)).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM rooms", Integer.class))
                .isEqualTo(35);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM mv_qm_aspect_daily", Integer.class))
                .isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"review", "ticket", "survey", "invitation"})
    void existingQualityBlocksResetAndPreservesAllBusinessData(String fixture) {
        UUID roomType = jdbc.queryForObject("SELECT id FROM room_types ORDER BY id LIMIT 1", UUID.class);
        UUID booking = jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,room_type_id,check_in_date,check_out_date,total_amount,status,created_at)
                VALUES (?,?,'2026-11-01','2026-11-02',1000000,'CHECKED_OUT',CURRENT_TIMESTAMP) RETURNING id
                """,
                UUID.class,
                "RESET-QM-" + UUID.randomUUID(),
                roomType);
        switch (fixture) {
            case "review" -> {
                UUID review = jdbc.queryForObject(
                        """
                        INSERT INTO qm_review(source,booking_id,text_clean,status,analyzed_at)
                        VALUES ('MANUAL',?,'Phòng sạch','ANALYZED',CURRENT_TIMESTAMP) RETURNING id
                        """,
                        UUID.class,
                        booking);
                jdbc.update(
                        """
                        INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                        VALUES (?,'ROOMS#CLEANLINESS','POSITIVE',.9,'test')
                        """,
                        review);
                jdbc.execute("REFRESH MATERIALIZED VIEW mv_qm_aspect_daily");
            }
            case "ticket" -> jdbc.update(
                    """
                    INSERT INTO qm_ticket(title,department_id,severity,sla_due_at)
                    SELECT 'Sự cố độc lập',id,'HIGH',CURRENT_TIMESTAMP+INTERVAL '1 day'
                    FROM qm_department WHERE code='HOUSEKEEPING'
                    """);
            case "survey" -> jdbc.update(
                    """
                    INSERT INTO qm_survey_token(token_hash,booking_id,expires_at)
                    VALUES (?, ?, CURRENT_TIMESTAMP+INTERVAL '7 days')
                    """,
                    "a".repeat(64),
                    booking);
            case "invitation" -> jdbc.update("INSERT INTO qm_survey_invitation(booking_id) VALUES (?)", booking);
            default -> throw new IllegalArgumentException(fixture);
        }
        List<String> tables = List.of(
                "rooms",
                "room_types",
                "bookings",
                "qm_review",
                "qm_review_aspect",
                "qm_ticket",
                "qm_ticket_event",
                "qm_survey_token",
                "qm_survey_invitation",
                "mv_qm_aspect_daily");
        var before = snapshot(tables);
        assertThatThrownBy(() -> execute(script))
                .isInstanceOf(SQLException.class)
                .hasMessageContaining("quality reviews, tickets or surveys exist");
        assertThat(snapshot(tables)).isEqualTo(before);
    }

    @Test
    void resetStillWorksOnThePreQualitySchema() throws Exception {
        // Separate database with the old schema; the script intentionally checks its database name.
        jdbc.execute("CREATE DATABASE quality_reset_legacy");
        String url = POSTGRES.getJdbcUrl().replace("/hotelbooking_db", "/quality_reset_legacy");
        Flyway.configure()
                .dataSource(url, POSTGRES.getUsername(), POSTGRES.getPassword())
                .target("202611241000")
                .load()
                .migrate();
        try (var connection = DriverManager.getConnection(url, POSTGRES.getUsername(), POSTGRES.getPassword());
                var statement = connection.createStatement()) {
            // Only adapt the database-name guard for this isolated test database.
            statement.execute(script.replace(
                    "current_database() <> 'hotelbooking_db'", "current_database() <> 'quality_reset_legacy'"));
            try (var rows = statement.executeQuery("SELECT count(*) FROM rooms")) {
                assertThat(rows.next()).isTrue();
                assertThat(rows.getInt(1)).isEqualTo(35);
            }
        }
    }

    private List<String> snapshot(List<String> tables) {
        return tables.stream()
                .map(table -> jdbc.queryForObject(
                        "SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]')::text FROM " + table
                                + " t",
                        String.class))
                .toList();
    }

    private void execute(String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(
                        POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
                var statement = connection.createStatement()) {
            statement.execute(sql);
        }
    }
}
