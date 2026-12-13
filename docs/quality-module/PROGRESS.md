# Nhật ký module chất lượng

## 29/11/2026 — Phase 0

Trạng thái: hoàn tất khảo sát và các kiểm tra nền chạy được tại local. Người dùng
đã cho tiếp tục Phase 1 ngày 29/11/2026; CHECKPOINT 0 được thông qua để tiếp tục.
Các kiểm tra phụ thuộc Docker/live stack của lượt Phase 0 chưa được xác minh.

- Đã đọc `PLAN.md`, cấu hình Maven/frontend/CI/Compose, coding convention,
  workflow đóng góp, entity/migration, auth, router/menu và review/checkout hiện có.
- Báo cáo: [PHASE-0-SURVEY.md](PHASE-0-SURVEY.md), gồm điểm không khớp, đề xuất tích
  hợp và giả định cần duyệt. Đề xuất chưa phải cấu hình đã triển khai.
- Không đổi module nghiệp vụ cũ, auth, migration hay nội dung `PLAN.md` trước duyệt.
- `PLAN.md` và `ml/` đã là untracked khi bắt đầu; giữ nguyên dữ liệu người dùng.
- Không phát hiện `AGENTS.md` trong cây repo khi khảo sát.

### Kiểm tra nền

Môi trường: Temurin 21.0.11 (compile target 17), Node 26.5.0. CI khai báo Java 17,
Node 22; kết quả local không thay thế lần chạy CI đúng runtime.

| Lệnh | Kết quả |
| --- | --- |
| `cd hotel-booking && ./mvnw --batch-mode verify` | BUILD SUCCESS; 1.068 test được ghi nhận: 807 chạy thành công, 261 bỏ qua, 0 failure/error; đóng gói và Spotless PASS |
| `cd client && npm run test:run` | PASS: 80 file, 533 test; 176,63 giây |
| `cd client && npm run lint` | PASS |
| `cd client && npm run build` | PASS; Vite cảnh báo có chunk >500 kB |
| `cd client && npm run format:check` | PASS |
| `docker version` | Không có socket Docker hoạt động; Testcontainers chưa chạy được |
| `git diff --check` | PASS cho thay đổi tracked; hai tài liệu mới đã kiểm tra thủ công |

Vitest có warning Node 26 về localStorage và giới hạn jsdom với pseudo-element
`getComputedStyle`; không có test thất bại. Backend mất khoảng 1 phút 15 giây.
261 test bỏ qua không được tính là đã kiểm thử thành công; cần chạy lại với Docker
trước khi kết luận các luồng DB/migration/integration đã được xác minh.

Log tạm trong phiên làm việc: `/private/tmp/quality-phase0-backend.log` và
`/private/tmp/quality-phase0-frontend-tests.log`. Không lưu nội dung log ứng dụng
vào Git vì có thể chứa dữ liệu test hoặc request.

Chưa chạy live e2e, migration PostgreSQL thực, đo p95 ABSA, benchmark dashboard,
staging hoặc coverage quality. Package quality chưa triển khai. Không kết luận
toàn hệ thống đã pass khi các bước trên chưa được thực thi đầy đủ.

### Checkpoint

- CHECKPOINT 0: ĐƯỢC CHO TIẾP TỤC PHASE 1 bởi người dùng.
- CHECKPOINT 1: người dùng duyệt khi cho tiếp tục Phase 2.
- CHECKPOINT 2: xem nhật ký Phase 2; Phase 3–6 chưa bắt đầu.

## 29/11/2026 — Phase 1

Phạm vi lượt Phase 1: triển khai Phase 1, dừng ở CHECKPOINT 1. Chưa sửa schema,
module Java hoặc giao diện PMS; các đề xuất nghiệp vụ Phase 0 tiếp tục được chốt
trước phase có liên quan.

Đã thực hiện:

- `absa-service/app`: FastAPI, API health/analyze, tối đa 32 text, load model một
  lần, config qua env, threshold, chuẩn hóa HTML/NFC/whitespace, chia câu/token
  256 kể cả special token, gộp aspect theo confidence cao nhất, kiểm soát lỗi.
- Đọc toàn bộ `models.py`/`__init__.py`, đối chiếu revision và checksum với
  Hugging Face. Model pin `91153b139fdd48e90a097c8b083d9e64a6a25a3d`.
- Phát hiện safetensors upstream chỉ có backbone; full bin có cả 34 classifier.
  Nạp full bin đã xác minh bằng `weights_only=True`, `strict=True`; không dùng
  loader upstream bỏ qua lỗi. Test so sánh toàn bộ 267 tensor với checkpoint.
- Script hiệu chỉnh chạy 20 probe và toàn bộ 600 dòng VLSP test, đánh giá sáu
  hoán vị. Dataset pin `233c808b594a0577a39f7a2c81cdfaeedc8400e6`, có checksum.
- Thứ tự đề xuất `POSITIVE,NEGATIVE,NEUTRAL`; macro-F1 ba cảm xúc `0,495465`,
  micro-F1 `0,723552`. Chưa được người dùng duyệt; template nhãn vẫn để trống.
- Dockerfile tải model lúc build, PyTorch CPU, user 10001, offline và healthcheck.
- Workflow `.github/workflows/absa-ci.yml` riêng cho service; chưa chạy GitHub CI.
- Hướng dẫn chạy/test trong `absa-service/README.md`; báo cáo và nguồn tại
  [PHASE-1-REPORT.md](PHASE-1-REPORT.md).

### Kết quả kiểm tra Phase 1

| Hạng mục | Kết quả |
| --- | --- |
| Ruff lint / format | PASS |
| Python compileall | PASS |
| Pytest gồm model thật, offline | 41 passed, không skip; coverage app 98% |
| Hiệu chỉnh nhãn | Có kết quả trên 600 test, đủ sáu hoán vị; chờ người xác nhận |
| Benchmark CPU local | Hoàn tất năm kịch bản, 30 mẫu/kịch bản + ba warmup, hai luồng CPU |
| Docker image build | PASS, image `hanbay-absa:phase1` |
| Docker offline khi chưa có nhãn | PASS: model nạp, health chờ duyệt, analyze trả 503 |
| Docker HTTP benchmark 2 CPU / 2 GB | PASS năm kịch bản: p95 một review ngắn 59,66 ms, batch 32 ngắn 915,74 ms; peak RAM 1.123,75 MiB, không OOM |
| Rủi ro timeout PLAN | Batch 32 × 256 token p95 11,56 giây > timeout 10 giây; cần chia HTTP batch theo budget token trong Phase 3 |
| Đo bổ sung batch 8 × 256 token | p95 2,716 giây, max 2,779 giây; peak RAM 1.621,04 MiB, không OOM |
| Script tải dataset có checksum | PASS, kiểm tra tải lại vào thư mục tạm riêng |

Đã khởi động OrbStack để kiểm thử container. Không thay đổi hoặc commit trọng số
gốc trong `ml/`; model/data/venv riêng của service đã được ignore. Log tạm:
`/private/tmp/quality-phase1-*.log`. Không đưa log raw hoặc dataset text vào Git.
Thư viện có warning deprecation AnyIO và SentencePiece/SWIG, không có test thất bại.

Chi tiết kết quả, giới hạn và phương án timeout nằm tại
[PHASE-1-REPORT.md](PHASE-1-REPORT.md). Đã kiểm chứng batch tám văn bản dài dưới
timeout trong phép đo tuần tự. Đã dọn cả ba container thử nghiệm; giữ image để
có thể kiểm tra lại. Giới hạn thời gian toàn worker và tải đồng thời cần test Phase 3.

### CHECKPOINT 1

Người dùng duyệt ngày 29/11/2026 qua yêu cầu “ok tiếp tục Phase 2”:
`POSITIVE,NEGATIVE,NEUTRAL` theo index 0,1,2, index 3=NONE. Đã cập nhật template
ABSA qua env; không hard-code mặc định trong Python. Các JSON giữ trạng thái
trước duyệt tại thời điểm đo để bảo toàn bằng chứng lịch sử.

## 29/11/2026 — Phase 2

Phạm vi được duyệt: migration/schema/seed và kiểm thử, dừng ở CHECKPOINT 2.

- Thêm migration `V202611292200` cho 9 bảng quality, sequence mã ticket và
  `mv_qm_aspect_daily`; thêm `V202611292201` seed 6 bộ phận, 34 aspect và 5 rule.
- Giữ schema/auth/role PMS; membership QM riêng, không tự cấp quyền. FK booking/
  room/user dùng UUID hiện có; seed mapping có ưu tiên rõ khi Phụ lục B chồng lấn.
- Retry có thời điểm thử lại/lease/claim token/version; dedup ticket tính cả NULL
  aspect và kỳ rule; correction audit, survey hash/single-use và index refresh
  concurrent. Chưa có worker/API/lịch refresh, các phần đó thuộc Phase 3.
- Báo cáo để duyệt: [PHASE-2-SCHEMA.md](PHASE-2-SCHEMA.md), gồm schema, mapping,
  khác biệt PLAN, bootstrap QM và giới hạn trách nhiệm DB/service.
- Chỉ chạy trên PostgreSQL Testcontainers, không apply database ứng dụng.

### Kiểm thử và sửa tương thích

| Hạng mục | Kết quả |
| --- | --- |
| Migration tập trung ban đầu | 16/16 pass, gồm 12 quality + assignment/Flyway compatibility |
| ABSA model thật offline sau cập nhật template | 41/41 pass, coverage app 98% |
| Backend clean verify lần đầu có Docker | 1.161 test, 8 lỗi cùng nguyên nhân reset demo chưa liệt kê FK quality, 3 skip |
| Sửa tương thích reset | Giữ bảng config/membership; chặn khi có quality business data, khóa trước kiểm tra; không CASCADE |
| Migration/reset regression sau sửa | BUILD SUCCESS: 29/29 pass, 0 skip |
| Backend clean verify sau sửa | BUILD SUCCESS, exit 0; 1.166 test: 1.163 pass, 3 skip, 0 failure/error; đóng gói và Spotless PASS |

Thêm target cho test migration assignment cũ để nó kiểm tra đúng migration của
module đó. Cập nhật script reset chỉ tại điểm tích hợp FK booking/room và tài liệu;
không sửa logic nghiệp vụ Java cũ. Test reset mới kiểm tra dữ liệu quality trống,
review/ticket/survey có dữ liệu, giữ cấu hình/quyền và tương thích schema trước quality.

Pipeline cuối: `cd hotel-booking && ./mvnw --batch-mode clean verify`, mất 4 phút
53 giây, PostgreSQL thật qua Docker (17.11/pgvector). Java local 21, compile target
17 như Phase 0; chưa chạy GitHub CI remote. Không chạy lại frontend vì Phase 2
không đổi frontend. ABSA có 41 test model thật pass ở đầu Phase 2.

Ba test browser skip do thiếu opt-in system property: `booking.policy.e2e`,
`assignment.e2e`, `review.e2e`; không phải skip do thiếu Docker. Chưa kiểm thử
browser/live e2e và không dùng kết quả này để kết luận UI/staging đã được xác minh.

Khi kết thúc suite lớn, Surefire ghi thông báo buộc JVM fork thoát sau timeout
shutdown 30 giây; log cho thấy các Spring context/Hikari pool đang đóng. Tất cả
JUnit đã hoàn tất không failure/error, Maven vẫn đóng gói và BUILD SUCCESS.
Ghi nhận giới hạn cleanup của môi trường test; chưa sửa cấu hình hoặc lifecycle
của các module PMS vì không có test failure hay bằng chứng lỗi runtime quality.

Log tạm: `/private/tmp/quality-phase2-backend.log`,
`/private/tmp/quality-phase2-backend-final.log`, `/private/tmp/quality-phase2-regression.log`,
`/private/tmp/quality-phase2-absa.log`.

### CHECKPOINT 2

Đã hoàn tất schema/seed và kiểm thử Phase 2. Người dùng duyệt CHECKPOINT 2 khi
yêu cầu tạo nhánh, commit và tiếp tục Phase 3. Báo cáo:
[PHASE-2-SCHEMA.md](PHASE-2-SCHEMA.md): mapping ưu tiên, membership QM riêng,
hash token, retry lease và dedup. Phase 3 được cho phép sau khi lưu Phase 0–2.
Migration và reset trên Testcontainers. Tại thời điểm CHECKPOINT 2, thay đổi
Phase 0–2 vẫn ở working tree.

## 30/11/2026 — Phase 3

Phase 0–2 được lưu tại commit `ffd28bf` trên nhánh `feat/quality-management` và
đã đẩy lên `origin`. Backend Phase 3 dùng prefix `${api.prefix:/api/v1}/quality`,
DTO `ApiResponse`/`PageResponse`, JWT PMS và membership QM riêng.
Migration mới `V202611292300__quality_notification_outbox.sql` bổ sung hàng đợi
gửi email. Script reset catalog vẫn khóa dữ liệu quality trước khi kiểm tra
và dừng khi có review, ticket hoặc khảo sát.

### Cấu hình và vận hành

- `QUALITY_ENABLED=true` bật job phân tích 30 giây, refresh view hằng giờ, luật
  tần suất hằng ngày và luật điểm giảm hằng tuần. API dùng quyền QM ngay khi
  có membership hợp lệ. Đặt `ABSA_BASE_URL` tới service đã bật thứ tự nhãn ở
  CHECKPOINT 1. Timeout tối đa 10 giây, có retry ngắn và circuit breaker.
- Worker claim tối đa 32 review với `FOR UPDATE SKIP LOCKED`. Một lượt HTTP
  gửi tối đa 8 văn bản và 800 đơn vị UTF-16, văn bản dài được chia đoạn rồi gộp
  ứng viên theo confidence. Lần phân tích đầu lỗi để lại trạng thái `FAILED`,
  thử lại tối đa 5 lần với khoảng chờ 30/60/120/240/480 giây. Claim có lease để
  lần chạy khác tiếp quản khi worker dừng. API phân tích lại giữ nhãn đã sửa.
- `LOW_RATING` tạo ticket tổng hợp ngay khi lưu review ở mức tối đa 3 sao.
  `CRITICAL_NEGATIVE` dùng mức HIGH và SLA 24 giờ. `MULTI_NEGATIVE` thêm lý do
  vào ticket tổng hợp đã tồn tại khi trùng review. Daily/weekly sử dụng những
  kỳ địa phương đã kết thúc và chỉ hoạt động sau khi QM_ADMIN nhập ngưỡng
  `count`, `days` hoặc `drop` trong màn cấu hình API.
- `QUALITY_NOTIFICATIONS_ENABLED=true` bật gửi qua SMTP hiện có của PMS, nhận
  từ `QUALITY_NOTIFICATIONS_FROM` hoặc `MAIL_FROM`. Outbox lưu ID ticket/người
  nhận và gửi mã ticket sau khi kiểm tra lại quyền. Zalo OA ở dạng stub theo PLAN.
- Người quản trị hệ thống cấp membership QM vào `qm_membership` cho tài khoản
  nhân viên PMS đang hoạt động. QM_ADMIN cấu hình và có phạm vi toàn khách sạn,
  QM_MANAGER thao tác nghiệp vụ toàn khách sạn, QM_DEPT_HEAD chỉ truy cập bộ
  phận tương ứng, QM_STAFF xử lý ticket được giao. Tài khoản PMS ADMIN quản lý
  tài khoản theo quy tắc PMS hiện có. Xem cách bootstrap tại
  [PHASE-2-SCHEMA.md](PHASE-2-SCHEMA.md).

### Hợp đồng nhập liệu và báo cáo

- `POST /reviews/import` nhận trường multipart `file` (CSV UTF-8, XLS hoặc XLSX).
  Tiêu đề cần `text` hoặc `rating`; cột tùy chọn gồm `stay_date` ISO, `source`,
  `external_id`, `room_no`, `lang`, `guest_name`. Giới hạn 1 MiB và 1.000 bản
  ghi. Import theo một transaction và trả số dòng đã xử lý. Tệp giống hệt
  gửi lại được dedup theo mã nguồn hoặc hash tệp và thứ tự bản ghi.
- Sign webhook bằng HMAC-SHA256 với `QUALITY_WEBHOOK_SECRET`. Giá trị ký là tên
  nguồn đúng theo path, tiếp theo một byte LF và body JSON nguyên gốc. Gửi
  header `X-Quality-Signature: sha256=<hex>`. Cần `externalId` ổn định cho
  OTA_BOOKING, AGODA, GOOGLE hoặc FACEBOOK. Khi bỏ trống secret, endpoint từ chối
  nhận webhook.
- `GET/POST /public/surveys/{token}` dùng token ngẫu nhiên đã hash trong DB,
  gắn với booking CHECKED_OUT. POST khóa token và dùng một lần trong cùng
  transaction ghi review. API phát hành và gửi link sau checkout thuộc Phase 4.
- `GET /reports` xem dữ liệu và `GET /reports/export` nhận `type=weekly|monthly`,
  `format=xlsx|pdf`, `to=YYYY-MM-DD` tùy chọn. Tuần là 7 ngày kết thúc tại
  `to`; tháng tính từ đầu tháng tới `to`. PDF nhúng phông Noto Sans theo OFL
  từ [commit đã ghim](https://github.com/notofonts/noto-fonts/tree/ffebf8c1ee449e544955a7e813c54f9b73848eac/hinted/ttf/NotoSans).
- Backend che tên biết từ booking hoặc trường `guestName` (tùy chọn, chỉ dùng
  để che), email, số điện thoại và các mẫu tên phổ biến. `text_raw` để NULL.
  Mẫu nhận diện có thể bỏ sót tên tự do thiếu ngữ cảnh, vì vậy nguồn dữ liệu
  có tên khách nên truyền tên qua metadata hoặc che trực tiếp trước khi gửi.

### Kiểm thử

| Hạng mục | Kết quả |
| --- | --- |
| Backend `clean verify` | BUILD SUCCESS, 1.178/1.178 test, gồm cả ba luồng Playwright đặt phòng, gán phòng và đánh giá. Đóng gói Spring Boot và Spotless pass. |
| Quality với PostgreSQL Testcontainers và WireMock | 29/29 test, gồm migration/reset, RBAC, lỗi và retry ABSA, restart claim, sửa nhãn, email outbox, webhook, import, khảo sát một lần và đọc lại PDF/XLSX |
| JaCoCo package `quality` | 90,39% line coverage (1.345/1.488), vượt ngưỡng 70% |
| Frontend | 533/533 test, format check, lint và build pass |
| ABSA offline với snapshot đã ghim | 41/41 test, coverage Python 98% |
| Hai API overview + trend với 50.000 review và 150.000 nhãn mẫu | 203,42 ms tổng qua MockMvc, sau khi refresh materialized view |

Chạy smoke test FastAPI offline với hai câu mẫu. `/health` và `/v1/analyze`
trả cùng model revision, dự đoán vệ sinh phòng tiêu cực cho câu đã biết.
Lượt đầu của bộ test Java phát hiện lỗi ký tự có dấu trong PDF. Sau khi sửa
kiểm tra glyph, test đọc nội dung từ file PDF đã pass.

Script Playwright gán phòng đợi phản hồi tạo phương án trước bước đổi lịch,
để kiểm tra phương án hết hiệu lực trên đúng phiên bản vừa tạo. Fixture kiểm
tra giới hạn batch dùng thời điểm đến hạn trong quá khứ để ổn định khi đồng hồ
PostgreSQL container và JVM lệch nhau ở thời điểm insert.

Lượt bàn giao chạy bằng Maven `clean verify` với các cờ
`-Dbooking.policy.e2e=true -Dassignment.e2e=true -Dreview.e2e=true`, mất 6 phút
34 giây. Log tại `/private/tmp/quality-phase3-delivery-verify.log`, báo cáo
coverage tại `hotel-booking/target/site/jacoco/index.html`. Toàn bộ migration
trong bộ test chạy trên cơ sở dữ liệu tạm. Kiểm thử SMTP dùng mock, còn kiểm
thử tải đo API qua MockMvc trên dữ liệu mẫu.

## 30/11/2026 — Phase 4

Backend Phase 3 đã được push tại commit `67fb7ae` trên nhánh
`feat/quality-management`. Phase 4 tích hợp nguồn review như sau.

- Migration `V202611302000` thêm nguồn ZALO và hàng đợi mời khảo sát.
  Trigger theo dõi booking chuyển sang `CHECKED_OUT` trong cùng transaction.
  Cả trả phòng thường và trả phòng sớm đi qua cùng điểm tích hợp. Mỗi booking
  có một mục trong outbox. Job SMTP có lease, retry và chỉ lưu hash của token.
- Bật gửi email bằng `QUALITY_SURVEY_ENABLED=true`, đặt
  `QUALITY_SURVEY_FRONTEND_URL` là URL frontend và
  `QUALITY_SURVEY_SIGNING_KEY` là khóa bí mật ít nhất 32 byte. Sử dụng SMTP
  hiện có và `QUALITY_NOTIFICATIONS_FROM`. Email ưu tiên khách chính, sau đó
  người liên hệ của đơn hoặc tài khoản khách đặt phòng. Mục hết hạn hoặc thiếu
  địa chỉ nhận được đánh dấu `SKIPPED`. Giữ ổn định khóa trong thời gian hàng
  đợi còn xử lý vì job cần tái tạo cùng URL khi retry.
- Link khảo sát có hiệu lực bảy ngày và dùng được một lần. Trang công khai
  `/s/#<token>` hỗ trợ tiếng Việt và tiếng Anh. Token trong fragment tránh
  đưa token vào đường dẫn HTTP của trang. Frontend gửi token qua header
  `X-Quality-Survey-Token` đến `/api/v1/quality/public/surveys`. API dạng
  `/public/surveys/{token}` của Phase 3 vẫn tương thích.
- Trang `/quality/import` dành cho QM_ADMIN/QM_MANAGER. API preview nhận
  multipart `file`, trả tên cột đã che, số dòng và gợi ý ánh xạ. API import
  nhận thêm part JSON `mapping` gồm khóa nghiệp vụ và chỉ số cột bắt đầu từ 0.
  Ví dụ `{"text":0,"rating":1,"review_date":2,"source":3}`. Giữ tương thích tệp
  theo tiêu đề chuẩn. `review_date` là ngày dùng để thống kê, `stay_date` là
  ngày lưu trú. Một dòng không hợp lệ làm rollback cả tệp.
- Adapter webhook tổng quát nhận Facebook, Zalo, Agoda, Google và OTA_BOOKING.
  HMAC-SHA256 của tên nguồn, byte LF và body nguyên gốc giữ như Phase 3.
  Adapter gửi JSON với `externalId` ổn định và có thể gửi `reviewDate` ISO.
  Tên nguồn và mã đánh giá là khóa chống trùng.
- `absa-service/scripts/seed_from_vlsp.py` lấy mẫu nhãn từ split train của
  snapshot VLSP đã ghim checksum. Nội dung demo là tiếng Việt tổng hợp từ
  nhãn, tránh đưa nguyên văn nhận xét gốc vào cơ sở dữ liệu và dashboard.
  Ngày trải ngẫu nhiên trong sáu tháng, mã ổn định để chạy lại. Có thể xuất
  CSV hoặc nạp thẳng bằng API với token từ `QUALITY_SEED_TOKEN`.
  [Nguồn dataset VLSP](https://huggingface.co/datasets/visolex/VLSP2018-ABSA-Hotel).

### Kiểm thử

| Hạng mục | Kết quả |
| --- | --- |
| Backend `clean verify` | 1.183/1.183 test, gồm Playwright đặt phòng, gán phòng và đánh giá. Đóng gói, Spotless và ngưỡng JaCoCo đều pass. |
| Quality API | 14 test tích hợp, gồm gửi lại cùng link khi lỗi SMTP, token một lần, xác thực webhook Zalo, import theo ánh xạ và nạp lại 500 review lịch sử. |
| Hồi quy reset catalog sau khi bảo vệ outbox khảo sát | 14/14 test pass, gồm ca chặn reset khi mới có lời mời trong hàng đợi. |
| Coverage Java package `quality` | 90,68% line coverage (1.499/1.653). |
| Frontend | 536/536 test, format check, lint và build pass. |
| ABSA và script seed | 44/44 test với model đã ghim chạy offline. Sinh 500 mã riêng, trải trên 177 ngày từ 30/05 đến 30/11/2026. |

Luồng checkout thật trong Testcontainers kiểm tra outbox được ghi cùng
transaction và rollback khi checkout thất bại. SMTP dùng mock, webhook dùng
dữ liệu kiểm thử tự ký. Dữ liệu demo được sinh ra tệp tạm, kiểm thử API nạp
500 dòng riêng trong Testcontainers. Log Maven tại
`/private/tmp/quality-phase4-full-verify.log`. Surefire có cảnh báo timeout
khi đóng JVM sau khi toàn bộ JUnit đã kết thúc. Maven vẫn hoàn tất đóng gói
và trả exit 0.

## 30/11/2026 — Phase 5, trước CHECKPOINT 3

Phase 4 đã được push tại commit `28ba580` trên nhánh `feat/quality-management`.

- `/quality` có năm KPI so với kỳ liền trước cùng độ dài. Ticket mở và quá
  SLA của kỳ cũ lấy theo trạng thái tại cuối kỳ. Bản đồ nhiệt theo khía cạnh
  hoặc bộ phận, biểu đồ điểm và số review, trích đoạn tiêu cực và cảnh báo gần
  nhất cùng dùng phạm vi QM. Chọn một ô bản đồ nhiệt để mở tóm tắt và truy
  cập review liên quan trong tuần đó.
- `/quality/reviews` có lọc theo ngày, nguồn, cảm xúc, khía cạnh, bộ phận, số
  sao và tìm nội dung. Khoảng thời gian dùng chung với tổng quan được lưu
  trong URL. Drawer hiển thị nội dung đã che, booking, phòng, nhãn, confidence
  và ticket liên quan. Nhãn dưới 70% chưa xác nhận có viền đứt và ghi chú.
- QM_ADMIN và QM_MANAGER có thể nhập review, yêu cầu phân tích lại và lưu bản
  nháp phản hồi. Trưởng bộ phận xem, sửa nhãn và tạo ticket trong phạm vi được
  cấp. Bản nháp dùng version riêng để chặn ghi đè và áp dụng cùng quy tắc
  che thông tin của Quality. Việc gửi phản hồi cho khách thực hiện qua kênh gốc.
- Endpoint dashboard bổ sung so sánh, heatmap, xu hướng và cảnh báo trong một
  response. Endpoint inbox giữ định dạng cũ khi không bật `includeSummary`.
  Phân quyền và lọc dữ liệu được thực hiện tại backend.

### Tạo preview với dữ liệu demo

1. Sinh CSV từ snapshot VLSP đã ghim bằng
   `cd absa-service && .venv/bin/python -m scripts.seed_from_vlsp --output /tmp/quality-demo.csv`.
2. Chạy `npm run build` trong `client`. Từ `hotel-booking`, chạy
   `./mvnw -Dquality.e2e=true -Dtest=QualityBrowserIntegrationTest -Dquality.seed.csv=/tmp/quality-demo.csv -Dquality.screenshots=../output/quality-checkpoint-3 test`.
   Nếu Chromium được cài ngoài cache Playwright mặc định, đặt
   `PLAYWRIGHT_CHROMIUM_EXECUTABLE` tới chương trình Chromium.
3. Preview dùng 500 câu demo tổng hợp và nhãn VLSP trong Testcontainers.
   Luồng phân tích review mới chạy qua worker thật và endpoint ABSA WireMock.

### Xác minh trước khi duyệt

- Chromium đi qua nhập review, worker phân tích, ticket tự động, sửa nhãn,
  lưu bản nháp, tạo ticket thủ công và cập nhật ticket tự động đến RESOLVED
  qua API. Luồng khảo sát công khai gửi một lần. Cửa sổ review được kiểm tra
  tại 390 px và trang giữ nguyên chiều rộng viewport.
- Frontend pass 540/540 test, format check, lint và build. ABSA pass 44/44
  test với model đã ghim chạy offline. Request dashboard với 50.000 review
  và 150.000 nhãn mẫu mất 160,62 ms qua MockMvc.
- Maven chạy 1.187 test, 1.186 pass và có một timeout ở Playwright gán phòng.
  Artifact chẩn đoán xác nhận nút gợi ý đang hiển thị và đã bật, nhưng locator
  tên chính xác không tìm được nút sau cập nhật. Đã sửa script đợi lịch làm mới,
  chọn nút theo chữ hiển thị và kích hoạt bằng bàn phím. Lượt `verify` riêng
  của gán phòng pass, đóng gói và Spotless pass. JaCoCo Quality đạt 91,44%
  line coverage (1.634/1.787).
- Kiểm tra điều hướng bàn phím trên bản đồ nhiệt. Tỷ lệ tương phản của chữ
  trên các nhãn và màu chữ phụ đã đo từ 6,20:1 đến 9,02:1. Chưa thực hiện
  kiểm toán WCAG AA toàn ứng dụng.

### CHECKPOINT 3

- [Tổng quan chất lượng](../../output/quality-checkpoint-3/tong-quan.png)
- [Hộp thư review](../../output/quality-checkpoint-3/hop-thu-review.png)
- [Chi tiết review](../../output/quality-checkpoint-3/chi-tiet-review.png)
- [Chi tiết review trên mobile](../../output/quality-checkpoint-3/chi-tiet-review-mobile.png)

Phạm vi bàn giao gồm hai màn hình đầu cùng drawer. Màn quản lý ticket và
trang chi tiết khía cạnh đầy đủ sẽ thực hiện sau khi duyệt giao diện theo PLAN.

## 30/11/2026 — Phase 5 sau CHECKPOINT 3

Người dùng đã duyệt để tiếp tục. Hai màn hình đầu và ảnh duyệt đã được push lên
`origin/feat/quality-management` ở commit `5c8d637`.

- Ticket có Kanban và bảng, bộ lọc ngày và bộ phận, SLA cập nhật mỗi 30 giây
  và cảnh báo khi còn dưới 4 giờ. Trang chi tiết có review gốc, phân công,
  nguyên nhân, biện pháp khắc phục, bình luận và nhật ký. API kiểm tra quyền
  theo từng ticket, phiên bản khi ghi và hai trường bắt buộc khi chuyển sang
  `RESOLVED`.
  `QM_STAFF` vào thẳng danh sách ticket được giao từ menu PMS.
- Chi tiết khía cạnh có phân bố cảm xúc, xu hướng tuần, review liên quan và
  thứ hạng phòng theo số lần được nhắc. Điểm trước và sau xử lý lấy từ nhãn
  trong hai cửa sổ 30 ngày quanh ngày giải quyết. Bỏ qua chính ngày giải quyết
  và hiển thị trạng thái thiếu dữ liệu khi một bên chưa có nhãn.
- Chất lượng theo phòng hiển thị lưới theo tầng và gắn cờ nếu có từ ba review
  phàn nàn trong 30 ngày gần nhất. Báo cáo tuần và tháng dùng cùng khoảng
  ngày cho bản xem trước và tệp PDF/Excel.
- `QM_ADMIN` chỉnh tên và bộ phận của khía cạnh, cờ critical và active,
  cấu hình luật và xem số lần khớp trong 30 ngày qua bằng nhãn hiện tại,
  trước khi gộp cảnh báo trùng. Có trạng thái và phiên bản ABSA. Email có
  công tắc được lưu trong DB, tạm dừng gửi nhưng giữ hàng đợi và vẫn phụ
  thuộc cấu hình SMTP ở máy chủ. Zalo OA hiển thị trạng thái chưa kết nối
  theo phạm vi stub của PLAN.
- Khảo sát công khai có gợi ý theo chủ đề tiếng Việt và tiếng Anh, số sao,
  nhận xét tự do và xác nhận sau khi gửi. Luồng dùng lại token một lần của
  Phase 4.

### Kiểm thử

- Playwright dùng 500 review seed và PostgreSQL Testcontainers. Kịch bản tạo
  review, chờ phân tích và ticket tự động, mở ticket từ review, kiểm tra hai
  trường bắt buộc, lưu bằng Enter ở chiều rộng 390 px và đăng bình luận.
  Kịch bản cũng chuyển chế độ xem bảng, mở các màn hình mới, tải Excel, xem
  trước luật cảnh báo và gửi khảo sát sau khi đổi giữa hai ngôn ngữ.
- Kiểm thử tích hợp đối chiếu điểm khía cạnh trước và sau xử lý, quyền xem
  nhân sự, bộ lọc ticket, lịch sử phân công, giới hạn quản trị và việc giữ
  hàng đợi khi tạm dừng email. API tổng quan và xu hướng cho 50.000 review
  mất 213,51 ms trong lượt kiểm thử hồi quy local.
- Hai dịch vụ được xác minh tại local. Playwright dùng ABSA mô phỏng qua
  WireMock. Bộ kiểm thử ABSA chạy model thật đã ghim và đạt 44/44.
- Maven `clean verify` với Testcontainers và bốn bộ Playwright Quality,
  booking, gán phòng và review đạt 1.189/1.189 bài kiểm thử, không bỏ qua.
  Đóng gói và Spotless thành công. JaCoCo Quality đạt 92,07% line coverage
  (1.754/1.905). Surefire ghi thông báo dừng JVM sau thời hạn 30 giây
  trong lúc kết thúc. Maven trả mã 0 và báo `BUILD SUCCESS`.
- Frontend đạt 542/542 bài kiểm thử ở 82 tệp. Build, ESLint và Prettier
  đều thành công.
- Các cặp màu chữ chính, chữ phụ, liên kết và nhãn trạng thái mới đã đo từ
  5,92:1 đến 15,18:1. Kiểm thử bàn phím và mobile đã chạy. Kiểm toán WCAG AA
  toàn ứng dụng và demo staging vẫn chưa thực hiện.

## 30/11/2026 — Phase 6

Đã push phần hoàn thiện Phase 5 lên `origin/feat/quality-management` ở
commit `a42c01b` trước khi bắt đầu Phase 6.

- Thêm `docker-compose.quality.yml` cho ABSA với health check, 2 CPU và
  2 GiB RAM. ABSA chạy trong mạng nội bộ. Backend khởi động theo các
  dependency PMS hiện có và kết nối ABSA qua DNS Compose.
- Cập nhật mẫu biến môi trường và cấu hình Spring cho lịch worker,
  cảnh báo, thống kê, gửi thông báo, khảo sát và lấy mẫu metric.
- Actuator có ba gauge lấy mẫu từ PostgreSQL và một timer HTTP theo
  kết quả từng lần gọi ABSA. Giữ quyền quản lý Actuator hiện có. Log
  Quality dùng trường có cấu trúc và ghi mã lỗi, ID nội bộ hoặc mẫu route.
- Bổ sung [hướng dẫn vận hành](README.md), [hướng dẫn quản lý](USER_GUIDE.md)
  và [cách xuất phản hồi để hiệu chỉnh model](RETRAIN.md).

### Demo local và kiểm thử

- Docker Compose xác nhận health, 2 CPU, 2 GiB RAM và giới hạn bộ
  nhớ kèm swap 2 GiB. Kiểm tra overlay xác nhận cổng ABSA nội bộ
  và PMS khởi động độc lập với health của ABSA.
- Playwright dùng PostgreSQL Testcontainers, 500 review seed và ABSA thật
  với model đã ghim. Với lịch worker 30 giây, review mẫu được phân tích
  sau 25,9 giây. Luồng tạo ticket tự động, xử lý ticket và khách gửi khảo
  sát đã qua. Bộ đo API tổng quan và xu hướng với 50.000 review trong
  lần verify local ghi nhận 243,72 ms.
- Truy vấn mẫu xuất feedback chạy thành công ở chế độ chỉ đọc trên
  PostgreSQL của stack test. Kiểm tra API Actuator xác nhận không truy cập
  được khi chưa xác thực và role quản lý nhận đúng số liệu.
- Stack Compose test riêng dùng image ABSA hiện có, gói Spring vừa build
  và client vừa build. Khi dừng ABSA, frontend, health PMS và API chính
  sách lưu trú vẫn trả thành công. Review mẫu chuyển sang `FAILED` với
  lịch retry. Sau khi bật lại ABSA, chính review đó chuyển sang
  `ANALYZED` và tạo đúng một ticket vệ sinh. Log JSON có sự kiện
  `analysis_failed` với mã `ABSA_UNAVAILABLE`.
- Maven `clean verify` đạt 1.190/1.190 bài kiểm thử, gồm Playwright
  Quality, đặt phòng, gán phòng và review. Đóng gói và Spotless pass.
  JaCoCo Quality đạt 91,36% line coverage (1.787/1.956). Surefire ghi
  thông báo dừng JVM sau 30 giây ở bước kết thúc, Maven báo `BUILD SUCCESS`.
- Client đạt 542/542 bài kiểm thử với build, ESLint và Prettier pass.
  ABSA đạt 44/44 bài kiểm thử với model offline đã ghim.

### CHECKPOINT 4

Đã diễn tập trên hai stack local cô lập dùng dữ liệu kiểm thử. Repo chưa có
đích triển khai staging chính thức. Mốc duyệt tại staging chính thức vẫn
cần URL và quyền triển khai của môi trường đó trước khi đưa lên production.

### Rà soát trước khi vào staging

- Người dùng chọn staging chính thức cho CHECKPOINT 4. Đã kiểm tra workflow
  và nhánh remote. Cần địa chỉ staging và quy trình triển khai của môi
  trường đó để chạy demo.
- Chuẩn hóa ký tự định dạng ẩn và khoảng trắng Unicode trước khi che PII.
  Kiểm thử hồi quy dùng review có tên, email chứa zero-width space và số
  điện thoại dùng khoảng trắng hẹp hoặc không ngắt. Database, request
  tới ABSA, log Quality và chi tiết review đã được kiểm tra với dữ liệu giả.
- Chỉnh độ tương phản cho liên kết, nhãn khảo sát, trạng thái rỗng và
  viền cột trong biểu đồ. Đặt tên truy cập cho nhóm nút chọn ngày. Axe kiểm tra
  14 trạng thái của module Quality và khảo sát. Phạm vi gồm màu văn bản
  và kiểm thử tự động, cùng luồng bàn phím mở chi tiết heatmap và xử lý
  ticket trên mobile.
- Thêm partial index trên nhãn tiêu cực. Playwright với 50.000 review
  ghi nhận dashboard hiển thị sau 668 ms từ lúc trình duyệt điều hướng
  trong lượt cuối, so với 1.940 ms ở lượt trước.
  API dashboard đo riêng trong kiểm thử tích hợp đạt 97,01 ms. Cách chạy
  lại phép đo và axe được ghi trong [hướng dẫn vận hành](README.md).
- Maven `clean verify` đạt 1.190 bài kiểm thử, không bỏ qua, gồm bốn bộ
  Playwright. JaCoCo Quality đạt 91,57% line coverage (1.793/1.958).
  Surefire ghi thông báo dừng JVM sau 30 giây ở bước kết thúc, Maven báo
  `BUILD SUCCESS`. Frontend đạt 542 bài kiểm thử, sau đó chạy lại tám bài
  tập trung cho Quality trên bản chỉnh sửa cuối.
- Playwright với axe-core 4.10.3 đạt 0 lỗi tự động ở 14 trạng thái đã quét.
  Ô heatmap trống và số sao dùng văn bản dành cho trình đọc màn hình.
  Kiểm tra thủ công độ tương phản của liên kết, chữ phụ và viền cột cho
  tỷ lệ thấp nhất lần lượt là 8,40:1, 5,66:1 và 3,86:1. Axe vẫn đánh dấu
  một số vùng bảng cuộn và điều khiển Ant Design cần xác minh thủ công.

### Quyền Chất lượng mặc định cho MANAGER

- Theo yêu cầu người dùng, tài khoản PMS `MANAGER` đang hoạt động và chưa có
  membership Quality được nhận scope `QM_MANAGER` khi truy cập. Menu hiện theo
  kết quả `/api/v1/quality/me`, cho phép xem dashboard, nhập review, xử lý ticket
  và xuất báo cáo. Quyền cài đặt vẫn cần `QM_ADMIN`.
- Membership đã có được ưu tiên; membership bị tắt, bộ phận bị tắt, tài khoản
  ngừng hoạt động và role PMS đã bị thu hồi không được vượt qua bằng quyền
  mặc định. Role `ADMIN` và nhân viên chưa có membership không nhận quyền này.
- Kiểm thử: `QualityBackendIntegrationTest` đạt 23/23, gồm bốn bài mới về
  quyền mặc định và các giới hạn truy cập. Hai bộ Vitest cho menu dashboard
  và workspace Quality đạt 25/25. ESLint, Prettier và Spotless cho các file
  chỉnh sửa đạt yêu cầu.
- Local `.env` bổ sung `QUALITY_ENABLED=true` và thứ tự nhãn đã duyệt
  `ABSA_LABEL_ORDER=POSITIVE,NEGATIVE,NEUTRAL` để worker chạy và model thoát
  trạng thái `awaiting_label_confirmation`. Không đổi revision model.
- Đã build và cập nhật backend local, khởi động lại ABSA với cấu hình trên
  và nạp lại Nginx. Backend cùng ABSA đều healthy; health model trả `ready`
  và `labels_configured=true`. Chrome headless trên `localhost:5173` xác nhận
  một MANAGER chưa có membership nhận HTTP 200 với scope `QM_MANAGER`, thấy
  menu **Chất lượng** và mở được form **Nhập review**; không lưu review mới.

### Cầu nối đánh giá PMS sang phân tích AI

- Theo yêu cầu người dùng, thêm `QualityPmsReviewSync` trước bước claim của
  worker Quality. Mỗi lượt nhập tối đa 32 đánh giá khách đã commit, chưa xóa
  và chưa có bản `PMS_REVIEW`; áp dụng cho cả dữ liệu cũ và comment mới.
- Giữ `external_id` bằng UUID review gốc, thời điểm gửi, booking, phòng đã
  giao và ngày checkout. Tái sử dụng luồng che PII và luật cảnh báo hiện có.
  Khóa source và unique key ngăn nhập trùng khi chạy lại hoặc chạy đồng thời.
  Không sửa luồng gửi comment của khách và không gọi AI trong request đó.
- Lỗi nhập batch rollback và được thử lại ở lượt worker kế tiếp; các review
  Quality đã có vẫn tiếp tục được phân tích. Chạy lại không đặt lại nhãn
  đã sửa tay, trạng thái phân tích hoặc ticket của review đã đồng bộ.
- `QualityBackendIntegrationTest` đạt 30/30, gồm 7 bài mới: gửi comment qua
  API khách rồi phân tích/tạo ticket, backfill giữ timestamp và che PII,
  bỏ qua review đã xóa và nhận review chỉ có số sao, giới hạn batch 32,
  hai worker đồng thời, review rollback không được nhập, và phục hồi sau
  lỗi đồng bộ mà không chặn hàng đợi Quality. Spotless và diff check pass.
- Đã build và cập nhật backend Docker local, nạp lại Nginx. Review khách
  hiện có được tự backfill thành `ANALYZED`, giữ đúng timestamp và booking.
  Model thật trả `ROOMS#CLEANLINESS=NEGATIVE` (0,72636) và
  `SERVICE#GENERAL=POSITIVE` (0,99024), tạo một ticket. Truy vấn đối chiếu
  xác nhận không còn review khách chưa đồng bộ. Không thêm review giả vào
  database local để xác minh triển khai.

### Xóa bộ bình luận thử theo yêu cầu

- Đã xóa đúng 80 review có reviewer test và booking mã `AI-RV-…`, 80 bản
  `PMS_REVIEW` tương ứng, 80 ticket cùng nhãn AI, sự kiện và thông báo liên
  quan. Xóa thêm 80 booking giả và tài khoản mẫu không còn được sử dụng.
- Thực hiện trong một transaction, khóa theo bộ seed và thống kê; đối chiếu
  toàn bộ nội dung review và ticket ngoài bộ mẫu để bảo đảm giữ nguyên.
  Materialized view đã được refresh. Sau cleanup còn một review khách,
  một review Quality, hai nhãn khía cạnh và một ticket gốc.

### Bộ đánh giá đa khía cạnh theo từng phòng

- Theo yêu cầu người dùng, soạn 180 bình luận riêng biệt cho 36 phòng thực tế,
  đúng 5 ca/phòng. Mỗi phòng có ca tích cực, tiêu cực, trái chiều, trung tính
  và câu khó; toàn bộ 180 nội dung khác nhau, không chỉ thay số phòng.
- Chủ đề gồm phòng, vệ sinh, giường và tiện nghi, tiếng ồn, Wi-Fi, thái độ
  nhân viên, món ăn, đồ uống, vị trí, giá, hồ bơi, sảnh, bãi xe và phòng tập.
  Ca khó có phủ định, nói mỉa, tiếng Việt không dấu, viết tắt, emoji,
  diễn biến theo thời gian, nhiều người đánh giá và số sao trái với nội dung.
- Corpus được lưu trong `fixtures/room-review-cases.csv`; ý nghĩa dự kiến
  là tham chiếu cần người duyệt, không được đưa vào nhãn model. Phiếu chấm
  tay riêng được xáo thứ tự và ẩn số sao, loại ca, tham chiếu cùng dự đoán AI.
  Script `prepare-quality-room-reviews.py` xuất kết quả model thật để ghép
  theo mã ca, gồm tên khía cạnh tiếng Việt, confidence và phiên bản model.
- Đã kiểm tra cú pháp Python, kiểm tra đủ 5 ca/phòng và nội dung không trùng.
  Giao dịch nạp đầy đủ được chạy thử rồi rollback trước khi lưu thật. Đã
  nạp 180 source review và booking giả `AI-RM-…` có số tiền bằng 0, gắn đúng
  từng phòng. Chạy lại ghi thêm 0 tài khoản, 0 booking và 0 review.
- Worker và model thật đã phân tích đủ 180/180, không có review `FAILED`;
  đối chiếu database xác nhận đủ 5 review ở cả 36 phòng. Đã xuất
  `fixtures/room-review-model-results.csv` và xác minh đủ 180 ID nguồn,
  180 ID Quality riêng biệt, phiên bản model và confidence hợp lệ. Cột
  nhận xét của con người để trống; không coi `ANALYZED` là nhãn đúng.

### Đọc bình luận trực tiếp từ phòng

- Mỗi thẻ ở **Theo phòng** mở bảng bình luận bên cạnh, giữ nguyên phòng và
  khoảng ngày trên URL. Hiển thị toàn văn, số sao, thời điểm, trạng thái,
  nhãn AI, confidence và trạng thái ticket; phân trang 15 bình luận/lượt.
  Có thể mở chi tiết review và ticket rồi đóng để trở lại danh sách phòng.
- API hộp thư thêm bộ lọc `roomId` theo UUID phòng vật lý; vẫn kết hợp
  khoảng ngày, phân trang và phạm vi quyền bộ phận hiện có. Không tìm theo
  chuỗi số phòng trong nội dung bình luận.
- Sửa lỗi che nhầm chuỗi số trong UUID nguồn PMS thành số điện thoại.
  Chỉ giữ nguyên UUID hợp lệ của nguồn `PMS_REVIEW`; nội dung và các mã
  ngoài định dạng này vẫn qua bộ che dữ liệu cá nhân.
- `QualityBackendIntegrationTest` đạt 33/33, gồm bộ lọc phòng/ngày/phân
  trang, giới hạn quyền và hồi quy UUID. Workspace Vitest đạt 8/8; build,
  ESLint, Prettier, Spotless và diff check đạt yêu cầu.
- Đã cập nhật backend/frontend Docker local (healthy). Chrome với tài khoản
  MANAGER demo đăng nhập thông thường xác nhận phòng 201 và 202 đều có đúng
  5 bình luận trong kỳ; mở bằng bàn phím, xem chi tiết/ticket rồi quay lại,
  tải lại URL và kỳ không có dữ liệu đều đúng. Màn hình 390px không tràn
  nội dung; nhãn khía cạnh dài xuống dòng. Không sửa review, nhãn hay ticket.
- Theo phản hồi giao diện, bỏ dòng **Xem bình luận** trong ô phòng và
  khôi phục cách giãn nội dung như ban đầu; toàn ô vẫn bấm được để mở bảng
  bình luận. Chrome đối chiếu đủ 36 ô với bố cục gốc, chiều rộng/chiều cao
  khớp trong sai số dưới 1px. Vitest 8/8 và frontend build đạt; đã cập nhật
  frontend Docker local và kiểm tra lại mở/đóng bình luận trên desktop/mobile.
