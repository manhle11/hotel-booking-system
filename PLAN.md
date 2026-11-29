PLAN.md: Module Quản lý Chất lượng & Giám sát Review (ABSA)
0. Bối cảnh cho agent
Hệ thống hiện tại: PMS tự xây dựng. Backend là Spring Boot, database là PostgreSQL.
Mục tiêu: thêm module phân tích comment khách hàng theo từng khía cạnh (aspect). Module tự động tạo cảnh báo và ticket cho đúng bộ phận, đồng thời có dashboard theo dõi chất lượng.
Model: visolex/visobert-absa-hotel (Apache-2.0, 97,6M tham số, chạy được trên CPU).
Đầu ra cho mỗi review: 34 aspect, mỗi aspect thuộc một trong các lớp {POSITIVE, NEGATIVE, NEUTRAL, NONE}.
Logits có shape [34, 4]. Index cuối là lớp "none".
Ràng buộc bắt buộc:
Model dùng trust_remote_code. Agent phải đọc file .py trong repo model, ghim revision theo commit hash, và không tự cập nhật lên phiên bản mới hơn.
Thứ tự nhãn cảm xúc trong model card không thống nhất. Agent phải viết script hiệu chỉnh (xem Phase 1) và dừng lại để người xác nhận trước khi hard-code.
Recall của model thấp (khoảng 0,42). Vì vậy luật cảnh báo phải kết hợp thêm điểm sao, không chỉ dựa vào model.
Mọi tên khách, số điện thoại và email phải được che (mask) trước khi lưu vào text_clean hoặc hiển thị trên UI.
Toàn bộ giao diện dùng tiếng Việt.
1. Quy tắc làm việc cho agent
Làm tuần tự từng phase. Khi gặp mục ⛔ CHECKPOINT, dừng lại, báo cáo kết quả và chờ người duyệt.
Không sửa module cũ của PMS, trừ các điểm tích hợp được liệt kê ở đây (menu, phân quyền, liên kết booking_id/room_no).
Đi theo convention có sẵn trong repo: cấu trúc package, cách xác thực, công cụ migration, style code.
Mỗi phase phải có test kèm theo và phải pass trước khi chuyển phase.
Không commit secret. Mọi cấu hình đi qua biến môi trường.
Ghi nhật ký tiến độ vào docs/quality-module/PROGRESS.md sau mỗi phase.
2. Kiến trúc đích
┌─────────────┐  REST   ┌──────────────────────┐  REST  ┌─────────────────┐
│  Frontend   │ ──────► │ Spring Boot (PMS)     │ ─────► │ absa-service    │
│  (React)    │         │  module: quality      │        │ FastAPI + model │
└─────────────┘         │  - ingestion          │        └─────────────────┘
                        │  - worker (scheduled) │
                        │  - rules / tickets    │──► Email / Zalo OA
                        └──────────┬───────────┘
                                   ▼
                              PostgreSQL

Luồng xử lý:

Review mới được lưu với trạng thái PENDING.
Một worker chạy mỗi 30 giây, lấy một batch bằng FOR UPDATE SKIP LOCKED.
Worker gọi absa-service và lưu kết quả vào review_aspects, chuyển review sang ANALYZED.
Hệ thống đánh giá các luật cảnh báo, tạo ticket và gửi thông báo.

Nếu absa-service bị lỗi, review chuyển sang FAILED và được retry với backoff. Hệ thống PMS chính không bị ảnh hưởng.

Cấu trúc repo đích:

absa-service/                 # mới
  app/main.py, app/model.py, app/preprocess.py, app/schemas.py
  scripts/calibrate_labels.py, scripts/seed_from_vlsp.py
  tests/, Dockerfile, requirements.txt
<pms-backend>/.../quality/    # package mới trong backend hiện có
  domain/, repository/, service/, web/, client/, worker/, rules/, notify/
  resources/db/migration/V*__quality_*.sql
<pms-frontend>/src/features/quality/   # feature mới trong frontend hiện có
docker-compose.quality.yml
docs/quality-module/
3. Các phase
Phase 0: Khảo sát codebase
Đọc repo và báo cáo các điểm sau:
Phiên bản Java và Spring Boot.
Cấu trúc package.
Cơ chế xác thực (JWT hay session) và cách phân quyền.
Công cụ migration (Flyway hay Liquibase).
Stack frontend, thư viện UI, router và state management.
Bảng bookings, rooms, departments và users (nếu có).
Đề xuất các điểm tích hợp: menu, role, khoá ngoại.
⛔ CHECKPOINT 0: gửi báo cáo khảo sát và danh sách các giả định.
Phase 1: absa-service (Python)
Dùng FastAPI và transformers. Load model một lần khi khởi động, ghim MODEL_REVISION bằng biến môi trường.
Các endpoint:
GET /health trả về trạng thái model và model_version.
POST /v1/analyze nhận tối đa 32 text mỗi request.
json
// request
{ "texts": ["Phòng sạch nhưng ăn sáng ít món"] }
// response
{ "model_version": "visobert-absa-hotel@<hash>",
  "results": [ { "aspects": [
    { "aspect": "ROOMS#CLEANLINESS", "sentiment": "POSITIVE", "confidence": 0.93 },
    { "aspect": "FOOD&DRINKS#STYLE&OPTIONS", "sentiment": "NEGATIVE", "confidence": 0.81 } ] } ] }
Tiền xử lý: html.unescape, chuẩn hoá Unicode NFC, gom khoảng trắng thừa, cắt văn bản theo 256 token. Văn bản dài hơn thì tách theo câu, phân tích từng phần rồi gộp kết quả; nếu một aspect có nhiều kết quả, giữ kết quả có confidence cao nhất.
Ngưỡng confidence đặt qua biến môi trường ABSA_THRESHOLD, mặc định 0,5.
Viết scripts/calibrate_labels.py:
Chạy khoảng 20 câu có cảm xúc rõ ràng, ví dụ "phòng rất bẩn", "nhân viên rất nhiệt tình", "giá quá đắt".
Chạy trên tập test của VLSP2018 và tính F1 cho từng cách sắp xếp thứ tự nhãn.
Xuất báo cáo để chọn thứ tự đúng.
Đóng gói bằng Dockerfile. Tải model khi build image để container không phụ thuộc mạng lúc chạy.
Test: test chức năng endpoint (pytest) và đo độ trễ khi chạy trên CPU.
⛔ CHECKPOINT 1: gửi báo cáo hiệu chỉnh nhãn và độ trễ p95. Người duyệt xác nhận thứ tự nhãn.
Phase 2: Database (migration)
Bảng	Cột chính
qm_review	id, source (OTA_BOOKING/AGODA/GOOGLE/SURVEY/FACEBOOK/MANUAL/CSV), external_id, booking_id?, room_no?, stay_date?, rating?, lang, text_raw, text_clean, status (PENDING/ANALYZED/FAILED/SKIPPED), retry_count, analyzed_at, created_at. Ràng buộc UNIQUE(source, external_id)
qm_aspect_catalog	code (PK), entity, attribute, label_vi, department_id, is_critical, active
qm_review_aspect	id, review_id, aspect_code, sentiment, confidence, model_version, corrected_sentiment?, corrected_by?, corrected_at?
qm_alert_rule	id, name, type (CRITICAL_NEGATIVE / MULTI_NEGATIVE / FREQUENCY / SCORE_DROP / LOW_RATING), params (jsonb), severity, enabled
qm_ticket	id, code, review_id?, aspect_code?, department_id, assignee_id?, severity, status (OPEN/IN_PROGRESS/RESOLVED/CLOSED), sla_due_at, root_cause, action_taken, guest_reply, created_at, resolved_at
qm_ticket_event	id, ticket_id, actor_id, type, payload (jsonb), created_at
qm_survey_token	token, booking_id, expires_at, used_at
mv_qm_aspect_daily	Materialized view: ngày × aspect × số pos/neg/neu. Refresh mỗi giờ
Tạo index trên qm_review(status, created_at), qm_review_aspect(aspect_code, sentiment) và qm_ticket(department_id, status).
Viết dữ liệu seed cho qm_aspect_catalog, gồm 34 aspect, tên tiếng Việt theo Phụ lục A và bộ phận phụ trách theo Phụ lục B.
⛔ CHECKPOINT 2: gửi schema để người duyệt.
Phase 3: Backend Spring Boot
AbsaClient: dùng WebClient với timeout 10 giây. Dùng Resilience4j cho retry và circuit breaker. Cấu hình URL qua absa.base-url.
AnalysisWorker: dùng @Scheduled. Mỗi lần xử lý batch 32 review. Review lỗi được retry tối đa 5 lần với backoff, sau đó chuyển sang FAILED.
RuleEngine: đánh giá các luật sau mỗi review được phân tích:
LOW_RATING: rating ≤ 3 thì luôn tạo ticket. Luật này bù cho recall thấp của model.
CRITICAL_NEGATIVE: aspect có cờ is_critical (vệ sinh phòng, thái độ phục vụ) nhận cảm xúc NEGATIVE thì tạo ticket mức HIGH, SLA 24 giờ.
MULTI_NEGATIVE: một review có từ 2 aspect NEGATIVE trở lên.
FREQUENCY: cùng một aspect bị NEGATIVE từ N lần trở lên trong D ngày thì cảnh báo trưởng bộ phận. Luật này chạy theo lịch hằng ngày.
SCORE_DROP: Aspect Score giảm hơn X so với kỳ trước. Luật này chạy hằng tuần.
Chống trùng lặp: không tạo ticket thứ hai cho cùng review và cùng aspect.
NotificationService: định nghĩa interface với hai implementation, EmailNotifier (SMTP) và ZaloOaNotifier (để stub, cấu hình sau).
Aspect Score = (pos − neg) / (pos + neg + neu). Tính dựa trên materialized view.
Phân quyền:
QM_ADMIN: cấu hình hệ thống.
QM_MANAGER: Ban giám đốc, xem toàn bộ.
QM_DEPT_HEAD: chỉ xem dữ liệu và ticket của bộ phận mình.
QM_STAFF: xử lý ticket được giao cho mình.
REST API (prefix /api/quality):
Method	Path	Mục đích
GET	/overview?from&to	KPI, điểm tổng, số ticket mở, top aspect tiêu cực
GET	/aspects/scores?from&to&groupBy=day|week|month&department	Dữ liệu heatmap và đường xu hướng
GET	/aspects/{code}	Chi tiết một aspect: xu hướng, review liên quan, phòng liên quan
GET	/rooms/scores	Điểm theo số phòng
GET	/reviews?source&sentiment&aspect&department&rating&q&page	Hộp thư review
GET	/reviews/{id}	Chi tiết review, gồm aspects và ticket liên quan
POST	/reviews	Nhập review thủ công
POST	/reviews/import	Import file CSV hoặc Excel
POST	/reviews/{id}/reanalyze	Phân tích lại
PATCH	/review-aspects/{id}	Sửa nhãn (lưu làm feedback cho model)
GET/POST/PATCH	/tickets, /tickets/{id}	Quản lý ticket và chuyển trạng thái
POST	/tickets/{id}/comments	Bình luận trên ticket
GET/PUT	/settings/aspects	Mapping aspect sang bộ phận, cờ critical
GET/POST/PUT	/settings/alert-rules	Cấu hình luật cảnh báo
GET	/reports/export?type=weekly&format=xlsx|pdf	Xuất báo cáo
POST	/webhooks/{source}	Nhận review từ nguồn ngoài (xác thực bằng chữ ký HMAC)
GET/POST	/public/surveys/{token}	Form khảo sát cho khách, không cần đăng nhập
Test: unit test cho RuleEngine; integration test bằng Testcontainers (Postgres) và WireMock (giả lập absa-service).
Phase 4: Nguồn dữ liệu
Form khảo sát sau checkout: khi booking chuyển sang trạng thái CHECKED_OUT, hệ thống tạo token và gửi link cho khách qua email hoặc SMS.
Import CSV với bước map cột (cột text, rating, ngày, nguồn).
Webhook generic cho Facebook hoặc Zalo, hoặc cho công cụ thu thập review từ OTA sau này.
Viết seed_from_vlsp.py nạp khoảng 500 review mẫu với ngày rải ngẫu nhiên trong 6 tháng, để có dữ liệu demo cho dashboard.
Phase 5: UI/UX

Nguyên tắc thiết kế:

Giao diện tiếng Việt, tông màu trung tính.
Màu cảm xúc thống nhất trên mọi màn hình: xanh lá cho tích cực, đỏ cho tiêu cực, xám cho trung tính. Luôn kèm icon hoặc chữ, không chỉ dựa vào màu.
Hiển thị độ tin cậy của model. Nhãn có confidence dưới 0,7 hiển thị nét đứt kèm chữ "cần xác nhận".
Mọi danh sách đều có skeleton khi đang tải, empty state có hướng dẫn và trạng thái lỗi kèm nút thử lại.
Responsive. Trưởng bộ phận phải xử lý ticket được trên điện thoại.
Đạt chuẩn WCAG AA: độ tương phản đủ, điều hướng được bằng bàn phím.
Bộ lọc thời gian là thành phần dùng chung trên toàn module, lưu trong URL query để có thể chia sẻ link.

Các màn hình:

Tổng quan chất lượng (/quality)
Hàng thẻ KPI: Điểm chất lượng tổng, số review trong kỳ, % tiêu cực, ticket đang mở, ticket quá SLA. Mỗi thẻ có so sánh với kỳ trước.
Heatmap với trục dọc là bộ phận hoặc aspect, trục ngang là tuần, màu thể hiện Aspect Score. Bấm vào ô để mở màn hình chi tiết aspect.
Biểu đồ đường xu hướng điểm tổng, kèm số lượng review.
Top 5 aspect bị phàn nàn nhiều nhất, mỗi aspect kèm câu trích tiêu biểu.
Danh sách cảnh báo mới nhất.
Hộp thư review (/quality/reviews)
Bảng gồm nguồn, ngày, số sao, đoạn trích, các chip aspect có màu và trạng thái ticket.
Bộ lọc nhiều tiêu chí và ô tìm kiếm.
Bấm vào một dòng để mở drawer chi tiết, gồm:
Toàn văn review.
Danh sách aspect kèm confidence, có nút sửa nhãn.
Thông tin booking và phòng.
Nút "Tạo ticket".
Ô soạn phản hồi cho khách.
Ticket / Sự cố (/quality/tickets)
Hai chế độ xem: Kanban theo trạng thái và dạng bảng.
Badge mức độ nghiêm trọng, đồng hồ đếm ngược SLA (đổi màu khi còn dưới 4 giờ).
Trang chi tiết ticket gồm:
Review gốc.
Người phụ trách.
Form nguyên nhân gốc và biện pháp khắc phục (bắt buộc khi chuyển sang RESOLVED).
Timeline sự kiện.
Bình luận.
Chi tiết aspect (/quality/aspects/:code)
Biểu đồ xu hướng và phân bố cảm xúc.
Danh sách review liên quan và danh sách phòng bị nhắc đến nhiều nhất.
Danh sách ticket đã xử lý, kèm điểm trước và sau khi khắc phục.
Chất lượng theo phòng (/quality/rooms)
Lưới phòng theo tầng, tô màu theo điểm.
Phòng có ít nhất 3 phàn nàn trong 30 ngày được gắn cờ "cần kiểm tra".
Báo cáo (/quality/reports)
Báo cáo tuần và tháng theo template có sẵn.
Xem trước trên màn hình, xuất ra PDF hoặc Excel.
Cài đặt (/quality/settings, chỉ QM_ADMIN)
Bảng mapping aspect sang bộ phận, bật/tắt cờ critical, sửa tên tiếng Việt.
Cấu hình luật cảnh báo với form có xem trước kiểu "luật này sẽ kích hoạt X lần trong 30 ngày qua".
Cấu hình kênh thông báo.
Hiển thị phiên bản model và trạng thái absa-service.
Form khảo sát khách (/s/:token, công khai)
Thiết kế mobile-first, hoàn thành dưới 60 giây.
Chấm sao, các ô gợi ý (Phòng, Vệ sinh, Ăn sáng, Nhân viên, Vị trí) và ô nhận xét tự do.
Có lựa chọn ngôn ngữ Việt/Anh. Trang cảm ơn sau khi gửi.
Thứ tự làm: làm màn hình 1 và 2 trước, dùng dữ liệu seed. ⛔ CHECKPOINT 3: gửi screenshot hoặc link preview để người duyệt giao diện. Sau khi được duyệt mới làm các màn hình 3 đến 8.
Test: component test cho các thành phần chính; e2e bằng Playwright cho 3 luồng:
Nhập review, chờ phân tích, ticket được tạo tự động.
Xử lý ticket đến trạng thái RESOLVED.
Khách gửi form khảo sát.
Phase 6: Hoàn thiện và triển khai
Viết docker-compose.quality.yml gồm absa-service (giới hạn 2 CPU, 2GB RAM) và health check.
Cung cấp .env.example và thêm biến mới vào cấu hình Spring.
Theo dõi: log có cấu trúc. Đưa các metric sau vào Actuator/Micrometer:
Độ dài hàng đợi PENDING.
Độ trễ khi gọi ABSA.
Tỉ lệ review FAILED.
Tỉ lệ nhãn bị người dùng sửa (để biết khi nào cần retrain).
Viết tài liệu:
docs/quality-module/README.md: cài đặt và vận hành.
USER_GUIDE.md: hướng dẫn cho quản lý khách sạn.
RETRAIN.md: cách xuất dữ liệu feedback để fine-tune model.
⛔ CHECKPOINT 4: chạy demo toàn bộ luồng trên môi trường staging trước khi đưa lên production.
4. Definition of Done
Tất cả test pass. Coverage của package quality đạt từ 70% trở lên.
Một review mới được phân tích trong vòng 1 phút.
Dashboard tải xong dưới 2 giây với 50.000 review.
Khi absa-service bị tắt, PMS vẫn chạy bình thường và review được xử lý bù khi service bật lại.
Không còn PII ở dạng chưa che trong text_clean, log hoặc UI.
Phân quyền theo bộ phận đã được kiểm tra bằng test.
Phụ lục A: Tên tiếng Việt cho aspect

Tên hiển thị ghép theo dạng Thuộc tính + Đối tượng, ví dụ ROOMS#CLEANLINESS thành "Vệ sinh – Phòng".

Đối tượng (entity):
HOTEL = Khách sạn
ROOMS = Phòng
ROOM_AMENITIES = Tiện nghi phòng
FACILITIES = Cơ sở vật chất
SERVICE = Dịch vụ
LOCATION = Vị trí
FOOD&DRINKS = Ăn uống
Thuộc tính (attribute):
CLEANLINESS = Vệ sinh
COMFORT = Thoải mái
DESIGN&FEATURES = Thiết kế
GENERAL = Chung
MISCELLANEOUS = Khác
PRICES = Giá
QUALITY = Chất lượng
STYLE&OPTIONS = Đa dạng món
Phụ lục B: Bộ phận mặc định cho từng aspect
Bộ phận	Aspect	Critical
Buồng phòng	*#CLEANLINESS	✔ ROOMS, ROOM_AMENITIES
Kỹ thuật	ROOMS#QUALITY, ROOMS#COMFORT, ROOM_AMENITIES#QUALITY/COMFORT/GENERAL, FACILITIES#QUALITY/COMFORT	✔ ROOM_AMENITIES#QUALITY
F&B	FOOD&DRINKS#*	✔ FOOD&DRINKS#QUALITY
Lễ tân / Dịch vụ	SERVICE#GENERAL	✔
Kinh doanh / Revenue	*#PRICES
Ban giám đốc	HOTEL#* (trừ PRICES), LOCATION#GENERAL, *#DESIGN&FEATURES, *#MISCELLANEOUS, ROOMS#GENERAL
