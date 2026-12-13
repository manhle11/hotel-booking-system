ALTER TABLE qm_ticket ADD COLUMN dismissal_reason TEXT;

ALTER TABLE qm_ticket DROP CONSTRAINT ck_qm_ticket_resolution;
ALTER TABLE qm_ticket ADD CONSTRAINT ck_qm_ticket_resolution CHECK (
    (status IN ('OPEN', 'IN_PROGRESS') AND resolved_at IS NULL AND dismissal_reason IS NULL)
    OR (
        status IN ('RESOLVED', 'CLOSED') AND resolved_at IS NOT NULL AND resolved_at >= created_at
        AND (
            (dismissal_reason IS NULL AND action_taken IS NOT NULL AND btrim(action_taken) <> '')
            OR (
                status = 'CLOSED' AND review_id IS NOT NULL
                AND dismissal_reason IS NOT NULL AND btrim(dismissal_reason) <> ''
                AND char_length(dismissal_reason) <= 1000
            )
        )
    )
);
