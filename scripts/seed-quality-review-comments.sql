-- Fictional local fixtures: ten AI review cases per active room type.
-- Run after Flyway migrations against hotelbooking_db with psql ON_ERROR_STOP.
-- Stable booking codes make reruns preserve reviews, corrections and tickets.
BEGIN;
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';
SELECT pg_advisory_xact_lock(hashtext('hanbay-quality-review-comments-v1'));

DO $$
BEGIN
    IF current_database() <> 'hotelbooking_db' THEN
        RAISE EXCEPTION 'AI review fixtures require the local hotelbooking_db database';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM room_types WHERE status='ACTIVE') THEN
        RAISE EXCEPTION 'No active room types available for AI review fixtures';
    END IF;
END $$;

-- Reserved test identity, without a password or staff roles.
INSERT INTO users(id,email,full_name,status)
VALUES ('dcce3711-5a24-5d84-abf3-439e2aba3911',
        'quality.review.seed@example.test','Khách kiểm thử AI','INACTIVE')
ON CONFLICT DO NOTHING;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM users
        WHERE id='dcce3711-5a24-5d84-abf3-439e2aba3911'
          AND email='quality.review.seed@example.test'
    ) THEN
        RAISE EXCEPTION 'Conflicting AI review demo identity; no fixtures were added';
    END IF;
END $$;

CREATE TEMP TABLE quality_review_cases ON COMMIT DROP AS
SELECT * FROM (VALUES
    (1,5,'Phòng rất sạch, ga giường và khăn tắm thơm tho, nhà tắm được dọn kỹ mỗi ngày.'),
    (2,5,'Nhân viên lễ tân rất nhiệt tình, hỗ trợ nhận phòng nhanh và hướng dẫn tận tình.'),
    (3,5,'Giường ngủ rất êm, điều hòa mát, phòng yên tĩnh nên tôi ngủ ngon suốt kỳ nghỉ.'),
    (4,5,'Phòng rất bẩn, dưới gầm giường đầy bụi, ga giường có vết ố và nhà tắm có mùi hôi.'),
    (5,4,'Nhân viên lễ tân có thái độ khó chịu, trả lời cộc lốc và không hỗ trợ khi tôi cần giúp đỡ.'),
    (6,2,'Máy lạnh bị hỏng, nước nóng không hoạt động, tôi báo nhiều lần nhưng chưa được sửa.'),
    (7,3,'Phòng cách âm quá kém, tiếng xe và tiếng phòng bên cạnh rất ồn khiến tôi không ngủ được.'),
    (8,4,'Phòng sạch và thoáng, nhưng bữa sáng ít món, thức ăn nguội và không ngon.'),
    (9,3,'Vị trí khách sạn thuận tiện, gần biển và dễ đi lại, nhưng giá phòng quá đắt so với chất lượng.'),
    (10,4,'Tôi lưu trú hai đêm. Phòng có bàn làm việc, tủ quần áo và cửa sổ; bữa sáng phục vụ tại tầng một.')
) AS samples(case_no,rating,comment);

CREATE TEMP TABLE quality_review_plan ON COMMIT DROP AS
SELECT t.id AS room_type_id,t.code,t.name,c.*,
       'AI-RV-' || replace(t.id::text,'-','') || '-' || lpad(c.case_no::text,2,'0') AS booking_code,
       room.id AS room_id,
       date_trunc('day',CURRENT_TIMESTAMP) - interval '1 day'
           - (c.case_no-1) * interval '3 days' + interval '18 hours' AS reviewed_at
FROM room_types t CROSS JOIN quality_review_cases c
LEFT JOIN LATERAL (
    SELECT r.id FROM rooms r WHERE r.room_type_id=t.id ORDER BY r.room_number LIMIT 1
) room ON true
WHERE t.status='ACTIVE';

INSERT INTO bookings(booking_code,booked_by,room_type_id,assigned_room_id,
    check_in_date,check_out_date,adult_count,child_count,status,total_amount,paid_amount,
    checked_in_at,checked_out_at,created_at,updated_at)
SELECT p.booking_code,'dcce3711-5a24-5d84-abf3-439e2aba3911',p.room_type_id,p.room_id,
       p.reviewed_at::date-1,p.reviewed_at::date,1,0,'CHECKED_OUT',0,0,
       p.reviewed_at-interval '28 hours',p.reviewed_at-interval '6 hours',
       p.reviewed_at-interval '3 days',p.reviewed_at-interval '6 hours'
FROM quality_review_plan p
ON CONFLICT (booking_code) DO NOTHING;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM quality_review_plan p JOIN bookings b USING(booking_code)
        WHERE b.booked_by IS DISTINCT FROM 'dcce3711-5a24-5d84-abf3-439e2aba3911'::uuid
           OR b.room_type_id<>p.room_type_id
    ) THEN
        RAISE EXCEPTION 'Conflicting AI review demo booking; no fixtures were added';
    END IF;
END $$;

-- Insert source reviews only: the PMS bridge and the real model produce Quality data.
INSERT INTO room_type_reviews(id,booking_id,room_type_id,reviewer_id,reviewer_name,
    rating,comment,created_at,updated_at)
SELECT gen_random_uuid(),b.id,p.room_type_id,'dcce3711-5a24-5d84-abf3-439e2aba3911',
       'Khách kiểm thử AI ' || lpad(p.case_no::text,2,'0'),p.rating,p.comment,
       p.reviewed_at,p.reviewed_at
FROM quality_review_plan p JOIN bookings b USING(booking_code)
ON CONFLICT (booking_id) DO NOTHING;

SELECT p.code,p.name,count(r.id) AS demo_reviews
FROM quality_review_plan p JOIN bookings b USING(booking_code)
JOIN room_type_reviews r ON r.booking_id=b.id
GROUP BY p.code,p.name ORDER BY p.code;
COMMIT;
