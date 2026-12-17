package com.hanbay.hotel.quality;

import static com.github.tomakehurst.wiremock.client.WireMock.containing;
import static com.github.tomakehurst.wiremock.client.WireMock.matchingJsonPath;
import static com.github.tomakehurst.wiremock.client.WireMock.notMatching;
import static com.github.tomakehurst.wiremock.client.WireMock.okJson;
import static com.github.tomakehurst.wiremock.client.WireMock.postRequestedFor;
import static com.github.tomakehurst.wiremock.client.WireMock.serviceUnavailable;
import static com.github.tomakehurst.wiremock.client.WireMock.urlEqualTo;
import static com.hanbay.hotel.quality.domain.QualityModels.RuleType.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.groups.Tuple.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.hanbay.hotel.quality.domain.QualityModels.RoomCategoryScore;
import com.hanbay.hotel.quality.monitoring.QualityMetrics;
import com.hanbay.hotel.quality.notify.NotificationService;
import com.hanbay.hotel.quality.rules.PeriodicQualityRules;
import com.hanbay.hotel.quality.service.QualityAggregation;
import com.hanbay.hotel.quality.service.QualityPmsReviewSync;
import com.hanbay.hotel.quality.service.QualitySurveyInvitationService;
import com.hanbay.hotel.quality.worker.AnalysisTransactions;
import com.hanbay.hotel.quality.worker.AnalysisWorker;
import com.hanbay.hotel.review.dto.CreateReviewRequest;
import io.micrometer.core.instrument.MeterRegistry;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.text.PDFTextStripper;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mail.MailSendException;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers(disabledWithoutDocker = true)
@AutoConfigureMockMvc
@SpringBootTest(
        properties = {
            "booking.expiration.cron=-",
            "quality.enabled=true",
            "quality.worker.cron=-",
            "quality.aggregation.cron=-",
            "quality.rules.frequency-cron=-",
            "quality.rules.score-drop-cron=-",
            "quality.metrics.cron=-",
            "management.endpoints.web.exposure.include=health,info,metrics",
            // The JavaMailSender mock replaces the concrete sender required by this contributor.
            "management.health.mail.enabled=false",
            "quality.notifications.enabled=true",
            "quality.notifications.cron=-",
            "quality.webhook.secret=test-webhook-secret",
            "quality.surveys.enabled=true",
            "quality.surveys.cron=-",
            "quality.surveys.signing-key=survey-test-key-for-integration-fixtures",
            "debug=false",
            "logging.level.root=WARN",
            "logging.level.org.springframework=WARN"
        })
class QualityBackendIntegrationTest {
    private static final String API = "/api/v1/quality";
    private static final String ANALYZE = "/v1/analyze";
    private static final String MODEL = "visobert-absa-hotel@91153b139fdd48e90a097c8b083d9e64a6a25a3d";
    private static final String CLEAN = "ROOMS#CLEANLINESS";
    private static final String SERVICE = "SERVICE#GENERAL";
    private static final String FREQUENCY_ID = "91000000-0000-4000-8000-000000000004";
    private static final String DROP_ID = "91000000-0000-4000-8000-000000000005";

    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("pgvector/pgvector:pg17");

    private static final WireMockServer ABSA = new WireMockServer(0);

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        if (!ABSA.isRunning()) ABSA.start();
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
        registry.add("absa.base-url", ABSA::baseUrl);
    }

    @AfterAll
    static void stopWireMock() {
        if (ABSA.isRunning()) ABSA.stop();
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    AnalysisWorker worker;

    @Autowired
    QualityPmsReviewSync pmsReviews;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Autowired
    AnalysisTransactions transactions;

    @Autowired
    PeriodicQualityRules periodic;

    @Autowired
    QualityAggregation aggregation;

    @Autowired
    QualityMetrics metrics;

    @Autowired
    MeterRegistry meters;

    @Autowired
    NotificationService notifications;

    @Autowired
    QualitySurveyInvitationService invitations;

    @MockitoBean
    JavaMailSender mail;

    private UUID manager;
    private UUID admin;
    private UUID head;
    private UUID staff;
    private UUID unrelated;
    private UUID housekeeping;
    private UUID frontOffice;

    @BeforeEach
    void setup() {
        ABSA.resetAll();
        jdbc.update("DELETE FROM room_type_reviews");
        jdbc.execute(
                "TRUNCATE qm_ticket_review, qm_survey_invitation,qm_notification_outbox,qm_ticket_event,qm_ticket,qm_survey_token,qm_review_aspect,qm_review,qm_membership");
        jdbc.update("UPDATE qm_notification_preferences SET email_enabled=true");
        jdbc.update("UPDATE qm_alert_rule SET enabled=false,params='{}' WHERE code IN ('FREQUENCY','SCORE_DROP')");
        jdbc.update("DELETE FROM qm_alert_rule WHERE code='TEST_FREQ'");
        aggregation.refresh();
        housekeeping = department("HOUSEKEEPING");
        frontOffice = department("FRONT_DESK");
        manager = account("MANAGER", "QM_MANAGER", null);
        admin = account("MANAGER", "QM_ADMIN", null);
        head = account("HOUSEKEEPER", "QM_DEPT_HEAD", housekeeping);
        staff = account("HOUSEKEEPER", "QM_STAFF", housekeeping);
        unrelated = account("RECEPTIONIST", "QM_DEPT_HEAD", frontOffice);
    }

    @Test
    void pmsUuidIsNotMaskedAsAPhoneButUnstructuredExternalIdsRemainMasked() throws Exception {
        UUID review = createReview(5, "Phòng sạch. guest@example.test, 0901234567");
        String external = "21386edf-fa90-41fa-b230-36426dd96cf5";
        jdbc.update("UPDATE qm_review SET source='PMS_REVIEW',external_id=? WHERE id=?", external, review);
        mvc.perform(get(API + "/reviews/" + review).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.externalId").value(external))
                .andExpect(jsonPath("$.data.review.text").value("Phòng sạch. [EMAIL], [SỐ ĐIỆN THOẠI]"));
        jdbc.update("UPDATE qm_review SET external_id='guest@example.test 0901234567' WHERE id=?", review);
        mvc.perform(get(API + "/reviews/" + review).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.externalId").value("[EMAIL] [SỐ ĐIỆN THOẠI]"));
    }

    @Test
    void roomReviewFilterKeepsOtherRoomsAndDatesOutOfThePaginatedInbox() throws Exception {
        var rooms = jdbc.queryForList("SELECT room_number FROM rooms ORDER BY room_number LIMIT 2", String.class);
        String first = rooms.get(0), second = rooms.get(1);
        UUID room = jdbc.queryForObject("SELECT id FROM rooms WHERE room_number=?", UUID.class, first);
        createRoomReview(first, "Bình luận phòng đầu tiên");
        createRoomReview(first, "Bình luận thứ hai của cùng phòng");
        UUID historical = createRoomReview(first, "Bình luận ngoài kỳ");
        jdbc.update("UPDATE qm_review SET created_at=now()-interval '60 days' WHERE id=?", historical);
        createRoomReview(second, "Bình luận phòng khác");
        createReview(5, "Bình luận không gắn phòng");
        var today = LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh"));
        for (int page = 0; page < 2; page++) {
            mvc.perform(get(API + "/reviews")
                            .with(manager())
                            .param("roomId", room.toString())
                            .param("from", today.minusDays(29).toString())
                            .param("to", today.toString())
                            .param("includeSummary", "true")
                            .param("page", Integer.toString(page))
                            .param("size", "1"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalElements").value(2))
                    .andExpect(jsonPath("$.data.totalPages").value(2))
                    .andExpect(jsonPath("$.data.content.length()").value(1))
                    .andExpect(jsonPath("$.data.content[0].review.roomNo").value(first));
        }
        mvc.perform(get(API + "/reviews")
                        .with(manager())
                        .param("roomId", UUID.randomUUID().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(0));
        mvc.perform(get(API + "/reviews").with(manager()).param("roomId", "not-a-uuid"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void roomReviewFilterDoesNotBypassDepartmentOrStaffRestrictions() throws Exception {
        String roomNo = jdbc.queryForObject("SELECT room_number FROM rooms ORDER BY room_number LIMIT 1", String.class);
        UUID room = jdbc.queryForObject("SELECT id FROM rooms WHERE room_number=?", UUID.class, roomNo);
        UUID visible = createRoomReview(roomNo, "Phòng còn bụi");
        UUID hidden = createRoomReview(roomNo, "Nhân viên không hỗ trợ");
        for (UUID review : List.of(visible, hidden)) {
            jdbc.update(
                    "UPDATE qm_review SET status='ANALYZED',analyzed_at=now(),next_attempt_at=NULL WHERE id=?", review);
            jdbc.update(
                    "INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version) VALUES (?,?,'NEGATIVE',0.9,?)",
                    review,
                    review.equals(visible) ? CLEAN : SERVICE,
                    MODEL);
        }
        mvc.perform(get(API + "/reviews")
                        .with(user(head.toString()).roles("HOUSEKEEPER"))
                        .param("roomId", room.toString())
                        .param("includeSummary", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1))
                .andExpect(jsonPath("$.data.content[0].review.id").value(visible.toString()))
                .andExpect(jsonPath("$.data.content[0].aspects[0].code").value(CLEAN));
        mvc.perform(get(API + "/reviews")
                        .with(user(staff.toString()).roles("HOUSEKEEPER"))
                        .param("roomId", room.toString()))
                .andExpect(status().isForbidden());
    }

    @Test
    @Transactional
    void roomCategoryScoresGroupRoomTypesAndRespectReviewDateAndDepartment() throws Exception {
        String firstRoom = "QM-CATEGORY-101";
        String secondRoom = "QM-CATEGORY-102";
        createCategoryRoom("SUPERIOR", firstRoom);
        createCategoryRoom("SUPERIOR", secondRoom);
        UUID standardRoom = createCategoryRoom("STANDARD", "QM-CATEGORY-103");
        UUID first = createRoomReview(firstRoom, "Phòng còn bụi nhưng nhân viên hỗ trợ tốt");
        UUID second = createRoomReview(secondRoom, "Phòng bẩn và nhân viên cần hỗ trợ nhanh hơn");
        createRoomReview(firstRoom, "Đánh giá ngoài kỳ");
        UUID bookingOnly = createReview(5, "Đánh giá có thông tin đặt phòng");
        jdbc.update(
                "UPDATE qm_review SET booking_id=? WHERE id=?",
                pmsStay(standardRoom).booking(),
                bookingOnly);
        jdbc.update(
                "UPDATE qm_review SET created_at=TIMESTAMPTZ '2026-01-01 17:00:00+00' WHERE id IN (?,?,?)",
                first,
                second,
                bookingOnly);
        jdbc.update(
                "UPDATE qm_review SET status='ANALYZED',analyzed_at=now(),next_attempt_at=NULL WHERE id IN (?,?)",
                first,
                second);
        jdbc.update(
                """
                INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                VALUES (?,?,'NEGATIVE',0.9,?), (?,?,'POSITIVE',0.9,?),
                       (?,?,'POSITIVE',0.9,?), (?,?,'NEGATIVE',0.9,?)
                """,
                first,
                CLEAN,
                MODEL,
                first,
                SERVICE,
                MODEL,
                second,
                CLEAN,
                MODEL,
                second,
                SERVICE,
                MODEL);
        jdbc.update(
                """
                UPDATE qm_review_aspect SET corrected_sentiment='NEGATIVE',corrected_by=?,corrected_at=now()
                WHERE review_id=? AND aspect_code=?
                """,
                manager,
                second,
                CLEAN);

        String endpoint = API + "/room-categories/scores";
        var allCategories = mvc.perform(get(endpoint)
                        .with(manager())
                        .param("from", "2026-01-02")
                        .param("to", "2026-01-02"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        assertThat(json.treeToValue(json.readTree(allCategories).path("data"), RoomCategoryScore[].class))
                .extracting(
                        RoomCategoryScore::name,
                        RoomCategoryScore::reviews,
                        RoomCategoryScore::positivePercent,
                        RoomCategoryScore::topIssue)
                .contains(
                        tuple("Superior", 2L, 25.0, "Vệ sinh – Phòng"),
                        tuple("Standard", 1L, null, null),
                        tuple("Deluxe", 0L, null, null));
        var departmentCategories = mvc.perform(get(endpoint)
                        .with(user(unrelated.toString()).roles("RECEPTIONIST"))
                        .param("from", "2026-01-02")
                        .param("to", "2026-01-02"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        assertThat(json.treeToValue(json.readTree(departmentCategories).path("data"), RoomCategoryScore[].class))
                .extracting(
                        RoomCategoryScore::name,
                        RoomCategoryScore::reviews,
                        RoomCategoryScore::positivePercent,
                        RoomCategoryScore::topIssue)
                .contains(tuple("Superior", 2L, 50.0, "Chung – Dịch vụ"), tuple("Standard", 0L, null, null));
        mvc.perform(get(endpoint).with(user(staff.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isForbidden());
    }

    @Test
    void customerReviewIsImportedAndAnalyzedWithoutManualEntry() throws Exception {
        var stay = pmsStay();
        UUID source = submitPmsReview(stay, 5, "Phòng rất bẩn");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review", Integer.class))
                .isZero();
        ABSA.verify(0, postRequestedFor(urlEqualTo(ANALYZE)));

        stub(aspects(CLEAN));
        worker.runOnce();

        UUID review = importedReview(source);
        mvc.perform(get(API + "/reviews/" + review).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.source").value("PMS_REVIEW"))
                .andExpect(jsonPath("$.data.review.externalId").value(source.toString()))
                .andExpect(
                        jsonPath("$.data.review.bookingId").value(stay.booking().toString()))
                .andExpect(jsonPath("$.data.review.roomId").value(stay.room().toString()))
                .andExpect(jsonPath("$.data.review.rating").value(5))
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"))
                .andExpect(jsonPath("$.data.aspects[0].code").value(CLEAN))
                .andExpect(jsonPath("$.data.tickets.length()").value(1));
        mvc.perform(get(API + "/dashboard").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.current.reviews").value(1));
        worker.runOnce();
        ABSA.verify(1, postRequestedFor(urlEqualTo(ANALYZE)));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket WHERE review_id=?", Integer.class, review))
                .isOne();
    }

    @Test
    void reviewsForTwoRoomsOfSameTypeInOneOrderAreAttributedToTheirOwnRooms() throws Exception {
        UUID firstRoom = jdbc.queryForObject("SELECT id FROM rooms ORDER BY room_number LIMIT 1", UUID.class);
        UUID secondRoom = jdbc.queryForObject(
                "INSERT INTO rooms(room_type_id,room_number,floor,created_at) "
                        + "SELECT room_type_id,?,floor,now() FROM rooms WHERE id=? RETURNING id",
                UUID.class,
                "QM-" + UUID.randomUUID().toString().substring(0, 12),
                firstRoom);
        PmsStay first = pmsStay(firstRoom);
        PmsStay second = pmsStay(secondRoom);
        UUID order = jdbc.queryForObject(
                "INSERT INTO booking_orders(id,created_at,updated_at,order_code,booked_by,contact_name,contact_email,check_in_date,check_out_date,"
                        + "status,access_token_hash,idempotency_key,request_hash,expires_at) "
                        + "VALUES (gen_random_uuid(),now(),now(),?,?,'Mary Anne','group@example.test',current_date-3,current_date,'CONFIRMED',?,?,?,now()) RETURNING id",
                UUID.class,
                "ORD-QM-" + UUID.randomUUID(),
                first.guest(),
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString(),
                UUID.randomUUID().toString());
        jdbc.update("UPDATE bookings SET order_id=?,order_room_number=1 WHERE id=?", order, first.booking());
        jdbc.update("UPDATE bookings SET order_id=?,order_room_number=2 WHERE id=?", order, second.booking());
        UUID firstSource = submitPmsReview(first, 1, "Phòng thứ nhất bẩn");
        UUID secondSource =
                submitPmsReview(new PmsStay(first.guest(), second.booking(), secondRoom), 5, "Phòng thứ hai sạch");
        assertThat(pmsReviews.syncBatch()).isEqualTo(2);
        assertThat(jdbc.queryForObject(
                        "SELECT room_id FROM qm_review WHERE id=?", UUID.class, importedReview(firstSource)))
                .isEqualTo(firstRoom);
        assertThat(jdbc.queryForObject(
                        "SELECT room_id FROM qm_review WHERE id=?", UUID.class, importedReview(secondSource)))
                .isEqualTo(secondRoom);
        stub(aspects(CLEAN) + "," + aspects(CLEAN).replace("NEGATIVE", "POSITIVE"));
        worker.runOnce();
        worker.runOnce();
        mvc.perform(get(API + "/rooms/scores").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.roomId=='" + firstRoom + "')].complaints30Days")
                        .value(org.hamcrest.Matchers.contains(1)))
                .andExpect(jsonPath("$.data[?(@.roomId=='" + secondRoom + "')].complaints30Days")
                        .value(org.hamcrest.Matchers.contains(0)));
        assertThat(pmsReviews.syncBatch()).isZero();
    }

    @Test
    void historicalSharedReviewKeepsItsBookingButDoesNotAffectPhysicalRoomScores() throws Exception {
        PmsStay stay = pmsStay();
        UUID source = submitPmsReview(stay, 1, "Phòng bẩn");
        jdbc.update("UPDATE room_type_reviews SET legacy_room_type_review=true WHERE id=?", source);
        assertThat(pmsReviews.syncBatch()).isOne();
        UUID review = importedReview(source);
        assertThat(jdbc.queryForObject("SELECT booking_id FROM qm_review WHERE id=?", UUID.class, review))
                .isEqualTo(stay.booking());
        assertThat(jdbc.queryForObject("SELECT room_id FROM qm_review WHERE id=?", UUID.class, review))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT room_no FROM qm_review WHERE id=?", String.class, review))
                .isNull();
        stub(aspects(CLEAN));
        worker.runOnce();
        mvc.perform(get(API + "/rooms/scores").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.roomId=='" + stay.room() + "')].complaints30Days")
                        .value(org.hamcrest.Matchers.contains(0)));
    }

    @Test
    void pmsBackfillPreservesHistoryAndCorrectionsAndMasksGuestData() throws Exception {
        UUID source = submitPmsReview(pmsStay(), 5, "mary anne. Phòng bẩn. an@example.test, 0901234567");
        jdbc.update("UPDATE room_type_reviews SET created_at=now()-interval '45 days' WHERE id=?", source);
        assertThat(pmsReviews.syncBatch()).isOne();
        UUID review = importedReview(source);
        assertThat(jdbc.queryForObject(
                        """
                SELECT q.created_at=r.created_at AND q.stay_date=(b.checked_out_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                    AND q.room_no=room.room_number
                FROM qm_review q JOIN room_type_reviews r ON q.external_id=r.id::text
                JOIN bookings b ON b.id=r.booking_id JOIN rooms room ON room.id=b.assigned_room_id
                WHERE q.id=?
                """,
                        Boolean.class,
                        review))
                .isTrue();
        assertThat(jdbc.queryForObject("SELECT text_clean FROM qm_review WHERE id=?", String.class, review))
                .contains("[TÊN KHÁCH]", "[EMAIL]", "[SỐ ĐIỆN THOẠI]", "Phòng bẩn")
                .doesNotContain("mary anne", "example.test", "0901234567");
        assertThat(jdbc.queryForObject("SELECT text_raw FROM qm_review WHERE id=?", String.class, review))
                .isNull();
        assertThat(jdbc.queryForObject("SELECT comment FROM room_type_reviews WHERE id=?", String.class, source))
                .contains("mary anne", "an@example.test");

        stub(aspects(CLEAN));
        worker.runOnce();
        UUID aspect = jdbc.queryForObject("SELECT id FROM qm_review_aspect WHERE review_id=?", UUID.class, review);
        mvc.perform(json(patch(API + "/review-aspects/" + aspect).with(manager()), Map.of("sentiment", "NEUTRAL")))
                .andExpect(status().isOk());
        assertThat(pmsReviews.syncBatch()).isZero();
        worker.runOnce();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                .isOne();
        assertThat(jdbc.queryForObject(
                        "SELECT corrected_sentiment FROM qm_review_aspect WHERE id=?", String.class, aspect))
                .isEqualTo("NEUTRAL");
        ABSA.verify(
                1,
                postRequestedFor(urlEqualTo(ANALYZE))
                        .withRequestBody(notMatching("(?s).*(?:mary anne|example\\.test|0901234567).*")));
    }

    @Test
    void pmsSyncSkipsDeletedReviewsAndHandlesRatingWithoutComment() throws Exception {
        UUID deleted = submitPmsReview(pmsStay(), 1, "Đánh giá đã xóa");
        jdbc.update("UPDATE room_type_reviews SET deleted_at=now(),deleted_by=? WHERE id=?", manager, deleted);
        UUID ratingOnly = submitPmsReview(pmsStay(), 2, null);
        worker.runOnce();
        UUID review = importedReview(ratingOnly);
        mvc.perform(get(API + "/reviews/" + review).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"))
                .andExpect(jsonPath("$.data.aspects.length()").value(0))
                .andExpect(jsonPath("$.data.tickets.length()").value(1));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                .isOne();
        ABSA.verify(0, postRequestedFor(urlEqualTo(ANALYZE)));
    }

    @Test
    void pmsHistoryIsImportedInBoundedBatches() throws Exception {
        for (int i = 0; i < 33; i++) submitPmsReview(pmsStay(), 5, null);
        assertThat(pmsReviews.syncBatch()).isEqualTo(32);
        assertThat(pmsReviews.syncBatch()).isOne();
        assertThat(pmsReviews.syncBatch()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                .isEqualTo(33);
    }

    @Test
    void concurrentPmsSyncDoesNotDuplicateSourceReviews() throws Exception {
        for (int i = 0; i < 8; i++) submitPmsReview(pmsStay(), 5, null);
        var start = new CountDownLatch(1);
        var executor = Executors.newFixedThreadPool(2);
        try {
            var tasks = List.of(
                    executor.submit(() -> {
                        start.await();
                        return pmsReviews.syncBatch();
                    }),
                    executor.submit(() -> {
                        start.await();
                        return pmsReviews.syncBatch();
                    }));
            start.countDown();
            for (var task : tasks) task.get(20, TimeUnit.SECONDS);
            assertThat(pmsReviews.syncBatch()).isZero();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                    .isEqualTo(8);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void rolledBackGuestReviewIsNotImported() {
        new TransactionTemplate(transactionManager).executeWithoutResult(transaction -> {
            var stay = pmsStay();
            jdbc.update(
                    """
                INSERT INTO room_type_reviews(id,booking_id,room_type_id,reviewer_name,rating,comment)
                SELECT gen_random_uuid(),id,room_type_id,'Mary Anne',2,'Không được lưu' FROM bookings WHERE id=?
                """,
                    stay.booking());
            transaction.setRollbackOnly();
        });
        assertThat(pmsReviews.syncBatch()).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                .isZero();
    }

    @Test
    void pmsSyncFailureDoesNotBlockQualityAnalysisAndRetriesNextRun() throws Exception {
        UUID source = submitPmsReview(pmsStay(), 5, "Phòng rất bẩn");
        jdbc.update("UPDATE room_type_reviews SET created_at=now()+interval '2 days' WHERE id=?", source);
        UUID manual = createReview(5, "Phòng bẩn");
        stub(aspects(CLEAN));
        worker.runOnce();
        mvc.perform(get(API + "/reviews/" + manual).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='PMS_REVIEW'", Integer.class))
                .isZero();

        jdbc.update("UPDATE room_type_reviews SET created_at=now() WHERE id=?", source);
        worker.runOnce();
        mvc.perform(get(API + "/reviews/" + importedReview(source)).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"));
    }

    @Test
    void managerWithoutMembershipCanUseQualityAndAnalyzeReviews() throws Exception {
        jdbc.update("DELETE FROM qm_membership WHERE user_id=?", manager);

        mvc.perform(get(API + "/me").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("QM_MANAGER"))
                .andExpect(jsonPath("$.data.userId").value(manager.toString()))
                .andExpect(jsonPath("$.data.departmentId").isEmpty());
        mvc.perform(get(API + "/dashboard").with(manager())).andExpect(status().isOk());
        mvc.perform(get(API + "/reviews").with(manager())).andExpect(status().isOk());
        mvc.perform(get(API + "/tickets").with(manager())).andExpect(status().isOk());
        mvc.perform(get(API + "/settings/aspects").with(manager())).andExpect(status().isForbidden());

        stub(aspects(CLEAN));
        UUID review = createReview(5, "Phòng rất bẩn");
        worker.runOnce();
        mvc.perform(get(API + "/reviews/" + review).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"))
                .andExpect(jsonPath("$.data.aspects[0].code").value(CLEAN))
                .andExpect(jsonPath("$.data.tickets.length()").value(1));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_membership WHERE user_id=?", Integer.class, manager))
                .isZero();
    }

    @Test
    void managerDefaultDoesNotOverrideExplicitMembershipRestrictions() throws Exception {
        jdbc.update("UPDATE qm_membership SET active=false WHERE user_id=?", manager);
        mvc.perform(get(API + "/me").with(manager())).andExpect(status().isForbidden());

        jdbc.update(
                "UPDATE qm_membership SET active=true,role='QM_DEPT_HEAD',department_id=? WHERE user_id=?",
                housekeeping,
                manager);
        mvc.perform(get(API + "/me").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.role").value("QM_DEPT_HEAD"))
                .andExpect(jsonPath("$.data.departmentId").value(housekeeping.toString()));
        mvc.perform(get(API + "/reviews").with(manager()).param("department", frontOffice.toString()))
                .andExpect(status().isForbidden());
        jdbc.update("UPDATE qm_department SET active=false WHERE id=?", housekeeping);
        try {
            mvc.perform(get(API + "/me").with(manager())).andExpect(status().isForbidden());
        } finally {
            jdbc.update("UPDATE qm_department SET active=true WHERE id=?", housekeeping);
        }
    }

    @Test
    void defaultManagerAccessRequiresAnActiveCurrentPmsManagerRole() throws Exception {
        jdbc.update("DELETE FROM qm_membership WHERE user_id=?", manager);
        jdbc.update("UPDATE users SET status='INACTIVE' WHERE id=?", manager);
        mvc.perform(get(API + "/me").with(manager())).andExpect(status().isForbidden());
        jdbc.update("UPDATE users SET status='ACTIVE' WHERE id=?", manager);
        jdbc.update("DELETE FROM user_roles WHERE user_id=?", manager);
        // A stale MANAGER authority must not grant access after the database role changes.
        mvc.perform(get(API + "/me").with(manager())).andExpect(status().isForbidden());
    }

    @Test
    void otherPmsRolesWithoutMembershipDoNotReceiveDefaultQualityAccess() throws Exception {
        for (String role : new String[] {"RECEPTIONIST", "HOUSEKEEPER", "ADMIN"}) {
            UUID actor = account(role, "QM_MANAGER", null);
            jdbc.update("DELETE FROM qm_membership WHERE user_id=?", actor);
            mvc.perform(get(API + "/me").with(user(actor.toString()).roles(role)))
                    .andExpect(status().isForbidden());
        }
        UUID customer = account("MANAGER", "QM_MANAGER", null);
        jdbc.update("DELETE FROM qm_membership WHERE user_id=?", customer);
        jdbc.update("DELETE FROM user_roles WHERE user_id=?", customer);
        mvc.perform(get(API + "/me").with(user(customer.toString()).roles())).andExpect(status().isForbidden());
        jdbc.update("DELETE FROM qm_membership WHERE user_id=?", manager);
        jdbc.update("UPDATE user_roles SET role_id=(SELECT id FROM roles WHERE code='ADMIN') WHERE user_id=?", manager);
        mvc.perform(get(API + "/me").with(user(manager.toString()).roles("MANAGER", "ADMIN")))
                .andExpect(status().isForbidden());
        // Also reject a stale token that does not yet contain the ADMIN authority.
        mvc.perform(get(API + "/me").with(manager())).andExpect(status().isForbidden());
    }

    @Test
    void cleanTextGoesToAbsaAndCreatesScopedDeduplicatedTickets() throws Exception {
        stub(aspects(CLEAN, SERVICE));
        UUID id = createReview(2, "Phòng bẩn. Nguyễn Văn An, an\u200B@example.test, 0901\u202F234\u00A0567");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket WHERE review_id=?", Integer.class, id))
                .isOne();
        assertThat(jdbc.queryForObject("SELECT text_raw FROM qm_review WHERE id=?", String.class, id))
                .isNull();
        worker.runOnce();
        ABSA.verify(
                1,
                postRequestedFor(urlEqualTo(ANALYZE))
                        .withRequestBody(notMatching("(?s).*(?:example\\.test|0901|Nguyễn).*")));
        assertThat(jdbc.queryForObject("SELECT text_clean FROM qm_review WHERE id=?", String.class, id))
                .contains("Phòng bẩn", "[TÊN KHÁCH]", "[EMAIL]", "[SỐ ĐIỆN THOẠI]")
                .doesNotContain("Nguyễn", "0901", "example.test");
        UUID reviewAspect = jdbc.queryForObject(
                "SELECT id FROM qm_review_aspect WHERE review_id=? AND aspect_code=?", UUID.class, id, CLEAN);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket WHERE review_id=?", Integer.class, id))
                .isEqualTo(3);
        assertThat(jdbc.queryForObject(
                        "SELECT sla_due_at-created_at=interval '24 hours' AND severity='HIGH' FROM qm_ticket WHERE review_id=? AND aspect_code=?",
                        Boolean.class,
                        id,
                        CLEAN))
                .isTrue();

        mvc.perform(get(API + "/reviews/" + id).with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.review.status").value("ANALYZED"))
                .andExpect(jsonPath("$.data.aspects.length()").value(1))
                .andExpect(jsonPath("$.data.aspects[0].code").value(CLEAN))
                .andExpect(jsonPath("$.data.tickets.length()").value(2));
        mvc.perform(get(API + "/reviews/" + id).with(user(staff.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isForbidden());
        mvc.perform(get(API + "/reviews")
                        .with(user(head.toString()).roles("HOUSEKEEPER"))
                        .param("department", frontOffice.toString()))
                .andExpect(status().isForbidden());

        mvc.perform(get(API + "/reviews")
                        .with(manager())
                        .param("source", "MANUAL")
                        .param("rating", "2")
                        .param("sentiment", "NEGATIVE")
                        .param("aspect", CLEAN)
                        .param("q", "bẩn"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1));
        mvc.perform(get(API + "/overview")).andExpect(status().isUnauthorized());
        mvc.perform(get(API + "/overview").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.score").value(-1.0))
                .andExpect(jsonPath("$.data.negativePercent").value(100.0));
        mvc.perform(get(API + "/aspects/scores").param("groupBy", "week").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2));
        mvc.perform(get(API + "/aspects/{code}", CLEAN).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviews[0].id").value(id.toString()));
        mvc.perform(get(API + "/rooms/scores").with(manager())).andExpect(status().isOk());
        mvc.perform(get(API + "/aspects/{code}", CLEAN)
                        .with(user(unrelated.toString()).roles("RECEPTIONIST")))
                .andExpect(status().isForbidden());

        mvc.perform(patch(API + "/review-aspects/" + reviewAspect)
                        .with(user(unrelated.toString()).roles("RECEPTIONIST"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sentiment\":\"POSITIVE\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(patch(API + "/review-aspects/" + reviewAspect)
                        .with(user(head.toString()).roles("HOUSEKEEPER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sentiment\":\"POSITIVE\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.correctedSentiment").value("POSITIVE"));
        mvc.perform(post(API + "/reviews/" + id + "/reanalyze").with(manager())).andExpect(status().isOk());
        worker.runOnce();
        assertThat(jdbc.queryForObject(
                        "SELECT corrected_sentiment FROM qm_review_aspect WHERE id=?", String.class, reviewAspect))
                .isEqualTo("POSITIVE");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket WHERE review_id=?", Integer.class, id))
                .isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT pos FROM mv_qm_aspect_daily WHERE aspect_code=?", Long.class, CLEAN))
                .isEqualTo(1L);

        // Make deliveries due explicitly; the database and worker clocks can differ slightly.
        jdbc.update(
                "UPDATE qm_notification_outbox SET next_attempt_at=? WHERE status='PENDING'",
                Timestamp.from(Instant.now().minusSeconds(60)));
        notifications.dispatch();
        verify(mail, atLeastOnce()).send(any(SimpleMailMessage.class));
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_notification_outbox WHERE status='PENDING'", Integer.class))
                .isZero();
    }

    @Test
    void routesTicketsByAspectAndOffersSafeTransfersForExistingTickets() throws Exception {
        UUID fallback = department("MANAGEMENT");
        UUID low = createReview(2, "Phòng còn bụi");
        UUID review = createReview(5, "Phòng có bụi trên kệ");
        UUID legacyReview = createReview(5, "Chưa lau sạch sàn");
        UUID legacy = uuid(mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra sàn",
                                "reviewId",
                                legacyReview,
                                "departmentId",
                                frontOffice,
                                "severity",
                                "MEDIUM")))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
        UUID summary = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code IS NULL", UUID.class, low);
        String summaryUrl = API + "/tickets/" + summary;
        mvc.perform(get(summaryUrl).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ticket.departmentId").value(fallback.toString()));

        stub(String.join(",", aspects(CLEAN), aspects(CLEAN), aspects(CLEAN)));
        worker.runOnce();
        mvc.perform(get(summaryUrl).with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.ticket.departmentId").value(housekeeping.toString()))
                .andExpect(jsonPath("$.data.departmentName").value("Buồng phòng"))
                .andExpect(jsonPath("$.data.events[1].payload.department").value("Buồng phòng"))
                .andExpect(jsonPath("$.data.events[1].payload.previousDepartmentId")
                        .value(fallback.toString()))
                .andExpect(jsonPath("$.data.events[1].payload.departmentId").value(housekeeping.toString()));
        mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of("title", "Kiểm tra kệ", "reviewId", review, "severity", "MEDIUM")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.departmentId").value(housekeeping.toString()));

        String legacyUrl = API + "/tickets/" + legacy;
        var route = Map.of("version", 0, "routeDepartmentId", housekeeping);
        mvc.perform(get(legacyUrl).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.suggestedDepartment.id").value(housekeeping.toString()));
        mvc.perform(json(patch(legacyUrl).with(user(unrelated.toString()).roles("RECEPTIONIST")), route))
                .andExpect(status().isForbidden());
        mvc.perform(json(patch(legacyUrl).with(manager()), route))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.departmentId").value(housekeeping.toString()));
        mvc.perform(get(legacyUrl).with(manager()))
                .andExpect(jsonPath("$.data.events[1].payload.previousDepartmentId")
                        .value(frontOffice.toString()))
                .andExpect(jsonPath("$.data.events[1].payload.departmentId").value(housekeeping.toString()));
        mvc.perform(json(patch(legacyUrl).with(manager()), route)).andExpect(status().isConflict());
    }

    @Test
    void managersHandleTicketsWhileAssignedStaffOnlyRead() throws Exception {
        UUID id = uuid(mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra phòng",
                                "departmentId",
                                housekeeping,
                                "assigneeId",
                                staff,
                                "severity",
                                "MEDIUM",
                                "slaHours",
                                12)))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
        String url = API + "/tickets/" + id;
        mvc.perform(get(url).with(user(staff.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.allowedStatuses").isEmpty())
                .andExpect(jsonPath("$.data.staffNames." + staff).isString());
        mvc.perform(get(url).with(user(unrelated.toString()).roles("RECEPTIONIST")))
                .andExpect(status().isNotFound());
        mvc.perform(get(url + "/assignees").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2));
        mvc.perform(json(
                        patch(url).with(user(staff.toString()).roles("HOUSEKEEPER")),
                        Map.of("version", 0, "status", "IN_PROGRESS")))
                .andExpect(status().isForbidden());
        mvc.perform(json(
                        post(url + "/comments").with(user(staff.toString()).roles("HOUSEKEEPER")),
                        Map.of("text", "Đã kiểm tra")))
                .andExpect(status().isForbidden());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 0, "status", "RESOLVED")))
                .andExpect(status().isBadRequest());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 0, "status", "IN_PROGRESS")))
                .andExpect(status().isOk());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 0, "status", "RESOLVED")))
                .andExpect(status().isConflict());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 1, "status", "RESOLVED")))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        patch(url).with(manager()),
                        Map.of("version", 1, "status", "RESOLVED", "actionTaken", "Vệ sinh lại")))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        patch(url).with(manager()),
                        Map.of(
                                "version",
                                1,
                                "status",
                                "RESOLVED",
                                "actionTaken",
                                "Vệ sinh lại",
                                "verificationNote",
                                "Đã kiểm tra thực tế, phòng sạch")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("RESOLVED"))
                .andExpect(jsonPath("$.data.rootCause").isEmpty());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 2, "status", "CLOSED")))
                .andExpect(status().isBadRequest());
        mvc.perform(json(post(url + "/comments").with(manager()), Map.of("text", "Đã kiểm tra. an@example.test")))
                .andExpect(status().isOk())
                .andExpect(content()
                        .string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("an@example.test"))));
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 2, "assigneeId", head)))
                .andExpect(status().isOk());
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[4].type").value("ASSIGNED"))
                .andExpect(jsonPath("$.data.events[4].payload.previousAssignee").value(staff.toString()));
    }

    @Test
    void groupsReviewsAndRecordsOfflineHandlingWithoutChangingGuestFeedback() throws Exception {
        stub(aspects(CLEAN));
        UUID first = createReview(5, "Nhà tắm còn bụi.");
        worker.runOnce();
        UUID second = createReview(5, "Sàn phòng tắm bẩn.");
        worker.runOnce();
        aggregation.refresh();
        var labels = jdbc.queryForList("SELECT id,sentiment,corrected_sentiment FROM qm_review_aspect ORDER BY id");
        var scores = jdbc.queryForList("SELECT * FROM mv_qm_aspect_daily ORDER BY day,aspect_code");
        String due = Instant.now().plusSeconds(3 * 86400).toString();
        var request = Map.of(
                "title",
                "Kiểm tra vệ sinh nhà tắm tầng 3",
                "aspectCode",
                CLEAN,
                "severity",
                "HIGH",
                "contactNote",
                "Trưởng ca buồng phòng tầng 3",
                "slaDueAt",
                due,
                "reviewIds",
                List.of(first, second, first));
        mvc.perform(json(post(API + "/tickets").with(user(unrelated.toString()).roles("RECEPTIONIST")), request))
                .andExpect(status().isNotFound());
        mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra",
                                "aspectCode",
                                SERVICE,
                                "severity",
                                "HIGH",
                                "reviewIds",
                                List.of(first))))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra",
                                "severity",
                                "HIGH",
                                "slaDueAt",
                                Instant.now().minusSeconds(3600).toString())))
                .andExpect(status().isBadRequest());
        UUID ticket = uuid(mvc.perform(json(post(API + "/tickets").with(manager()), request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.departmentId").value(housekeeping.toString()))
                .andExpect(jsonPath("$.data.contactNote").value("Trưởng ca buồng phòng tầng 3"))
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
        String url = API + "/tickets/" + ticket;
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.relatedReviews.length()").value(2));
        mvc.perform(get(API + "/reviews/" + first).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.tickets.length()").value(2));
        mvc.perform(json(
                        patch(url).with(manager()),
                        Map.of(
                                "version",
                                0,
                                "status",
                                "IN_PROGRESS",
                                "title",
                                "Vệ sinh lại nhà tắm tầng 3",
                                "contactNote",
                                "Trưởng ca buồng phòng")))
                .andExpect(status().isOk());
        mvc.perform(json(
                        patch(url).with(manager()),
                        Map.of(
                                "version",
                                1,
                                "status",
                                "RESOLVED",
                                "actionTaken",
                                "Vệ sinh lại và bổ sung kiểm tra trước bàn giao",
                                "verificationNote",
                                "Đã kiểm tra thực tế các nhà tắm, đạt yêu cầu")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.resolvedAt").isNotEmpty());
        aggregation.refresh();
        assertThat(jdbc.queryForList("SELECT id,sentiment,corrected_sentiment FROM qm_review_aspect ORDER BY id"))
                .isEqualTo(labels);
        assertThat(jdbc.queryForList("SELECT * FROM mv_qm_aspect_daily ORDER BY day,aspect_code"))
                .isEqualTo(scores);
        mvc.perform(get(API + "/tickets").with(manager()).param("status", "RESOLVED"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(1));
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 2, "status", "IN_PROGRESS")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.verificationNote").isEmpty())
                .andExpect(jsonPath("$.data.resolvedAt").isEmpty());
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 3, "status", "RESOLVED")))
                .andExpect(status().isBadRequest());
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[2].payload.verificationNote")
                        .value("Đã kiểm tra thực tế các nhà tắm, đạt yêu cầu"));
    }

    @Test
    void dismissesMislabeledTicketsAndRefreshesSentimentWithoutAnInventedResolution() throws Exception {
        UUID review = createReview(5, "Phòng tắm được lau sạch.");
        stub(aspects(CLEAN));
        worker.runOnce();
        UUID ticket = jdbc.queryForObject("SELECT id FROM qm_ticket WHERE review_id=?", UUID.class, review);
        UUID aspect = jdbc.queryForObject(
                "SELECT id FROM qm_review_aspect WHERE review_id=? AND aspect_code=?", UUID.class, review, CLEAN);
        String url = API + "/tickets/" + ticket;
        String reason = "Khách khen vệ sinh phòng tắm.";
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canDismiss").value(true))
                .andExpect(jsonPath("$.data.reviewAspect.id").value(aspect.toString()));
        var request = Map.of(
                "version", 0, "reason", reason, "correction", Map.of("aspectId", aspect, "sentiment", "POSITIVE"));
        mvc.perform(json(post(url + "/dismiss").with(user(staff.toString()).roles("HOUSEKEEPER")), request))
                .andExpect(status().isForbidden());
        mvc.perform(json(post(url + "/dismiss").with(manager()), Map.of("version", 0, "reason", " ")))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        post(url + "/dismiss").with(manager()),
                        Map.of(
                                "version",
                                0,
                                "reason",
                                reason,
                                "correction",
                                Map.of("aspectId", UUID.randomUUID(), "sentiment", "POSITIVE"))))
                .andExpect(status().isConflict());
        mvc.perform(json(post(url + "/dismiss").with(manager()), request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("CLOSED"))
                .andExpect(jsonPath("$.data.dismissalReason").value(reason))
                .andExpect(jsonPath("$.data.actionTaken").isEmpty());
        mvc.perform(json(post(url + "/dismiss").with(manager()), request)).andExpect(status().isConflict());
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviewAspect.correctedSentiment").value("POSITIVE"))
                .andExpect(jsonPath("$.data.events[1].type").value("STATUS_CHANGED"))
                .andExpect(jsonPath("$.data.events[1].payload.to").value("CLOSED"))
                .andExpect(jsonPath("$.data.events[1].payload.dismissalReason").value(reason));
        assertThat(jdbc.queryForObject(
                        "SELECT coalesce(sum(neg),0) FROM mv_qm_aspect_daily WHERE aspect_code=?", Long.class, CLEAN))
                .isZero();
        mvc.perform(get(API + "/aspects/{code}", CLEAN).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.tickets.length()").value(0));
        mvc.perform(json(patch(url).with(manager()), Map.of("version", 1, "status", "IN_PROGRESS")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.dismissalReason").isEmpty());
    }

    @Test
    void canDismissAiTicketsAfterReanalysisRemovesTheOriginalLabels() throws Exception {
        UUID review = createReview(5, "Phòng sạch và nhân viên nhiệt tình.");
        stub(aspects(CLEAN, SERVICE));
        worker.runOnce();
        UUID oldLabel = jdbc.queryForObject(
                "SELECT id FROM qm_review_aspect WHERE review_id=? AND aspect_code=?", UUID.class, review, CLEAN);
        UUID aspectTicket = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code=?", UUID.class, review, CLEAN);
        UUID summaryTicket = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code IS NULL", UUID.class, review);

        ABSA.resetAll();
        stub(aspects());
        mvc.perform(post(API + "/reviews/" + review + "/reanalyze").with(manager()))
                .andExpect(status().isOk());
        worker.runOnce();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_review_aspect WHERE review_id=?", Integer.class, review))
                .isZero();

        String reason = "Lần phân tích lại đã bỏ nhãn tiêu cực.";
        mvc.perform(json(
                        post(API + "/tickets/" + aspectTicket + "/dismiss").with(manager()),
                        Map.of(
                                "version",
                                0,
                                "reason",
                                reason,
                                "correction",
                                Map.of("aspectId", oldLabel, "sentiment", "POSITIVE"))))
                .andExpect(status().isConflict());
        for (UUID ticket : List.of(aspectTicket, summaryTicket)) {
            String url = API + "/tickets/" + ticket;
            mvc.perform(get(url).with(manager()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.ticket.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.reviewAspect").doesNotExist())
                    .andExpect(jsonPath("$.data.canDismiss").value(true));
            mvc.perform(json(post(url + "/dismiss").with(manager()), Map.of("version", 0, "reason", reason)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.status").value("CLOSED"))
                    .andExpect(jsonPath("$.data.dismissalReason").value(reason));
        }
    }

    @Test
    void keepsLowRatingSummaryOpenEvenWhenTheReviewHasNegativeLabels() throws Exception {
        UUID starsOnly = createReview(2, "");
        UUID withText = createReview(2, "Phòng còn bụi và nhân viên chậm phản hồi.");
        stub(aspects(CLEAN, SERVICE));
        worker.runOnce();

        for (UUID review : List.of(starsOnly, withText)) {
            UUID summary = jdbc.queryForObject(
                    "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code IS NULL", UUID.class, review);
            long version = jdbc.queryForObject("SELECT version FROM qm_ticket WHERE id=?", Long.class, summary);
            String url = API + "/tickets/" + summary;
            mvc.perform(json(post(url + "/dismiss").with(manager()), Map.of("version", version, "reason", "Nhãn sai")))
                    .andExpect(status().isBadRequest());
            mvc.perform(get(url).with(manager()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.canDismiss").value(false))
                    .andExpect(jsonPath("$.data.ticket.status").value("OPEN"))
                    .andExpect(jsonPath("$.data.ticket.version").value(version));
        }
        UUID aspectTicket = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code=?", UUID.class, withText, CLEAN);
        mvc.perform(get(API + "/tickets/" + aspectTicket).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canDismiss").value(true));
    }

    @Test
    void canStillDismissASummaryTriggeredOnlyByNegativeLabels() throws Exception {
        UUID review = createReview(5, "Bình luận được phân tích nhầm.");
        stub(aspects(CLEAN, SERVICE));
        worker.runOnce();
        UUID summary = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code IS NULL", UUID.class, review);
        String url = API + "/tickets/" + summary;
        mvc.perform(get(url).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canDismiss").value(true));
        mvc.perform(json(post(url + "/dismiss").with(manager()), Map.of("version", 0, "reason", "Nhãn sai")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("CLOSED"));
    }

    @Test
    void previewsAlertRulesAndPausesEmailDispatch() throws Exception {
        createReview(3, "Cần cải thiện.");
        createReview(4, "Khá tốt.");
        var request = Map.of(
                "code",
                "LOW_RATING",
                "name",
                "Đánh giá thấp",
                "type",
                "LOW_RATING",
                "params",
                Map.of("max_rating", 3),
                "severity",
                "MEDIUM",
                "enabled",
                true);
        long ticketCount = jdbc.queryForObject("SELECT count(*) FROM qm_ticket", Long.class);
        mvc.perform(json(post(API + "/settings/alert-rules/preview").with(manager()), request))
                .andExpect(status().isForbidden());
        mvc.perform(json(post(API + "/settings/alert-rules/preview").with(admin()), request))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.matches").value(1));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket", Long.class))
                .isEqualTo(ticketCount);
        mvc.perform(get(API + "/settings/notifications").with(manager())).andExpect(status().isForbidden());
        mvc.perform(json(put(API + "/settings/notifications").with(admin()), Map.of("emailEnabled", false)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.emailEnabled").value(false))
                .andExpect(jsonPath("$.data.emailConfigured").value(true));
        mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra gửi email",
                                "departmentId",
                                housekeeping,
                                "severity",
                                "MEDIUM",
                                "slaHours",
                                24)))
                .andExpect(status().isOk());
        int pending = jdbc.queryForObject(
                "SELECT count(*) FROM qm_notification_outbox WHERE status='PENDING'", Integer.class);
        assertThat(pending).isPositive();
        notifications.dispatch();
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_notification_outbox WHERE status='PENDING'", Integer.class))
                .isEqualTo(pending);
        mvc.perform(get(API + "/settings/notifications").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.emailEnabled").value(false));
    }

    @Test
    void aspectWorkspaceSummarizesFeedbackAndKeepsOlderOpenWorkVisible() throws Exception {
        stub(aspects(CLEAN));
        UUID old = createReview(2, "Nhà tắm còn bẩn.");
        worker.runOnce();
        UUID recent = createReview(5, "Phòng chưa sạch.");
        worker.runOnce();
        jdbc.update("UPDATE qm_review SET created_at=now()-interval '40 days' WHERE id=?", old);
        jdbc.update(
                "UPDATE qm_ticket SET created_at=now()-interval '40 days',sla_due_at=now()-interval '1 day' WHERE review_id=?",
                old);
        UUID urgent = jdbc.queryForObject(
                "SELECT id FROM qm_ticket WHERE review_id=? AND aspect_code=?", UUID.class, old, CLEAN);
        jdbc.update("UPDATE qm_ticket SET severity='CRITICAL' WHERE id=?", urgent);
        UUID grouped = uuid(mvc.perform(json(
                        post(API + "/tickets").with(manager()),
                        Map.of(
                                "title",
                                "Kiểm tra chung việc vệ sinh",
                                "departmentId",
                                housekeeping,
                                "severity",
                                "MEDIUM",
                                "reviewIds",
                                List.of(old, recent))))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
        mvc.perform(json(
                        patch(API + "/tickets/" + grouped).with(manager()),
                        Map.of("version", 0, "status", "IN_PROGRESS")))
                .andExpect(status().isOk());
        stub(aspects(SERVICE));
        createReview(5, "Nhân viên hỗ trợ chậm.");
        worker.runOnce();
        aggregation.refresh();
        mvc.perform(get(API + "/aspects/summary").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.code=='" + CLEAN + "')].neg").value(org.hamcrest.Matchers.hasItem(1)))
                .andExpect(jsonPath("$.data[?(@.code=='" + CLEAN + "')].openTickets")
                        .value(org.hamcrest.Matchers.hasItem(3)))
                .andExpect(jsonPath("$.data[?(@.code=='" + CLEAN + "')].inProgressTickets")
                        .value(org.hamcrest.Matchers.hasItem(1)))
                .andExpect(jsonPath("$.data[?(@.code=='" + CLEAN + "')].overdueTickets")
                        .value(org.hamcrest.Matchers.hasItem(2)));
        mvc.perform(get(API + "/tickets").with(manager()).param("aspect", CLEAN).param("activeOnly", "true"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.totalElements").value(4))
                .andExpect(jsonPath("$.data.content[0].id").value(urgent.toString()));
        mvc.perform(get(API + "/aspects/summary").with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[*].departmentId")
                        .value(org.hamcrest.Matchers.everyItem(org.hamcrest.Matchers.is(housekeeping.toString()))));
        mvc.perform(get(API + "/tickets")
                        .with(user(unrelated.toString()).roles("RECEPTIONIST"))
                        .param("aspect", CLEAN))
                .andExpect(status().isForbidden());
        mvc.perform(get(API + "/aspects/summary").with(user(staff.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isForbidden());
        mvc.perform(get(API + "/aspects/summary")
                        .with(manager())
                        .param("from", "2026-12-17")
                        .param("to", "2026-01-01"))
                .andExpect(status().isBadRequest());
    }

    @Test
    void comparesAspectScoresAroundTheDayATicketWasResolved() throws Exception {
        stub(aspects(CLEAN));
        UUID before = createReview(5, "Phòng còn bụi.");
        worker.runOnce();
        jdbc.update("UPDATE qm_review SET created_at=now()-interval '3 days' WHERE id=?", before);
        jdbc.update(
                """
                UPDATE qm_ticket SET created_at=now()-interval '3 days',resolved_at=now()-interval '2 days',
                    status='RESOLVED', root_cause='Kiểm tra thiếu', action_taken='Vệ sinh lại'
                WHERE review_id=? AND aspect_code=?
                """,
                before,
                CLEAN);
        UUID after = createReview(5, "Phòng đã sạch.");
        worker.runOnce();
        jdbc.update("UPDATE qm_review SET created_at=now()-interval '1 day' WHERE id=?", after);
        jdbc.update("UPDATE qm_review_aspect SET sentiment='POSITIVE' WHERE review_id=?", after);
        aggregation.refresh();
        mvc.perform(get(API + "/aspects/{code}", CLEAN).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.tickets.length()").value(1))
                .andExpect(jsonPath("$.data.impact[0].before").value(-1.0))
                .andExpect(jsonPath("$.data.impact[0].after").value(1.0));
    }

    @Test
    void reportsQualityMetricsThroughSecuredActuator() throws Exception {
        String endpoint = "/actuator/metrics/";
        mvc.perform(get(endpoint + "quality.review.pending")).andExpect(status().isUnauthorized());
        mvc.perform(get(endpoint + "quality.review.pending")
                        .with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isForbidden());
        metrics.sample();
        mvc.perform(get(endpoint + "quality.aspect.corrected.ratio").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].value").value(0.0));

        UUID review = createReview(5, "Phòng còn bụi.");
        UUID failed = createReview(5, "Máy lạnh ồn.");
        jdbc.update("UPDATE qm_review SET status='FAILED',next_attempt_at=NULL WHERE id=?", failed);
        metrics.sample();
        mvc.perform(get(endpoint + "quality.review.pending").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].value").value(1.0));
        mvc.perform(get(endpoint + "quality.review.failed.ratio").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].value").value(0.5));

        var timer = meters.get("quality.absa.request").tag("outcome", "success").timer();
        long count = timer.count();
        stub(aspects(CLEAN, SERVICE));
        worker.runOnce();
        assertThat(timer.count()).isEqualTo(count + 1);
        mvc.perform(get(endpoint + "quality.absa.request")
                        .param("tag", "outcome:success")
                        .with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].statistic").value("COUNT"))
                .andExpect(jsonPath("$.measurements[0].value").value((double) count + 1));

        UUID aspect = jdbc.queryForObject(
                "SELECT id FROM qm_review_aspect WHERE review_id=? AND aspect_code=?", UUID.class, review, CLEAN);
        mvc.perform(json(patch(API + "/review-aspects/" + aspect).with(manager()), Map.of("sentiment", "NONE")))
                .andExpect(status().isOk());
        metrics.sample();
        mvc.perform(get(endpoint + "quality.review.pending").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].value").value(0.0));
        mvc.perform(get(endpoint + "quality.aspect.corrected.ratio").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.measurements[0].value").value(0.5));
    }

    @Test
    void retryRecoversAndClaimsAreCappedAndExclusive() throws Exception {
        var latency =
                meters.get("quality.absa.request").tag("outcome", "failure").timer();
        long attempts = latency.count();
        ABSA.stubFor(
                com.github.tomakehurst.wiremock.client.WireMock.post(ANALYZE).willReturn(serviceUnavailable()));
        UUID id = createReview(2, "Phòng lạnh");
        worker.runOnce();
        ABSA.verify(2, postRequestedFor(urlEqualTo(ANALYZE)));
        assertThat(latency.count()).isEqualTo(attempts + 2);
        assertThat(jdbc.queryForObject("SELECT retry_count FROM qm_review WHERE id=?", Integer.class, id))
                .isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT next_attempt_at>now() FROM qm_review WHERE id=?", Boolean.class, id))
                .isTrue();
        assertThat(jdbc.queryForObject("SELECT status FROM qm_review WHERE id=?", String.class, id))
                .isEqualTo("FAILED");
        mvc.perform(get("/api/v1/stay-policy")).andExpect(status().isOk());
        assertThat(transactions.claim()).isEmpty();

        ABSA.resetAll();
        stub(aspects(CLEAN));
        due(id);
        worker.runOnce();
        assertThat(jdbc.queryForObject("SELECT status FROM qm_review WHERE id=?", String.class, id))
                .isEqualTo("ANALYZED");
        UUID terminal = createReview(4, "Phòng mát");
        for (int i = 0; i <= 5; i++) {
            due(terminal);
            var job = transactions.claim().get(0);
            assertThat(job.retryCount()).isEqualTo(i);
            assertThat(transactions.claim()).isEmpty();
            transactions.fail(job, "ABSA_UNAVAILABLE");
        }
        assertThat(jdbc.queryForObject(
                        "SELECT next_attempt_at IS NULL AND status='FAILED' AND retry_count=5 FROM qm_review WHERE id=?",
                        Boolean.class,
                        terminal))
                .isTrue();
        assertThat(transactions.claim()).isEmpty();
        jdbc.update(
                """
                INSERT INTO qm_review(source,text_clean,next_attempt_at)
                SELECT 'CSV','Phòng yên tĩnh',now()-interval '1 minute' FROM generate_series(1,40)
                """);
        var first = transactions.claim();
        assertThat(first).hasSize(32);
        assertThat(transactions.claim())
                .hasSize(8)
                .extracting(AnalysisTransactions.Job::id)
                .doesNotContainAnyElementsOf(
                        first.stream().map(AnalysisTransactions.Job::id).toList());
        var expired = first.get(0);
        jdbc.update("UPDATE qm_review SET claimed_until=now()-interval '1 second' WHERE id=?", expired.id());
        assertThat(transactions.claim()).singleElement().satisfies(claim -> {
            assertThat(claim.id()).isEqualTo(expired.id());
            assertThat(claim.claim()).isNotEqualTo(expired.claim());
        });
        assertThat(transactions.renew(expired)).isFalse();
    }

    @Test
    void supportsBatchAndLongTextWithoutDroppingTail() throws Exception {
        UUID first = createReview(5, "Phòng sạch");
        UUID second = createReview(5, "Đồ ăn ngon");
        String repeated = "phòng yên tĩnh ".repeat(70) + "đoạn cuối";
        UUID longReview = createReview(5, repeated);
        UUID starsOnly = createReview(3, "");
        ABSA.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(ANALYZE)
                .willReturn(okJson(response(aspects(CLEAN)))));
        ABSA.stubFor(com.github.tomakehurst.wiremock.client.WireMock.post(ANALYZE)
                .withRequestBody(matchingJsonPath("$.texts[1]"))
                .willReturn(okJson(response(aspects(CLEAN) + "," + aspects(SERVICE)))));
        worker.runOnce();
        ABSA.verify(1, postRequestedFor(urlEqualTo(ANALYZE)).withRequestBody(matchingJsonPath("$.texts[1]")));
        ABSA.verify(1, postRequestedFor(urlEqualTo(ANALYZE)).withRequestBody(containing("đoạn cuối")));
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_review WHERE id IN (?,?,?,?) AND status='ANALYZED'",
                        Integer.class,
                        first,
                        second,
                        longReview,
                        starsOnly))
                .isEqualTo(4);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_review_aspect WHERE review_id=?", Integer.class, longReview))
                .isOne();
    }

    @Test
    void acceptsSignedWebhooksAndImportsFilesAtomically() throws Exception {
        String body = "{\"externalId\":\"review-123\",\"rating\":5,\"text\":\"Phòng sạch\"}";
        mvc.perform(post(API + "/webhooks/GOOGLE")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden());
        String signature = sign("GOOGLE", body);
        for (int i = 0; i < 2; i++) {
            mvc.perform(post(API + "/webhooks/GOOGLE")
                            .header("X-Quality-Signature", signature)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(body))
                    .andExpect(status().isOk());
        }
        mvc.perform(post(API + "/webhooks/AGODA")
                        .header("X-Quality-Signature", signature)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='GOOGLE'", Integer.class))
                .isOne();
        for (int i = 0; i < 2; i++) {
            mvc.perform(multipart(API + "/reviews/import")
                            .file(csv("\uFEFFtext,rating,stay_date\n\"Sạch, thoáng\",4,2026-11-01\n"))
                            .with(manager()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.processed").value(1));
        }
        mvc.perform(multipart(API + "/reviews/import")
                        .file(csv("text,rating\nTốt,5\nSai,9\n"))
                        .with(manager()))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='CSV'", Integer.class))
                .isOne();
        try (var workbook = new XSSFWorkbook();
                var out = new ByteArrayOutputStream()) {
            var sheet = workbook.createSheet();
            sheet.createRow(0).createCell(0).setCellValue("text");
            sheet.createRow(1).createCell(0).setCellValue("Phòng đẹp");
            workbook.write(out);
            mvc.perform(multipart(API + "/reviews/import")
                            .file(new MockMultipartFile(
                                    "file", "data.xlsx", "application/octet-stream", out.toByteArray()))
                            .with(manager()))
                    .andExpect(status().isOk());
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='CSV'", Integer.class))
                .isEqualTo(2);
    }

    @Test
    void previewsAndImportsMappedColumnsWithHistoricalReviewDate() throws Exception {
        String data = "Nhận xét,Số sao,Ngày,Nguồn,Ngày lưu trú\nYên tĩnh,4,2025-04-02,ZALO,2025-04-01\n";
        mvc.perform(multipart(API + "/reviews/import/preview").file(csv(data)).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.rows").value(1))
                .andExpect(jsonPath("$.data.suggestedMapping.review_date").value(2))
                .andExpect(jsonPath("$.data.suggestedMapping.source").value(3));
        mvc.perform(multipart(API + "/reviews/import/preview")
                        .file(csv(data))
                        .with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review", Integer.class))
                .isZero();
        var invalid = mapping(Map.of("text", 0, "rating", 0));
        mvc.perform(multipart(API + "/reviews/import")
                        .file(csv(data))
                        .file(invalid)
                        .with(manager()))
                .andExpect(status().isBadRequest());
        var valid = mapping(Map.of("text", 0, "rating", 1, "review_date", 2, "source", 3, "stay_date", 4));
        for (int i = 0; i < 2; i++) {
            mvc.perform(multipart(API + "/reviews/import")
                            .file(csv(data))
                            .file(valid)
                            .with(manager()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.processed").value(1));
        }
        assertThat(jdbc.queryForList(
                        """
                SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                FROM qm_review WHERE source='ZALO' AND rating=4 AND stay_date='2025-04-01'
                """,
                        LocalDate.class))
                .containsExactly(LocalDate.of(2025, 4, 2));
        assertThat(transactions.claim()).hasSize(1);
    }

    @Test
    void loadsFiveHundredHistoricalDemoReviewsWithoutDuplicates() throws Exception {
        StringBuilder payload = new StringBuilder("external_id,review_date,source,lang,text\n");
        LocalDate start = LocalDate.of(2025, 1, 1);
        for (int index = 0; index < 500; index++) {
            payload.append("demo-")
                    .append(index)
                    .append(',')
                    .append(start.plusDays(index % 182))
                    .append(",CSV,vi,Phòng sạch.\n");
        }
        for (int attempt = 0; attempt < 2; attempt++) {
            mvc.perform(multipart(API + "/reviews/import")
                            .file(csv(payload.toString()))
                            .with(manager()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.processed").value(500));
        }
        mvc.perform(get(API + "/overview")
                        .param("from", "2025-01-01")
                        .param("to", "2025-07-01")
                        .with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviews").value(500));
        assertThat(jdbc.queryForObject(
                        "SELECT count(DISTINCT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date) FROM qm_review WHERE source='CSV'",
                        Integer.class))
                .isEqualTo(182);
    }

    @Test
    void signedZaloReviewUsesHistoricalDateAndDeduplicates() throws Exception {
        String body =
                """
                {"externalId":"zalo-inbox-42","text":"Phòng thoáng","guestName":"Robin","reviewDate":"2025-05-04"}
                """;
        for (int i = 0; i < 2; i++) {
            mvc.perform(post(API + "/webhooks/ZALO")
                            .contentType(MediaType.APPLICATION_JSON)
                            .header("X-Quality-Signature", sign("ZALO", body))
                            .content(body))
                    .andExpect(status().isOk());
        }
        mvc.perform(post(API + "/webhooks/ZALO")
                        .contentType(MediaType.APPLICATION_JSON)
                        .header("X-Quality-Signature", sign("FACEBOOK", body))
                        .content(body))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForList(
                        """
                SELECT (created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                FROM qm_review WHERE source='ZALO' AND external_id='zalo-inbox-42'
                """,
                        LocalDate.class))
                .containsExactly(LocalDate.of(2025, 5, 4));
    }

    @Test
    void checkoutInvitationsRetrySameLinkAndAllowOnlyOneSurvey() throws Exception {
        UUID booking = pendingCheckout();
        jdbc.update(
                """
                INSERT INTO booking_guests(booking_id,reference_id,full_name,email,is_primary,created_at)
                VALUES (?,gen_random_uuid(),'Mary Anne','guest@example.test',true,now())
                """,
                booking);
        String checkout = "UPDATE bookings SET status='CHECKED_OUT',checked_out_at=now()-interval '2 days' WHERE id=?";
        jdbc.update(checkout, booking);
        jdbc.update(checkout, booking);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_survey_invitation", Integer.class))
                .isOne();
        surveyDue(booking);
        doThrow(new MailSendException("Test SMTP failure"))
                .doNothing()
                .when(mail)
                .send(any(SimpleMailMessage.class));
        invitations.dispatch();
        assertThat(jdbc.queryForObject(
                        "SELECT attempts FROM qm_survey_invitation WHERE booking_id=? AND status='PENDING'",
                        Integer.class,
                        booking))
                .isOne();

        surveyDue(booking);
        invitations.dispatch();
        invitations.dispatch();
        var emails = ArgumentCaptor.forClass(SimpleMailMessage.class);
        verify(mail, times(2)).send(emails.capture());
        assertThat(emails.getValue().getTo()).containsExactly("guest@example.test");
        assertThat(emails.getAllValues())
                .extracting(SimpleMailMessage::getText)
                .containsOnly(emails.getValue().getText());
        String url = emails.getValue()
                .getText()
                .lines()
                .reduce((first, last) -> last)
                .orElseThrow();
        assertThat(url).startsWith("http://localhost:5173/s/#");
        String token = java.net.URI.create(url).getFragment();
        assertThat(token).matches("[A-Za-z0-9_-]{43}");
        String hash = HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        assertThat(jdbc.queryForObject(
                        "SELECT token_hash FROM qm_survey_token WHERE booking_id=?", String.class, booking))
                .isEqualTo(hash);
        assertThat(jdbc.queryForObject(
                        "SELECT status FROM qm_survey_invitation WHERE booking_id=?", String.class, booking))
                .isEqualTo("SENT");
        mvc.perform(get(API + "/public/surveys").header("X-Quality-Survey-Token", token))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"));
        mvc.perform(json(
                        post(API + "/public/surveys").header("X-Quality-Survey-Token", token),
                        Map.of("rating", 5, "text", "Mary Anne. Tốt")))
                .andExpect(status().isOk());
        mvc.perform(json(post(API + "/public/surveys").header("X-Quality-Survey-Token", token), Map.of("rating", 4)))
                .andExpect(status().isNotFound());
        assertThat(jdbc.queryForObject(
                        """
                SELECT r.stay_date=(b.checked_out_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date
                FROM qm_review r JOIN bookings b ON r.booking_id=b.id WHERE r.source='SURVEY' AND b.id=?
                """,
                        Boolean.class,
                        booking))
                .isTrue();
    }

    @Test
    void skipsExpiredAndUnaddressableCheckoutInvitations() {
        UUID missing = pendingCheckout();
        UUID expired = pendingCheckout();
        jdbc.update(
                """
                INSERT INTO booking_guests(booking_id,reference_id,full_name,email,is_primary,created_at)
                VALUES (?,gen_random_uuid(),'Expired Guest','expired@example.test',true,now())
                """,
                expired);
        jdbc.update("UPDATE bookings SET status='CHECKED_OUT' WHERE id IN (?,?)", missing, expired);
        surveyDue(missing);
        surveyDue(expired);
        jdbc.update("UPDATE qm_survey_invitation SET created_at=now()-interval '8 days' WHERE booking_id=?", expired);
        invitations.dispatch();
        verifyNoInteractions(mail);
        assertThat(jdbc.queryForObject(
                        "SELECT count(*) FROM qm_survey_invitation WHERE status='SKIPPED'", Integer.class))
                .isEqualTo(2);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_survey_token", Integer.class))
                .isZero();
    }

    private UUID pendingCheckout() {
        return jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,room_type_id,check_in_date,check_out_date,status,total_amount,created_at)
                VALUES (?,(SELECT id FROM room_types LIMIT 1),current_date-3,current_date,'CONFIRMED',0,now())
                RETURNING id
                """,
                UUID.class,
                "BK-QM-" + UUID.randomUUID());
    }

    private void surveyDue(UUID booking) {
        jdbc.update(
                "UPDATE qm_survey_invitation SET next_attempt_at=now()-interval '1 minute' WHERE booking_id=?",
                booking);
    }

    private MockMultipartFile mapping(Map<String, Integer> fields) {
        return new MockMultipartFile("mapping", "mapping.json", "application/json", json.writeValueAsBytes(fields));
    }

    @Test
    void consumesSurveyOnceWithoutExposingTokenOrGuestData() throws Exception {
        String token = "a".repeat(43);
        String hash = HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        UUID guest = jdbc.queryForObject("INSERT INTO users(full_name) VALUES ('Mary Anne') RETURNING id", UUID.class);
        UUID booking = jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,booked_by,room_type_id,check_in_date,check_out_date,status,total_amount,created_at)
                VALUES (?, ?,(SELECT id FROM room_types LIMIT 1),current_date-2,current_date-1,'CHECKED_OUT',0,now()) RETURNING id
                """,
                UUID.class,
                "BK-" + UUID.randomUUID(),
                guest);
        jdbc.update(
                "INSERT INTO qm_survey_token(token_hash,booking_id,expires_at,created_at) VALUES (?,?,now()+interval '1 hour',now()-interval '1 hour')",
                hash,
                booking);

        mvc.perform(get(API + "/public/surveys/" + token))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.data.available").value(true));
        mvc.perform(json(
                        post(API + "/public/surveys/" + token),
                        Map.of("rating", 2, "text", "mary anne. Phòng thiếu khăn")))
                .andExpect(status().isOk());
        mvc.perform(json(post(API + "/public/surveys/" + token), Map.of("rating", 3)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.path").value(API + "/public/surveys/{token}"));
        assertThat(jdbc.queryForObject(
                        "SELECT text_clean FROM qm_review WHERE source='SURVEY' AND booking_id=?",
                        String.class,
                        booking))
                .contains("[TÊN KHÁCH]", "Phòng thiếu khăn")
                .doesNotContain("mary anne");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='SURVEY'", Integer.class))
                .isOne();
    }

    @Test
    void enablesPeriodicRulesAndExportsVietnameseReports() throws Exception {
        ABSA.stubFor(getRequested("/health"));
        UUID id = createReview(5, "Phòng bẩn");
        stub(aspects(CLEAN));
        worker.runOnce();
        jdbc.update("UPDATE qm_review SET created_at=created_at-interval '2 days' WHERE id=?", id);
        jdbc.update(
                """
                INSERT INTO qm_review(id,source,text_clean,status,analyzed_at,created_at,next_attempt_at)
                VALUES (?,'CSV','Rất sạch','ANALYZED',now(),now()-interval '6 days',NULL)
                """,
                UUID.fromString("ab000000-0000-4000-8000-000000000001"));
        jdbc.update(
                """
                INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                VALUES ('ab000000-0000-4000-8000-000000000001',?,'POSITIVE',0.9,?)
                """,
                CLEAN,
                MODEL);
        aggregation.refresh();
        mvc.perform(get(API + "/settings/aspects").with(manager())).andExpect(status().isForbidden());
        mvc.perform(get(API + "/settings/aspects").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(34));
        mvc.perform(json(
                        put(API + "/settings/aspects").with(admin()),
                        java.util.List.of(Map.of(
                                "code",
                                CLEAN,
                                "label",
                                "Vệ sinh – Phòng",
                                "departmentId",
                                housekeeping,
                                "critical",
                                true,
                                "active",
                                true))))
                .andExpect(status().isOk());
        mvc.perform(get(API + "/settings/alert-rules").with(admin())).andExpect(status().isOk());
        rule(FREQUENCY_ID, "FREQUENCY", Map.of("count", 1, "days", 4));
        rule(DROP_ID, "SCORE_DROP", Map.of("drop", 0.5, "days", 4));
        mvc.perform(json(
                        post(API + "/settings/alert-rules/preview").with(admin()),
                        Map.of(
                                "code",
                                "FREQUENCY",
                                "name",
                                "Cảnh báo theo kỳ",
                                "type",
                                "FREQUENCY",
                                "params",
                                Map.of("count", 1, "days", 4),
                                "severity",
                                "HIGH",
                                "enabled",
                                true)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.matches").value(org.hamcrest.Matchers.greaterThan(0)));
        mvc.perform(json(
                        post(API + "/settings/alert-rules").with(admin()),
                        Map.of(
                                "code",
                                "TEST_FREQ",
                                "name",
                                "Thử ngưỡng",
                                "type",
                                "FREQUENCY",
                                "params",
                                Map.of(),
                                "severity",
                                "LOW",
                                "enabled",
                                false)))
                .andExpect(status().isOk());
        assertThat(periodic.evaluate(FREQUENCY)).isOne();
        assertThat(periodic.evaluate(FREQUENCY)).isOne();
        assertThat(periodic.evaluate(SCORE_DROP)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_ticket WHERE review_id IS NULL", Integer.class))
                .isEqualTo(2);
        mvc.perform(get(API + "/settings/health").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.available").value(true));
        mvc.perform(get(API + "/reports").with(manager()).param("type", "monthly"))
                .andExpect(status().isOk());
        byte[] pdf = mvc.perform(
                        get(API + "/reports/export").param("format", "pdf").with(manager()))
                .andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.APPLICATION_PDF))
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        try (var document = Loader.loadPDF(pdf)) {
            assertThat(new PDFTextStripper().getText(document)).contains("Báo cáo chất lượng tuần", "Vệ sinh – Phòng");
        }
        byte[] xlsx = mvc.perform(
                        get(API + "/reports/export").param("format", "xlsx").with(manager()))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        try (var workbook = new XSSFWorkbook(new java.io.ByteArrayInputStream(xlsx))) {
            assertThat(workbook.getSheet("Tổng quan").getRow(0).getCell(0).getStringCellValue())
                    .contains("Báo cáo chất lượng");
        }
    }

    @Test
    void historicalReportsAndExportsUseTicketCountsAtThePeriodEnd() throws Exception {
        var zone = ZoneId.of("Asia/Ho_Chi_Minh");
        LocalDate today = LocalDate.now(zone);
        String yesterday = today.minusDays(1).toString();
        Instant cutoff = today.atStartOfDay(zone).toInstant();
        UUID closedToday = jdbc.queryForObject(
                """
                INSERT INTO qm_ticket(title,department_id,severity,status,created_at,sla_due_at,resolved_at,action_taken)
                VALUES ('Kiểm tra phòng',?,'MEDIUM','RESOLVED',?,?,?,'Đã kiểm tra') RETURNING id
                """,
                UUID.class,
                housekeeping,
                Timestamp.from(cutoff.minusSeconds(7200)),
                Timestamp.from(cutoff.minusSeconds(3600)),
                Timestamp.from(cutoff));
        jdbc.update(
                """
                INSERT INTO qm_ticket_event(ticket_id,type,payload,created_at)
                VALUES (?,'STATUS_CHANGED','{"from":"IN_PROGRESS","to":"RESOLVED"}',?)
                """,
                closedToday,
                Timestamp.from(cutoff));
        jdbc.update(
                """
                INSERT INTO qm_ticket(title,department_id,severity,created_at,sla_due_at)
                VALUES ('Kiểm tra mới',?,'MEDIUM',?,?)
                """,
                housekeeping,
                Timestamp.from(cutoff),
                Timestamp.from(cutoff.plusSeconds(172800)));

        mvc.perform(get(API + "/reports").param("to", yesterday).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.overview.openTickets").value(1))
                .andExpect(jsonPath("$.data.overview.overdueTickets").value(1));
        mvc.perform(get(API + "/reports").param("to", today.toString()).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.overview.openTickets").value(1))
                .andExpect(jsonPath("$.data.overview.overdueTickets").value(0));

        byte[] pdf = mvc.perform(get(API + "/reports/export")
                        .param("type", "monthly")
                        .param("to", yesterday)
                        .param("format", "pdf")
                        .with(manager()))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        try (var document = Loader.loadPDF(pdf)) {
            assertThat(new PDFTextStripper().getText(document)).contains("Ticket đang mở: 1", "Ticket quá hạn: 1");
        }
        byte[] xlsx = mvc.perform(get(API + "/reports/export")
                        .param("to", yesterday)
                        .param("format", "xlsx")
                        .with(manager()))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray();
        try (var workbook = new XSSFWorkbook(new java.io.ByteArrayInputStream(xlsx))) {
            var summary = workbook.getSheet("Tổng quan");
            assertThat(summary.getRow(5).getCell(0).getStringCellValue()).isEqualTo("Ticket đang mở: 1");
            assertThat(summary.getRow(6).getCell(0).getStringCellValue()).isEqualTo("Ticket quá hạn: 1");
        }
    }

    @Test
    void dashboardUsesDepartmentAtTheEndOfEachPeriod() throws Exception {
        var zone = ZoneId.of("Asia/Ho_Chi_Minh");
        LocalDate today = LocalDate.now(zone);
        LocalDate beforeTransfer = today.minusDays(2);
        LocalDate betweenTransfers = today.minusDays(1);
        Instant firstTransfer = betweenTransfers.atStartOfDay(zone).toInstant();
        Instant secondTransfer = today.atStartOfDay(zone).toInstant();
        UUID management = department("MANAGEMENT");
        UUID managementHead = account("MANAGER", "QM_DEPT_HEAD", management);
        UUID ticket = jdbc.queryForObject(
                """
                INSERT INTO qm_ticket(title,department_id,severity,created_at,sla_due_at)
                VALUES ('Kiểm tra phòng',?,'MEDIUM',?,?) RETURNING id
                """,
                UUID.class,
                management,
                Timestamp.from(firstTransfer.minusSeconds(7200)),
                Timestamp.from(firstTransfer.minusSeconds(3600)));
        jdbc.update(
                """
                INSERT INTO qm_ticket_event(ticket_id,type,payload,created_at)
                SELECT ?, 'UPDATED', jsonb_build_object('previousDepartmentId', previous.id,
                    'previousDepartment', previous.name_vi, 'departmentId', target.id, 'department', target.name_vi), occurred_at
                FROM (VALUES (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS timestamptz)),
                             (CAST(? AS uuid),CAST(? AS uuid),CAST(? AS timestamptz))) AS transfer(source,destination,occurred_at)
                JOIN qm_department previous ON previous.id=source JOIN qm_department target ON target.id=destination
                """,
                ticket,
                frontOffice,
                housekeeping,
                Timestamp.from(firstTransfer),
                housekeeping,
                management,
                Timestamp.from(secondTransfer));

        mvc.perform(get(API + "/dashboard")
                        .param("from", betweenTransfers.toString())
                        .param("to", betweenTransfers.toString())
                        .with(user(unrelated.toString()).roles("RECEPTIONIST")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.previous.openTickets").value(1))
                .andExpect(jsonPath("$.data.previous.overdueTickets").value(1))
                .andExpect(jsonPath("$.data.current.openTickets").value(0));
        mvc.perform(get(API + "/dashboard")
                        .param("from", betweenTransfers.toString())
                        .param("to", betweenTransfers.toString())
                        .with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.previous.openTickets").value(0))
                .andExpect(jsonPath("$.data.current.openTickets").value(1))
                .andExpect(jsonPath("$.data.current.overdueTickets").value(1));
        mvc.perform(get(API + "/dashboard")
                        .param("from", today.toString())
                        .param("to", today.toString())
                        .with(user(managementHead.toString()).roles("MANAGER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.previous.openTickets").value(0))
                .andExpect(jsonPath("$.data.current.openTickets").value(1));
        mvc.perform(get(API + "/dashboard")
                        .param("from", beforeTransfer.toString())
                        .param("to", beforeTransfer.toString())
                        .with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.current.openTickets").value(1))
                .andExpect(jsonPath("$.data.current.overdueTickets").value(1));
    }

    @Test
    void dashboardUsesScopedQuotesAndHistoricalTicketStatus() throws Exception {
        UUID withComplaint = createReview(2, "Phòng có bụi. guest@example.test");
        stub(aspects(CLEAN, SERVICE));
        worker.runOnce();
        jdbc.update("UPDATE qm_review SET created_at=now()-interval '1 day' WHERE id=?", withComplaint);
        aggregation.refresh();
        LocalDate today = LocalDate.now(java.time.ZoneId.of("Asia/Ho_Chi_Minh"));
        UUID old = jdbc.queryForObject(
                """
                INSERT INTO qm_ticket(title,department_id,severity,sla_due_at,created_at,status,root_cause,action_taken,resolved_at)
                VALUES ('Lỗi kiểm tra',?,'MEDIUM',now()-interval '3 days',now()-interval '4 days',
                    'RESOLVED','Thiếu hồ sơ','Đã kiểm tra',now()) RETURNING id
                """,
                UUID.class,
                housekeeping);
        jdbc.update(
                """
                INSERT INTO qm_ticket_event(ticket_id,type,payload)
                VALUES (?,'STATUS_CHANGED','{"from":"IN_PROGRESS","to":"RESOLVED"}')
                """,
                old);
        mvc.perform(get(API + "/dashboard")
                        .param("from", today.minusDays(1).toString())
                        .param("to", today.toString())
                        .with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.current.reviews").value(1))
                .andExpect(jsonPath("$.data.current.openTickets").value(2))
                .andExpect(jsonPath("$.data.previous.openTickets").value(1))
                .andExpect(jsonPath("$.data.previous.overdueTickets").value(1))
                .andExpect(jsonPath("$.data.complaints.length()").value(1))
                .andExpect(jsonPath("$.data.complaints[0].excerpt").value("Phòng có bụi. [EMAIL]"))
                .andExpect(jsonPath("$.data.alerts.length()").value(2));
        mvc.perform(get(API + "/aspects/catalog").with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.code=='SERVICE#GENERAL')]").isEmpty());
        mvc.perform(get(API + "/reviews")
                        .param("includeSummary", "true")
                        .with(user(head.toString()).roles("HOUSEKEEPER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].aspects.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].ticketStatuses[0]").value("OPEN"));
    }

    @Test
    void reviewReplyDraftIsMaskedAndProtectedFromStaleWrites() throws Exception {
        UUID id = createReview(4, "Phòng tốt");
        mvc.perform(json(
                        put(API + "/reviews/" + id + "/reply-draft").with(manager()),
                        Map.of("version", 0, "text", "Cảm ơn. guest@example.test")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.text").value("Cảm ơn. [EMAIL]"))
                .andExpect(jsonPath("$.data.version").value(1));
        mvc.perform(json(
                        put(API + "/reviews/" + id + "/reply-draft").with(manager()),
                        Map.of("version", 0, "text", "Bản cũ")))
                .andExpect(status().isConflict());
        mvc.perform(json(
                        put(API + "/reviews/" + id + "/reply-draft")
                                .with(user(head.toString()).roles("HOUSEKEEPER")),
                        Map.of("version", 1, "text", "Bản nháp của bộ phận")))
                .andExpect(status().isForbidden());
        mvc.perform(get(API + "/reviews/" + id).with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replyDraft.text").value("Cảm ơn. [EMAIL]"));
    }

    @Test
    void loadsOverviewAndTrendForFiftyThousandReviews() throws Exception {
        jdbc.update(
                """
                INSERT INTO qm_review(source,text_clean,status,analyzed_at,next_attempt_at,created_at)
                SELECT 'CSV','Phòng yên tĩnh','ANALYZED',now(),NULL,now()-((n % 30) * interval '1 day')
                FROM generate_series(1,50000) n
                """);
        jdbc.update(
                """
                INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                SELECT r.id,a.code,'POSITIVE',0.9,? FROM qm_review r
                CROSS JOIN (SELECT code FROM qm_aspect_catalog ORDER BY model_index LIMIT 3) a
                """,
                MODEL);
        aggregation.refresh();
        long started = System.nanoTime();
        mvc.perform(get(API + "/overview").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviews").value(50000))
                .andExpect(jsonPath("$.data.score").value(1.0));
        mvc.perform(get(API + "/aspects/scores").with(manager()).param("groupBy", "week"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].score").value(1.0));
        double elapsedMs = (System.nanoTime() - started) / 1_000_000.0;
        System.out.printf(java.util.Locale.ROOT, "quality_overview_and_trend_50k_ms=%.2f%n", elapsedMs);
        long dashboardStarted = System.nanoTime();
        mvc.perform(get(API + "/dashboard").with(manager()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.current.reviews").value(50000))
                .andExpect(jsonPath("$.data.current.score").value(1.0));
        System.out.printf(
                java.util.Locale.ROOT,
                "quality_dashboard_50k_ms=%.2f%n",
                (System.nanoTime() - dashboardStarted) / 1_000_000.0);
    }

    @Test
    void rejectsInvalidInputAndAccountAdministrators() throws Exception {
        UUID accountAdmin = account("ADMIN", "QM_ADMIN", null);
        mvc.perform(get(API + "/settings/aspects")
                        .with(user(accountAdmin.toString()).roles("ADMIN")))
                .andExpect(status().isForbidden());
        mvc.perform(get(API + "/reviews").with(manager()).param("page", "invalid"))
                .andExpect(status().isBadRequest());
        mvc.perform(get(API + "/reviews").with(manager()).param("page", "2147483647"))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        put(API + "/settings/aspects").with(admin()),
                        java.util.List.of(Map.of(
                                "label", "Tên mới", "departmentId", housekeeping, "critical", false, "active", true))))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        put(API + "/settings/alert-rules/91000000-0000-4000-8000-000000000001")
                                .with(admin()),
                        Map.of(
                                "code",
                                "LOW_RATING",
                                "name",
                                "Điểm thấp",
                                "type",
                                "LOW_RATING",
                                "params",
                                Map.of(),
                                "severity",
                                "LOW",
                                "enabled",
                                false)))
                .andExpect(status().isBadRequest());
        mvc.perform(json(
                        post(API + "/reviews").with(manager()),
                        Map.of("text", "robin. chỗ đỗ xe rộng. robin@example.test", "guestName", "Robin", "rating", 5)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.text").value("[TÊN KHÁCH]. chỗ đỗ xe rộng. [EMAIL]"));
    }

    private com.github.tomakehurst.wiremock.client.MappingBuilder getRequested(String path) {
        return com.github.tomakehurst.wiremock.client.WireMock.get(path)
                .willReturn(okJson("{\"status\":\"ready\",\"model_version\":\"" + MODEL + "\"}"));
    }

    private void rule(String id, String code, Map<String, Object> params) throws Exception {
        mvc.perform(json(
                        put(API + "/settings/alert-rules/" + id).with(admin()),
                        Map.of(
                                "code",
                                code,
                                "name",
                                "Cảnh báo theo kỳ",
                                "type",
                                code,
                                "params",
                                params,
                                "severity",
                                "HIGH",
                                "enabled",
                                true)))
                .andExpect(status().isOk());
    }

    private void due(UUID id) {
        jdbc.update("UPDATE qm_review SET next_attempt_at=now()-interval '1 second' WHERE id=?", id);
    }

    private static MockMultipartFile csv(String content) {
        return new MockMultipartFile("file", "reviews.csv", "text/csv", content.getBytes(StandardCharsets.UTF_8));
    }

    private static String sign(String source, String body) throws Exception {
        var mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec("test-webhook-secret".getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        return "sha256="
                + HexFormat.of().formatHex(mac.doFinal((source + "\n" + body).getBytes(StandardCharsets.UTF_8)));
    }

    private void stub(String result) {
        ABSA.stubFor(
                com.github.tomakehurst.wiremock.client.WireMock.post(ANALYZE).willReturn(okJson(response(result))));
    }

    private static String response(String results) {
        return "{\"model_version\":\"" + MODEL + "\",\"results\":[" + results + "]}";
    }

    private static String aspects(String... codes) {
        return "{\"aspects\":["
                + java.util.Arrays.stream(codes)
                        .map(code -> "{\"aspect\":\"" + code + "\",\"sentiment\":\"NEGATIVE\",\"confidence\":0.92}")
                        .collect(java.util.stream.Collectors.joining(","))
                + "]}";
    }

    private record PmsStay(UUID guest, UUID booking, UUID room) {}

    private PmsStay pmsStay() {
        return pmsStay(jdbc.queryForObject("SELECT id FROM rooms ORDER BY room_number LIMIT 1", UUID.class));
    }

    private PmsStay pmsStay(UUID room) {
        UUID guest = jdbc.queryForObject(
                "INSERT INTO users(full_name,email) VALUES ('Mary Anne',?) RETURNING id",
                UUID.class,
                UUID.randomUUID() + "@example.test");
        UUID booking = jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,booked_by,room_type_id,assigned_room_id,check_in_date,check_out_date,
                    checked_out_at,status,total_amount,created_at)
                SELECT ?,?,room_type_id,id,current_date-3,current_date,now()-interval '1 hour','CHECKED_OUT',0,now()
                FROM rooms WHERE id=? RETURNING id
                """,
                UUID.class,
                "BK-PMS-" + UUID.randomUUID(),
                guest,
                room);
        return new PmsStay(guest, booking, room);
    }

    private UUID submitPmsReview(PmsStay stay, int rating, String comment) throws Exception {
        return uuid(mvc.perform(json(
                        post("/api/v1/bookings/" + stay.booking() + "/reviews")
                                .with(user(stay.guest().toString()).roles()),
                        new CreateReviewRequest(rating, comment)))
                .andExpect(status().isCreated())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
    }

    private UUID importedReview(UUID source) {
        return jdbc.queryForObject(
                "SELECT id FROM qm_review WHERE source='PMS_REVIEW' AND external_id=?", UUID.class, source.toString());
    }

    private UUID createCategoryRoom(String category, String roomNo) {
        return jdbc.queryForObject(
                """
                WITH room_type AS (
                    INSERT INTO room_types(code,name,category_id,base_price,max_guests,capacity_adults,created_at)
                    SELECT ?,?,id,1000000,2,2,now() FROM room_categories WHERE code=? RETURNING id
                )
                INSERT INTO rooms(room_type_id,room_number,floor,created_at)
                SELECT id,?,1,now() FROM room_type RETURNING id
                """,
                UUID.class,
                roomNo,
                roomNo,
                category,
                roomNo);
    }

    private UUID createRoomReview(String roomNo, String text) throws Exception {
        return uuid(mvc.perform(json(
                        post(API + "/reviews").with(manager()), Map.of("rating", 5, "text", text, "roomNo", roomNo)))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
    }

    private UUID createReview(int rating, String text) throws Exception {
        return uuid(mvc.perform(json(post(API + "/reviews").with(manager()), Map.of("rating", rating, "text", text)))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsByteArray());
    }

    private UUID uuid(byte[] response) {
        return UUID.fromString(json.readTree(response).path("data").path("id").asText());
    }

    private MockHttpServletRequestBuilder json(MockHttpServletRequestBuilder request, Object value) {
        return request.contentType(MediaType.APPLICATION_JSON).content(json.writeValueAsBytes(value));
    }

    private UUID department(String code) {
        return jdbc.queryForObject("SELECT id FROM qm_department WHERE code=?", UUID.class, code);
    }

    private UUID account(String pmsRole, String qualityRole, UUID department) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO users(id,full_name,email) VALUES (?,'Nhân sự kiểm thử',?)", id, id + "@example.test");
        jdbc.update("INSERT INTO user_roles(user_id,role_id) SELECT ?,id FROM roles WHERE code=?", id, pmsRole);
        jdbc.update(
                "INSERT INTO qm_membership(user_id,role,department_id) VALUES (?,?,?)", id, qualityRole, department);
        return id;
    }

    private org.springframework.test.web.servlet.request.RequestPostProcessor manager() {
        return user(manager.toString()).roles("MANAGER");
    }

    private org.springframework.test.web.servlet.request.RequestPostProcessor admin() {
        return user(admin.toString()).roles("MANAGER");
    }
}
