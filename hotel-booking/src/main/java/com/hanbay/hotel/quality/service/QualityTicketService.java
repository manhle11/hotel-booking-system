package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.common.response.PageResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.notify.NotificationService;
import com.hanbay.hotel.quality.repository.QualityRepository;
import java.sql.Timestamp;
import java.time.Clock;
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
    private final NotificationService notifications;
    private final Clock clock;

    public PageResponse<Ticket> list(Status status, int page, int size) {
        Scope scope = access.require();
        if (page < 0 || size < 1 || size > 100 || page > Integer.MAX_VALUE / size)
            throw QualityException.invalid("Phân trang không hợp lệ");
        long total = store.ticketCount(scope, status);
        int pages = (int) ((total + size - 1) / size);
        return new PageResponse<>(
                store.tickets(scope, null, status, size, Math.multiplyExact(page, size)),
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
        return new TicketDetail(
                ticket, ticket.reviewId() == null ? null : store.review(ticket.reviewId(), scope), store.events(id));
    }

    @Transactional
    public Ticket create(CreateTicket request) {
        Scope scope = access.analytics();
        access.department(scope, request.departmentId());
        validateDepartment(request.departmentId());
        var names = request.reviewId() == null
                ? List.<String>of()
                : store.guestNames(store.review(request.reviewId(), scope).bookingId());
        String title = text.clean(request.title(), names);
        if (title.isBlank() || title.length() > 200) throw QualityException.invalid("Tiêu đề ticket không hợp lệ");
        if (request.aspectCode() != null) {
            var catalog = store.catalog().stream()
                    .filter(a -> a.code().equals(request.aspectCode()) && a.active())
                    .findFirst()
                    .orElseThrow(QualityException::missing);
            if (!catalog.departmentId().equals(request.departmentId()))
                throw QualityException.invalid("Bộ phận không khớp khía cạnh");
        }
        validateAssignee(request.assigneeId(), request.departmentId());
        var now = clock.instant();
        var p = new MapSqlParameterSource()
                .addValue("title", title)
                .addValue("review", request.reviewId())
                .addValue("aspect", request.aspectCode())
                .addValue("dept", request.departmentId())
                .addValue("assignee", request.assigneeId())
                .addValue("severity", request.severity().name())
                .addValue(
                        "due",
                        Timestamp.from(now.plusSeconds((request.slaHours() == null ? 24 : request.slaHours()) * 3600L)))
                .addValue("now", Timestamp.from(now))
                .addValue("actor", scope.userId());
        var ids = store.jdbc()
                .query(
                        """
                INSERT INTO qm_ticket(title,review_id,aspect_code,department_id,assignee_id,severity,sla_due_at,created_by,created_at,updated_at)
                VALUES (:title,:review,:aspect,:dept,:assignee,:severity,:due,:actor,:now,:now)
                ON CONFLICT DO NOTHING RETURNING id
                """,
                        p,
                        (rs, n) -> rs.getObject(1, UUID.class));
        if (ids.isEmpty()) throw QualityException.conflict();
        UUID id = ids.get(0);
        store.event(id, scope.userId(), "CREATED", Map.of("manual", true), now);
        notifications.enqueue(id);
        return store.ticket(id, scope, false);
    }

    @Transactional
    public Ticket patch(UUID id, PatchTicket request) {
        Scope scope = access.require();
        Ticket old = store.ticket(id, scope, true);
        if (old.version() != request.version()) throw QualityException.conflict();
        if (scope.staff() && (request.assigneeId() != null || Boolean.TRUE.equals(request.clearAssignee())))
            throw QualityException.forbidden();
        UUID assignee = Boolean.TRUE.equals(request.clearAssignee())
                ? null
                : request.assigneeId() == null ? old.assigneeId() : request.assigneeId();
        if (!Objects.equals(assignee, old.assigneeId())) validateAssignee(assignee, old.departmentId());
        Status status = request.status() == null ? old.status() : request.status();
        if (!allowed(old.status(), status, scope.staff()))
            throw QualityException.invalid("Chuyển trạng thái ticket không hợp lệ");
        var names = old.reviewId() == null
                ? List.<String>of()
                : store.guestNames(store.review(old.reviewId(), scope).bookingId());
        String cause = request.rootCause() == null ? old.rootCause() : text.clean(request.rootCause(), names);
        String action = request.actionTaken() == null ? old.actionTaken() : text.clean(request.actionTaken(), names);
        String reply = request.guestReply() == null ? old.guestReply() : text.clean(request.guestReply(), names);
        if (java.util.stream.Stream.of(cause, action, reply)
                .filter(Objects::nonNull)
                .anyMatch(value -> value.length() > 4000))
            throw QualityException.invalid("Nội dung xử lý vượt 4.000 ký tự sau khi che thông tin");
        boolean resolved = status == Status.RESOLVED || status == Status.CLOSED;
        if (resolved && (cause == null || cause.isBlank() || action == null || action.isBlank()))
            throw QualityException.invalid("Cần nguyên nhân gốc và biện pháp khắc phục trước khi giải quyết ticket");
        var now = clock.instant();
        store.jdbc()
                .update(
                        """
                UPDATE qm_ticket SET status=:status,assignee_id=:assignee,root_cause=:cause,action_taken=:action,
                    guest_reply=:reply,resolved_at=:resolved,version=version+1,updated_at=:now WHERE id=:id
                """,
                        new MapSqlParameterSource()
                                .addValue("status", status.name())
                                .addValue("assignee", assignee)
                                .addValue("cause", cause)
                                .addValue("action", action)
                                .addValue("reply", reply)
                                .addValue(
                                        "resolved",
                                        resolved
                                                ? Timestamp.from(old.resolvedAt() == null ? now : old.resolvedAt())
                                                : null)
                                .addValue("now", Timestamp.from(now))
                                .addValue("id", id));
        store.event(
                id,
                scope.userId(),
                old.status() != status
                        ? "STATUS_CHANGED"
                        : !Objects.equals(assignee, old.assigneeId()) ? "ASSIGNED" : "UPDATED",
                Map.of("from", old.status().name(), "to", status.name()),
                now);
        return store.ticket(id, scope, false);
    }

    @Transactional
    public List<TicketEvent> comment(UUID id, String comment) {
        Scope scope = access.require();
        Ticket ticket = store.ticket(id, scope, true);
        var names = ticket.reviewId() == null
                ? List.<String>of()
                : store.guestNames(store.review(ticket.reviewId(), scope).bookingId());
        String clean = text.clean(comment, names);
        if (clean.isBlank() || clean.length() > 4000) throw QualityException.invalid("Bình luận không hợp lệ");
        store.event(id, scope.userId(), "COMMENT", Map.of("text", clean), clock.instant());
        return store.events(id);
    }

    public static boolean allowed(Status from, Status to, boolean staff) {
        if (from == to) return true;
        return switch (from) {
            case OPEN -> to == Status.IN_PROGRESS;
            case IN_PROGRESS -> to == Status.RESOLVED;
            case RESOLVED -> !staff && (to == Status.CLOSED || to == Status.IN_PROGRESS);
            case CLOSED -> !staff && to == Status.IN_PROGRESS;
        };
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
