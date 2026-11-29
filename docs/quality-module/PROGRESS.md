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
hash token, retry lease và dedup. Phase 3 được cho phép sau khi lưu Phase 0–2. Không apply migration/reset
vào database ứng dụng; chỉ Testcontainers. Không commit/push.
