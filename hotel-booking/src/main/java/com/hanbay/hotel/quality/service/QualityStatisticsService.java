package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.repository.QualityRepository;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;

@Service
@RequiredArgsConstructor
public class QualityStatisticsService {
    private final QualityRepository store;
    private final QualityAccess access;
    private final QualityReviewService reviews;
    private final Clock clock;

    public List<Score> scores(LocalDate from, LocalDate to, String groupBy, UUID department, String aspect) {
        var scope = access.analytics();
        return scores(scope, from, to, groupBy, department, aspect);
    }

    public List<Score> scores(
            Scope scope, LocalDate from, LocalDate to, String groupBy, UUID department, String aspect) {
        String period =
                switch (Objects.toString(groupBy, "day")) {
                    case "day" -> "day";
                    case "week" -> "week";
                    case "month" -> "month";
                    default -> throw QualityException.invalid("groupBy chỉ nhận day, week, month");
                };
        var p = range(scope, from, to);
        if (department != null) access.department(scope, department);
        p.addValue("filterDept", department).addValue("aspect", aspect);
        return store.jdbc()
                .query(
                        """
                SELECT date_trunc('%s',v.day)::date AS day,v.aspect_code,c.label_vi,c.department_id,
                    SUM(v.pos) AS pos,SUM(v.neg) AS neg,SUM(v.neu) AS neu
                FROM mv_qm_aspect_daily v JOIN qm_aspect_catalog c ON c.code=v.aspect_code
                WHERE v.day BETWEEN :fromDay AND :toDay AND (:global OR c.department_id=:dept)
                """
                                        .formatted(period)
                                + (department == null ? "" : " AND c.department_id=:filterDept")
                                + (aspect == null ? "" : " AND v.aspect_code=:aspect")
                                + " GROUP BY 1,v.aspect_code,c.label_vi,c.department_id ORDER BY 1,v.aspect_code",
                        p,
                        (rs, n) -> {
                            long pos = rs.getLong("pos"), neg = rs.getLong("neg"), neu = rs.getLong("neu");
                            return new Score(
                                    rs.getObject("day", LocalDate.class),
                                    rs.getString("aspect_code"),
                                    rs.getString("label_vi"),
                                    rs.getObject("department_id", UUID.class),
                                    pos,
                                    neg,
                                    neu,
                                    score(pos, neg, neu));
                        });
    }

    public Overview overview(LocalDate from, LocalDate to) {
        Scope scope = access.analytics();
        var p = range(scope, from, to);
        long count = store.jdbc()
                .queryForObject(
                        "SELECT count(*) FROM qm_review r WHERE r.created_at>=:from AND r.created_at<:to AND "
                                + QualityRepository.reviewScope(),
                        p,
                        Long.class);
        long negative = store.jdbc()
                .queryForObject(
                        """
                SELECT count(*) FROM qm_review r WHERE r.created_at>=:from AND r.created_at<:to
                AND r.status='ANALYZED' AND
                """
                                + QualityRepository.reviewScope()
                                + """
                 AND EXISTS (SELECT 1 FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                    WHERE a.review_id=r.id AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                      AND (:global OR c.department_id=:dept))
                """,
                        p,
                        Long.class);
        long open = store.jdbc()
                .queryForObject(
                        "SELECT count(*) FROM qm_ticket t WHERE t.status IN ('OPEN','IN_PROGRESS') AND "
                                + QualityRepository.ticketScope(),
                        p,
                        Long.class);
        long overdue = store.jdbc()
                .queryForObject(
                        "SELECT count(*) FROM qm_ticket t WHERE t.status IN ('OPEN','IN_PROGRESS') AND t.sla_due_at<:now AND "
                                + QualityRepository.ticketScope(),
                        p,
                        Long.class);
        var scores = scores(scope, from, to, "month", null, null);
        var totals = new LinkedHashMap<String, Score>();
        for (var item : scores)
            totals.merge(
                    item.aspect(),
                    item,
                    (a, b) -> new Score(
                            null,
                            a.aspect(),
                            a.label(),
                            a.departmentId(),
                            a.pos() + b.pos(),
                            a.neg() + b.neg(),
                            a.neu() + b.neu(),
                            score(a.pos() + b.pos(), a.neg() + b.neg(), a.neu() + b.neu())));
        var top = totals.values().stream()
                .filter(s -> s.neg() > 0)
                .sorted(Comparator.comparingLong(Score::neg).reversed().thenComparing(Score::aspect))
                .limit(5)
                .toList();
        return new Overview(
                count,
                negative,
                count == 0 ? 0 : 100.0 * negative / count,
                score(
                        scores.stream().mapToLong(Score::pos).sum(),
                        scores.stream().mapToLong(Score::neg).sum(),
                        scores.stream().mapToLong(Score::neu).sum()),
                open,
                overdue,
                top);
    }

    public List<RoomScore> rooms(LocalDate from, LocalDate to, String aspect) {
        Scope scope = access.analytics();
        var p = range(scope, from, to)
                .addValue("aspect", aspect)
                .addValue("complaintFrom", Timestamp.from(clock.instant().minusSeconds(30L * 86400)));
        return store.jdbc()
                .query(
                        """
                SELECT rm.id,rm.room_number,rm.floor,
                    COUNT(a.id) FILTER(WHERE COALESCE(a.corrected_sentiment,a.sentiment)='POSITIVE') AS pos,
                    COUNT(a.id) FILTER(WHERE COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE') AS neg,
                    COUNT(a.id) FILTER(WHERE COALESCE(a.corrected_sentiment,a.sentiment)='NEUTRAL') AS neu,
                    (SELECT count(DISTINCT cr.id) FROM qm_review cr JOIN qm_review_aspect ca ON ca.review_id=cr.id
                     JOIN qm_aspect_catalog cc ON cc.code=ca.aspect_code
                     WHERE cr.room_id=rm.id AND cr.status='ANALYZED' AND cr.created_at>=:complaintFrom
                        AND cr.created_at<=:now AND COALESCE(ca.corrected_sentiment,ca.sentiment)='NEGATIVE'
                        AND (:global OR cc.department_id=:dept)) AS complaints
                FROM rooms rm
                LEFT JOIN qm_review r ON r.room_id=rm.id AND r.status='ANALYZED' AND r.created_at>=:from AND r.created_at<:to
                LEFT JOIN (qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                    AND (:global OR c.department_id=:dept)) ON a.review_id=r.id
                """
                                + (aspect == null ? "" : " AND a.aspect_code=:aspect")
                                + " GROUP BY rm.id,rm.room_number,rm.floor ORDER BY rm.floor,rm.room_number",
                        p,
                        (rs, n) -> {
                            long pos = rs.getLong("pos"),
                                    neg = rs.getLong("neg"),
                                    neu = rs.getLong("neu"),
                                    complaints = rs.getLong("complaints");
                            return new RoomScore(
                                    rs.getObject("id", UUID.class),
                                    rs.getString("room_number"),
                                    rs.getInt("floor"),
                                    pos,
                                    neg,
                                    neu,
                                    score(pos, neg, neu),
                                    complaints,
                                    complaints >= 3);
                        });
    }

    public AspectDetail aspect(String code, LocalDate from, LocalDate to) {
        Scope scope = access.analytics();
        Catalog catalog = store.catalog().stream()
                .filter(a -> a.code().equals(code))
                .findFirst()
                .orElseThrow(QualityException::missing);
        access.department(scope, catalog.departmentId());
        var related = reviews.list(new QualityReviewService.Filter(null, null, code, null, null, null, from, to, 0, 50))
                .content();
        var p = store.params(scope).addValue("code", code);
        var tickets = store.jdbc()
                .query(
                        "SELECT t.* FROM qm_ticket t WHERE t.aspect_code=:code AND " + QualityRepository.ticketScope()
                                + " ORDER BY t.created_at DESC LIMIT 50",
                        p,
                        store.ticketMapper());
        return new AspectDetail(
                catalog, scores(scope, from, to, "week", null, code), related, rooms(from, to, code), tickets);
    }

    private MapSqlParameterSource range(Scope scope, LocalDate from, LocalDate to) {
        QualityReviewService.validateDates(from, to);
        return store.params(scope)
                .addValue("fromDay", from)
                .addValue("toDay", to)
                .addValue(
                        "from",
                        Timestamp.from(from.atStartOfDay(clock.getZone()).toInstant()))
                .addValue(
                        "to",
                        Timestamp.from(
                                to.plusDays(1).atStartOfDay(clock.getZone()).toInstant()))
                .addValue("now", Timestamp.from(clock.instant()));
    }

    public static Double score(long pos, long neg, long neu) {
        long total = pos + neg + neu;
        return total == 0 ? null : (double) (pos - neg) / total;
    }
}
