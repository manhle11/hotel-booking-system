package com.hanbay.hotel.quality.service;

import com.hanbay.hotel.quality.domain.QualityModels.Source;
import com.hanbay.hotel.quality.dto.QualityRequests.CreateReview;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
public class QualityPmsReviewSync {
    private final JdbcTemplate jdbc;
    private final QualityReviewService reviews;
    private final Clock clock;

    /** Imports committed guest reviews, including history, without calling AI in the guest request. */
    @Transactional
    public int syncBatch() {
        var pending = jdbc.query(
                """
                SELECT r.id,r.booking_id,r.reviewer_name,r.rating,r.comment,r.created_at,r.legacy_room_type_review,
                    COALESCE((b.checked_out_at AT TIME ZONE ?)::date,b.check_out_date) AS stay_date
                FROM room_type_reviews r JOIN bookings b ON b.id=r.booking_id
                WHERE r.deleted_at IS NULL AND NOT EXISTS (
                    SELECT 1 FROM qm_review q WHERE q.source='PMS_REVIEW' AND q.external_id=r.id::text
                )
                ORDER BY r.created_at,r.id LIMIT 32 FOR UPDATE OF r SKIP LOCKED
                """,
                (rs, row) -> {
                    Instant created = rs.getTimestamp("created_at").toInstant();
                    return new PendingReview(
                            new CreateReview(
                                    Source.PMS_REVIEW,
                                    rs.getObject("id", UUID.class).toString(),
                                    rs.getObject("booking_id", UUID.class),
                                    null,
                                    null,
                                    rs.getObject("stay_date", LocalDate.class),
                                    rs.getInt("rating"),
                                    "vi",
                                    rs.getString("comment"),
                                    rs.getString("reviewer_name"),
                                    created.atZone(clock.getZone()).toLocalDate()),
                            created,
                            rs.getBoolean("legacy_room_type_review"));
                },
                clock.getZone().getId());
        for (var review : pending)
            reviews.createPmsReview(review.request(), review.createdAt(), review.legacyRoomTypeReview());
        return pending.size();
    }

    private record PendingReview(CreateReview request, Instant createdAt, boolean legacyRoomTypeReview) {}
}
