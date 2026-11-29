# Phase 0 — Khảo sát và đề xuất tích hợp module chất lượng

Ngày: 29/11/2026 (Asia/Ho_Chi_Minh). Trạng thái: chờ duyệt CHECKPOINT 0.

Đối chiếu mã nguồn với `PLAN.md`; các đề xuất bên dưới chưa được triển khai.
Nhật ký và kết quả kiểm tra nằm tại [PROGRESS.md](PROGRESS.md).

## 1. Hệ thống hiện có

| Hạng mục | Kết quả khảo sát | Nguồn trong repository |
| --- | --- | --- |
| Backend | Java target 17, Spring Boot 4.1.0; Maven Wrapper; runtime local là Temurin 21.0.11 | `hotel-booking/pom.xml` |
| Package | Root `com.hanbay.hotel`; module theo nghiệp vụ. Mã thực tế thường dùng `domain`, `controller`, `service`, `repository`, `dto`; một số module có `mapper`, `exception`, `config`, `service/impl` | `hotel-booking/src/main/java/com/hanbay/hotel` |
| Xác thực | JWT Bearer, Spring Security stateless; JWT subject là ID tài khoản; authority dạng `ROLE_<code>`; có refresh token, thu hồi token và kiểm tra trạng thái tài khoản | `common/config/SecurityConfig.java`, `authentication/security/JwtAuthenticationFilter.java`, `authentication/service/impl/JwtService.java` |
| Phân quyền | `ADMIN`, `MANAGER`, `RECEPTIONIST`, `HOUSEKEEPER`; khách không có staff role. Mỗi tài khoản tối đa một staff role. `ADMIN` chỉ quản lý tài khoản, không có quyền nghiệp vụ của quản lý | `RoleCode.java`, `AccountManagementService.java`, migration `V202611032310`, `SecurityConfig.java` |
| Database | PostgreSQL; có pgvector. Flyway là nguồn schema; migration tên `V<yyyyMMddHHmm>__<description>.sql`; production dùng Hibernate `validate` | `hotel-booking/src/main/resources/db/migration`, `application-prod.yml` |
| API | Prefix `${api.prefix:/api/v1}`; DTO, `ApiResponse`, `PageResponse`, `DomainException` và global exception handler | `common/response`, `common/exception`, `review/controller/RoomTypeReviewController.java` |
| Format Java | Spotless + Palantir; MapStruct và Lombok đã có | `hotel-booking/pom.xml` |
| Frontend | React 19, TypeScript 6, Vite 8, Ant Design 6, Ant Design Icons | `client/package.json` |
| Router / state | React Router 7, lazy route, `ProtectedRoute`, `RoleRoute`; TanStack Query 5 cho server state, auth context và React state; React Hook Form + Zod | `client/src/app/router.tsx`, `client/src/routes`, `client/src/features/authentication`, `client/package.json` |
| HTTP frontend | Axios public/private client, tự gắn Bearer và refresh token; `VITE_API_BASE_URL` bắt buộc | `client/src/lib/axios.ts`, `client/src/config/env.ts` |
| Scheduler / thời gian | Đã có `@EnableScheduling`, `@EnableAsync`, bean `Clock` theo cấu hình múi giờ khách sạn | `HotelBookingApplication.java`, `common/config/TimeConfig.java` |
| Hạ tầng có thể dùng lại | WebClient/WebFlux, Mail SMTP, Actuator đã có dependency. Chưa có dependency Resilience4j, WireMock hoặc cấu hình JaCoCo trong POM hiện tại | `hotel-booking/pom.xml` |
| Kiểm thử | JUnit/Mockito, Spring test slices, Testcontainers PostgreSQL; frontend Vitest/Testing Library. Có Playwright và script live e2e riêng | `hotel-booking/src/test`, `client/vite.config.ts`, `client/scripts/*live-e2e.mjs` |

Version frontend ở bảng là major khai báo; version được cài thực tế do lockfile quyết định.
Ưu tiên mã nguồn khi tài liệu cũ khác thực tế: ví dụ response thành công hiện có
`success`, `message`, `data`, `timestamp`, khác ví dụ `errors` trong coding convention.

## 2. Bảng nghiệp vụ và khóa liên kết

| Bảng | Cấu trúc liên quan | Tích hợp đề xuất |
| --- | --- | --- |
| `bookings` | PK UUID; `booking_code`, `booked_by -> users`, `room_type_id`, `assigned_room_id -> rooms`, `order_id -> booking_orders`; ngày lưu trú DATE, thời điểm thực tế TIMESTAMPTZ | `qm_review.booking_id` và survey tham chiếu UUID booking thực tế, không dùng mã đơn thay thế |
| `rooms` | PK UUID; `room_number` unique, `floor`, `room_type_id`, `status` | Thêm `qm_review.room_id` nullable để liên kết ổn định; `room_no` giữ snapshot theo PLAN. Không suy số phòng từ hạng phòng |
| `users` | PK UUID; email, phone, full name, status, audit; `user_roles.user_id` unique | Người được giao, người sửa nhãn và actor tham chiếu `users(id)`; kiểm tra active và quyền bộ phận trong service |
| `departments` | Không có bảng/entity bộ phận trong repo | Tạo mới `qm_department`, giới hạn trong module quality, seed sáu bộ phận theo Phụ lục B |
| `room_type_reviews` | Đã có review 1–5 sao, comment, booking, đơn/hạng phòng, tác giả, xóa mềm và phản hồi của khách sạn | Giữ nghiệp vụ review cũ. Việc đồng bộ sang quality là một điểm tích hợp bổ sung cần chốt; tránh tạo hai ticket khi đồng bộ lại |

Review hiện tại yêu cầu tài khoản sở hữu booking/đơn đã checkout. Migration
`V202611092100__remove_review_guest_access.sql` đã loại quyền review bằng token
vãng lai. Survey công khai mới phải thuộc quality, không khôi phục quyền này.

Checkout hiện đổi trạng thái booking/phòng và quyết toán trong transaction tại
`booking/service/impl/CheckOutServiceImpl.java`. Chưa có hook survey ở đây.

## 3. Điều chỉnh PLAN để phù hợp hệ thống — đề xuất chờ duyệt

1. **Đường dẫn và package:** backend mới tại `com.hanbay.hotel.quality`, dùng
   `domain`, `repository`, `service`, `controller`, `dto`, `exception`, thêm
   `client`, `worker`, `rules`, `notify` khi cần. Thay `web/` trong cây PLAN bằng
   `controller/`. API PMS dùng `${api.prefix:/api/v1}/quality`, tức
   `/api/v1/quality` mặc định. ABSA vẫn dùng `/health`, `/v1/analyze`; URL giao diện
   vẫn là `/quality/...` và `/s/:token`.
2. **Quyền QM:** đề xuất bảng membership riêng `qm_membership` liên kết `users`
   và `qm_department`, chứa vai trò `QM_ADMIN`, `QM_MANAGER`, `QM_DEPT_HEAD`,
   `QM_STAFF`. Không thêm nhiều staff role vào `user_roles`; không coi `ADMIN`
   PMS tự động là `QM_ADMIN`. Chỉ tài khoản nhân sự active được cấp membership.
   Cách bootstrap người quản trị chất lượng đầu tiên cần được chốt trước Phase 2.
   Có thể dùng migration/cấu hình ID tài khoản rõ ràng; không tự cấp mọi tài khoản.
3. **Tích hợp auth/UI:** giữ JWT hiện có, giải quyền QM ở server bằng membership;
   thêm API capability của người dùng cho menu và route quality. Mọi truy vấn
   review, overview, score, ticket, export và correction phải áp scope server-side.
   `QM_STAFF` chỉ thao tác ticket được giao; `QM_DEPT_HEAD` chỉ dữ liệu bộ phận.
   Điều chỉnh đúng các matcher/menu/route cần thiết; giữ chặn nghiệp vụ cho `ADMIN`
   PMS. Bảo vệ API bằng cả authentication và kiểm tra quyền service; không chỉ ẩn menu.
4. **Survey sau checkout:** ưu tiên worker quality đọc booking `CHECKED_OUT` và
   tạo invitation idempotent thay vì thêm phụ thuộc email/ABSA vào transaction
   checkout. Có unique booking, xử lý booking cũ bằng mốc triển khai cấu hình được,
   retry gửi thư và chỉ đánh dấu gửi thành công sau khi gửi. Dùng contact snapshot
   đúng booking/đơn; không suy quyền sở hữu qua email. Token ngẫu nhiên đủ mạnh,
   lưu hash, hạn dùng và consume nguyên tử một lần; response public không lộ khách.
5. **Review cũ:** đề xuất adapter đọc review chưa xóa và đồng bộ idempotent bằng
   ID nguồn riêng, không gắn nhãn giả là OTA. Nếu duyệt adapter, thêm nguồn nội bộ
   `PMS_REVIEW` vào enum source; xử lý xóa/cập nhật theo dấu vết đồng bộ. Đây là
   mở rộng so với nguồn liệt kê trong PLAN, cần duyệt phạm vi trước triển khai.
6. **PII:** ABSA chỉ nhận text đã mask. Tên/contact biết được từ booking dùng để
   mask bổ sung; regex email/phone riêng không đủ che tên tự do. Phase 1 cần chọn
   bộ nhận diện tên tiếng Việt và kiểm thử tên lạ/tên không có dấu trước khi tuyên
   bố đạt yêu cầu. Mặc định DTO quality, snippet, export, webhook errors, ticket
   comment/guest reply và log không chứa text_raw hoặc PII chưa che. Với text_raw,
   cần chốt yêu cầu giữ bản gốc và chính sách truy cập/lưu giữ; không tạo API trả raw.
7. **Worker:** claim batch bằng `FOR UPDATE SKIP LOCKED` trong transaction ngắn,
   có lease/claim token, nhả transaction trước HTTP call và chỉ ghi kết quả khi còn
   sở hữu claim. Cần thêm `next_attempt_at`, `claimed_until`/claim token, version
   và lỗi đã làm sạch. Tránh giữ DB lock trong timeout/retry ABSA; có phục hồi claim
   khi worker chết. Retry backoff tối đa năm lần, phân biệt retry tạm với FAILED
   cuối; giới hạn tổng timeout kể cả retry/circuit breaker.
8. **Ticket và rule:** unique theo review/aspect phải xử lý NULL rõ ràng cho luật
   LOW_RATING/MULTI_NEGATIVE; luật theo kỳ cần dedup theo rule/aspect/department/kỳ.
   Chọn một ticket cho cùng review/aspect với nhiều nguyên nhân ghi trong event.
   Các ngưỡng N/D/X, SLA và mẫu báo cáo chưa có dữ liệu cụ thể trong PLAN; đưa vào
   cấu hình, không tự ghi là đã được duyệt nghiệp vụ.
9. **Tổng hợp:** sửa nhãn phải cập nhật effective sentiment, trend và preview
   rule. Score không có mẫu trả `null`, không coi là điểm 0. Tính tổng từ số đếm
   pos/neg/neu, không lấy trung bình các score với số mẫu khác nhau. Dùng ngày theo
   `Clock` khách sạn và quy ước kỳ nhất quán. Materialized view cần unique index
   cho refresh concurrent và đường đọc số liệu mới khi cần trước refresh giờ.
10. **Mô hình:** đã có thư mục model local trong `ml/` chưa được Git theo dõi,
    không tự di chuyển/ghi đè/commit trọng số. Metadata cache local ghi revision
    ứng viên `91153b139fdd48e90a097c8b083d9e64a6a25a3d`; đây chưa phải bằng chứng
    đã audit hay commit được duyệt. Phase 1 phải đọc toàn bộ Python remote code,
    đối chiếu file với revision pin, audit cả đường load model/tokenizer phụ thuộc,
    chạy offline trong image và không đổi revision tự động. Không chốt thứ tự nhãn
    từ ví dụ README. Cần VLSP test có nhãn tham chiếu để tính F1 cho đủ sáu hoán vị;
    chưa tìm thấy tập dữ liệu này trong repo. Không thay F1 thật bằng số giả.
11. **Tốc độ và kiểm thử:** p95 phải ghi CPU, batch, độ dài text, warmup và số mẫu;
    kiểm tra cả budget 2 CPU/2 GB trước triển khai. Độ dài chunk phải tính cả special
    token, câu quá dài vẫn chia được; giữ thứ tự 34 aspect đúng model. Endpoint test
    mock và latency model thật là hai bằng chứng riêng. JaCoCo quality >=70%, test
    PostgreSQL/WireMock, e2e, 50.000 review và phục hồi sau outage là gate triển khai,
    không suy ra từ build thành công.

## 4. Giả định và nội dung xin duyệt CHECKPOINT 0

- Duyệt các đổi convention: `/api/v1/quality`, `controller/`, UUID và migration
  Flyway timestamp mới, chỉ dùng DTO/envelope hiện có ở PMS.
- Duyệt bộ phận và quyền QM riêng; chốt cách cấp quyền quản trị QM ban đầu.
- Duyệt survey độc lập, tạo bằng worker sau checkout; khảo sát công khai không cấp
  quyền review cho module cũ. Chốt có đồng bộ review PMS và nguồn `PMS_REVIEW` hay không.
- Xác nhận nguồn tập VLSP2018 test hợp lệ nếu chưa có ở nơi khác; việc thiếu dữ liệu
  chưa cản viết service/script sau duyệt Phase 0 nhưng cản báo cáo F1 ở CHECKPOINT 1.
- Chốt cách giữ text_raw và biện pháp nhận diện tên tự do; chưa khẳng định che PII
  hoàn toàn khi chưa có cách triển khai và bằng chứng kiểm thử.
- Các đề xuất kỹ thuật chưa làm thay đổi checkpoint: Phase 1 chỉ bắt đầu sau duyệt
  báo cáo này; thứ tự sentiment, schema, UI và staging vẫn có gate riêng như PLAN.

## 5. Thứ tự tiếp tục

Sau khi duyệt CHECKPOINT 0: triển khai Phase 1, audit/pin model, viết script hiệu
chỉnh và test, đo CPU p95 rồi dừng tại CHECKPOINT 1 để xác nhận nhãn. Sau đó lần lượt
Phase 2/schema, Phase 3/backend, Phase 4/nguồn, Phase 5/UI (duyệt hai màn đầu trước
các màn tiếp theo), Phase 6/vận hành và demo staging. Không đánh dấu hoàn tất các
gate chưa có bằng chứng hoặc chưa được duyệt.
