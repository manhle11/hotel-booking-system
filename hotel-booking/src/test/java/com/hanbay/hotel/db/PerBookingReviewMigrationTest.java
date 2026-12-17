package com.hanbay.hotel.db;

import static org.assertj.core.api.Assertions.*;

import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;

@Testcontainers(disabledWithoutDocker = true)
class PerBookingReviewMigrationTest {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("pgvector/pgvector:pg17");

    @Test
    void upgradePreservesReviewsAndAnalysisWithoutAssigningSharedFeedbackToOneRoom() {
        flyway("202612111800").migrate();
        var jdbc = new JdbcTemplate(
                new DriverManagerDataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword()));
        UUID room = jdbc.queryForObject("SELECT id FROM rooms ORDER BY room_number LIMIT 1", UUID.class);
        UUID type = jdbc.queryForObject("SELECT room_type_id FROM rooms WHERE id=?", UUID.class, room);
        UUID order = jdbc.queryForObject(
                """
                INSERT INTO booking_orders(id,created_at,updated_at,order_code,contact_name,contact_email,check_in_date,check_out_date,
                    status,access_token_hash,idempotency_key,request_hash,expires_at)
                VALUES (gen_random_uuid(),now(),now(),'ORD-MIGRATION','Khách','migration@example.test',current_date-2,current_date,
                    'CONFIRMED','migration-token','migration-key','migration-request',now()) RETURNING id
                """,
                UUID.class);
        UUID first = booking(jdbc, type, room, order, 1);
        UUID second = booking(jdbc, type, room, order, 2);
        UUID single = booking(jdbc, type, room, null, 3);
        UUID sharedReview = review(jdbc, first, type, order);
        UUID singleReview = review(jdbc, single, type, null);
        for (UUID id : new UUID[] {sharedReview, singleReview}) {
            jdbc.update(
                    """
                    INSERT INTO qm_review(source,external_id,booking_id,room_id,room_no,rating,text_clean,status,analyzed_at)
                    SELECT 'PMS_REVIEW',r.id::text,r.booking_id,room.id,room.room_number,r.rating,r.comment,'ANALYZED',now()
                    FROM room_type_reviews r CROSS JOIN rooms room WHERE r.id=? AND room.id=?
                    """,
                    id,
                    room);
        }
        UUID imported = jdbc.queryForObject(
                "SELECT id FROM qm_review WHERE external_id=?", UUID.class, sharedReview.toString());
        jdbc.update(
                """
                INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                SELECT ?,code,'NEGATIVE',0.95,'migration-test' FROM qm_aspect_catalog ORDER BY model_index LIMIT 1
                """,
                imported);

        flyway(null).migrate();

        assertThat(jdbc.queryForObject("SELECT count(*) FROM room_type_reviews", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject(
                        "SELECT legacy_room_type_review FROM room_type_reviews WHERE id=?",
                        Boolean.class,
                        sharedReview))
                .isTrue();
        assertThat(jdbc.queryForObject(
                        "SELECT legacy_room_type_review FROM room_type_reviews WHERE id=?",
                        Boolean.class,
                        singleReview))
                .isFalse();
        assertThat(jdbc.queryForObject("SELECT room_id FROM qm_review WHERE id=?", UUID.class, imported))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT room_no FROM qm_review WHERE id=?", String.class, imported))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT booking_id FROM qm_review WHERE id=?", UUID.class, imported))
                .isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT status FROM qm_review WHERE id=?", String.class, imported))
                .isEqualTo("ANALYZED");
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_review_aspect WHERE review_id=?", Integer.class, imported))
                .isOne();
        assertThat(jdbc.queryForObject(
                        "SELECT room_id FROM qm_review WHERE external_id=?", UUID.class, singleReview.toString()))
                .isEqualTo(room);
        UUID newReview = review(jdbc, second, type, order);
        assertThat(jdbc.queryForObject(
                        "SELECT legacy_room_type_review FROM room_type_reviews WHERE id=?", Boolean.class, newReview))
                .isFalse();
        assertThatThrownBy(() -> review(jdbc, second, type, order))
                .isInstanceOf(org.springframework.dao.DuplicateKeyException.class);
        assertThat(flyway(null).migrate().migrationsExecuted).isZero();
    }

    private UUID booking(JdbcTemplate jdbc, UUID type, UUID room, UUID order, int number) {
        return jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,room_type_id,assigned_room_id,order_id,order_room_number,
                    check_in_date,check_out_date,checked_out_at,status,total_amount,created_at)
                VALUES (?,?,?,?,?,current_date-2,current_date,now(),'CHECKED_OUT',0,now()) RETURNING id
                """,
                UUID.class,
                "MIGRATION-" + number,
                type,
                room,
                order,
                number);
    }

    private UUID review(JdbcTemplate jdbc, UUID booking, UUID type, UUID order) {
        UUID id = UUID.randomUUID();
        jdbc.update(
                "INSERT INTO room_type_reviews(id,booking_id,room_type_id,order_id,reviewer_name,rating,comment) "
                        + "VALUES (?,?,?,?,'Khách',1,'Điều hòa yếu')",
                id,
                booking,
                type,
                order);
        return id;
    }

    private Flyway flyway(String target) {
        var config =
                Flyway.configure().dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        if (target != null) config.target(target);
        return config.load();
    }
}
