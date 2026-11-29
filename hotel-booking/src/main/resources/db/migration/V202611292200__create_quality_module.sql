-- Quality data stays separate from PMS identity, booking and review workflows.
CREATE TABLE qm_department (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(40) NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]*$'),
    name_vi VARCHAR(100) NOT NULL CHECK (btrim(name_vi) <> ''),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- QM privileges are module-local; never add another row to PMS user_roles.
-- No memberships are granted by this migration. Service authorization must also
-- check the PMS account is active staff and not an account-only ADMIN.
CREATE TABLE qm_membership (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL CHECK (role IN ('QM_ADMIN', 'QM_MANAGER', 'QM_DEPT_HEAD', 'QM_STAFF')),
    department_id UUID REFERENCES qm_department(id),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_qm_membership_user_department UNIQUE (user_id, department_id),
    CONSTRAINT ck_qm_membership_scope CHECK (
        (role IN ('QM_ADMIN', 'QM_MANAGER') AND department_id IS NULL)
        OR (role IN ('QM_DEPT_HEAD', 'QM_STAFF') AND department_id IS NOT NULL)
    )
);
CREATE INDEX idx_qm_membership_department ON qm_membership(department_id) WHERE active;

CREATE TABLE qm_aspect_catalog (
    code VARCHAR(80) PRIMARY KEY,
    model_index SMALLINT NOT NULL UNIQUE CHECK (model_index BETWEEN 0 AND 33),
    entity VARCHAR(30) NOT NULL CHECK (entity IN (
        'HOTEL', 'ROOMS', 'ROOM_AMENITIES', 'FACILITIES', 'SERVICE', 'LOCATION', 'FOOD&DRINKS'
    )),
    attribute VARCHAR(30) NOT NULL CHECK (attribute IN (
        'CLEANLINESS', 'COMFORT', 'DESIGN&FEATURES', 'GENERAL', 'MISCELLANEOUS',
        'PRICES', 'QUALITY', 'STYLE&OPTIONS'
    )),
    label_vi VARCHAR(150) NOT NULL CHECK (btrim(label_vi) <> ''),
    department_id UUID NOT NULL REFERENCES qm_department(id),
    is_critical BOOLEAN NOT NULL DEFAULT FALSE,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_qm_aspect_catalog_code CHECK (code = entity || '#' || attribute)
);
CREATE INDEX idx_qm_aspect_catalog_department ON qm_aspect_catalog(department_id);

CREATE TABLE qm_review (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    source VARCHAR(20) NOT NULL CHECK (source IN (
        'OTA_BOOKING', 'AGODA', 'GOOGLE', 'SURVEY', 'FACEBOOK', 'MANUAL', 'CSV', 'PMS_REVIEW'
    )),
    external_id VARCHAR(255) CHECK (external_id IS NULL OR btrim(external_id) <> ''),
    booking_id UUID REFERENCES bookings(id) ON DELETE SET NULL,
    room_id UUID REFERENCES rooms(id) ON DELETE SET NULL,
    room_no VARCHAR(30),
    stay_date DATE,
    rating SMALLINT CHECK (rating BETWEEN 1 AND 5),
    lang VARCHAR(15) NOT NULL DEFAULT 'vi' CHECK (btrim(lang) <> ''),
    text_raw TEXT,
    text_clean TEXT NOT NULL DEFAULT '',
    status VARCHAR(15) NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ANALYZED', 'FAILED', 'SKIPPED')),
    retry_count SMALLINT NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 5),
    next_attempt_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    claim_token UUID,
    claimed_until TIMESTAMPTZ,
    last_error_code VARCHAR(80) CHECK (last_error_code ~ '^[A-Z][A-Z0-9_]*$'),
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    analyzed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_qm_review_source_external UNIQUE (source, external_id),
    CONSTRAINT ck_qm_review_text CHECK (
        char_length(text_clean) <= 16000 AND (btrim(text_clean) <> '' OR rating IS NOT NULL)
    ),
    CONSTRAINT ck_qm_review_claim_pair CHECK ((claim_token IS NULL) = (claimed_until IS NULL)),
    CONSTRAINT ck_qm_review_claim_state CHECK (
        claim_token IS NULL OR (status IN ('PENDING', 'FAILED') AND next_attempt_at IS NOT NULL)
    ),
    CONSTRAINT ck_qm_review_analysis_time CHECK (status <> 'ANALYZED' OR analyzed_at IS NOT NULL)
);
COMMENT ON COLUMN qm_review.text_raw IS
    'Restricted optional source text. Ingestion defaults to NULL; never expose in API, exports or logs.';
COMMENT ON COLUMN qm_review.text_clean IS
    'Must be masked by ingestion before persistence. SQL constraints do not detect personal names.';
COMMENT ON COLUMN qm_review.next_attempt_at IS
    'NULL disables automatic retry. retry_count counts retries, excluding the initial attempt; max 5.';
CREATE INDEX idx_qm_review_status_created ON qm_review(status, created_at);
CREATE INDEX idx_qm_review_worker_due ON qm_review(next_attempt_at, created_at, id)
    WHERE status IN ('PENDING', 'FAILED') AND next_attempt_at IS NOT NULL;
CREATE INDEX idx_qm_review_claim_expiry ON qm_review(claimed_until) WHERE claim_token IS NOT NULL;
CREATE INDEX idx_qm_review_booking ON qm_review(booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX idx_qm_review_room_created ON qm_review(room_id, created_at DESC) WHERE room_id IS NOT NULL;
CREATE INDEX idx_qm_review_created ON qm_review(created_at DESC, id);

CREATE TABLE qm_review_aspect (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    review_id UUID NOT NULL REFERENCES qm_review(id) ON DELETE CASCADE,
    aspect_code VARCHAR(80) NOT NULL REFERENCES qm_aspect_catalog(code),
    sentiment VARCHAR(10) NOT NULL CHECK (sentiment IN ('POSITIVE', 'NEGATIVE', 'NEUTRAL')),
    confidence NUMERIC(6,5) NOT NULL CHECK (confidence BETWEEN 0 AND 1),
    model_version VARCHAR(160) NOT NULL CHECK (btrim(model_version) <> ''),
    corrected_sentiment VARCHAR(10) CHECK (corrected_sentiment IN ('POSITIVE', 'NEGATIVE', 'NEUTRAL', 'NONE')),
    corrected_by UUID REFERENCES users(id),
    corrected_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT uq_qm_review_aspect UNIQUE (review_id, aspect_code),
    CONSTRAINT ck_qm_review_aspect_correction CHECK (
        (corrected_sentiment IS NULL AND corrected_by IS NULL AND corrected_at IS NULL)
        OR (corrected_sentiment IS NOT NULL AND corrected_by IS NOT NULL AND corrected_at IS NOT NULL)
    )
);
CREATE INDEX idx_qm_review_aspect_sentiment ON qm_review_aspect(aspect_code, sentiment);
CREATE INDEX idx_qm_review_aspect_effective ON qm_review_aspect(aspect_code, (COALESCE(corrected_sentiment, sentiment)));

CREATE TABLE qm_alert_rule (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]*$'),
    name VARCHAR(150) NOT NULL CHECK (btrim(name) <> ''),
    type VARCHAR(30) NOT NULL CHECK (type IN (
        'CRITICAL_NEGATIVE', 'MULTI_NEGATIVE', 'FREQUENCY', 'SCORE_DROP', 'LOW_RATING'
    )),
    params JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(params) = 'object'),
    severity VARCHAR(10) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE SEQUENCE qm_ticket_code_seq;
CREATE TABLE qm_ticket (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(32) NOT NULL DEFAULT ('QM-' || nextval('qm_ticket_code_seq')) UNIQUE,
    title VARCHAR(200) NOT NULL CHECK (btrim(title) <> ''),
    review_id UUID REFERENCES qm_review(id),
    aspect_code VARCHAR(80) REFERENCES qm_aspect_catalog(code),
    department_id UUID NOT NULL REFERENCES qm_department(id),
    assignee_id UUID,
    rule_id UUID REFERENCES qm_alert_rule(id),
    period_start DATE,
    period_end DATE,
    dedup_key VARCHAR(200) NOT NULL DEFAULT ('manual:' || gen_random_uuid()) UNIQUE
        CHECK (btrim(dedup_key) <> ''),
    severity VARCHAR(10) NOT NULL CHECK (severity IN ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL')),
    status VARCHAR(15) NOT NULL DEFAULT 'OPEN'
        CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
    sla_due_at TIMESTAMPTZ NOT NULL,
    root_cause TEXT,
    action_taken TEXT,
    guest_reply TEXT,
    version BIGINT NOT NULL DEFAULT 0 CHECK (version >= 0),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMPTZ,
    CONSTRAINT fk_qm_ticket_assignee_department FOREIGN KEY (assignee_id, department_id)
        REFERENCES qm_membership(user_id, department_id),
    CONSTRAINT ck_qm_ticket_sla CHECK (sla_due_at >= created_at),
    CONSTRAINT ck_qm_ticket_period CHECK (
        (period_start IS NULL AND period_end IS NULL)
        OR (period_start IS NOT NULL AND period_end IS NOT NULL AND period_end > period_start
            AND review_id IS NULL AND rule_id IS NOT NULL AND aspect_code IS NOT NULL)
    ),
    CONSTRAINT ck_qm_ticket_resolution CHECK (
        (status IN ('OPEN', 'IN_PROGRESS') AND resolved_at IS NULL)
        OR (status IN ('RESOLVED', 'CLOSED') AND resolved_at IS NOT NULL
            AND resolved_at >= created_at
            AND root_cause IS NOT NULL AND btrim(root_cause) <> ''
            AND action_taken IS NOT NULL AND btrim(action_taken) <> '')
    )
);
ALTER SEQUENCE qm_ticket_code_seq OWNED BY qm_ticket.code;
CREATE INDEX idx_qm_ticket_department_status ON qm_ticket(department_id, status);
CREATE INDEX idx_qm_ticket_assignee_status ON qm_ticket(assignee_id, status) WHERE assignee_id IS NOT NULL;
CREATE INDEX idx_qm_ticket_open_sla ON qm_ticket(sla_due_at) WHERE status IN ('OPEN', 'IN_PROGRESS');
-- PostgreSQL 17: NULL aspect means the review-level ticket (LOW_RATING/MULTI_NEGATIVE).
-- Multiple matching rules must append reasons/events, not create another ticket.
CREATE UNIQUE INDEX uq_qm_ticket_review_aspect ON qm_ticket(review_id, aspect_code)
    NULLS NOT DISTINCT WHERE review_id IS NOT NULL;
CREATE UNIQUE INDEX uq_qm_ticket_rule_period ON qm_ticket(rule_id, aspect_code, department_id, period_start, period_end)
    WHERE review_id IS NULL AND period_start IS NOT NULL;

CREATE TABLE qm_ticket_event (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id UUID NOT NULL REFERENCES qm_ticket(id) ON DELETE CASCADE,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    type VARCHAR(40) NOT NULL CHECK (type IN (
        'CREATED', 'ASSIGNED', 'STATUS_CHANGED', 'COMMENT', 'UPDATED', 'RULE_TRIGGERED', 'GUEST_REPLY'
    )),
    payload JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX idx_qm_ticket_event_timeline ON qm_ticket_event(ticket_id, created_at, id);

-- Bearer token is never stored in plaintext; the public URL is hashed before lookup.
CREATE TABLE qm_survey_token (
    token_hash VARCHAR(64) PRIMARY KEY CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    booking_id UUID NOT NULL UNIQUE REFERENCES bookings(id),
    review_id UUID UNIQUE REFERENCES qm_review(id),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT ck_qm_survey_expiry CHECK (expires_at > created_at),
    CONSTRAINT ck_qm_survey_consumption CHECK (
        (used_at IS NULL AND review_id IS NULL)
        OR (used_at IS NOT NULL AND review_id IS NOT NULL
            AND used_at >= created_at AND used_at < expires_at)
    )
);
CREATE INDEX idx_qm_survey_token_expiry ON qm_survey_token(expires_at) WHERE used_at IS NULL;

-- Dates follow the existing hotel's Asia/Ho_Chi_Minh zone, not the DB session zone.
-- Keep only the current effective labels; a human NONE correction removes a false positive.
CREATE MATERIALIZED VIEW mv_qm_aspect_daily AS
SELECT (r.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date AS day,
       a.aspect_code,
       COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment, a.sentiment) = 'POSITIVE') AS pos,
       COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment, a.sentiment) = 'NEGATIVE') AS neg,
       COUNT(*) FILTER (WHERE COALESCE(a.corrected_sentiment, a.sentiment) = 'NEUTRAL') AS neu
FROM qm_review r
JOIN qm_review_aspect a ON a.review_id = r.id
WHERE r.status = 'ANALYZED'
  AND COALESCE(a.corrected_sentiment, a.sentiment) <> 'NONE'
GROUP BY (r.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date, a.aspect_code
WITH DATA;
CREATE UNIQUE INDEX uq_mv_qm_aspect_daily ON mv_qm_aspect_daily(day, aspect_code);
CREATE INDEX idx_mv_qm_aspect_daily_aspect ON mv_qm_aspect_daily(aspect_code, day);
COMMENT ON MATERIALIZED VIEW mv_qm_aspect_daily IS
    'Hourly refresh belongs to the quality scheduler. Aspect Score = (sum(pos)-sum(neg))/NULLIF(sum(pos+neg+neu),0).';
