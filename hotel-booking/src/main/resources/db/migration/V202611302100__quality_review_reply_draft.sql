ALTER TABLE qm_review
    ADD COLUMN guest_reply_draft VARCHAR(4000),
    ADD COLUMN guest_reply_saved_at TIMESTAMPTZ,
    ADD COLUMN guest_reply_version BIGINT NOT NULL DEFAULT 0,
    ADD CONSTRAINT ck_qm_review_reply_draft CHECK (
        (guest_reply_draft IS NULL) = (guest_reply_saved_at IS NULL) AND guest_reply_version >= 0
    );

CREATE INDEX idx_qm_ticket_status_event_at
    ON qm_ticket_event(ticket_id, created_at DESC, id DESC) WHERE type = 'STATUS_CHANGED';
