# Cài đặt và vận hành module Quality

Xem [luồng quản lý xử lý ticket](MANAGER-TICKET-WORKFLOW.md) để tạo ticket
cho nhiều phản ánh cùng vấn đề, ghi nhận xử lý bên ngoài web và xác nhận kết quả.

## Khởi động với Docker Compose

1. Chuẩn bị `.env` từ [mẫu biến môi trường](../../.env.example) theo [hướng dẫn PMS](../10-deployment-guide.md). Dùng database, tài khoản và dữ liệu kiểm thử riêng cho staging.
2. Đặt `QUALITY_ENABLED=true`. Giữ `MODEL_REVISION` trùng với [model-lock.json](../../absa-service/model-lock.json) và `ABSA_LABEL_ORDER=POSITIVE,NEGATIVE,NEUTRAL` theo thứ tự đã duyệt. Build tải checkpoint và xác minh checksum. Khi chạy, ABSA đọc model trong image ở chế độ offline.
3. Chạy từ thư mục gốc dự án.

```bash
docker compose -f docker-compose.yml -f docker-compose.quality.yml build absa-service backend frontend
docker compose -f docker-compose.yml -f docker-compose.quality.yml up -d
docker compose -f docker-compose.yml -f docker-compose.quality.yml ps
```

PMS gọi `http://absa-service:8000` trong mạng Compose. Overlay giữ cổng ABSA
trong mạng nội bộ và giới hạn container ở 2 CPU, 2 GiB RAM, một Uvicorn worker.
Backend chờ PostgreSQL và Redis, đồng thời phục vụ khi ABSA đang nạp model
hoặc bị gián đoạn. Chờ trạng thái `healthy` cho ABSA trước khi đo độ trễ.

```bash
docker compose -f docker-compose.yml -f docker-compose.quality.yml exec -T absa-service \
  python -c "import urllib.request; print(urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=4).read().decode())"
```

Kết quả mong đợi là `status=ready`, `labels_configured=true` và phiên bản
trùng với cấu hình Spring.

## Cấu hình

| Biến | Tác dụng |
| --- | --- |
| `QUALITY_ENABLED` | Bật worker, lịch cảnh báo, tổng hợp và lấy mẫu metric của Quality. |
| `ABSA_BASE_URL`, `ABSA_TIMEOUT`, `ABSA_MODEL_VERSION` | Khi chạy Spring trên host, chọn URL nội bộ tới ABSA, timeout tối đa 10 giây và phiên bản mong đợi. Overlay tự đặt URL qua DNS Compose và ghép phiên bản từ `MODEL_REVISION`. |
| `ABSA_IMAGE`, `MODEL_REVISION`, `ABSA_LABEL_ORDER` | Tên image, revision đã duyệt và thứ tự ba nhãn. |
| `ABSA_THRESHOLD`, `ABSA_INFERENCE_BATCH_SIZE` | Ngưỡng xuất nhãn mặc định 0,5 và microbatch mặc định 8. Giữ các giá trị này khi tái hiện benchmark. |
| `QUALITY_WORKER_CRON`, `QUALITY_WORKER_LEASE` | Worker mặc định mỗi 30 giây, giữ quyền xử lý 180 giây và nhận tối đa 32 review mỗi lượt. |
| `QUALITY_AGGREGATION_CRON`, `QUALITY_RULES_FREQUENCY_CRON`, `QUALITY_RULES_SCORE_DROP_CRON` | Lịch làm mới thống kê, kiểm tra tần suất mỗi ngày và kiểm tra giảm điểm vào thứ Hai. |
| `QUALITY_NOTIFICATIONS_ENABLED`, `QUALITY_NOTIFICATIONS_FROM`, `QUALITY_NOTIFICATIONS_CRON` | Bật kênh email ticket, chọn địa chỉ gửi và lịch gửi. Cần cấu hình SMTP của PMS. `QM_ADMIN` có thể tạm dừng gửi trong cài đặt. |
| `QUALITY_SURVEY_ENABLED`, `QUALITY_SURVEY_FRONTEND_URL`, `QUALITY_SURVEY_SIGNING_KEY`, `QUALITY_SURVEY_CRON` | Gửi lời mời khi checkout. URL dùng HTTPS hoặc HTTP localhost. Khóa ký cần ít nhất 32 byte, lưu ở môi trường chạy. |
| `QUALITY_WEBHOOK_SECRET` | Khóa HMAC của các nguồn review đã tích hợp. Để trống khi không dùng webhook. |
| `QUALITY_METRICS_CRON`, `MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE`, `LOGGING_STRUCTURED_FORMAT_CONSOLE` | Lấy mẫu mỗi phút, cho phép endpoint metrics và chọn JSON Logstash. |

Các lịch dùng cron Spring sáu trường. Đặt `-` để tạm dừng lịch tương ứng
trong môi trường kiểm thử. Có thể giữ gửi email và webhook tắt trong lần demo
đầu tiên để dùng dữ liệu giả và mail sandbox.

Flyway tự chạy khi Spring khởi động. Tài khoản PMS `MANAGER` đang hoạt động,
không có role `ADMIN` và chưa có membership Quality, mặc định có quyền
`QM_MANAGER`: xem toàn khách sạn, nhập review, xử lý ticket và xuất báo cáo.
Membership đã có luôn được ưu tiên, kể cả khi bị tắt hoặc giới hạn theo bộ phận.
Các tài khoản `RECEPTIONIST`, `HOUSEKEEPER` và người cần quyền `QM_ADMIN`
vẫn phải được cấp membership riêng. Ví dụ cho tài khoản quản trị Quality tại staging:

```sql
INSERT INTO qm_membership (user_id, role)
SELECT u.id, 'QM_ADMIN'
FROM users u
WHERE u.email = 'quality.operator@example.test'
  AND u.status = 'ACTIVE'
  AND EXISTS (
    SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = u.id AND r.code = 'MANAGER'
  )
  AND NOT EXISTS (
    SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id
    WHERE ur.user_id = u.id AND r.code = 'ADMIN'
  )
ON CONFLICT (user_id) DO NOTHING;
```

Với `QM_DEPT_HEAD` và `QM_STAFF`, gán thêm `department_id` từ
`qm_department`. Kiểm tra quyền bằng tài khoản thuộc bộ phận khác trước buổi demo.

## Giám sát và khôi phục

### Đồng bộ comment của khách trong PMS

Khi `QUALITY_ENABLED=true`, mỗi lượt worker đồng bộ tối đa 32 đánh giá đã
commit trong `room_type_reviews` nhưng chưa có trong Quality. Cùng cơ chế
này tự nạp lịch sử khi triển khai hoặc bật lại Quality, rồi tiếp tục nhận
đánh giá mới. Không gọi model trong request gửi đánh giá của khách.

- Mỗi đánh giá mới gắn một booking/phòng đã trả. Hai phòng cùng hạng trong một đơn có hai đánh giá độc lập; bản đồng bộ lấy phòng thực tế của đúng booking, không dùng phòng đại diện cho cả hạng.
- Đánh giá chung nhiều phòng từ trước migration `V202612162130` giữ `booking_id` để tổng hợp theo hạng nhưng để trống `room_id`/`room_no`. Chúng không góp điểm hoặc số phàn nàn vào một phòng cụ thể; không nhân bản sang tất cả phòng.
- Nguồn là `PMS_REVIEW`; `external_id` là UUID đánh giá gốc. Unique key
  `(source, external_id)` và khóa `FOR UPDATE SKIP LOCKED` ngăn nhập trùng
  khi chạy lại, khởi động lại hoặc có nhiều worker.
- Dùng cùng luồng che PII, kiểm tra booking/phòng và luật cảnh báo với
  các nguồn khác. Giữ nguyên thời điểm gửi đánh giá để thống kê đúng kỳ.
  Bản đồng bộ không ghi đè nhãn sửa tay, trạng thái phân tích hay ticket
  đã có. Review bị xóa trước khi đồng bộ không được nhập.
- Nếu đồng bộ lỗi, transaction nhập batch rollback, log ghi sự kiện
  `pms_review_sync_failed` không chứa comment hoặc tên khách. Các review
  Quality đã có vẫn được phân tích; batch PMS được thử lại ở lượt kế tiếp.
- Khi model lỗi, bản đồng bộ vẫn nằm trong hàng đợi Quality và áp dụng
  cơ chế retry ABSA hiện có. Review chỉ chấm sao được xử lý mà không gọi AI.

Trong **Hộp thư review**, lọc nguồn **Đánh giá PMS** để kiểm tra. Nếu dashboard
chưa thấy dữ liệu lịch sử, chọn kỳ có chứa ngày gửi đánh giá gốc. Với lượng
lớn dữ liệu cũ, chờ hàng đợi được nhập và phân tích qua các batch tiếp theo.

### Mười bình luận thử cho mỗi hạng phòng

Chạy script sau trên database local `hotelbooking_db` sau khi đã bật cầu nối PMS:

```bash
docker compose -f docker-compose.yml -f docker-compose.quality.yml exec -T postgres \
  sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < scripts/seed-quality-review-comments.sql
```

Script thêm 10 đánh giá cho mỗi hạng phòng `ACTIVE`, với tài khoản giả không
có mật khẩu, booking mã `AI-RV-…` và tên người đánh giá **Khách kiểm thử AI 01–10**.
Các booking đã checkout có giá trị tiền bằng 0. Review rải trong 28 ngày trước
lần nạp đầu tiên. Mỗi hạng dùng cùng bộ câu để so sánh kết quả model nhất quán.
Chạy lại không tạo trùng hoặc đặt lại nội dung review, nhãn sửa tay và ticket.
Review đã có trước khi nạp được giữ nguyên, nên tổng một hạng có thể lớn hơn 10.

| Ca | Sao | Nội dung chính | Mục tiêu đối chiếu |
| --- | --- | --- | --- |
| 01 | 5 | Phòng sạch, khăn và ga thơm | Vệ sinh tích cực |
| 02 | 5 | Lễ tân nhiệt tình, nhận phòng nhanh | Dịch vụ tích cực |
| 03 | 5 | Giường êm, điều hòa mát, yên tĩnh | Thoải mái tích cực |
| 04 | 5 | Phòng bẩn, ga ố, nhà tắm hôi | Tiêu cực dù chấm 5 sao; kiểm tra luật critical |
| 05 | 4 | Lễ tân khó chịu, không hỗ trợ | Dịch vụ tiêu cực dù sao cao |
| 06 | 2 | Máy lạnh hỏng, thiếu nước nóng | Tiện nghi tiêu cực và luật điểm thấp |
| 07 | 3 | Cách âm kém, tiếng ồn | Thoải mái tiêu cực và luật điểm thấp |
| 08 | 4 | Phòng sạch nhưng bữa sáng kém | Hai khía cạnh trái cảm xúc |
| 09 | 3 | Vị trí thuận tiện nhưng giá đắt | Vị trí tích cực, giá tiêu cực, luật điểm thấp |
| 10 | 4 | Mô tả phòng và giờ phục vụ | Trung tính hoặc không xuất khía cạnh |

Đây là mục tiêu đánh giá chất lượng model, không phải nhãn được ghi sẵn vào
database. Cầu nối tự nhập `PMS_REVIEW` và model thật sinh nhãn, confidence và
ticket. Chờ các batch worker hoàn tất, mở kỳ 30 ngày và lọc **Đánh giá PMS**.

### Bộ đánh giá AI: năm bình luận cho từng phòng

[Corpus theo phòng](fixtures/room-review-cases.csv) chứa 180 câu khác nhau cho
36 phòng thực tế, mỗi phòng có 5 ca: tích cực, tiêu cực, trái chiều, trung tính
và câu khó. Các chủ đề gồm phòng, tiện nghi, vệ sinh, tiếng ồn, nhân viên,
ăn uống, vị trí, giá và cơ sở vật chất. Ca khó gồm phủ định, nói mỉa, diễn biến
theo thời gian, không dấu, viết tắt, emoji và số sao trái với nội dung.

Chuẩn bị SQL và phiếu chấm tay bằng Python chuẩn, không cần thêm dependency:

```bash
python3 scripts/prepare-quality-room-reviews.py \
  --sql-output /tmp/quality-room-comments.sql \
  --human-output docs/quality-module/fixtures/room-review-human-rating.csv
docker compose -f docker-compose.yml -f docker-compose.quality.yml exec -T postgres \
  sh -c 'exec psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < /tmp/quality-room-comments.sql
```

Thêm `--rollback` khi tạo SQL để kiểm tra toàn bộ giao dịch mà không lưu.
Script yêu cầu corpus khớp danh sách phòng hiện tại, kiểm tra 5 câu/phòng
và không có nội dung trùng. Booking giả có mã `AI-RM-…`, số tiền bằng 0,
gắn đúng phòng và đã checkout. Review được rải trong 28 ngày trước lúc nạp.
Không sửa trạng thái phòng đang vận hành. Chạy lại không nhân đôi dữ liệu.

Để tự đánh giá trước khi xem gợi ý, dùng
[phiếu chấm tay](fixtures/room-review-human-rating.csv): thứ tự câu được xáo,
ẩn số sao, loại ca, tham chiếu và kết quả AI. Điền `human_aspects`,
`human_sentiments` và `human_notes` theo nội dung bạn đọc. Với câu vừa khen
vừa chê cùng một thuộc tính, ghi rõ từng đối tượng hoặc đánh dấu cần duyệt.

Sau khi worker phân tích xong, xuất kết quả riêng để ghép theo `case_id`:

```bash
python3 scripts/prepare-quality-room-reviews.py \
  --results-output docs/quality-module/fixtures/room-review-model-results.csv
```

File kết quả chứa câu gốc, text đã che PII, ý nghĩa dự kiến, nhãn và confidence
thật từ model, phiên bản model, ID review và số ticket. Có cột `model_summary`
bằng tiếng Việt để đọc trong bảng tính. Các cột chấm của con người để trống.
Ý nghĩa dự kiến là tham chiếu soạn cùng dữ liệu giả, chưa phải bộ nhãn chuẩn
đã được người đánh giá độc lập xác nhận. Phân tích hoàn tất không đồng nghĩa
model phân loại đúng; nên tách nhận diện khía cạnh, cảm xúc và luật ticket
khi nhận xét, đồng thời ghi riêng kết quả nhóm câu khó.

Trong **Chất lượng → Theo phòng**, bấm một thẻ phòng để đọc bình luận
và nhãn AI ngay tại chỗ. Danh sách lọc theo UUID phòng và khoảng ngày
đang chọn, có phân trang; **Xem chi tiết và ticket** mở review tương ứng.
API `GET /api/v1/quality/reviews` hỗ trợ thêm `roomId` cùng các bộ lọc
hiện có, không thay đổi giới hạn quyền xem theo bộ phận.

Actuator cung cấp `GET /actuator/metrics/{tên-metric}` cho tài khoản PMS role
`MANAGER` có JWT hợp lệ. Health của PMS vẫn theo endpoint hiện có
`/actuator/health`. Health model được theo dõi riêng qua container hoặc trang
**Cài đặt chất lượng**.

| Tên metric | Ý nghĩa |
| --- | --- |
| `quality.review.pending` | Số review đang ở `PENDING`, gồm các review worker đã nhận mà chưa hoàn tất. |
| `quality.absa.request` | Timer mỗi lần PMS thử gửi POST phân tích tới ABSA, gồm kiểm tra phản hồi. Dùng `?tag=outcome:success` hoặc `?tag=outcome:failure`. Theo dõi `COUNT`, `TOTAL_TIME` theo giây và `MAX`. Retry có lần đo riêng. |
| `quality.review.failed.ratio` | Tỷ lệ review đang `FAILED` trên tổng review. Gồm lỗi chờ retry và lỗi đã hết lượt. |
| `quality.aspect.corrected.ratio` | Tỷ lệ nhãn khía cạnh hiện có đã được sửa bằng tay. Là tín hiệu để xem xét lại model và quy trình hiệu chỉnh. |

Hai tỷ lệ nằm trong khoảng 0–1 và trả 0 khi mẫu số bằng 0. Sau khi khởi động,
chờ lịch lấy mẫu đầu tiên. Nếu truy vấn mẫu lỗi, hệ thống giữ mẫu thành công
gần nhất và ghi sự kiện `metrics_sample_failed`.

Lọc log JSON theo `quality_event`. Các sự kiện lỗi ghi mã kỹ thuật, định danh
nội bộ hoặc mẫu đường dẫn. Giữ cấu hình log thông thường của framework để
tránh ghi body HTTP khi vận hành.

Khi ABSA tạm ngừng, worker áp dụng backoff cho các review lỗi. Khôi phục ABSA
và quan sát `PENDING` cùng tỷ lệ lỗi giảm khi hàng đợi được xử lý bù. Nếu review
đã dùng hết lượt thử, vào **Hộp thư review**, mở chi tiết và chọn **Phân tích lại**
bằng tài khoản được phép.

## CHECKPOINT 4

Trong môi trường staging, dùng dữ liệu giả để lần lượt kiểm tra:

1. Nhập đánh giá có nội dung với 2 sao. Xác nhận review được phân tích trong
   60 giây và có ticket tự động. Mở ticket, điền nguyên nhân và biện pháp,
   lưu trạng thái **Đã xử lý** rồi kiểm tra nhật ký.
2. Sau checkout kiểm tra lời mời bằng hộp thư thử nghiệm, gửi khảo sát trên
   trình duyệt mobile và xác minh link chỉ dùng một lần.
3. Dừng riêng container ABSA khi đang kiểm thử. Xác nhận PMS phục vụ truy vấn
   đặt phòng, review chờ retry và dữ liệu được xử lý sau khi khởi động lại ABSA.
4. Chạy với 50.000 review test, đo API tổng quan và xu hướng, kiểm tra truy cập
   chéo bộ phận và rà log để tìm PII.

Có thể lặp lại luồng UI trên Testcontainers với model thật. Sau khi build client,
trỏ biến JVM `quality.e2e.absa-url` vào ABSA của môi trường kiểm thử có thể truy
cập từ máy chạy Maven.

```bash
cd hotel-booking
./mvnw --batch-mode -Dquality.e2e=true \
  -Dquality.e2e.absa-url=http://127.0.0.1:18083 \
  -Dtest=QualityBrowserIntegrationTest test
```

Để đo lúc dashboard hiển thị KPI, heatmap, biểu đồ và cảnh báo với 50.000
review, chạy từ thư mục `hotel-booking` sau khi build client:

```bash
QUALITY_DASHBOARD_PERF=true ./mvnw --batch-mode -Dquality.e2e=true \
  -Dtest=QualityBrowserIntegrationTest test
```

Kết quả `quality_dashboard_browser_50k_ms` lấy theo đồng hồ trình duyệt
từ lúc bắt đầu điều hướng. Đặt thêm `QUALITY_AXE_PATH` thành đường dẫn tuyệt
đối tới `axe.min.js` để chạy audit tự động trên các màn hình Quality và khảo sát.
Kiểm tra thủ công các mục axe đánh dấu và điều hướng bằng bàn phím.

Ghi kết quả trong [nhật ký triển khai](PROGRESS.md) và dừng ở CHECKPOINT 4
để người phụ trách duyệt trước khi đưa lên production.
