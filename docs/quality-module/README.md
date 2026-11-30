# Cài đặt và vận hành module Quality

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
