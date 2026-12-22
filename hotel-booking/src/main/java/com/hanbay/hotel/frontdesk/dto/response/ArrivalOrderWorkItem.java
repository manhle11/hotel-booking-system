package com.hanbay.hotel.frontdesk.dto.response;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public record ArrivalOrderWorkItem(
        String key,
        String orderCode,
        PrimaryGuestSummaryResponse contact,
        List<UUID> matchedBookingIds,
        List<ArrivalWorkItem> rooms,
        String zone,
        Instant serverNow) {
    public ArrivalOrderWorkItem {
        matchedBookingIds = List.copyOf(matchedBookingIds);
        rooms = List.copyOf(rooms);
    }
}
