-- Durable delivery separated from analysis/ticket transactions. Never store review text in messages.
CREATE TABLE qm_notification_outbox (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES qm_ticket(id) ON DELETE CASCADE,
    recipient_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel VARCHAR(10) NOT NULL DEFAULT 'EMAIL' CHECK (channel IN ('EMAIL','ZALO')),
    status VARCHAR(12) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','SENT','SKIPPED','FAILED')),
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    next_attempt_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    claim_token UUID,
    claimed_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sent_at TIMESTAMPTZ,
    CONSTRAINT uq_qm_notification_delivery UNIQUE(ticket_id,recipient_id,channel),
    CONSTRAINT ck_qm_notification_claim CHECK ((claim_token IS NULL) = (claimed_until IS NULL))
);
CREATE INDEX idx_qm_notification_pending ON qm_notification_outbox(next_attempt_at)
    WHERE status='PENDING' AND next_attempt_at IS NOT NULL;
