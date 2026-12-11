INSERT INTO qm_department(id, code, name_vi) VALUES
    ('90000000-0000-4000-8000-000000000001', 'HOUSEKEEPING', 'Buồng phòng'),
    ('90000000-0000-4000-8000-000000000002', 'ENGINEERING', 'Kỹ thuật'),
    ('90000000-0000-4000-8000-000000000003', 'FOOD_BEVERAGE', 'Ăn uống'),
    ('90000000-0000-4000-8000-000000000004', 'FRONT_DESK', 'Lễ tân / Dịch vụ'),
    ('90000000-0000-4000-8000-000000000005', 'REVENUE', 'Kinh doanh / Doanh thu'),
    ('90000000-0000-4000-8000-000000000006', 'MANAGEMENT', 'Ban giám đốc');

WITH model_aspects(model_index, code) AS (VALUES
    (0, 'FACILITIES#CLEANLINESS'),
    (1, 'FACILITIES#COMFORT'),
    (2, 'FACILITIES#DESIGN&FEATURES'),
    (3, 'FACILITIES#GENERAL'),
    (4, 'FACILITIES#MISCELLANEOUS'),
    (5, 'FACILITIES#PRICES'),
    (6, 'FACILITIES#QUALITY'),
    (7, 'FOOD&DRINKS#MISCELLANEOUS'),
    (8, 'FOOD&DRINKS#PRICES'),
    (9, 'FOOD&DRINKS#QUALITY'),
    (10, 'FOOD&DRINKS#STYLE&OPTIONS'),
    (11, 'HOTEL#CLEANLINESS'),
    (12, 'HOTEL#COMFORT'),
    (13, 'HOTEL#DESIGN&FEATURES'),
    (14, 'HOTEL#GENERAL'),
    (15, 'HOTEL#MISCELLANEOUS'),
    (16, 'HOTEL#PRICES'),
    (17, 'HOTEL#QUALITY'),
    (18, 'LOCATION#GENERAL'),
    (19, 'ROOMS#CLEANLINESS'),
    (20, 'ROOMS#COMFORT'),
    (21, 'ROOMS#DESIGN&FEATURES'),
    (22, 'ROOMS#GENERAL'),
    (23, 'ROOMS#MISCELLANEOUS'),
    (24, 'ROOMS#PRICES'),
    (25, 'ROOMS#QUALITY'),
    (26, 'ROOM_AMENITIES#CLEANLINESS'),
    (27, 'ROOM_AMENITIES#COMFORT'),
    (28, 'ROOM_AMENITIES#DESIGN&FEATURES'),
    (29, 'ROOM_AMENITIES#GENERAL'),
    (30, 'ROOM_AMENITIES#MISCELLANEOUS'),
    (31, 'ROOM_AMENITIES#PRICES'),
    (32, 'ROOM_AMENITIES#QUALITY'),
    (33, 'SERVICE#GENERAL')
), catalog AS (
    SELECT model_index, code, split_part(code, '#', 1) AS entity, split_part(code, '#', 2) AS attribute
    FROM model_aspects
), mapped AS (
    SELECT *, CASE
        -- Resolve overlapping Appendix B patterns explicitly: prices belong to Revenue,
        -- all cleanliness to Housekeeping, remaining food/drink aspects to F&B.
        WHEN attribute = 'PRICES' THEN 'REVENUE'
        WHEN attribute = 'CLEANLINESS' THEN 'HOUSEKEEPING'
        WHEN entity = 'FOOD&DRINKS' THEN 'FOOD_BEVERAGE'
        WHEN code = 'SERVICE#GENERAL' THEN 'FRONT_DESK'
        WHEN code IN ('ROOMS#QUALITY', 'ROOMS#COMFORT',
            'ROOM_AMENITIES#QUALITY', 'ROOM_AMENITIES#COMFORT', 'ROOM_AMENITIES#GENERAL',
            'FACILITIES#QUALITY', 'FACILITIES#COMFORT') THEN 'ENGINEERING'
        ELSE 'MANAGEMENT'
    END AS department_code
    FROM catalog
)
INSERT INTO qm_aspect_catalog(code, model_index, entity, attribute, label_vi, department_id, is_critical)
SELECT m.code, m.model_index, m.entity, m.attribute,
       CASE m.attribute
           WHEN 'CLEANLINESS' THEN 'Vệ sinh'
           WHEN 'COMFORT' THEN 'Thoải mái'
           WHEN 'DESIGN&FEATURES' THEN 'Thiết kế'
           WHEN 'GENERAL' THEN 'Chung'
           WHEN 'MISCELLANEOUS' THEN 'Khác'
           WHEN 'PRICES' THEN 'Giá'
           WHEN 'QUALITY' THEN 'Chất lượng'
           WHEN 'STYLE&OPTIONS' THEN 'Đa dạng món'
       END || ' – ' || CASE m.entity
           WHEN 'HOTEL' THEN 'Khách sạn'
           WHEN 'ROOMS' THEN 'Phòng'
           WHEN 'ROOM_AMENITIES' THEN 'Tiện nghi phòng'
           WHEN 'FACILITIES' THEN 'Cơ sở vật chất'
           WHEN 'SERVICE' THEN 'Dịch vụ'
           WHEN 'LOCATION' THEN 'Vị trí'
           WHEN 'FOOD&DRINKS' THEN 'Ăn uống'
       END,
       d.id,
       m.code IN ('ROOMS#CLEANLINESS', 'ROOM_AMENITIES#CLEANLINESS',
           'ROOM_AMENITIES#QUALITY', 'FOOD&DRINKS#QUALITY', 'SERVICE#GENERAL')
FROM mapped m JOIN qm_department d ON d.code = m.department_code;

-- Only rules with thresholds explicitly given by PLAN are enabled.
-- Frequency/score-drop stay disabled until a manager chooses N/D/X in Phase 3.
INSERT INTO qm_alert_rule(id, code, name, type, params, severity, enabled) VALUES
    ('91000000-0000-4000-8000-000000000001', 'LOW_RATING', 'Đánh giá từ ba sao trở xuống',
     'LOW_RATING', '{"max_rating":3}', 'MEDIUM', TRUE),
    ('91000000-0000-4000-8000-000000000002', 'CRITICAL_NEGATIVE', 'Phàn nàn khía cạnh quan trọng',
     'CRITICAL_NEGATIVE', '{"sla_hours":24}', 'HIGH', TRUE),
    ('91000000-0000-4000-8000-000000000003', 'MULTI_NEGATIVE', 'Nhiều khía cạnh tiêu cực',
     'MULTI_NEGATIVE', '{"min_count":2}', 'MEDIUM', TRUE),
    ('91000000-0000-4000-8000-000000000004', 'FREQUENCY', 'Phàn nàn lặp lại theo khía cạnh',
     'FREQUENCY', '{}', 'MEDIUM', FALSE),
    ('91000000-0000-4000-8000-000000000005', 'SCORE_DROP', 'Điểm chất lượng giảm',
     'SCORE_DROP', '{}', 'HIGH', FALSE);
