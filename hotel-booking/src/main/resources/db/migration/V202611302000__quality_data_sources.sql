ALTER TABLE qm_review DROP CONSTRAINT qm_review_source_check;
ALTER TABLE qm_review ADD CONSTRAINT qm_review_source_check CHECK (source IN (
    'OTA_BOOKING', 'AGODA', 'GOOGLE', 'SURVEY', 'FACEBOOK', 'ZALO', 'MANUAL', 'CSV', 'PMS_REVIEW'
));

CREATE TABLE qm_survey_invitation (
    booking_id UUID PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
    delivery_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    status VARCHAR(10) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','SKIPPED','FAILED')),
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    next_attempt_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    claim_token UUID,
    claimed_until TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    CHECK ((claim_token IS NULL) = (claimed_until IS NULL)),
    CHECK ((status = 'PENDING') = (next_attempt_at IS NOT NULL))
);

CREATE INDEX idx_qm_survey_invitation_pending ON qm_survey_invitation(next_attempt_at)
    WHERE status = 'PENDING';

-- Covers both regular and early checkout in the same transaction as the status update.
-- Only a booking reference is queued. The email and bearer token are never queued.
CREATE FUNCTION queue_qm_survey_invitation() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO qm_survey_invitation(booking_id) VALUES (NEW.id)
        ON CONFLICT (booking_id) DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER booking_qm_survey_invitation
AFTER UPDATE OF status ON bookings
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status AND NEW.status = 'CHECKED_OUT')
EXECUTE FUNCTION queue_qm_survey_invitation();
