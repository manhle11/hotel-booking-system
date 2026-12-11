package com.hanbay.hotel.quality;

import static com.github.tomakehurst.wiremock.client.WireMock.*;
import static org.assertj.core.api.Assertions.assertThat;

import com.github.tomakehurst.wiremock.WireMockServer;
import com.hanbay.hotel.authentication.domain.enums.RoleCode;
import com.hanbay.hotel.authentication.repository.RoleRepository;
import com.hanbay.hotel.authentication.service.AccessTokenRevocationService;
import com.hanbay.hotel.authentication.service.AuthenticationRateLimitService;
import com.hanbay.hotel.authentication.service.impl.JwtService;
import com.hanbay.hotel.quality.rules.RuleEngine;
import com.hanbay.hotel.quality.service.QualityAggregation;
import com.hanbay.hotel.user.domain.User;
import com.hanbay.hotel.user.repository.UserRepository;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Clock;
import java.time.LocalDate;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVRecord;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfSystemProperty;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.ObjectMapper;

@Testcontainers(disabledWithoutDocker = true)
@EnabledIfSystemProperty(named = "quality.e2e", matches = "true")
@DirtiesContext
@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = {
            "booking.expiration.cron=-",
            "quality.enabled=true",
            "quality.aggregation.cron=-",
            "quality.rules.frequency-cron=-",
            "quality.rules.score-drop-cron=-",
            "app.cors.allowed-origins=http://127.0.0.1:5184",
            "debug=false",
            "logging.level.root=WARN"
        })
class QualityBrowserIntegrationTest {
    @Container
    static final PostgreSQLContainer POSTGRES = new PostgreSQLContainer("pgvector/pgvector:pg17");

    private static final WireMockServer ABSA = new WireMockServer(0);
    private static final String ABSA_URL = System.getProperty("quality.e2e.absa-url", "");

    @DynamicPropertySource
    static void configure(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        if (ABSA_URL.isBlank()) {
            if (!ABSA.isRunning()) ABSA.start();
            registry.add("absa.base-url", ABSA::baseUrl);
            registry.add("quality.worker.cron", () -> "*/2 * * * * *");
        } else {
            registry.add("absa.base-url", () -> ABSA_URL);
            registry.add("quality.worker.cron", () -> "*/30 * * * * *");
        }
    }

    @LocalServerPort
    int port;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    UserRepository users;

    @Autowired
    RoleRepository roles;

    @Autowired
    JwtService jwt;

    @Autowired
    Clock clock;

    @Autowired
    ObjectMapper json;

    @Autowired
    QualityAggregation aggregation;

    @Autowired
    RuleEngine rules;

    @MockitoBean
    AccessTokenRevocationService revocations;

    @MockitoBean
    AuthenticationRateLimitService limits;

    @AfterAll
    static void stopAbsa() {
        if (ABSA.isRunning()) ABSA.stop();
    }

    @Test
    void staffCanAnalyzeReviewAndGuestCanCompleteSurvey() throws Exception {
        if (ABSA.isRunning())
            ABSA.stubFor(
                    post("/v1/analyze")
                            .willReturn(
                                    okJson(
                                            """
                {"model_version":"visobert-absa-hotel@91153b139fdd48e90a097c8b083d9e64a6a25a3d",
                 "results":[{"aspects":[{"aspect":"ROOMS#CLEANLINESS","sentiment":"NEGATIVE","confidence":0.68}]}]}
                """)));
        User manager = users.saveAndFlush(User.builder()
                .fullName("Quản lý chất lượng")
                .email("quality-fixture@example.test")
                .roles(Set.of(roles.findByCode(RoleCode.MANAGER).orElseThrow()))
                .build());
        jdbc.update("INSERT INTO qm_membership(user_id,role) VALUES (?,'QM_ADMIN')", manager.getId());
        var today = LocalDate.now(clock);
        int seeded = seed(today);
        if (Boolean.parseBoolean(System.getenv("QUALITY_DASHBOARD_PERF"))) {
            jdbc.update(
                    """
                    WITH extra_reviews AS (
                        INSERT INTO qm_review(source,text_clean,rating,status,analyzed_at,next_attempt_at,created_at)
                        SELECT 'CSV','Phòng yên tĩnh',4,'ANALYZED',now(),NULL,now()-((n % 30) * interval '1 day')
                        FROM generate_series(1, ?) n
                        RETURNING id
                    )
                    INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                    SELECT r.id,a.code,'POSITIVE',0.9,? FROM extra_reviews r
                    CROSS JOIN (SELECT code FROM qm_aspect_catalog ORDER BY model_index LIMIT 3) a
                    """,
                    50_000 - seeded, "visobert-absa-hotel@91153b139fdd48e90a097c8b083d9e64a6a25a3d");
            seeded = 50_000;
        }
        aggregation.refresh();
        String survey = establishSurveyToken();

        var playwright = new ProcessBuilder("node", "scripts/quality-live-e2e.mjs")
                .directory(Path.of("../client").toFile())
                .redirectErrorStream(true);
        var output = Files.createTempFile("quality-playwright-", ".log");
        Process process = playwright.redirectOutput(output.toFile()).start();
        try {
            try (var input = process.getOutputStream()) {
                json.writeValue(
                        input,
                        Map.of(
                                "backend", "http://127.0.0.1:" + port,
                                "token", jwt.generateAccessToken(manager),
                                "user",
                                        Map.of(
                                                "id",
                                                manager.getId(),
                                                "fullName",
                                                manager.getFullName(),
                                                "email",
                                                manager.getEmail()),
                                "from", today.minusDays(89).toString(),
                                "to", today.toString(),
                                "survey", survey,
                                "seeded", seeded,
                                "realAbsa", !ABSA_URL.isBlank(),
                                "screenshots", System.getProperty("quality.screenshots", "")));
            }
            boolean audit = System.getenv("QUALITY_AXE_PATH") != null;
            assertThat(process.waitFor(audit ? 180 : 100, TimeUnit.SECONDS))
                    .as("Playwright quality đã hoàn tất")
                    .isTrue();
            assertThat(process.exitValue()).as("%s", Files.readString(output)).isZero();
            if (!ABSA_URL.isBlank() || audit || seeded == 50_000) System.out.print(Files.readString(output));
        } finally {
            if (process.isAlive()) process.destroyForcibly();
            Files.deleteIfExists(output);
        }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM qm_review WHERE source='SURVEY'", Integer.class))
                .isEqualTo(1);
    }

    private int seed(LocalDate today) throws Exception {
        String file = System.getProperty("quality.seed.csv", "");
        if (file.isBlank()) {
            UUID id = insertExample(today.minusDays(1), "demo-case", "Sàn phòng còn bụi.", 3);
            insertAspect(id, "ROOMS#CLEANLINESS", "NEGATIVE", 0.65);
            rules.onReview(id);
            return 1;
        }

        List<CSVRecord> samples = records(Path.of(file));
        List<CSVRecord> source = records(Path.of("../absa-service/data/VLSP2018-ABSA-Hotel.csv"));
        var codes = jdbc.queryForList("SELECT code FROM qm_aspect_catalog ORDER BY model_index", String.class);
        var showAlerts = new ArrayList<UUID>();
        int sequence = 0;
        for (var row : samples) {
            String id = row.get("external_id");
            var original = source.get(Integer.parseInt(id.substring(id.lastIndexOf('-') + 1)) - 1);
            LocalDate day = LocalDate.parse(row.get("review_date"));
            int negatives = (int) codes.stream()
                    .filter(code -> original.get(code).equals("2"))
                    .count();
            UUID review = insertExample(day, id, row.get("text"), negatives > 0 ? (negatives > 1 ? 2 : 3) : 5);
            for (String code : codes) {
                String sentiment =
                        switch (original.get(code)) {
                            case "1" -> "POSITIVE";
                            case "2" -> "NEGATIVE";
                            case "3" -> "NEUTRAL";
                            default -> null;
                        };
                if (sentiment != null) insertAspect(review, code, sentiment, 0.62 + ((sequence * 13) % 35) / 100.0);
            }
            sequence++;
            if (negatives > 0 && !day.isBefore(today.minusDays(14))) showAlerts.add(review);
        }
        showAlerts.stream().limit(12).forEach(rules::onReview);
        return samples.size();
    }

    private static List<CSVRecord> records(Path file) throws Exception {
        try (var reader = Files.newBufferedReader(file);
                var parsed = CSVFormat.DEFAULT
                        .builder()
                        .setHeader()
                        .setSkipHeaderRecord(true)
                        .get()
                        .parse(reader)) {
            return parsed.getRecords();
        }
    }

    private UUID insertExample(LocalDate day, String external, String content, int rating) {
        var at = java.sql.Timestamp.from(day.atStartOfDay(clock.getZone()).toInstant());
        return jdbc.queryForObject(
                """
                INSERT INTO qm_review(source,external_id,text_clean,rating,status,analyzed_at,created_at,next_attempt_at)
                VALUES ('CSV',?,?,?,'ANALYZED',?,?,NULL) RETURNING id
                """,
                UUID.class,
                external,
                content,
                rating,
                at,
                at);
    }

    private void insertAspect(UUID review, String code, String sentiment, double confidence) {
        jdbc.update(
                """
                INSERT INTO qm_review_aspect(review_id,aspect_code,sentiment,confidence,model_version)
                VALUES (?,?,?,?,'fixture-vlsp2018')
                """,
                review,
                code,
                sentiment,
                confidence);
    }

    private String establishSurveyToken() throws Exception {
        UUID booking = jdbc.queryForObject(
                """
                INSERT INTO bookings(booking_code,room_type_id,check_in_date,check_out_date,status,total_amount,created_at)
                VALUES ('QM-E2E-SURVEY',(SELECT id FROM room_types LIMIT 1),current_date-3,current_date-1,'CHECKED_OUT',0,now())
                RETURNING id
                """,
                UUID.class);
        byte[] random = new byte[32];
        new java.security.SecureRandom().nextBytes(random);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(random);
        String hash = HexFormat.of()
                .formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        jdbc.update(
                """
                INSERT INTO qm_survey_token(token_hash,booking_id,expires_at,created_at)
                VALUES (?,?,now()+interval '1 hour',now()-interval '1 minute')
                """,
                hash,
                booking);
        return token;
    }
}
