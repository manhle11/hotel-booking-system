package com.hanbay.hotel.quality.service;

import static com.hanbay.hotel.quality.domain.QualityModels.*;
import static com.hanbay.hotel.quality.dto.QualityRequests.*;

import com.hanbay.hotel.common.response.PageResponse;
import com.hanbay.hotel.quality.exception.QualityException;
import com.hanbay.hotel.quality.repository.QualityRepository;
import com.hanbay.hotel.quality.rules.RuleEngine;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class QualityReviewService {
    private final QualityRepository store;
    private final QualityAccess access;
    private final QualityTextSanitizer text;
    private final RuleEngine rules;
    private final Clock clock;
    private final org.springframework.context.ApplicationEventPublisher events;

    public record Filter(
            Source source,
            Sentiment sentiment,
            String aspect,
            UUID department,
            Integer rating,
            String q,
            LocalDate from,
            LocalDate to,
            int page,
            int size,
            UUID roomId) {}

    public PageResponse<Review> list(Filter filter) {
        return list(filter, access.analytics());
    }

    private PageResponse<Review> list(Filter filter, Scope scope) {
        if (filter.page() < 0
                || filter.size() < 1
                || filter.size() > 100
                || filter.page() > Integer.MAX_VALUE / filter.size()
                || filter.rating() != null && (filter.rating() < 1 || filter.rating() > 5)
                || filter.q() != null && filter.q().length() > 200)
            throw QualityException.invalid("Bộ lọc hoặc phân trang không hợp lệ");
        var p = store.params(scope);
        StringBuilder where = new StringBuilder();
        if (filter.roomId() != null) {
            where.append(" AND r.room_id=:room");
            p.addValue("room", filter.roomId());
        }
        if (filter.source() != null) {
            where.append(" AND r.source=:source");
            p.addValue("source", filter.source().name());
        }
        if (filter.rating() != null) {
            where.append(" AND r.rating=:rating");
            p.addValue("rating", filter.rating());
        }
        if (filter.q() != null && !filter.q().isBlank()) {
            where.append(" AND r.text_clean ILIKE :q");
            p.addValue(
                    "q",
                    "%"
                            + text.clean(filter.q())
                                    .replace("\\", "\\\\")
                                    .replace("%", "\\%")
                                    .replace("_", "\\_") + "%");
        }
        if (filter.from() != null || filter.to() != null) {
            var from = filter.from() == null ? LocalDate.now(clock).minusDays(30) : filter.from();
            var to = filter.to() == null ? LocalDate.now(clock) : filter.to();
            validateDates(from, to);
            where.append(" AND r.created_at>=:from AND r.created_at<:to");
            p.addValue("from", Timestamp.from(from.atStartOfDay(clock.getZone()).toInstant()))
                    .addValue(
                            "to",
                            Timestamp.from(
                                    to.plusDays(1).atStartOfDay(clock.getZone()).toInstant()));
        }
        if (filter.aspect() != null || filter.sentiment() != null || filter.department() != null) {
            if (filter.department() != null) access.department(scope, filter.department());
            where.append(
                    " AND EXISTS (SELECT 1 FROM qm_review_aspect fa JOIN qm_aspect_catalog fc ON fc.code=fa.aspect_code WHERE fa.review_id=r.id AND (:global OR fc.department_id=:dept)");
            if (filter.aspect() != null) {
                where.append(" AND fa.aspect_code=:aspect");
                p.addValue("aspect", filter.aspect());
            }
            if (filter.sentiment() != null) {
                where.append(" AND COALESCE(fa.corrected_sentiment,fa.sentiment)=:sentiment");
                p.addValue("sentiment", filter.sentiment().name());
            }
            if (filter.department() != null) {
                where.append(" AND fc.department_id=:filterDept");
                p.addValue("filterDept", filter.department());
            }
            where.append(")");
        }
        long total = store.reviewCount(p, where.toString());
        int pages = (int) ((total + filter.size() - 1) / filter.size());
        return new PageResponse<>(
                store.reviews(p, where.toString(), Math.multiplyExact(filter.page(), filter.size()), filter.size()),
                filter.page(),
                filter.size(),
                total,
                pages,
                filter.page() == 0,
                filter.page() >= pages - 1);
    }

    public PageResponse<ReviewSummary> inbox(Filter filter) {
        Scope scope = access.analytics();
        var page = list(filter, scope);
        var ids = page.content().stream().map(Review::id).toList();
        if (ids.isEmpty())
            return new PageResponse<>(
                    List.of(),
                    page.page(),
                    page.size(),
                    page.totalElements(),
                    page.totalPages(),
                    page.first(),
                    page.last());
        var aspects = store.aspects(ids, scope).stream().collect(Collectors.groupingBy(Aspect::reviewId));
        var tickets = store.ticketStatuses(ids, scope).stream()
                .collect(Collectors.groupingBy(
                        QualityRepository.ReviewTicketStatus::reviewId,
                        Collectors.mapping(QualityRepository.ReviewTicketStatus::status, Collectors.toList())));
        var content = page.content().stream()
                .map(review -> new ReviewSummary(
                        review,
                        aspects.getOrDefault(review.id(), List.of()),
                        tickets.getOrDefault(review.id(), List.of())))
                .toList();
        return new PageResponse<>(
                content, page.page(), page.size(), page.totalElements(), page.totalPages(), page.first(), page.last());
    }

    public ReviewDetail detail(UUID id) {
        Scope scope = access.analytics();
        Review review = store.review(id, scope);
        String bookingCode = review.bookingId() == null
                ? null
                : store
                        .jdbc()
                        .query(
                                "SELECT booking_code FROM bookings WHERE id=:id",
                                Map.of("id", review.bookingId()),
                                (rs, n) -> text.clean(rs.getString(1)))
                        .stream()
                        .findFirst()
                        .orElse(null);
        return new ReviewDetail(
                review,
                store.aspects(id, scope),
                store.tickets(scope, id, null, 100, 0),
                bookingCode,
                scope.global() ? store.replyDraft(id) : null);
    }

    @Transactional
    public ReplyDraft saveDraft(UUID id, SaveReplyDraft request) {
        Scope scope = access.analytics();
        if (!scope.global()) throw QualityException.forbidden();
        Review review = store.review(id, scope);
        String draft = text.clean(request.text(), store.guestNames(review.bookingId()));
        if (draft.length() > 4000) throw QualityException.invalid("Bản nháp vượt 4.000 ký tự sau khi che thông tin");
        var parameters = new MapSqlParameterSource()
                .addValue("id", id)
                .addValue("version", request.version())
                .addValue("text", draft.isBlank() ? null : draft)
                .addValue("at", draft.isBlank() ? null : Timestamp.from(clock.instant()));
        int changed = store.jdbc()
                .update(
                        """
                UPDATE qm_review SET guest_reply_draft=:text, guest_reply_saved_at=:at,
                    guest_reply_version=guest_reply_version+1
                WHERE id=:id AND guest_reply_version=:version
                """,
                        parameters);
        if (changed != 1) throw QualityException.conflict();
        return store.replyDraft(id);
    }

    @Transactional
    public Review create(CreateReview request) {
        Scope scope = access.require();
        if (!scope.global()) throw QualityException.forbidden();
        Source source = request.source() == null ? Source.MANUAL : request.source();
        if (source == Source.SURVEY || source == Source.PMS_REVIEW)
            throw QualityException.invalid("Nguồn này chỉ được nhập bằng luồng tích hợp tương ứng");
        return createInternal(request, source);
    }

    /** Used only by authenticated ingestion adapters and survey transaction, never called directly by controllers. */
    @Transactional
    public Review createInternal(CreateReview request, Source source) {
        return createInternal(request, source, null, false);
    }

    /** Called by the PMS review bridge to retain the original submission timestamp. */
    @Transactional
    public Review createPmsReview(CreateReview request, Instant createdAt, boolean legacyRoomTypeReview) {
        return createInternal(request, Source.PMS_REVIEW, Objects.requireNonNull(createdAt), legacyRoomTypeReview);
    }

    private Review createInternal(
            CreateReview request, Source source, Instant originalCreatedAt, boolean legacyRoomTypeReview) {
        if (request.rating() != null && (request.rating() < 1 || request.rating() > 5))
            throw QualityException.invalid("Số sao phải từ 1 đến 5");
        if (request.text() != null && request.text().length() > 16000)
            throw QualityException.invalid("Nhận xét tối đa 16.000 ký tự");
        if (request.externalId() != null
                && (request.externalId().isBlank() || request.externalId().length() > 255))
            throw QualityException.invalid("Mã nguồn đánh giá không hợp lệ");
        var guestNames = new ArrayList<>(store.guestNames(request.bookingId()));
        if (request.guestName() != null) {
            if (request.guestName().length() > 150) throw QualityException.invalid("Tên khách vượt 150 ký tự");
            guestNames.add(request.guestName());
        }
        String clean = text.clean(Objects.toString(request.text(), ""), guestNames);
        if (clean.isBlank() && request.rating() == null) throw QualityException.invalid("Cần nhận xét hoặc số sao");
        UUID room = request.roomId();
        String roomNo = null;
        if (request.bookingId() != null) {
            var bookings = store.jdbc()
                    .queryForList(
                            "SELECT assigned_room_id FROM bookings WHERE id=:id", Map.of("id", request.bookingId()));
            if (bookings.isEmpty()) throw QualityException.invalid("Booking không tồn tại");
            UUID assigned = (UUID) bookings.get(0).get("assigned_room_id");
            if (room != null && !room.equals(assigned)) throw QualityException.invalid("Phòng không khớp booking");
            room = legacyRoomTypeReview ? null : assigned;
        }
        if (room == null && request.roomNo() != null && !request.roomNo().isBlank()) {
            if (request.bookingId() != null) throw QualityException.invalid("Booking chưa có phòng được giao");
            var ids = store.jdbc()
                    .queryForList(
                            "SELECT id FROM rooms WHERE room_number=:number",
                            Map.of("number", request.roomNo()),
                            UUID.class);
            if (ids.isEmpty()) throw QualityException.invalid("Số phòng không tồn tại");
            room = ids.get(0);
        }
        if (room != null) {
            var numbers = store.jdbc()
                    .queryForList("SELECT room_number FROM rooms WHERE id=:id", Map.of("id", room), String.class);
            if (numbers.isEmpty()) throw QualityException.invalid("Phòng không tồn tại");
            roomNo = numbers.get(0);
            if (request.roomNo() != null
                    && !request.roomNo().isBlank()
                    && !request.roomNo().equals(roomNo)) throw QualityException.invalid("Số phòng không khớp");
        }
        if (clean.length() > 16000) throw QualityException.invalid("Nhận xét sau khi che thông tin vượt 16.000 ký tự");
        String lang = request.lang() == null ? "vi" : request.lang();
        if (!lang.matches("[a-z]{2}(?:-[A-Z]{2})?")) throw QualityException.invalid("Ngôn ngữ không hợp lệ");
        var instant = clock.instant();
        LocalDate today = LocalDate.ofInstant(instant, clock.getZone());
        LocalDate date = request.reviewDate();
        if (date != null && (date.getYear() < 1900 || date.isAfter(today))) {
            throw QualityException.invalid("Ngày đánh giá không hợp lệ");
        }
        var now = Timestamp.from(instant);
        var created = originalCreatedAt != null
                ? Timestamp.from(originalCreatedAt)
                : date == null || date.equals(today)
                        ? now
                        : Timestamp.from(date.atStartOfDay(clock.getZone()).toInstant());
        var p = new MapSqlParameterSource()
                .addValue("source", source.name())
                .addValue("external", request.externalId())
                .addValue("booking", request.bookingId())
                .addValue("room", room)
                .addValue("number", roomNo)
                .addValue("stay", request.stayDate())
                .addValue("rating", request.rating())
                .addValue("lang", lang)
                .addValue("text", clean)
                .addValue("created", created)
                .addValue("now", now);
        var ids = store.jdbc()
                .query(
                        """
                INSERT INTO qm_review(source,external_id,booking_id,room_id,room_no,stay_date,rating,lang,text_clean,
                    created_at,updated_at,next_attempt_at)
                VALUES (:source,:external,:booking,:room,:number,:stay,:rating,:lang,:text,:created,:now,:now)
                ON CONFLICT (source,external_id) DO NOTHING RETURNING id
                """,
                        p,
                        (rs, n) -> rs.getObject(1, UUID.class));
        UUID id = ids.isEmpty()
                ? store.jdbc()
                        .queryForObject(
                                "SELECT id FROM qm_review WHERE source=:source AND external_id=:external",
                                p,
                                UUID.class)
                : ids.get(0);
        if (!ids.isEmpty()) rules.onReview(id);
        return internal(id);
    }

    @Transactional
    public Review reanalyze(UUID id) {
        Scope scope = access.analytics();
        if (!scope.global()) throw QualityException.forbidden();
        store.review(id, scope);
        int changed = store.jdbc()
                .update(
                        """
                UPDATE qm_review SET status='PENDING',retry_count=0,next_attempt_at=:now,analyzed_at=NULL,
                    claim_token=NULL,claimed_until=NULL,last_error_code=NULL,version=version+1,updated_at=:now
                WHERE id=:id AND (claim_token IS NULL OR claimed_until<=:now)
                """,
                        new MapSqlParameterSource()
                                .addValue("id", id)
                                .addValue("now", Timestamp.from(clock.instant())));
        if (changed != 1) throw QualityException.conflict();
        return store.review(id, scope);
    }

    @Transactional
    public Aspect correct(UUID id, Sentiment sentiment) {
        Scope scope = access.analytics();
        var rows = store.jdbc()
                .queryForList(
                        "SELECT a.review_id,c.department_id FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code WHERE a.id=:id",
                        Map.of("id", id));
        if (rows.isEmpty()) throw QualityException.missing();
        UUID review = (UUID) rows.get(0).get("review_id");
        store.review(review, scope);
        store.lockReview(review);
        UUID department = store
                .jdbc()
                .query(
                        "SELECT c.department_id FROM qm_review_aspect a JOIN qm_aspect_catalog c ON c.code=a.aspect_code WHERE a.id=:id FOR UPDATE OF a",
                        Map.of("id", id),
                        (rs, n) -> rs.getObject(1, UUID.class))
                .stream()
                .findFirst()
                .orElseThrow(QualityException::missing);
        access.department(scope, department);
        store.jdbc()
                .update(
                        "UPDATE qm_review_aspect SET corrected_sentiment=:sentiment,corrected_by=:actor,corrected_at=:now,updated_at=:now WHERE id=:id",
                        new MapSqlParameterSource()
                                .addValue("sentiment", sentiment.name())
                                .addValue("actor", scope.userId())
                                .addValue("now", Timestamp.from(clock.instant()))
                                .addValue("id", id));
        rules.onReview(review);
        events.publishEvent(new QualityAggregation.Changed());
        return store.aspects(review, scope).stream()
                .filter(a -> a.id().equals(id))
                .findFirst()
                .orElseThrow(QualityException::missing);
    }

    private Review internal(UUID id) {
        return store.review(id, new Scope(new UUID(0, 0), Role.QM_ADMIN, null));
    }

    public static void validateDates(LocalDate from, LocalDate to) {
        if (from.getYear() < 1900 || to.getYear() > 9999 || to.isBefore(from) || to.isAfter(from.plusYears(2)))
            throw QualityException.invalid("Khoảng ngày không hợp lệ hoặc vượt hai năm");
    }
}
