# Phase 2 — Schema và CHECKPOINT 2

Ngày: 29/11/2026 (Asia/Ho_Chi_Minh). Chỉ triển khai database và seed; chưa có API,
worker hoặc UI quality. Migration chỉ được chạy trên PostgreSQL Testcontainers,
chưa chạy trên database ứng dụng/staging/production.

## Migration

| File trong `hotel-booking/src/main/resources/db/migration/` | Nội dung |
| --- | --- |
| `V202611292200__create_quality_module.sql` | 9 bảng, FK/check/index, sequence mã ticket, materialized view |
| `V202611292201__seed_quality_catalog_and_rules.sql` | 6 bộ phận, 34 aspect theo thứ tự model, 5 luật |

Dùng UUID, TIMESTAMPTZ, audit `created_at`/`updated_at`. Không sửa migration cũ,
không thêm staff role, không cập nhật dữ liệu booking/room/user/review PMS.

## Bảng và khóa

| Bảng | Cột chính và quan hệ | Ràng buộc |
| --- | --- | --- |
| `qm_department` | UUID id, code, name_vi, active, audit | Code duy nhất |
| `qm_membership` | user_id → users, role QM, department_id, active, created_by, audit | Một quyền QM/người; scope global có department NULL; head/staff bắt buộc bộ phận |
| `qm_aspect_catalog` | code PK, model_index, entity, attribute, label_vi, department_id, critical/active, audit | Index 0–33 duy nhất; code = entity#attribute |
| `qm_review` | UUID id, source/external_id, booking_id, room_id/room_no, stay_date, rating, lang, raw/clean text, status, retry/lease, audit | Unique source/external_id; sao 1–5; FK booking/phòng nullable |
| `qm_review_aspect` | UUID id, review_id, aspect_code, sentiment/confidence/model_version, correction/by/at, audit | Unique review/aspect; confidence [0,1]; correction đủ bộ ba |
| `qm_alert_rule` | UUID id, code/name/type, params JSONB, severity/enabled, audit | Params phải là object; code duy nhất |
| `qm_ticket` | UUID id, code/title, review/aspect/department/assignee/rule, kỳ/dedup, severity/status/SLA, xử lý/reply/version/audit | Dedup cả NULL; assignee cùng bộ phận; resolved/closed phải có lý do và khắc phục |
| `qm_ticket_event` | UUID id, ticket_id, actor_id, type, payload JSONB, created_at | Payload object; actor NULL cho hệ thống; index timeline |
| `qm_survey_token` | token_hash PK, booking_id, review_id, expires_at/used_at, audit | Chỉ lưu hash; unique booking/review; thời điểm dùng trong hạn |

```mermaid
erDiagram
    users ||--o| qm_membership : "quyền QM"
    qm_department ||--o{ qm_membership : "scope"
    qm_department ||--o{ qm_aspect_catalog : "phụ trách"
    bookings o|--o{ qm_review : "lưu trú"
    rooms o|--o{ qm_review : "phòng"
    qm_review ||--o{ qm_review_aspect : "kết quả"
    qm_aspect_catalog ||--o{ qm_review_aspect : "khía cạnh"
    qm_review o|--o{ qm_ticket : "sự cố"
    qm_department ||--o{ qm_ticket : "xử lý"
    qm_membership o|--o{ qm_ticket : "được giao"
    qm_alert_rule o|--o{ qm_ticket : "luật gốc"
    qm_ticket ||--o{ qm_ticket_event : "timeline"
    bookings ||--o| qm_survey_token : "khảo sát"
    qm_review o|--o| qm_survey_token : "kết quả khảo sát"
```

## Điều chỉnh so với PLAN

### Review và worker

- Thêm `qm_department`/`qm_membership` vì PMS chưa có bộ phận và chỉ cho một staff
  role/tài khoản. Không tự cấp QM_ADMIN hoặc nâng quyền ADMIN PMS.
- Thêm nguồn `PMS_REVIEW` để có thể đồng bộ review nội bộ sau này, không giả làm
  OTA. Phase này chưa triển khai adapter hoặc backfill.
- `external_id=NULL` cho phép nhiều review thủ công, giá trị có mặt không được
  trống. `room_id` liên kết UUID ổn định; `room_no` giữ snapshot nếu số phòng đổi.
  Service vẫn phải kiểm tra booking và phòng thực tế khớp nhau.
- `text_clean` tối đa 16.000 ký tự theo ABSA. Có sao thì cho phép text rỗng để
  LOW_RATING vẫn hoạt động; worker có thể bỏ qua model cho review chỉ có sao.
- Trạng thái PENDING/ANALYZED/FAILED/SKIPPED theo PLAN. Thêm `next_attempt_at`,
  `claim_token`, `claimed_until`, `version` để claim transaction ngắn, nhả lock
  trước HTTP, retry/backoff và phục hồi worker chết. Token/lease phải cùng có hoặc
  cùng NULL; chỉ claim trạng thái PENDING/FAILED có thời điểm thử tiếp.
- `retry_count` từ 0 đến 5, tính retry ngoài lần đầu. Lần retry cuối vẫn có thể
  thành công; lỗi cuối chuyển FAILED và đặt `next_attempt_at=NULL`. Worker phải
  ghi có điều kiện claim token/version để lease hết hạn không ghi đè kết quả mới.
- ANALYZED bắt buộc `analyzed_at`. `last_error_code` chỉ là mã chữ hoa/số/underscore,
  không chứa exception hoặc input. Không có scheduler/HTTP call nào được bật bằng DDL.

### Correction và materialized view

Model sentiment lưu POSITIVE/NEGATIVE/NEUTRAL; NONE không được API ABSA trả như
một aspect. Correction cho phép thêm NONE để gỡ false positive. Bộ ba nhãn/người/
thời điểm phải cùng có hoặc cùng trống. FK người sửa giữ tính toàn vẹn audit.

Mỗi review/aspect chỉ có một kết quả hiện tại. Phase 3 reanalyze phải giữ correction,
không delete/reinsert làm mất feedback. Schema lưu correction gần nhất theo PLAN,
chưa lưu lịch sử mọi lần sửa; nếu cần lịch sử đầy đủ, thêm migration riêng trước
khi bật hành vi đó.

`mv_qm_aspect_daily(day,aspect_code,pos,neg,neu)`:

- Ngày từ `qm_review.created_at` theo Asia/Ho_Chi_Minh, độc lập timezone session DB.
  `stay_date` là ngày lưu trú, không phải trục ngày review. Nếu đổi timezone khách
  sạn, định nghĩa view cũng cần migration.
- Chỉ đếm ANALYZED, dùng effective label `COALESCE(corrected_sentiment,sentiment)`,
  bỏ effective NONE. Inactive catalog không tự xóa thống kê lịch sử.
- View populate ngay khi tạo kể cả rỗng; unique `(day,aspect_code)` cho phép
  `REFRESH MATERIALIZED VIEW CONCURRENTLY mv_qm_aspect_daily`.
- Score dùng tổng số đếm, ép numeric trước chia:
  `(SUM(pos)-SUM(neg))::numeric/NULLIF(SUM(pos+neg+neu),0)`. Không có mẫu trả NULL.
- Lịch refresh giờ, số liệu mới trước refresh và filter bộ phận thuộc Phase 3.

### Ticket và dedup

- Mã ticket mặc định `QM-<sequence>`, unique; thêm title, version và liên kết rule.
  Severity LOW/MEDIUM/HIGH/CRITICAL. SLA không trước created_at.
- RESOLVED/CLOSED phải có resolved_at, root_cause và action_taken không trống;
  reopen phải xóa resolved_at cùng transaction. Quyền và chuyển trạng thái đúng
  nghiệp vụ vẫn do service kiểm tra.
- Unique `(review_id,aspect_code) NULLS NOT DISTINCT` cho review_id có giá trị.
  Do đó chỉ có một ticket cấp review khi aspect NULL; LOW_RATING/MULTI_NEGATIVE
  cùng kích hoạt phải gộp lý do trong event. Đã đóng vẫn giữ dedup. PostgreSQL 17
  hiện tại hỗ trợ cú pháp này (yêu cầu PostgreSQL 15+).
- Rule định kỳ dùng review NULL, có rule/aspect và kỳ đầy đủ `[period_start,period_end)`.
  Unique rule/aspect/bộ phận/kỳ chống chạy lặp; thêm dedup_key unique cho idempotency.
  Ticket thủ công vẫn có thể không gắn review/aspect/kỳ.
- FK ghép `(assignee_id,department_id)` bảo đảm assignee có membership cùng bộ phận.
  Membership scope global có department NULL không dùng làm assignee trực tiếp;
  quản lý vẫn thao tác qua quyền service. Chuyển bộ phận nhân sự đang được giao
  ticket cần giải quyết assignment trước. Active/PMS role/scope API chưa được DDL
  thay thế; Phase 3 phải kiểm tra lại.
- Event types: CREATED, ASSIGNED, STATUS_CHANGED, COMMENT, UPDATED, RULE_TRIGGERED,
  GUEST_REPLY; payload chỉ dùng nội dung đã được che PII.

### Survey, privacy và retention

`token_hash` thay token plaintext trong PLAN. Token public phải ngẫu nhiên đủ mạnh,
băm SHA-256 trước lookup. Một invitation/booking; dùng lần đầu phải cập nhật có
điều kiện `used_at IS NULL AND expires_at > now()` trong transaction tạo review.
`used_at` và review_id phải cùng có; dùng trước expiry và không trước created_at.
DB không tự gửi khảo sát hoặc thay đổi quyền review PMS hiện tại.

Booking/phòng bị xóa cứng sẽ SET NULL liên kết review, vẫn giữ room_no. Survey còn
tham chiếu booking chặn xóa cứng; ticket/correction có FK bảo toàn dữ liệu đang
tham chiếu. Department/aspect/membership nên ngừng bằng active, không xóa cứng
khi đang được dùng. Xóa review xóa aspect, nhưng ticket/survey liên quan phải
được xử lý theo chính sách lưu giữ trước.

`text_raw` tồn tại nullable theo PLAN; ingestion mặc định phải để NULL. Chưa bật
raw retention hay API trả raw. DB không nhận diện tên/email/phone: Phase 3/4 phải
mask trước khi lưu text_clean, ticket/event/reply và gửi model. Kiểm tra schema
không chứng minh điều kiện PII của toàn ứng dụng đã hoàn tất.

## Seed và điểm nghiệp vụ để duyệt

6 mã ổn định: HOUSEKEEPING, ENGINEERING, FOOD_BEVERAGE, FRONT_DESK, REVENUE,
MANAGEMENT. Tên hiển thị và 34 label tiếng Việt theo “Thuộc tính – Đối tượng”.
Model index được test đối chiếu trực tiếp `absa-service/app/catalog.py`.

Ưu tiên mapping khi Phụ lục B chồng lấn/chưa phủ hết:

1. Mọi PRICES → REVENUE, gồm FOOD&DRINKS/HOTEL.
2. Mọi CLEANLINESS → HOUSEKEEPING, gồm HOTEL.
3. FOOD&DRINKS còn lại → FOOD_BEVERAGE, gồm MISCELLANEOUS.
4. SERVICE#GENERAL → FRONT_DESK.
5. Các code kỹ thuật liệt kê trong PLAN → ENGINEERING.
6. Còn lại → MANAGEMENT; FACILITIES#GENERAL chưa được Phụ lục B chỉ rõ cũng vào
   nhóm này. Đây là mapping cấu hình, có thể đổi qua API settings sau này.

Critical đúng năm code: ROOMS#CLEANLINESS, ROOM_AMENITIES#CLEANLINESS,
ROOM_AMENITIES#QUALITY, FOOD&DRINKS#QUALITY, SERVICE#GENERAL.

| Rule seed | Params | Severity seed | Enabled |
| --- | --- | --- | --- |
| LOW_RATING | max_rating=3 | MEDIUM | Có |
| CRITICAL_NEGATIVE | sla_hours=24 | HIGH | Có |
| MULTI_NEGATIVE | min_count=2 | MEDIUM | Có |
| FREQUENCY | Trống, chờ N/D | MEDIUM | Không |
| SCORE_DROP | Trống, chờ X/kỳ | HIGH | Không |

Severity ngoài HIGH của critical là giá trị khởi tạo để duyệt, không phải nghiệp
vụ đã xác minh riêng. Không tự chọn N/D/X. Chưa có engine nên seed không tạo ticket
hoặc gửi email. Không seed review/khách/membership.

## Bootstrap quyền

Không tự cấp quyền theo mọi MANAGER hoặc ADMIN PMS. Người vận hành chọn tài khoản
MANAGER active để bootstrap QM_ADMIN sau duyệt schema, trước bật API. Ví dụ psql
có kiểm tra điều kiện (chưa thực thi):

```sql
INSERT INTO qm_membership(user_id, role)
SELECT u.id, 'QM_ADMIN'
FROM users u
JOIN user_roles ur ON ur.user_id = u.id
JOIN roles r ON r.id = ur.role_id
WHERE u.id = :'qm_admin_user_id'::uuid
  AND u.status = 'ACTIVE' AND r.code = 'MANAGER'
ON CONFLICT (user_id) DO NOTHING;
```

Membership không tự cấp quyền vào API PMS cũ; DB chưa áp RLS. Service Phase 3 phải
kiểm tra nhân sự active, loại ADMIN PMS khỏi nghiệp vụ và áp scope trên mọi query.
Không sửa JWT, role enum hay uniqueness staff role hiện tại.

## Kiểm chứng và checkpoint

Kiểm tra tập trung: **16/16 pass**, gồm 12 test quality mới, một assignment và ba
Flyway compatibility. Có fresh DB, upgrade từ 202611241000, đối chiếu dữ liệu PMS
và checksum cũ, rerun idempotent, FK/check/unique, worker SKIP LOCKED và lease,
survey single-use/expiry, effective labels, timezone, empty score/concurrent refresh.

Test assignment cũ thêm target `202611241000` để tiếp tục kiểm tra chính migration
assignment thay vì đếm thêm các migration mới. Không sửa assertion để che lỗi.

Pipeline đầy đủ phát hiện script reset demo cũ lỗi FK mới vào bookings/rooms.
Đã cập nhật đúng điểm tích hợp `scripts/reset-room-catalog.sql`: schema cũ vẫn
chạy; schema quality mới chỉ reset nếu các bảng nghiệp vụ quality trống. Script
khóa bảng trước kiểm tra, dừng nếu có dữ liệu, không dùng CASCADE, giữ nguyên bộ
phận/catalog/rule/membership. Có test hồi quy riêng cho schema cũ, dữ liệu quality
rỗng, review, ticket không gắn review và survey. Chưa chạy script reset trên
database ứng dụng; chỉ kiểm tra trong Testcontainers.

Bộ migration/reset regression sau sửa đã qua **29/29 test**, không skip.
`./mvnw --batch-mode clean verify` toàn backend sau sửa: **BUILD SUCCESS**,
1.166 test (1.163 pass, 3 browser opt-in skip), 0 failure/error, đóng gói và Spotless
PASS. Docker/PostgreSQL integration được thực thi; các browser test chưa bật
`booking.policy.e2e`, `assignment.e2e`, `review.e2e` vẫn chưa chạy. ABSA model thật
offline cũng qua 41/41 test sau cập nhật nhãn đã duyệt.

Suite lớn có thông báo Surefire buộc fork JVM thoát do shutdown quá 30 giây khi
đóng Spring/Hikari; JUnit đã hoàn tất và Maven exit 0. Không coi browser/live UI,
staging, phân quyền quality hoặc worker HTTP là đã kiểm thử ở Phase 2. Chi tiết
môi trường và log tại [PROGRESS.md](PROGRESS.md).

CHECKPOINT 2 cần duyệt schema, mapping ưu tiên/fallback, quyền QM riêng/bootstrap,
token hash và lease/dedup. Chỉ sau duyệt mới bắt đầu Phase 3.
