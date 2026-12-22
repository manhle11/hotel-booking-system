package com.hanbay.hotel.frontdesk.service;

import com.hanbay.hotel.booking.domain.*;
import com.hanbay.hotel.booking.dto.response.ArrivalProgress;
import com.hanbay.hotel.booking.policy.HotelStayPolicy;
import com.hanbay.hotel.booking.repository.*;
import com.hanbay.hotel.common.exception.RequestValidationException;
import com.hanbay.hotel.common.response.PageResponse;
import com.hanbay.hotel.common.validation.PaginationValidator;
import com.hanbay.hotel.frontdesk.dto.response.*;
import com.hanbay.hotel.frontdesk.repository.ArrivalWorkRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class ArrivalWorkService {
    private final ArrivalWorkRepository work;
    private final BookingRepository bookings;
    private final BookingGuestRepository guests;
    private final BookingChangeRequestRepository changes;
    private final HotelStayPolicy policy;
    private final Clock clock;

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public PageResponse<ArrivalWorkItem> list(
            ArrivalProgress.Group group, ArrivalProgress.Reason reason, int page, int size) {
        return list(group, reason, null, null, page, size);
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public PageResponse<ArrivalWorkItem> list(
            ArrivalProgress.Group group,
            ArrivalProgress.Reason reason,
            LocalDate resolvedFrom,
            LocalDate resolvedTo,
            int page,
            int size) {
        validateFilters(group, resolvedFrom, resolvedTo, page, size);
        var now = clock.instant();
        var today = now.atZone(policy.getProperties().zoneId()).toLocalDate();
        var result = work.find(
                group,
                reason,
                page,
                size,
                now,
                resolvedFrom == null ? today : resolvedFrom,
                resolvedTo == null ? today : resolvedTo);
        var byId = bookings.findAllById(result.getContent()).stream()
                .collect(Collectors.toMap(Booking::getId, Function.identity()));
        var primary = result.isEmpty()
                ? Map.<UUID, BookingGuest>of()
                : guests.findPrimaryGuestsByBookingIds(result.getContent()).stream()
                        .collect(Collectors.toMap(
                                g -> g.getBooking().getId(), Function.identity(), (first, duplicate) -> first));
        var keys = byId.values().stream()
                .map(BookingChangeRequest::scopeOf)
                .distinct()
                .toList();
        var pending = keys.isEmpty()
                ? Map.<String, UUID>of()
                : changes.findAllByScopeKeyInAndStatus(keys, BookingChangeRequest.Status.PENDING).stream()
                        .collect(Collectors.toMap(BookingChangeRequest::getScopeKey, BookingChangeRequest::getId));
        return PageResponse.from(result.map(id -> {
            Booking b = byId.get(id);
            var g = primary.get(id);
            var t = b.getRoomType();
            return new ArrivalWorkItem(
                    b.getId(),
                    b.getBookingCode(),
                    g == null ? null : new PrimaryGuestSummaryResponse(g.getFullName(), g.getPhone(), g.getEmail()),
                    new ArrivalRoomTypeResponse(t.getId(), t.getCode(), t.getName()),
                    b.getCheckInDate(),
                    b.getCheckOutDate(),
                    b.getAdultCount(),
                    b.getChildCount(),
                    b.getStatus(),
                    b.getCreatedAt(),
                    ArrivalProgress.of(b, pending.get(BookingChangeRequest.scopeOf(b)), policy, now),
                    policy.getProperties().getZone(),
                    now,
                    b.getOrder() == null ? null : b.getOrder().getOrderCode(),
                    b.getOrder() == null ? 1 : b.getOrder().getBookings().size(),
                    b.getOrderRoomNumber(),
                    resolvedAt(b));
        }));
    }

    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public PageResponse<ArrivalOrderWorkItem> listOrders(
            ArrivalProgress.Group group,
            ArrivalProgress.Reason reason,
            LocalDate resolvedFrom,
            LocalDate resolvedTo,
            int page,
            int size) {
        validateFilters(group, resolvedFrom, resolvedTo, page, size);
        var now = clock.instant();
        var today = now.atZone(policy.getProperties().zoneId()).toLocalDate();
        var from = resolvedFrom == null ? today : resolvedFrom;
        var to = resolvedTo == null ? today : resolvedTo;
        var result = work.findOrderKeys(group, reason, page, size, now, from, to);
        if (result.isEmpty())
            return PageResponse.from(new org.springframework.data.domain.PageImpl<ArrivalOrderWorkItem>(
                    List.of(), result.getPageable(), result.getTotalElements()));
        var orderIds = result.stream()
                .filter(key -> key.startsWith("ORDER:"))
                .map(key -> UUID.fromString(key.substring(6)))
                .toList();
        var bookingIds = result.stream()
                .filter(key -> key.startsWith("BOOKING:"))
                .map(key -> UUID.fromString(key.substring(8)))
                .toList();
        var members = bookings.findArrivalOrderMembers(orderIds, bookingIds);
        var matched = work.findMatchingIds(result.getContent(), group, reason, now, from, to);
        var primary = guests
                .findPrimaryGuestsByBookingIds(
                        members.stream().map(Booking::getId).toList())
                .stream()
                .collect(Collectors.toMap(
                        g -> g.getBooking().getId(), Function.identity(), (first, duplicate) -> first));
        var pending = changes
                .findAllByScopeKeyInAndStatus(
                        members.stream()
                                .map(BookingChangeRequest::scopeOf)
                                .distinct()
                                .toList(),
                        BookingChangeRequest.Status.PENDING)
                .stream()
                .collect(Collectors.toMap(BookingChangeRequest::getScopeKey, BookingChangeRequest::getId));
        var byKey = members.stream()
                .collect(Collectors.groupingBy(b -> b.getOrder() == null
                        ? "BOOKING:" + b.getId()
                        : "ORDER:" + b.getOrder().getId()));
        return PageResponse.from(result.map(key -> {
            var rooms = byKey.get(key).stream()
                    .sorted(Comparator.comparing((Booking b) -> Objects.requireNonNullElse(b.getOrderRoomNumber(), 0))
                            .thenComparing(Booking::getBookingCode))
                    .map(b -> item(
                            b,
                            primary.get(b.getId()),
                            pending.get(BookingChangeRequest.scopeOf(b)),
                            now,
                            byKey.get(key).size()))
                    .toList();
            var order = byKey.get(key).get(0).getOrder();
            var contact = order == null
                    ? rooms.get(0).primaryGuest()
                    : new PrimaryGuestSummaryResponse(
                            order.getContactName(), order.getContactPhone(), order.getContactEmail());
            return new ArrivalOrderWorkItem(
                    key,
                    order == null ? null : order.getOrderCode(),
                    contact,
                    rooms.stream()
                            .map(ArrivalWorkItem::bookingId)
                            .filter(matched::contains)
                            .toList(),
                    rooms,
                    policy.getProperties().getZone(),
                    now);
        }));
    }

    private ArrivalWorkItem item(Booking b, BookingGuest guest, UUID pending, Instant now, int roomCount) {
        var type = b.getRoomType();
        return new ArrivalWorkItem(
                b.getId(),
                b.getBookingCode(),
                guest == null
                        ? null
                        : new PrimaryGuestSummaryResponse(guest.getFullName(), guest.getPhone(), guest.getEmail()),
                new ArrivalRoomTypeResponse(type.getId(), type.getCode(), type.getName()),
                b.getCheckInDate(),
                b.getCheckOutDate(),
                b.getAdultCount(),
                b.getChildCount(),
                b.getStatus(),
                b.getCreatedAt(),
                ArrivalProgress.of(b, pending, policy, now),
                policy.getProperties().getZone(),
                now,
                b.getOrder() == null ? null : b.getOrder().getOrderCode(),
                roomCount,
                b.getOrderRoomNumber(),
                resolvedAt(b));
    }

    private void validateFilters(
            ArrivalProgress.Group group, LocalDate resolvedFrom, LocalDate resolvedTo, int page, int size) {
        PaginationValidator.validate(page, size, 100);
        if ((resolvedFrom == null) != (resolvedTo == null))
            throw new RequestValidationException("resolvedFrom", "Chọn đủ ngày bắt đầu và ngày kết thúc.");
        if (resolvedFrom != null) {
            if (group != ArrivalProgress.Group.RESOLVED)
                throw new RequestValidationException("group", "Khoảng ngày xử lý chỉ áp dụng cho nhóm đã xử lý.");
            if (resolvedFrom.isAfter(resolvedTo))
                throw new RequestValidationException("resolvedTo", "Ngày kết thúc phải từ ngày bắt đầu trở đi.");
        }
    }

    private Instant resolvedAt(Booking booking) {
        return switch (booking.getStatus()) {
            case CHECKED_IN, CHECKED_OUT -> booking.getCheckedInAt();
            case NO_SHOW -> booking.getNoShowAt();
            case CANCELLED -> booking.getCancelledAt();
            default -> null;
        };
    }
}
