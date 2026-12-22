package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;

import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.repository.QualityRepository;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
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
        return overview(access.analytics(), from, to, false);
    }

    public Overview periodOverview(LocalDate from, LocalDate to) {
        return overview(access.analytics(), from, to, true);
    }

    private Overview overview(Scope scope, LocalDate from, LocalDate to, boolean periodSnapshot) {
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
        var counts = ticketCounts(p, periodSnapshot && to.isBefore(LocalDate.now(clock)));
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
                counts.open(),
                counts.overdue(),
                top);
    }

    private record TicketCounts(long open, long overdue) {}

    private TicketCounts ticketCounts(MapSqlParameterSource parameters, boolean historical) {
        String time = historical ? ":to" : ":now";
        String state = historical
                ? """
                t.created_at<:to AND COALESCE((
                    SELECT e.payload->>'to' FROM qm_ticket_event e
                    WHERE e.ticket_id=t.id AND e.type='STATUS_CHANGED' AND e.created_at<:to
                    ORDER BY e.created_at DESC,e.id DESC LIMIT 1
                ),'OPEN') IN ('OPEN','IN_PROGRESS')
                """
                : "t.status IN ('OPEN','IN_PROGRESS')";
        // The first transfer after the snapshot records the department that owned the ticket at the cutoff.
        String scope = historical
                ? """
                (:global OR COALESCE((
                    SELECT CAST(e.payload->>'previousDepartmentId' AS uuid) FROM qm_ticket_event e
                    WHERE e.ticket_id=t.id AND e.created_at>=:to AND e.payload->>'previousDepartment' IS NOT NULL
                    ORDER BY e.created_at,e.id LIMIT 1
                ),t.department_id)=:dept)
                """
                : QualityRepository.ticketScope();
        return store.jdbc()
                .queryForObject(
                        "SELECT count(*),count(*) FILTER (WHERE t.sla_due_at<" + time + ") FROM qm_ticket t WHERE "
                                + state + " AND " + scope,
                        parameters,
                        (rs, n) -> new TicketCounts(rs.getLong(1), rs.getLong(2)));
    }

    public List<Catalog> catalog() {
        Scope scope = access.analytics();
        return store.catalog().stream()
                .filter(item -> scope.global() || scope.departmentId().equals(item.departmentId()))
                .toList();
    }

    public Dashboard dashboard(LocalDate from, LocalDate to) {
        Scope scope = access.analytics();
        QualityReviewService.validateDates(from, to);
        long days = ChronoUnit.DAYS.between(from, to) + 1;
        if (days > 366 || from.minusDays(days).getYear() < 1900)
            throw QualityException.invalid("Tổng quan hỗ trợ kỳ tối đa 366 ngày");
        Overview current = overview(scope, from, to, true);
        Overview previous = overview(scope, from.minusDays(days), from.minusDays(1), true);
        var heatmap = scores(scope, from, to, "week", null, null);
        var p = range(scope, from, to).addValue("zone", clock.getZone().getId());
        var trend = trend(from, to, heatmap, p);
        var complaints =
                current.topNegative().stream().map(score -> complaint(score, p)).toList();
        var alerts = store.jdbc()
                .query(
                        "SELECT t.* FROM qm_ticket t WHERE t.rule_id IS NOT NULL "
                                + "AND t.created_at>=:from AND t.created_at<:to AND " + QualityRepository.ticketScope()
                                + " ORDER BY t.created_at DESC,t.id LIMIT 5",
                        p,
                        store.ticketMapper());
        return new Dashboard(current, previous, heatmap, trend, complaints, alerts);
    }

    private Complaint complaint(Score score, MapSqlParameterSource parameters) {
        return store
                .jdbc()
                .query(
                        """
                SELECT r.* FROM qm_review_aspect a JOIN qm_review r ON r.id=a.review_id
                WHERE a.aspect_code=:aspect AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                  AND r.status='ANALYZED' AND r.created_at>=:from AND r.created_at<:to AND r.text_clean<>''
                ORDER BY a.confidence DESC,r.created_at DESC,r.id LIMIT 1
                """,
                        parameters.addValue("aspect", score.aspect()),
                        store.reviewMapper())
                .stream()
                .map(r -> new Complaint(
                        score,
                        r.id(),
                        r.text().codePointCount(0, r.text().length()) <= 180
                                ? r.text()
                                : r.text().substring(0, r.text().offsetByCodePoints(0, 180)) + "…"))
                .findFirst()
                .orElseGet(() -> new Complaint(score, null, null));
    }

    private List<Trend> trend(LocalDate from, LocalDate to, List<Score> heatmap, MapSqlParameterSource parameters) {
        Map<LocalDate, Long> counts = new HashMap<>();
        store.jdbc()
                .query(
                        """
                SELECT date_trunc('week',r.created_at AT TIME ZONE :zone)::date AS week,count(*) AS reviews
                FROM qm_review r WHERE r.created_at>=:from AND r.created_at<:to AND
                """
                                + QualityRepository.reviewScope() + " GROUP BY 1",
                        parameters,
                        rs -> {
                            counts.put(rs.getObject("week", LocalDate.class), rs.getLong("reviews"));
                        });
        Map<LocalDate, long[]> sentiments = new HashMap<>();
        for (var item : heatmap) {
            var values = sentiments.computeIfAbsent(item.day(), day -> new long[3]);
            values[0] += item.pos();
            values[1] += item.neg();
            values[2] += item.neu();
        }
        List<Trend> trend = new ArrayList<>();
        for (LocalDate week = from.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                !week.isAfter(to);
                week = week.plusWeeks(1)) {
            var values = sentiments.get(week);
            trend.add(new Trend(
                    week,
                    counts.getOrDefault(week, 0L),
                    values == null ? null : score(values[0], values[1], values[2])));
        }
        return trend;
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

    public List<RoomCategoryScore> roomCategories(LocalDate from, LocalDate to) {
        var parameters = range(access.analytics(), from, to);
        return store.jdbc()
                .query(
                        """
                WITH scoped_reviews AS (
                    SELECT r.id,r.status,rt.category_id
                    FROM qm_review r
                    LEFT JOIN bookings b ON b.id=r.booking_id
                    LEFT JOIN rooms rm ON rm.id=r.room_id
                    JOIN room_types rt ON rt.id=COALESCE(b.room_type_id,rm.room_type_id)
                    WHERE r.created_at>=:from AND r.created_at<:to AND
                """
                                + QualityRepository.reviewScope()
                                + """
                ), review_counts AS (
                    SELECT category_id,COUNT(*) AS reviews FROM scoped_reviews GROUP BY category_id
                ), aspect_counts AS (
                    SELECT r.category_id,c.label_vi,c.model_index,
                        COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment,a.sentiment)='POSITIVE') AS pos,
                        COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE') AS neg,
                        COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment,a.sentiment)='NEUTRAL') AS neu
                    FROM scoped_reviews r
                    JOIN qm_review_aspect a ON a.review_id=r.id
                    JOIN qm_aspect_catalog c ON c.code=a.aspect_code
                    WHERE r.status='ANALYZED' AND (:global OR c.department_id=:dept)
                    GROUP BY r.category_id,c.label_vi,c.model_index
                ), sentiment_summary AS (
                    SELECT category_id,
                        100.0 * SUM(pos)::double precision / NULLIF(SUM(pos+neg+neu),0) AS positive_percent,
                        (ARRAY_AGG(label_vi ORDER BY neg DESC,model_index) FILTER (WHERE neg>0))[1] AS top_issue
                    FROM aspect_counts GROUP BY category_id
                ), category_ids AS (
                    SELECT category_id FROM room_types WHERE status='ACTIVE'
                    UNION
                    SELECT category_id FROM review_counts
                )
                SELECT g.category_id,COALESCE(c.name,'Chưa phân hạng') AS name,
                    COALESCE(r.reviews,0) AS reviews,s.positive_percent,s.top_issue
                FROM category_ids g
                LEFT JOIN room_categories c ON c.id=g.category_id
                LEFT JOIN review_counts r ON r.category_id IS NOT DISTINCT FROM g.category_id
                LEFT JOIN sentiment_summary s ON s.category_id IS NOT DISTINCT FROM g.category_id
                ORDER BY c.name NULLS LAST,c.code
                """,
                        parameters,
                        (rs, n) -> new RoomCategoryScore(
                                rs.getObject("category_id", UUID.class),
                                rs.getString("name"),
                                rs.getLong("reviews"),
                                rs.getObject("positive_percent", Double.class),
                                rs.getString("top_issue")));
    }

    public List<AspectSummary> aspectSummary(LocalDate from, LocalDate to) {
        var scope = access.analytics();
        return store.jdbc()
                .query(
                        """
                WITH feedback AS (
                    SELECT aspect_code,SUM(pos) AS pos,SUM(neg) AS neg,SUM(neu) AS neu
                    FROM mv_qm_aspect_daily WHERE day BETWEEN :fromDay AND :toDay GROUP BY aspect_code
                ), active_tickets AS (
                    SELECT t.* FROM qm_ticket t WHERE t.status IN ('OPEN','IN_PROGRESS') AND
                """
                                + QualityRepository.ticketScope()
                                + """
                ), ticket_aspects AS (
                    SELECT t.id,t.aspect_code FROM active_tickets t WHERE t.aspect_code IS NOT NULL
                    UNION
                    SELECT t.id,a.aspect_code FROM active_tickets t JOIN qm_review_aspect a ON a.review_id=t.review_id
                    WHERE t.aspect_code IS NULL AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                    UNION
                    SELECT t.id,a.aspect_code FROM active_tickets t JOIN qm_ticket_review tr ON tr.ticket_id=t.id
                    JOIN qm_review_aspect a ON a.review_id=tr.review_id
                    WHERE t.aspect_code IS NULL AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                ), work AS (
                    SELECT a.aspect_code,
                        COUNT(*) FILTER (WHERE t.status='OPEN') AS opened,
                        COUNT(*) FILTER (WHERE t.status='IN_PROGRESS') AS progressing,
                        COUNT(*) FILTER (WHERE t.sla_due_at<:now) AS overdue
                    FROM ticket_aspects a JOIN active_tickets t ON t.id=a.id GROUP BY a.aspect_code
                )
                SELECT c.code,c.label_vi,c.department_id,c.is_critical,d.name_vi,
                    COALESCE(f.pos,0) AS pos,COALESCE(f.neg,0) AS neg,COALESCE(f.neu,0) AS neu,
                    COALESCE(w.opened,0) AS opened,COALESCE(w.progressing,0) AS progressing,COALESCE(w.overdue,0) AS overdue
                FROM qm_aspect_catalog c JOIN qm_department d ON d.id=c.department_id
                LEFT JOIN feedback f ON f.aspect_code=c.code LEFT JOIN work w ON w.aspect_code=c.code
                WHERE c.active AND d.active AND (:global OR c.department_id=:dept)
                ORDER BY COALESCE(f.neg,0) DESC,c.label_vi,c.code
                """,
                        range(scope, from, to),
                        (rs, n) -> {
                            long pos = rs.getLong("pos"), neg = rs.getLong("neg"), neu = rs.getLong("neu");
                            return new AspectSummary(
                                    rs.getString("code"),
                                    rs.getString("label_vi"),
                                    rs.getObject("department_id", UUID.class),
                                    rs.getString("name_vi"),
                                    rs.getBoolean("is_critical"),
                                    pos,
                                    neg,
                                    neu,
                                    score(pos, neg, neu),
                                    rs.getLong("opened"),
                                    rs.getLong("progressing"),
                                    rs.getLong("overdue"));
                        });
    }

    public AspectDetail aspect(String code, LocalDate from, LocalDate to) {
        Scope scope = access.analytics();
        Catalog catalog = store.catalog().stream()
                .filter(a -> a.code().equals(code))
                .findFirst()
                .orElseThrow(QualityException::missing);
        access.department(scope, catalog.departmentId());
        var related = reviews.list(
                        new QualityReviewService.Filter(null, null, code, null, null, null, from, to, 0, 50, null))
                .content();
        var p = range(scope, from, to).addValue("code", code);
        var tickets = store.jdbc()
                .query(
                        "SELECT t.* FROM qm_ticket t WHERE t.aspect_code=:code AND t.dismissal_reason IS NULL AND t.resolved_at>=:from"
                                + " AND t.resolved_at<:to AND " + QualityRepository.ticketScope()
                                + " ORDER BY t.resolved_at DESC,t.id LIMIT 50",
                        p,
                        store.ticketMapper());
        var rooms = rooms(from, to, code).stream()
                .filter(room -> mentions(room) > 0)
                .sorted(Comparator.comparingLong(QualityStatisticsService::mentions)
                        .reversed()
                        .thenComparing(RoomScore::roomNo))
                .limit(20)
                .toList();
        return new AspectDetail(
                catalog, scores(scope, from, to, "week", null, code), related, rooms, tickets, impact(tickets));
    }

    private static long mentions(RoomScore room) {
        return room.pos() + room.neg() + room.neu();
    }

    private List<TicketImpact> impact(List<Ticket> tickets) {
        var ids = tickets.stream().map(Ticket::id).toList();
        if (ids.isEmpty()) return List.of();
        return store.jdbc()
                .query(
                        """
                WITH resolved AS (
                    SELECT id,aspect_code,(resolved_at AT TIME ZONE :zone)::date AS day
                    FROM qm_ticket WHERE id IN (:ids)
                )
                SELECT t.id,
                   SUM(v.pos-v.neg) FILTER (WHERE v.day<t.day)::double precision /
                       NULLIF(SUM(v.pos+v.neg+v.neu) FILTER (WHERE v.day<t.day),0) AS before,
                   SUM(v.pos-v.neg) FILTER (WHERE v.day>t.day)::double precision /
                       NULLIF(SUM(v.pos+v.neg+v.neu) FILTER (WHERE v.day>t.day),0) AS after
                FROM resolved t LEFT JOIN mv_qm_aspect_daily v ON v.aspect_code=t.aspect_code
                  AND v.day BETWEEN t.day-30 AND t.day+30 AND v.day<>t.day AND v.day<=:today
                GROUP BY t.id
                """,
                        Map.of("ids", ids, "zone", clock.getZone().getId(), "today", LocalDate.now(clock)),
                        (rs, n) -> new TicketImpact(
                                rs.getObject("id", UUID.class),
                                rs.getObject("before", Double.class),
                                rs.getObject("after", Double.class)));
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
