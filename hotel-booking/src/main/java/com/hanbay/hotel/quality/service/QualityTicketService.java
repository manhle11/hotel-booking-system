package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.common.response.PageResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.notify.NotificationService;
import com.hanbay.hotel.quality.repository.QualityRepository;
import com.hanbay.hotel.quality.rules.RuleEngine;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class QualityTicketService {
    private final QualityRepository store;
    private final QualityAccess access;
    private final QualityTextSanitizer text;
    private final QualityTicketRouting routing;
    private final QualityReviewService reviews;
    private final NotificationService notifications;
    private final Clock clock;

    public PageResponse<Ticket> list(
            Status status,
            int page,
            int size,
            LocalDate from,
            LocalDate to,
            UUID department,
            String aspect,
            boolean activeOnly) {
        Scope scope = access.require();
        if (page < 0 || size < 1 || size > 100 || page > Integer.MAX_VALUE / size)
            throw QualityException.invalid("Phân trang không hợp lệ");
        StringBuilder filter = new StringBuilder(QualityRepository.ticketScope());
        var parameters = store.params(scope).addValue("limit", size).addValue("offset", Math.multiplyExact(page, size));
        if (activeOnly) filter.append(" AND t.status IN ('OPEN','IN_PROGRESS')");
        if (aspect != null) {
            var catalog = store.catalog().stream()
                    .filter(a -> a.code().equals(aspect))
                    .findFirst()
                    .orElseThrow(QualityException::missing);
            access.department(scope, catalog.departmentId());
            parameters.addValue("aspect", aspect);
            filter.append(
                    """
                    AND (t.aspect_code=:aspect OR (t.aspect_code IS NULL AND EXISTS (
                        SELECT 1 FROM qm_review_aspect a WHERE a.aspect_code=:aspect
                        AND COALESCE(a.corrected_sentiment,a.sentiment)='NEGATIVE'
                        AND (a.review_id=t.review_id OR EXISTS (
                            SELECT 1 FROM qm_ticket_review tr WHERE tr.ticket_id=t.id AND tr.review_id=a.review_id))
                    )))
                    """);
        }
        if (status != null) {
            filter.append(
                    status == Status.RESOLVED ? " AND t.status IN ('RESOLVED','CLOSED')" : " AND t.status=:status");
            parameters.addValue("status", status.name());
        }
        if (department != null) {
            access.department(scope, department);
            filter.append(" AND t.department_id=:department");
            parameters.addValue("department", department);
        }
        if (from != null || to != null) {
            LocalDate last = to == null ? LocalDate.now(clock) : to;
            LocalDate first = from == null ? last.minusDays(29) : from;
            QualityReviewService.validateDates(first, last);
            filter.append(" AND t.created_at>=:from AND t.created_at<:to");
            parameters
                    .addValue(
                            "from",
                            Timestamp.from(first.atStartOfDay(clock.getZone()).toInstant()))
                    .addValue(
                            "to",
                            Timestamp.from(last.plusDays(1)
                                    .atStartOfDay(clock.getZone())
                                    .toInstant()));
        }
        long total =
                store.jdbc().queryForObject("SELECT count(*) FROM qm_ticket t WHERE " + filter, parameters, Long.class);
        int pages = (int) ((total + size - 1) / size);
        return new PageResponse<>(
                store.jdbc()
                        .query(
                                "SELECT t.* FROM qm_ticket t WHERE " + filter
                                        + (activeOnly
                                                ? " ORDER BY CASE t.severity WHEN 'CRITICAL' THEN 0 WHEN 'HIGH' THEN 1 WHEN 'MEDIUM' THEN 2 ELSE 3 END,t.sla_due_at,t.id"
                                                : " ORDER BY t.created_at DESC,t.id")
                                        + " LIMIT :limit OFFSET :offset",
                                parameters,
                                store.ticketMapper()),
                page,
                size,
                total,
                pages,
                page == 0,
                page >= pages - 1);
    }

    public TicketDetail detail(UUID id) {
        Scope scope = access.require();
        var ticket = store.ticket(id, scope, false);
        var events = store.events(id);
        Set<String> staffIds = new HashSet<>();
        if (ticket.assigneeId() != null) staffIds.add(ticket.assigneeId().toString());
        for (var event : events) {
            if (event.actorId() != null) staffIds.add(event.actorId().toString());
            if (event.payload().get("previousAssignee") instanceof String previous) staffIds.add(previous);
            if (event.payload().get("assignee") instanceof String assignee) staffIds.add(assignee);
        }
        Map<UUID, String> names = new HashMap<>();
        if (!staffIds.isEmpty()) {
            store.jdbc()
                    .query(
                            "SELECT id,full_name FROM users WHERE id IN (:ids) AND full_name IS NOT NULL",
                            Map.of(
                                    "ids",
                                    staffIds.stream().map(UUID::fromString).toList()),
                            rs -> {
                                names.put(rs.getObject(1, UUID.class), rs.getString(2));
                            });
        }
        var transitions = Arrays.stream(Status.values())
                .filter(next -> next != ticket.status() && allowed(ticket.status(), next, scope.staff()))
                .toList();
        var review = ticket.reviewId() == null ? null : store.review(ticket.reviewId(), scope);
        var aspects = ticketAspects(ticket, review, scope);
        return new TicketDetail(
                ticket,
                review,
                events,
                transitions,
                names,
                store.departmentName(ticket.departmentId()),
                suggestedDepartment(ticket, scope).orElse(null),
                ticket.aspectCode() == null || aspects.isEmpty() ? null : aspects.get(0),
                !scope.staff() && awaitingResolution(ticket) && canDismissLabel(ticket, review, aspects, events),
                store.ticketReviews(id, scope));
    }

    private List<Aspect> ticketAspects(Ticket ticket, Review review, Scope scope) {
        if (review == null || lowRatingSummary(ticket, review)) return List.of();
        var aspects = store.aspects(review.id(), scope);
        if (ticket.aspectCode() == null) return aspects;
        return aspects.stream()
                .filter(aspect -> ticket.aspectCode().equals(aspect.code()))
                .toList();
    }

    private static boolean lowRatingSummary(Ticket ticket, Review review) {
        return ticket.aspectCode() == null && RuleEngine.isLowRating(review.rating());
    }

    private static boolean canDismissLabel(
            Ticket ticket, Review review, List<Aspect> aspects, List<TicketEvent> events) {
        if (review == null || lowRatingSummary(ticket, review)) return false;
        // Reanalysis can remove labels. Rule events still identify the origin of review tickets.
        return !aspects.isEmpty()
                || events.stream()
                        .anyMatch(event -> ("CREATED".equals(event.type()) || "RULE_TRIGGERED".equals(event.type()))
                                && event.payload().get("rule") instanceof String);
    }

    private static boolean awaitingResolution(Ticket ticket) {
        return ticket.status() == Status.OPEN || ticket.status() == Status.IN_PROGRESS;
    }

    private Optional<DepartmentAssignment> suggestedDepartment(Ticket ticket, Scope scope) {
        if (!scope.global() || ticket.status() != Status.OPEN || ticket.assigneeId() != null) return Optional.empty();
        return routing.suggest(ticket.reviewId(), ticket.aspectCode())
                .filter(department -> !department.id().equals(ticket.departmentId()));
    }

    public List<StaffMember> assignees(UUID id) {
        Scope scope = access.analytics();
        var ticket = store.ticket(id, scope, false);
        return store.jdbc()
                .query(
                        """
                SELECT DISTINCT u.id,COALESCE(NULLIF(btrim(u.full_name),''),'Nhân sự') AS name
                FROM qm_membership m JOIN users u ON u.id=m.user_id
                JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
                WHERE m.department_id=:dept AND m.active AND u.status='ACTIVE'
                  AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                ORDER BY name,u.id
                """,
                        Map.of("dept", ticket.departmentId()),
                        (rs, n) -> new StaffMember(rs.getObject(1, UUID.class), rs.getString(2)));
    }

    @Transactional
    public Ticket create(CreateTicket request) {
        Scope scope = access.analytics();
        var reviewIds = new LinkedHashSet<UUID>();
        if (request.reviewIds() != null) reviewIds.addAll(request.reviewIds());
        if (request.reviewId() != null) reviewIds.add(request.reviewId());
        if (reviewIds.size() > 50) throw QualityException.invalid("Chọn tối đa 50 review cho một ticket");
        var names = new ArrayList<String>();
        for (UUID reviewId : reviewIds) {
            var review = store.review(reviewId, scope);
            names.addAll(store.guestNames(review.bookingId()));
            if (request.aspectCode() != null
                    && store.aspects(reviewId, scope).stream()
                            .noneMatch(a -> request.aspectCode().equals(a.code()) && a.effective() != Sentiment.NONE))
                throw QualityException.invalid("Review không có khía cạnh đã chọn");
        }
        String title = text.clean(request.title(), names);
        if (title.isBlank() || title.length() > 200) throw QualityException.invalid("Tiêu đề ticket không hợp lệ");
        var aspect = request.aspectCode() == null
                ? null
                : store.catalog().stream()
                        .filter(a -> a.code().equals(request.aspectCode()) && a.active())
                        .findFirst()
                        .orElseThrow(QualityException::missing);
        UUID department = request.departmentId();
        if (department == null) {
            department = aspect != null
                    ? aspect.departmentId()
                    : scope.global()
                            ? routing.suggest(request.reviewId(), null)
                                    .map(DepartmentAssignment::id)
                                    .orElseGet(store::managementDepartment)
                            : scope.departmentId();
        }
        access.department(scope, department);
        validateDepartment(department);
        if (aspect != null && !aspect.departmentId().equals(department))
            throw QualityException.invalid("Bộ phận không khớp khía cạnh");
        validateAssignee(request.assigneeId(), department);
        var now = clock.instant();
        var due = request.slaDueAt() == null
                ? now.plusSeconds((request.slaHours() == null ? 24 : request.slaHours()) * 3600L)
                : request.slaDueAt();
        validateDue(due, now);
        String contact = text.clean(request.contactNote(), names);
        if (contact != null && contact.length() > 200) throw QualityException.invalid("Đầu mối liên hệ vượt 200 ký tự");
        var p = new MapSqlParameterSource()
                .addValue("title", title)
                .addValue("review", request.reviewId())
                .addValue("aspect", request.aspectCode())
                .addValue("dept", department)
                .addValue("assignee", request.assigneeId())
                .addValue("severity", request.severity().name())
                .addValue("due", Timestamp.from(due))
                .addValue("contact", contact)
                .addValue("now", Timestamp.from(now))
                .addValue("actor", scope.userId());
        var ids = store.jdbc()
                .query(
                        """
                INSERT INTO qm_ticket(title,review_id,aspect_code,department_id,assignee_id,severity,sla_due_at,contact_note,created_by,created_at,updated_at)
                VALUES (:title,:review,:aspect,:dept,:assignee,:severity,:due,:contact,:actor,:now,:now)
                ON CONFLICT DO NOTHING RETURNING id
                """,
                        p,
                        (rs, n) -> rs.getObject(1, UUID.class));
        if (ids.isEmpty()) throw QualityException.conflict();
        UUID id = ids.get(0);
        for (UUID reviewId : reviewIds) {
            store.jdbc()
                    .update(
                            "INSERT INTO qm_ticket_review(ticket_id,review_id) VALUES (:ticket,:review)",
                            Map.of("ticket", id, "review", reviewId));
        }
        store.event(id, scope.userId(), "CREATED", Map.of("manual", true, "reviewCount", reviewIds.size()), now);
        notifications.enqueue(id);
        return store.ticket(id, scope, false);
    }

    @Transactional
    public Ticket patch(UUID id, PatchTicket request) {
        Scope scope = access.analytics();
        Ticket old = store.ticket(id, scope, true);
        if (old.version() != request.version()) throw QualityException.conflict();
        UUID department = old.departmentId();
        if (request.routeDepartmentId() != null) {
            if (!scope.global()) throw QualityException.forbidden();
            department = suggestedDepartment(old, scope)
                    .filter(target -> target.id().equals(request.routeDepartmentId()))
                    .orElseThrow(QualityException::conflict)
                    .id();
        }
        if (scope.staff() && (request.assigneeId() != null || Boolean.TRUE.equals(request.clearAssignee())))
            throw QualityException.forbidden();
        UUID assignee = Boolean.TRUE.equals(request.clearAssignee())
                ? null
                : request.assigneeId() == null ? old.assigneeId() : request.assigneeId();
        if (!Objects.equals(assignee, old.assigneeId())) validateAssignee(assignee, department);
        Status status = request.status() == null ? old.status() : request.status();
        if (!allowed(old.status(), status, scope.staff()))
            throw QualityException.invalid("Chuyển trạng thái ticket không hợp lệ");
        var names = ticketGuestNames(id, scope);
        String title = request.title() == null ? old.title() : text.clean(request.title(), names);
        if (title.isBlank() || title.length() > 200) throw QualityException.invalid("Tiêu đề ticket không hợp lệ");
        String contact = request.contactNote() == null ? old.contactNote() : text.clean(request.contactNote(), names);
        if (contact != null && contact.length() > 200) throw QualityException.invalid("Đầu mối liên hệ vượt 200 ký tự");
        var due = request.slaDueAt() == null ? old.slaDueAt() : request.slaDueAt();
        if (!due.equals(old.slaDueAt())) validateDue(due, clock.instant());
        String cause = request.rootCause() == null ? old.rootCause() : text.clean(request.rootCause(), names);
        String action = request.actionTaken() == null ? old.actionTaken() : text.clean(request.actionTaken(), names);
        String reply = request.guestReply() == null ? old.guestReply() : text.clean(request.guestReply(), names);
        String verification = request.verificationNote() == null
                ? old.verificationNote()
                : text.clean(request.verificationNote(), names);
        boolean reopened =
                (old.status() == Status.RESOLVED || old.status() == Status.CLOSED) && status == Status.IN_PROGRESS;
        if (reopened) verification = null;
        if (java.util.stream.Stream.of(cause, action, reply, verification)
                .filter(Objects::nonNull)
                .anyMatch(value -> value.length() > 4000))
            throw QualityException.invalid("Nội dung xử lý vượt 4.000 ký tự sau khi che thông tin");
        boolean resolved = status == Status.RESOLVED || status == Status.CLOSED;
        String dismissal = status == Status.CLOSED ? old.dismissalReason() : null;
        if (resolved && dismissal == null && (action == null || action.isBlank()))
            throw QualityException.invalid("Nhập kết quả xử lý trước khi hoàn tất ticket");
        if (resolved && dismissal == null && (verification == null || verification.isBlank()))
            throw QualityException.invalid("Ghi cách kiểm tra và kết quả xác nhận trước khi hoàn tất ticket");
        var now = clock.instant();
        store.jdbc()
                .update(
                        """
                UPDATE qm_ticket SET status=:status,title=:title,contact_note=:contact,sla_due_at=:due,verification_note=:verification,
                    department_id=:department,assignee_id=:assignee,root_cause=:cause,action_taken=:action,
                    guest_reply=:reply,dismissal_reason=:dismissal,resolved_at=:resolved,version=version+1,updated_at=:now
                WHERE id=:id
                """,
                        new MapSqlParameterSource()
                                .addValue("status", status.name())
                                .addValue("title", title)
                                .addValue("contact", contact)
                                .addValue("due", Timestamp.from(due))
                                .addValue("verification", verification)
                                .addValue("department", department)
                                .addValue("assignee", assignee)
                                .addValue("cause", cause)
                                .addValue("action", action)
                                .addValue("reply", reply)
                                .addValue("dismissal", dismissal)
                                .addValue(
                                        "resolved",
                                        resolved
                                                ? Timestamp.from(old.resolvedAt() == null ? now : old.resolvedAt())
                                                : null)
                                .addValue("now", Timestamp.from(now))
                                .addValue("id", id));
        var event = new HashMap<String, Object>();
        event.put("from", old.status().name());
        event.put("to", status.name());
        if (!Objects.equals(title, old.title())) event.put("title", title);
        if (!Objects.equals(contact, old.contactNote())) event.put("contactNote", contact);
        if (!due.equals(old.slaDueAt())) {
            event.put("previousDueAt", old.slaDueAt().toString());
            event.put("slaDueAt", due.toString());
        }
        if (resolved && dismissal == null) {
            event.put("actionTaken", action);
            event.put("verificationNote", verification);
        }
        if (!Objects.equals(assignee, old.assigneeId())) {
            event.put("previousAssignee", old.assigneeId());
            event.put("assignee", assignee);
        }
        boolean routed = !department.equals(old.departmentId());
        if (routed) event.putAll(store.departmentChange(old.departmentId(), department));
        store.event(
                id,
                scope.userId(),
                old.status() != status
                        ? "STATUS_CHANGED"
                        : !Objects.equals(assignee, old.assigneeId()) ? "ASSIGNED" : "UPDATED",
                event,
                now);
        if (routed) notifications.enqueue(id);
        return store.ticket(id, scope, false);
    }

    @Transactional
    public Ticket dismiss(UUID id, DismissTicket request) {
        Scope scope = access.analytics();
        Ticket current = store.ticket(id, scope, false);
        if (current.reviewId() == null)
            throw QualityException.invalid("Ticket này không có review để xác nhận nhãn sai");
        // Review analysis and label correction also lock the review before touching its tickets.
        store.lockReview(current.reviewId());
        Ticket ticket = store.ticket(id, scope, true);
        if (ticket.version() != request.version()) throw QualityException.conflict();
        if (!awaitingResolution(ticket))
            throw QualityException.invalid("Chỉ có thể đóng do nhãn sai khi ticket đang mở hoặc đang xử lý");
        var review = store.review(ticket.reviewId(), scope);
        var aspects = ticketAspects(ticket, review, scope);
        var ruleHistory = aspects.isEmpty() ? store.events(id) : List.<TicketEvent>of();
        if (!canDismissLabel(ticket, review, aspects, ruleHistory))
            throw QualityException.invalid("Ticket này không đủ điều kiện đóng do nhãn sai");
        String reason = text.clean(request.reason(), store.guestNames(review.bookingId()));
        if (reason.isBlank() || reason.length() > 1000)
            throw QualityException.invalid("Nhập lý do đóng ticket từ 1 đến 1.000 ký tự");
        var correction = request.correction();
        var event = new HashMap<String, Object>();
        event.put("from", ticket.status().name());
        event.put("to", Status.CLOSED.name());
        event.put("dismissalReason", reason);
        if (correction != null) {
            if (correction.sentiment() == Sentiment.NEGATIVE)
                throw QualityException.invalid("Chọn nhãn phù hợp với nội dung review");
            if (ticket.aspectCode() == null) throw QualityException.conflict();
            var aspect = aspects.stream()
                    .filter(value ->
                            value.id().equals(correction.aspectId()) && value.effective() == Sentiment.NEGATIVE)
                    .findFirst()
                    .orElseThrow(QualityException::conflict);
            event.put("correctedAspect", aspect.label());
            event.put("correctedSentiment", correction.sentiment().name());
        }
        var now = clock.instant();
        store.jdbc()
                .update(
                        """
                UPDATE qm_ticket SET status='CLOSED',dismissal_reason=:reason,resolved_at=:now,
                    version=version+1,updated_at=:now WHERE id=:id
                """,
                        Map.of("id", id, "reason", reason, "now", Timestamp.from(now)));
        store.event(id, scope.userId(), "STATUS_CHANGED", event, now);
        if (correction != null) reviews.correct(correction.aspectId(), correction.sentiment());
        return store.ticket(id, scope, false);
    }

    @Transactional
    public List<TicketEvent> comment(UUID id, String comment) {
        Scope scope = access.analytics();
        Ticket ticket = store.ticket(id, scope, true);
        var names = ticketGuestNames(ticket.id(), scope);
        String clean = text.clean(comment, names);
        if (clean.isBlank() || clean.length() > 4000) throw QualityException.invalid("Bình luận không hợp lệ");
        store.event(id, scope.userId(), "COMMENT", Map.of("text", clean), clock.instant());
        return store.events(id);
    }

    public static boolean allowed(Status from, Status to, boolean staff) {
        if (staff) return false;
        if (from == to) return true;
        return switch (from) {
            case OPEN -> to == Status.IN_PROGRESS;
            case IN_PROGRESS -> to == Status.RESOLVED;
            case RESOLVED, CLOSED -> to == Status.IN_PROGRESS;
        };
    }

    private List<String> ticketGuestNames(UUID ticket, Scope scope) {
        return store.ticketReviews(ticket, scope).stream()
                .flatMap(review -> store.guestNames(review.bookingId()).stream())
                .toList();
    }

    private static void validateDue(Instant due, Instant now) {
        if (!due.isAfter(now)) throw QualityException.invalid("Hạn xử lý phải ở tương lai");
    }

    private void validateDepartment(UUID department) {
        int count = store.jdbc()
                .queryForObject(
                        "SELECT count(*) FROM qm_department WHERE id=:id AND active",
                        Map.of("id", department),
                        Integer.class);
        if (count != 1) throw QualityException.invalid("Bộ phận không hoạt động");
    }

    private void validateAssignee(UUID user, UUID department) {
        if (user == null) return;
        int count = store.jdbc()
                .queryForObject(
                        """
                SELECT count(*) FROM qm_membership m JOIN users u ON u.id=m.user_id
                JOIN user_roles ur ON ur.user_id=u.id JOIN roles r ON r.id=ur.role_id
                WHERE m.user_id=:user AND m.department_id=:dept AND m.active AND u.status='ACTIVE'
                    AND r.code IN ('MANAGER','RECEPTIONIST','HOUSEKEEPER')
                """,
                        Map.of("user", user, "dept", department),
                        Integer.class);
        if (count == 0) throw QualityException.invalid("Người được giao phải là nhân sự hoạt động của bộ phận");
    }
}
