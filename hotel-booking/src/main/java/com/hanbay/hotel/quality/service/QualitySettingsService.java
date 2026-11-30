package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.quality.client.AbsaClient;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.notify.NotificationService;
import com.hanbay.hotel.quality.repository.QualityRepository;
import com.hanbay.hotel.quality.rules.PeriodicQualityRules;
import com.hanbay.hotel.quality.rules.RuleEngine;
import jakarta.validation.Validator;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class QualitySettingsService {
    private final QualityRepository store;
    private final QualityAccess access;
    private final QualityTextSanitizer text;
    private final AbsaClient absa;
    private final Clock clock;
    private final Validator validator;
    private final NotificationService notifications;
    private final PeriodicQualityRules periodic;

    public record NotificationPreferences(boolean emailEnabled, boolean emailConfigured) {}

    public NotificationPreferences notificationPreferences() {
        access.admin();
        return new NotificationPreferences(notifications.emailEnabled(), notifications.emailConfigured());
    }

    @Transactional
    public NotificationPreferences updateNotificationPreferences(boolean emailEnabled) {
        access.admin();
        store.jdbc()
                .update(
                        "UPDATE qm_notification_preferences SET email_enabled=:enabled WHERE singleton",
                        Map.of("enabled", emailEnabled));
        return notificationPreferences();
    }

    public record RulePreview(LocalDate from, LocalDate to, long matches) {}

    public RulePreview preview(RuleSetting request) {
        access.admin();
        LocalDate today = LocalDate.now(clock);
        LocalDate from = today.minusDays(29);
        validate(request);
        if (!request.enabled()) return new RulePreview(from, today, 0);
        var rule = new Rule(
                null, request.code(), request.name(), request.type(), request.params(), request.severity(), true);
        long matched =
                switch (request.type()) {
                    case FREQUENCY, SCORE_DROP -> {
                        int days = RuleEngine.number(rule, "days", 7);
                        yield from.datesUntil(today.plusDays(1))
                                .filter(day ->
                                        rule.type() == RuleType.FREQUENCY || day.getDayOfWeek() == DayOfWeek.MONDAY)
                                .mapToLong(day -> periodic.matches(rule, day.minusDays(days), day)
                                        .size())
                                .sum();
                    }
                    case LOW_RATING, CRITICAL_NEGATIVE, MULTI_NEGATIVE -> previewReviews(rule, from, today);
                };
        return new RulePreview(from, today, matched);
    }

    private long previewReviews(Rule rule, LocalDate from, LocalDate today) {
        var p = new MapSqlParameterSource()
                .addValue(
                        "start",
                        Timestamp.from(from.atStartOfDay(clock.getZone()).toInstant()))
                .addValue(
                        "end",
                        Timestamp.from(
                                today.plusDays(1).atStartOfDay(clock.getZone()).toInstant()))
                .addValue("minimum", RuleEngine.number(rule, "min_count", 2));
        String query =
                switch (rule.type()) {
                    case LOW_RATING -> "SELECT count(*) FROM qm_review r WHERE r.rating<=3 AND r.created_at>=:start AND r.created_at<:end";
                    case CRITICAL_NEGATIVE -> """
                    SELECT count(*) FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                    JOIN qm_review r ON r.id=a.review_id WHERE c.active AND c.is_critical AND r.created_at>=:start
                    AND r.created_at<:end AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                    """;
                    case MULTI_NEGATIVE -> """
                    SELECT count(*) FROM (
                        SELECT r.id FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                        JOIN qm_review r ON r.id=a.review_id WHERE c.active AND r.created_at>=:start
                        AND r.created_at<:end AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                        GROUP BY r.id HAVING count(*)>=:minimum
                    ) matches
                    """;
                    default -> throw new IllegalArgumentException("Periodic rules have their own preview");
                };
        return store.jdbc().queryForObject(query, p, Long.class);
    }

    public List<Catalog> catalog() {
        access.admin();
        return store.catalog();
    }

    public List<Rule> rules() {
        access.admin();
        return store.rules();
    }

    public Map<String, Object> health() {
        access.admin();
        return absa.health();
    }

    public List<Map<String, Object>> departments() {
        Scope scope = access.require();
        return store.jdbc()
                .queryForList(
                        "SELECT id,code,name_vi AS \"name\",active FROM qm_department WHERE (:global OR id=:dept) ORDER BY code",
                        store.params(scope));
    }

    public Scope capabilities() {
        return access.require();
    }

    @Transactional
    public List<Catalog> updateCatalog(List<AspectSetting> requests) {
        access.admin();
        if (requests.isEmpty()
                || requests.size() > 34
                || requests.stream()
                        .anyMatch(item ->
                                item == null || !validator.validate(item).isEmpty())
                || requests.stream().map(AspectSetting::code).distinct().count() != requests.size())
            throw QualityException.invalid("Mapping khía cạnh không hợp lệ");
        for (var item : requests.stream()
                .sorted(Comparator.comparing(AspectSetting::code))
                .toList()) {
            String label = text.clean(item.label());
            if (label.isBlank() || label.length() > 150) throw QualityException.invalid("Tên khía cạnh không hợp lệ");
            int dept = store.jdbc()
                    .queryForObject(
                            "SELECT count(*) FROM qm_department WHERE id=:id AND active",
                            Map.of("id", item.departmentId()),
                            Integer.class);
            if (dept != 1) throw QualityException.invalid("Bộ phận không hoạt động");
            int changed = store.jdbc()
                    .update(
                            "UPDATE qm_aspect_catalog SET label_vi=:label,department_id=:dept,is_critical=:critical,active=:active,updated_at=:now WHERE code=:code",
                            new MapSqlParameterSource()
                                    .addValue("code", item.code())
                                    .addValue("label", label)
                                    .addValue("dept", item.departmentId())
                                    .addValue("critical", item.critical())
                                    .addValue("active", item.active())
                                    .addValue("now", Timestamp.from(clock.instant())));
            if (changed != 1) throw QualityException.missing();
        }
        return store.catalog();
    }

    @Transactional
    public Rule save(UUID id, RuleSetting request) {
        access.admin();
        validate(request);
        if (id != null
                && store.rules().stream()
                        .anyMatch(r -> r.id().equals(id) && r.code().equals("LOW_RATING"))
                && !request.code().equals("LOW_RATING")) {
            throw QualityException.invalid("Không thể đổi mã luật LOW_RATING mặc định");
        }
        String name = text.clean(request.name());
        if (name.isBlank() || name.length() > 150) throw QualityException.invalid("Tên luật không hợp lệ");
        var p = new MapSqlParameterSource()
                .addValue("id", id == null ? UUID.randomUUID() : id)
                .addValue("code", request.code())
                .addValue("name", name)
                .addValue("type", request.type().name())
                .addValue("params", store.json(request.params()))
                .addValue(
                        "severity",
                        request.type() == RuleType.CRITICAL_NEGATIVE
                                ? "HIGH"
                                : request.severity().name())
                .addValue("enabled", request.enabled())
                .addValue("now", Timestamp.from(clock.instant()));
        if (id == null) {
            var existing = store.rules().stream().anyMatch(r -> r.code().equals(request.code()));
            if (existing) throw QualityException.conflict();
            store.jdbc()
                    .update(
                            "INSERT INTO qm_alert_rule(id,code,name,type,params,severity,enabled,created_at,updated_at) VALUES (:id,:code,:name,:type,CAST(:params AS jsonb),:severity,:enabled,:now,:now)",
                            p);
        } else {
            if (store.rules().stream().anyMatch(r -> r.code().equals(request.code()) && !r.id().equals(id)))
                throw QualityException.conflict();
            int changed = store.jdbc()
                    .update(
                            "UPDATE qm_alert_rule SET code=:code,name=:name,type=:type,params=CAST(:params AS jsonb),severity=:severity,enabled=:enabled,updated_at=:now WHERE id=:id",
                            p);
            if (changed != 1) throw QualityException.missing();
        }
        return store.rules().stream()
                .filter(r -> r.id().equals(p.getValue("id")))
                .findFirst()
                .orElseThrow();
    }

    public static void validate(RuleSetting request) {
        if (!request.code().matches("[A-Z][A-Z0-9_]{0,49}")) throw QualityException.invalid("Mã luật không hợp lệ");
        if (request.code().equals("LOW_RATING") && (request.type() != RuleType.LOW_RATING || !request.enabled())) {
            throw QualityException.invalid("Luật LOW_RATING mặc định luôn hoạt động");
        }
        if (!request.enabled() && request.params().isEmpty()) return;
        Set<String> keys =
                switch (request.type()) {
                    case LOW_RATING -> Set.of("max_rating");
                    case CRITICAL_NEGATIVE -> Set.of("sla_hours");
                    case MULTI_NEGATIVE -> Set.of("min_count");
                    case FREQUENCY -> Set.of("count", "days");
                    case SCORE_DROP -> Set.of("drop", "days");
                };
        if (!keys.containsAll(request.params().keySet())
                || !request.params().keySet().containsAll(keys))
            throw QualityException.invalid("Tham số luật không hợp lệ");
        for (var entry : request.params().entrySet()) {
            if (!(entry.getValue() instanceof Number number) || !Double.isFinite(number.doubleValue()))
                throw QualityException.invalid("Tham số luật phải là số");
            double n = number.doubleValue();
            if (entry.getKey().equals("drop")) {
                if (n <= 0 || n > 2) throw QualityException.invalid("Mức giảm phải trong (0,2]");
            } else if (n != Math.rint(n) || n < 1 || n > (entry.getKey().equals("days") ? 365 : 1000))
                throw QualityException.invalid("Ngưỡng luật không hợp lệ");
        }
        if (request.type() == RuleType.LOW_RATING && ((Number) request.params().get("max_rating")).intValue() != 3)
            throw QualityException.invalid("LOW_RATING luôn bảo vệ đánh giá từ ba sao trở xuống");
        if (request.type() == RuleType.CRITICAL_NEGATIVE
                && ((Number) request.params().get("sla_hours")).intValue() != 24)
            throw QualityException.invalid("SLA khía cạnh quan trọng là 24 giờ");
        if (request.type() == RuleType.MULTI_NEGATIVE
                && ((Number) request.params().get("min_count")).intValue() < 2)
            throw QualityException.invalid("Nhiều khía cạnh tiêu cực cần ít nhất hai khía cạnh");
    }
}
