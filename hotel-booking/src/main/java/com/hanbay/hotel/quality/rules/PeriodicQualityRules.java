package com.hanbay.hotel.quality.rules;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.repository.QualityRepository;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class PeriodicQualityRules {
    private final QualityRepository store;
    private final RuleEngine engine;
    private final Clock clock;

    @Value("${quality.enabled:false}")
    private boolean enabled;

    @Scheduled(
            scheduler = "qualityTaskScheduler",
            cron = "${quality.rules.frequency-cron:0 0 7 * * *}",
            zone = "${hotel.stay.zone:Asia/Ho_Chi_Minh}")
    @Transactional
    public void frequency() {
        if (enabled) evaluate(RuleType.FREQUENCY);
    }

    @Scheduled(
            scheduler = "qualityTaskScheduler",
            cron = "${quality.rules.score-drop-cron:0 0 7 * * MON}",
            zone = "${hotel.stay.zone:Asia/Ho_Chi_Minh}")
    @Transactional
    public void scoreDrop() {
        if (enabled) evaluate(RuleType.SCORE_DROP);
    }

    @Transactional
    public int evaluate(RuleType type) {
        int triggered = 0;
        for (var rule : store.rules()) {
            if (!rule.enabled() || rule.type() != type) continue;
            int days = RuleEngine.number(rule, "days", 7);
            LocalDate end = LocalDate.now(clock), start = end.minusDays(days);
            for (var match : matches(rule, start, end)) {
                engine.create(
                        new RuleEngine.Decision(rule.code(), match.aspect(), match.department(), rule.severity(), 24),
                        rule,
                        null,
                        start,
                        end);
                triggered++;
            }
        }
        return triggered;
    }

    public record Match(String aspect, UUID department) {}

    public List<Match> matches(Rule rule, LocalDate start, LocalDate end) {
        int days = (int) java.time.temporal.ChronoUnit.DAYS.between(start, end);
        var p = new MapSqlParameterSource()
                .addValue(
                        "start",
                        Timestamp.from(start.atStartOfDay(clock.getZone()).toInstant()))
                .addValue(
                        "end", Timestamp.from(end.atStartOfDay(clock.getZone()).toInstant()));
        if (rule.type() == RuleType.FREQUENCY) {
            p.addValue("count", RuleEngine.number(rule, "count", 3));
            return store.jdbc()
                    .query(
                            """
                    SELECT a.aspect_code,c.department_id FROM qm_review_aspect a JOIN qm_review r ON r.id=a.review_id
                    JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                    JOIN qm_department d ON d.id=c.department_id AND d.active
                    WHERE r.status='ANALYZED' AND r.created_at>=:start AND r.created_at<:end
                        AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE' AND c.active
                    GROUP BY a.aspect_code,c.department_id HAVING count(*)>=:count
                    """,
                            p,
                            (rs, n) -> new Match(rs.getString(1), rs.getObject(2, UUID.class)));
        }
        p.addValue("drop", ((Number) rule.params().getOrDefault("drop", .3)).doubleValue());
        // Use the daily materialized counts for score drop, as required by PLAN.
        p.addValue("startDay", start).addValue("endDay", end).addValue("beforeDay", start.minusDays(days));
        return store.jdbc()
                .query(
                        """
                WITH counts AS (
                  SELECT aspect_code,
                    SUM(pos) FILTER(WHERE day>=:startDay) AS cp,SUM(neg) FILTER(WHERE day>=:startDay) AS cn,
                    SUM(pos+neg+neu) FILTER(WHERE day>=:startDay) AS ct,
                    SUM(pos) FILTER(WHERE day<:startDay) AS pp,SUM(neg) FILTER(WHERE day<:startDay) AS pn,
                    SUM(pos+neg+neu) FILTER(WHERE day<:startDay) AS pt
                  FROM mv_qm_aspect_daily WHERE day>=:beforeDay AND day<:endDay GROUP BY aspect_code)
                SELECT x.aspect_code,c.department_id FROM counts x JOIN qm_aspect_catalog c ON c.code=x.aspect_code
                JOIN qm_department d ON d.id=c.department_id AND d.active
                WHERE c.active AND (pp-pn)::numeric/NULLIF(pt,0)-(cp-cn)::numeric/NULLIF(ct,0)>:drop
                """,
                        p,
                        (rs, n) -> new Match(rs.getString(1), rs.getObject(2, UUID.class)));
    }
}
