package com.hanbay.hotel.quality.rules;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.notify.NotificationService;
import com.hanbay.hotel.quality.repository.QualityRepository;
import com.hanbay.hotel.quality.service.QualityTicketRouting;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class RuleEngine {
    private final QualityRepository store;
    private final NotificationService notifications;
    private final Clock clock;

    public record Decision(String ruleCode, String aspect, UUID department, Severity severity, int slaHours) {}

    public List<Decision> evaluate(Integer rating, List<Aspect> aspects, List<Rule> rules, UUID fallback) {
        List<Decision> decisions = new ArrayList<>();
        var negatives = aspects.stream()
                .filter(a -> a.effective() == Sentiment.NEGATIVE)
                .toList();
        UUID primary = QualityTicketRouting.primaryDepartment(negatives).orElse(fallback);
        for (var rule : rules) {
            if (!rule.enabled() && !rule.code().equals("LOW_RATING")) continue;
            switch (rule.type()) {
                case LOW_RATING -> {
                    if (rating != null && rating <= 3)
                        decisions.add(new Decision(rule.code(), null, primary, rule.severity(), 24));
                }
                case CRITICAL_NEGATIVE -> negatives.stream()
                        .filter(Aspect::critical)
                        .forEach(a -> decisions.add(
                                new Decision(rule.code(), a.code(), a.departmentId(), Severity.HIGH, 24)));
                case MULTI_NEGATIVE -> {
                    if (negatives.size() >= number(rule, "min_count", 2))
                        decisions.add(new Decision(rule.code(), null, primary, rule.severity(), 24));
                }
                default -> {}
            }
        }
        return decisions;
    }

    @Transactional
    public void onReview(UUID review) {
        var ratings = store.jdbc()
                .queryForList(
                        "SELECT rating FROM qm_review WHERE id=:id FOR UPDATE", Map.of("id", review), Integer.class);
        if (ratings.isEmpty()) return;
        UUID fallback = store.managementDepartment();
        var rules = store.rules();
        for (var decision : evaluate(ratings.get(0), store.routingAspects(review), rules, fallback)) {
            var rule = rules.stream()
                    .filter(r -> r.code().equals(decision.ruleCode()))
                    .findFirst()
                    .orElseThrow();
            UUID ticket = create(decision, rule, review, null, null);
            if (ticket != null && rule.type() == RuleType.LOW_RATING && !fallback.equals(decision.department())) {
                routeProvisionalTicket(ticket, fallback, decision.department());
            }
        }
    }

    private void routeProvisionalTicket(UUID ticket, UUID fallback, UUID target) {
        var now = clock.instant();
        int changed = store.jdbc()
                .update(
                        """
                UPDATE qm_ticket SET department_id=:target,version=version+1,updated_at=:now
                WHERE id=:ticket AND department_id=:fallback AND version=0
                    AND created_by IS NULL AND assignee_id IS NULL AND status='OPEN'
                """,
                        Map.of("ticket", ticket, "fallback", fallback, "target", target, "now", Timestamp.from(now)));
        if (changed == 1) {
            store.event(
                    ticket,
                    null,
                    "UPDATED",
                    Map.of(
                            "previousDepartment",
                            store.departmentName(fallback),
                            "department",
                            store.departmentName(target)),
                    now);
            notifications.enqueue(ticket);
        }
    }

    public UUID create(Decision decision, Rule rule, UUID review, LocalDate start, LocalDate end) {
        var now = clock.instant();
        String key = review != null
                ? "review:" + review + ":" + Objects.toString(decision.aspect(), "SUMMARY")
                : "period:" + rule.id() + ":" + decision.aspect() + ":" + decision.department() + ":" + start + ":"
                        + end;
        var p = new MapSqlParameterSource()
                .addValue("title", rule.name())
                .addValue("review", review)
                .addValue("aspect", decision.aspect())
                .addValue("dept", decision.department())
                .addValue("rule", rule.id())
                .addValue("start", start)
                .addValue("end", end)
                .addValue("key", key)
                .addValue("severity", decision.severity().name())
                .addValue("now", Timestamp.from(now))
                .addValue("due", Timestamp.from(now.plusSeconds(decision.slaHours() * 3600L)));
        var created = store.jdbc()
                .query(
                        """
                INSERT INTO qm_ticket(title,review_id,aspect_code,department_id,rule_id,period_start,period_end,
                    dedup_key,severity,sla_due_at,created_at,updated_at)
                VALUES (:title,:review,:aspect,:dept,:rule,:start,:end,:key,:severity,:due,:now,:now)
                ON CONFLICT DO NOTHING RETURNING id
                """,
                        p,
                        (rs, n) -> rs.getObject(1, UUID.class));
        if (!created.isEmpty()) {
            UUID id = created.get(0);
            store.event(id, null, "CREATED", Map.of("rule", rule.code()), now);
            notifications.enqueue(id);
            return id;
        }
        // Never duplicate a ticket. Multiple causes are separate deduplicated events.
        var existing = store.jdbc()
                .query(
                        """
                SELECT id FROM qm_ticket WHERE (CAST(:review AS uuid) IS NOT NULL AND review_id=:review
                    AND aspect_code IS NOT DISTINCT FROM CAST(:aspect AS varchar)) OR dedup_key=:key FOR UPDATE
                """,
                        p,
                        (rs, n) -> rs.getObject(1, UUID.class));
        if (existing.isEmpty()) return null;
        UUID id = existing.get(0);
        int count = store.jdbc()
                .queryForObject(
                        "SELECT count(*) FROM qm_ticket_event WHERE ticket_id=:id AND payload->>'rule'=:code",
                        p.addValue("id", id).addValue("code", rule.code()),
                        Integer.class);
        if (count == 0) {
            store.jdbc()
                    .update(
                            """
                    UPDATE qm_ticket SET severity=CASE
                        WHEN severity='CRITICAL' OR severity='HIGH' AND :severity<>'CRITICAL' THEN severity
                        WHEN :severity='LOW' THEN severity ELSE :severity END,
                        sla_due_at=LEAST(sla_due_at,:due),updated_at=:now,version=version+1 WHERE id=:id
                    """,
                            p);
            store.event(id, null, "RULE_TRIGGERED", Map.of("rule", rule.code()), now);
        }
        return id;
    }

    public static int number(Rule rule, String key, int fallback) {
        Object value = rule.params().get(key);
        return value instanceof Number n ? n.intValue() : fallback;
    }
}
