-- New reviews are unique per booking (one room stay), including after soft deletion.
-- Preserve the existing UNIQUE(booking_id); only remove the shared per-type limit.
ALTER TABLE room_type_reviews
    ADD COLUMN legacy_room_type_review BOOLEAN NOT NULL DEFAULT FALSE;

-- Old reviews for multi-room types did not ask the guest which room they meant.
-- Retain their type-level scope instead of attributing them to the representative booking's room.
UPDATE room_type_reviews r
SET legacy_room_type_review = TRUE
WHERE r.order_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.order_id = r.order_id AND b.room_type_id = r.room_type_id AND b.id <> r.booking_id
);

DROP INDEX uq_review_order_room_type;
CREATE INDEX idx_reviews_order ON room_type_reviews(order_id) WHERE order_id IS NOT NULL;

-- Keep imported text, analysis, tickets, and the original review reference.
-- Room-type statistics still resolve the type through booking_id.
UPDATE qm_review q
SET room_id = NULL, room_no = NULL, updated_at = CURRENT_TIMESTAMP
FROM room_type_reviews r
WHERE q.source = 'PMS_REVIEW' AND q.external_id = r.id::text AND r.legacy_room_type_review;
