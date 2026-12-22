ALTER TABLE qm_ticket ADD COLUMN contact_note VARCHAR(200);
ALTER TABLE qm_ticket ADD COLUMN verification_note TEXT;

-- A manager can investigate several reviews as one concrete problem.
-- Existing review_id links remain valid and are read alongside these links.
CREATE TABLE qm_ticket_review (
    ticket_id UUID NOT NULL REFERENCES qm_ticket(id) ON DELETE CASCADE,
    review_id UUID NOT NULL REFERENCES qm_review(id) ON DELETE CASCADE,
    PRIMARY KEY (ticket_id, review_id)
);
CREATE INDEX idx_qm_ticket_review_review ON qm_ticket_review(review_id);
