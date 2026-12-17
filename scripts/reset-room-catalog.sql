-- Explicit local demo reset requested by the owner. Never run automatically on startup.
-- Run Flyway through 202611241000 and take a database backup before executing this file.
-- Accounts, authentication, Flyway history, holidays and AI knowledge are preserved.
-- Quality settings/memberships are preserved. Existing quality reviews, tickets
-- or surveys block this reset; this script never deletes quality business data.
BEGIN;
SET LOCAL lock_timeout = '10s';
SET LOCAL statement_timeout = '60s';

DO $$
BEGIN
    IF current_database() <> 'hotelbooking_db' THEN
        RAISE EXCEPTION 'Room demo reset requires hotelbooking_db; got %', current_database();
    END IF;
    IF NOT EXISTS (SELECT 1 FROM flyway_schema_history WHERE version = '202611071800' AND success) THEN
        RAISE EXCEPTION 'Apply Flyway migration 202611071800 before resetting the room catalog';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM flyway_schema_history WHERE version = '202611092100' AND success) THEN
        RAISE EXCEPTION 'Apply Flyway migrations through 202611092100 before resetting the room catalog';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM flyway_schema_history WHERE version = '202611111000' AND success) THEN
        RAISE EXCEPTION 'Apply Flyway migrations through 202611111000 before resetting the room catalog';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM flyway_schema_history WHERE version = '202611241000' AND success) THEN
        RAISE EXCEPTION 'Apply Flyway migrations through 202611241000 before resetting the room catalog';
    END IF;
END $$;

-- List every dependent table explicitly. An unexpected FK stops the transaction;
-- do not use CASCADE to silently delete additional datasets.
DO $$
DECLARE
    quality_tables TEXT := '';
BEGIN
    IF to_regclass('public.qm_review') IS NOT NULL THEN
        -- Lock before checking emptiness so a concurrent quality write cannot
        -- arrive between the guard and TRUNCATE. Include even unlinked tickets.
        LOCK TABLE qm_review, qm_review_aspect, qm_ticket, qm_ticket_event, qm_survey_token
            IN ACCESS EXCLUSIVE MODE;
        IF EXISTS (SELECT 1 FROM qm_review)
            OR EXISTS (SELECT 1 FROM qm_review_aspect)
            OR EXISTS (SELECT 1 FROM qm_ticket)
            OR EXISTS (SELECT 1 FROM qm_ticket_event)
            OR EXISTS (SELECT 1 FROM qm_survey_token) THEN
            RAISE EXCEPTION 'Room demo reset blocked: quality reviews, tickets or surveys exist; preserve quality data before replacing the catalog';
        END IF;
        quality_tables := 'qm_survey_token, qm_ticket_event, qm_ticket, qm_review_aspect, qm_review, ';
        IF to_regclass('public.qm_ticket_review') IS NOT NULL THEN
            LOCK TABLE qm_ticket_review IN ACCESS EXCLUSIVE MODE;
            IF EXISTS (SELECT 1 FROM qm_ticket_review) THEN
                RAISE EXCEPTION 'Room demo reset blocked: quality reviews, tickets or surveys exist; preserve quality data before replacing the catalog';
            END IF;
            quality_tables := 'qm_ticket_review, ' || quality_tables;
        END IF;
        IF to_regclass('public.qm_survey_invitation') IS NOT NULL THEN
            -- Checkout writes the queue while holding a booking lock.
            LOCK TABLE bookings, qm_survey_invitation IN ACCESS EXCLUSIVE MODE;
            IF EXISTS (SELECT 1 FROM qm_survey_invitation) THEN
                RAISE EXCEPTION 'Room demo reset blocked: quality reviews, tickets or surveys exist; preserve quality data before replacing the catalog';
            END IF;
            quality_tables := 'qm_survey_invitation, ' || quality_tables;
        END IF;
        IF to_regclass('public.qm_notification_outbox') IS NOT NULL THEN
            quality_tables := 'qm_notification_outbox, ' || quality_tables;
        END IF;
    END IF;
    EXECUTE 'TRUNCATE TABLE ' || quality_tables || '
    room_assignment_refresh_queue, room_assignment_history, room_assignment_plans, room_allocations,
    hotel_floor_plan_elements, hotel_floor_plans,
    room_type_reviews,
    payment_allocations, payment_refunds, payment_webhook_events, payment_transactions, payments,
    booking_night_price_rules, booking_nights, booking_add_ons, booking_guests,
    booking_status_histories, booking_change_requests, booking_policy_fees, bookings, booking_orders,
    maintenance_cost_history, maintenance_costs, maintenance_requests,
    price_rules, rooms, room_type_images, room_type_beds, room_type_amenities,
    room_types, room_categories, amenities, add_on_services';
    IF to_regclass('public.mv_qm_aspect_daily') IS NOT NULL THEN
        REFRESH MATERIALIZED VIEW mv_qm_aspect_daily;
    END IF;
END $$;

SELECT seed_hanbay_room_demo_catalog();
COMMIT;
