# Phase 1 — ABSA service và CHECKPOINT 1

Ngày: 29/11/2026 (Asia/Ho_Chi_Minh). Người dùng cho tiếp tục Phase 1 sau báo cáo
Phase 0. Trạng thái: đã triển khai và kiểm thử Phase 1. Người dùng duyệt CHECKPOINT 1
ngày 29/11/2026 khi cho tiếp tục Phase 2; index 0,1,2 = POSITIVE, NEGATIVE, NEUTRAL.

## Phạm vi đã thực hiện

- Tạo `absa-service`: FastAPI, cấu hình môi trường, model load một lần, health,
  endpoint batch tối đa 32 text, DTO, preprocessing/chunk/merge và xử lý lỗi.
- Thêm script tải snapshot model/dataset có checksum, hiệu chỉnh nhãn và benchmark
  CPU local/container. Các trọng số/dataset/virtualenv không đưa vào Git.
- Dockerfile nhiều stage, PyTorch CPU, tải model trong build, runtime offline,
  user 10001 và healthcheck. Không có dependency tải model khi nhận review.
- Test unit/endpoint và model thật; workflow CI mới riêng cho service.
- Không thay module cũ, schema PMS, cấu hình Spring hoặc frontend. Script seed
  VLSP của Phase 4 và Compose của Phase 6 chưa triển khai.

## Model và audit custom code

Model: `visolex/visobert-absa-hotel`.
Revision duy nhất: `91153b139fdd48e90a097c8b083d9e64a6a25a3d`.
Đã đối chiếu Git blob SHA-1 của Python/config/tokenizer và LFS SHA-256 của trọng
số với cây file Hugging Face tại đúng revision; lưu SHA-256 từng file trong
[model-lock.json](../../absa-service/model-lock.json). Các file thực thi được
đọc toàn bộ: `__init__.py` và `models.py` (978 dòng).

Nguồn: [cây file model tại revision đã ghim](https://huggingface.co/visolex/visobert-absa-hotel/tree/91153b139fdd48e90a097c8b083d9e64a6a25a3d).

Audit phát hiện hai vấn đề cần xử lý trước khi đo/hiệu chỉnh:

1. `model.safetensors` chỉ chứa trọng số backbone; không có lớp
   `sentiment_classifiers`. Full checkpoint `pytorch_model.bin` có 267 tensor,
   trong đó 68 tensor weight/bias cho 34 classifier. Không được suy ra model ABSA
   đã nạp đúng chỉ từ việc backbone nạp thành công.
2. `TransformerForABSA.from_pretrained` upstream nạp state với `strict=False`,
   có nhánh bỏ qua head khi không có file local và catch exception rồi tiếp tục.
   Factory còn có đường tải các base model khác không được pin. Runtime mới không
   sử dụng loader/factory này.

Runtime kiểm tra checksum trước khi thực thi custom code; dùng
`AutoModel.from_config(..., trust_remote_code=True, code_revision=<hash>)` với
config local để khởi tạo đúng lớp đã audit. Sau đó nạp full checkpoint đã xác minh
bằng `torch.load(weights_only=True, mmap=True, map_location="cpu")` và
`load_state_dict(strict=True)`. Lỗi checksum/kích thước/khóa trọng số khiến model
không sẵn sàng; không dùng classifier ngẫu nhiên. Tokenizer chỉ đọc local,
không trust custom tokenizer. Test đã đối chiếu **tất cả 267 tensor** với checkpoint.

`MODEL_REVISION` bắt buộc trùng manifest; branch/tag/revision khác bị từ chối.
Không tự cập nhật model. Việc thay revision sau này cần audit và hiệu chỉnh lại.

## Hiệu chỉnh nhãn

Dataset: `visolex/VLSP2018-ABSA-Hotel`.
Revision: `233c808b594a0577a39f7a2c81cdfaeedc8400e6`.
CSV SHA-256: `d65c7802690b6b86073e7fd03b0ae2328762b6be1077759aec30609231388cd5`.
Có 3.000 train, 2.000 dev, **600 test**; chỉ test được dùng tính F1. Manifest:
[dataset-lock.json](../../absa-service/dataset-lock.json).
Encoding CSV: 0=NONE, 1=POSITIVE, 2=NEGATIVE, 3=NEUTRAL; khác index logits model.
[Dataset card](https://huggingface.co/datasets/visolex/VLSP2018-ABSA-Hotel/blob/233c808b594a0577a39f7a2c81cdfaeedc8400e6/README.md).

Model card mâu thuẫn giữa phần mô tả nhãn và ví dụ inference. Đã chạy 20 probe
tổng hợp và đánh giá đủ sáu hoán vị trên 600 test × 34 aspect, với preprocessing
của service và threshold 0,5. Macro-F1 dưới đây là trung bình F1 của ba cảm xúc;
NONE vẫn đóng góp false positive/negative, không được dùng để làm tăng điểm.

| Thứ tự index 0,1,2 | Macro-F1 ba cảm xúc | Micro-F1 ba cảm xúc |
| --- | ---: | ---: |
| POSITIVE, NEGATIVE, NEUTRAL | **0,495465** | **0,723552** |
| POSITIVE, NEUTRAL, NEGATIVE | 0,284897 | 0,602525 |
| NEUTRAL, NEGATIVE, POSITIVE | 0,205160 | 0,148019 |
| NEGATIVE, POSITIVE, NEUTRAL | 0,057281 | 0,021768 |
| NEUTRAL, POSITIVE, NEGATIVE | 0,026343 | 0,030475 |
| NEGATIVE, NEUTRAL, POSITIVE | 0,025529 | 0,018285 |

Với thứ tự tốt nhất, F1 NEGATIVE=0,549172, NEUTRAL=0,136054,
POSITIVE=0,801170. Neutral yếu; kết quả không đủ để bỏ luật LOW_RATING trong
PLAN. Không cam kết F1 bằng con số model card vì quy trình threshold/chunk/mask
và cách lấy trung bình của phép đo này được xác định riêng.

Đề xuất để người duyệt xác nhận:

```text
index 0 = POSITIVE
index 1 = NEGATIVE
index 2 = NEUTRAL
index 3 = NONE
```

Báo cáo máy đọc, 20 probe, confusion matrix, support và sáu bộ F1:
[phase-1-calibration.json](phase-1-calibration.json). Không chứa text review từ
dataset. Probe không phát hiện aspect có confidence `null` vì không giữ xác suất
NONE sau khi gộp chunk, tránh trình bày sentinel nội bộ như độ tin cậy thật.
Script không ghi `.env`, không tự duyệt hoặc hard-code thứ tự vào service.
Khi đo Phase 1, `ABSA_LABEL_ORDER` trong template còn trống. Sau duyệt CHECKPOINT 1,
template đã được điền thứ tự được duyệt; Python vẫn yêu cầu cấu hình tường minh.
Khi chưa cấu hình nhãn, health và
analyze trả 503 dù model nạp thành công. Ánh xạ tạm chỉ dùng trong tiến trình
benchmark để kiểm tra endpoint, được đánh dấu `UNAPPROVED_BENCHMARK_ONLY`.

## Độ trễ CPU local

Môi trường: macOS arm64, Python 3.11.18, Torch 2.9.1, Transformers 4.57.3,
hai luồng PyTorch, microbatch 8 chunk. FastAPI TestClient in-process, request tuần
tự, ba warmup và 30 mẫu cho mỗi kịch bản. Không dùng GPU. Local không áp CPU quota
hoặc RAM limit. Host là máy phát triển dùng chung, không phải staging độc lập.

| Kịch bản | p95 |
| --- | ---: |
| Một review ngắn | 27,87 ms |
| Batch 32 review ngắn | 188,94 ms |
| Một văn bản 256 token | 90,98 ms |
| Batch 32 văn bản 256 token | 4.167,90 ms |
| Một văn bản dài phải chia chunk | 204,22 ms |

Model load khoảng 3,99 giây; process peak RSS khoảng 893,52 MiB.
256 token là độ dài input kể cả special token; khi ưu tiên chia theo câu, một
input có thể tạo nhiều chunk. Số liệu không phải thời gian suy luận mỗi chunk.
[Báo cáo đầy đủ và từng mẫu](phase-1-latency.json).

## Kiểm tra container

Đã khởi động OrbStack, build thành công image `hanbay-absa:phase1`. Digest image
được build: `sha256:c8bd1a1cce4f98d4421b82d2069c9967f21449f914ad0e1326167adb2b0db5b1`.
Đã chạy container `--network none --cpus 2 --memory 2g --memory-swap 2g` không có
nhãn; model nạp offline thành công, health báo `awaiting_label_confirmation` và
analyze từ chối bằng 503.

Benchmark HTTP loopback thật với một Uvicorn worker, 30 mẫu sau ba warmup:

| Kịch bản | p95 container |
| --- | ---: |
| Một review ngắn | 59,66 ms |
| Batch 32 review ngắn | 915,74 ms |
| Một văn bản 256 token | 384,75 ms |
| Batch 32 văn bản 256 token | **11.557,02 ms** |
| Một văn bản 492 token phải chia chunk | 717,44 ms |
| Batch 8 văn bản 256 token (đo bổ sung) | **2.715,96 ms** |

Cgroup xác nhận `cpu.max=200000 100000`, `memory.max=2147483648`.
Memory peak 1.123,75 MiB (khoảng 1,10 GiB), bao gồm tiến trình đo; không OOM,
health vẫn healthy. Runtime không có mạng. Kết quả không tương đương benchmark
TestClient local hoặc bảo đảm trên staging/x86. Báo cáo:
[phase-1-container-latency.json](phase-1-container-latency.json).

**Điểm cần sửa khi tích hợp Phase 3:** p95 batch 32 × 256 token vượt timeout 10
giây trong PLAN (max quan sát 13,20 giây). API vẫn nhận tối đa 32 text nhưng
worker lấy 32 review mỗi lượt nên chia thành các request nhỏ theo budget token,
khởi đầu tối đa tám review mỗi request, thay vì gửi mọi batch 32 trong một HTTP
call. Text rất dài cần tiếp tục giới hạn tổng chunk theo request. Không tăng timeout
âm thầm, không cam kết quy tắc “phân tích trong một phút” từ phép đo tuần tự này.
Đo bổ sung tám văn bản dài cùng quota, 30 mẫu + ba warmup: p95 2,716 giây,
max 2,779 giây, phù hợp budget HTTP 10 giây trong phép đo tuần tự này. Memory
peak lần đo bổ sung 1.621,04 MiB (khoảng 1,58 GiB), không OOM; vẫn dưới 2 GiB.
Đây là bằng chứng cho phương án chia nhỏ, chưa phải kiểm thử worker/retry hoặc
tải đồng thời. Báo cáo:
[phase-1-container-batch8-latency.json](phase-1-container-batch8-latency.json).
Đã dọn cả ba container thử nghiệm; giữ image `hanbay-absa:phase1` để kiểm tra lại.

## Kiểm thử và giới hạn xác minh

- Ruff lint và format: PASS. Compileall: PASS.
- Pytest với model thật/offline: **41 passed**, không skip; coverage `app`: **98%**.
- Đã kiểm tra contract endpoint, giới hạn batch và text, JSON sai, lỗi an toàn,
  model load một lần, gate chưa cấu hình nhãn, checksum/revision, chunk dài,
  confidence/merge, ground truth CSV và đủ sáu hoán vị nhãn.
- Có warning deprecation của SentencePiece/SWIG và Starlette trong dependency;
  không có test failure.
- Thêm `.github/workflows/absa-ci.yml`; đã kiểm tra lệnh tương đương local, chưa
  chạy GitHub Actions remote và không tự commit/push.
- Script tải dataset mới chạy thành công và kiểm tra checksum đúng snapshot.
- Không chạy lại PMS Java/frontend ở phase này vì không sửa chúng; kết quả nền
  và các test Docker bị skip trước đó vẫn được ghi riêng trong PROGRESS. Docker
  hiện đã hoạt động, cần chạy lại full integration PMS khi có phần tích hợp quality.
- Chưa cam kết SLA staging, throughput khi nhiều worker gọi đồng thời, dashboard
  50.000 review, quyền bộ phận, hoặc PII toàn hệ thống; các mục đó thuộc phase sau.

## Nội dung duyệt CHECKPOINT 1

Xác nhận hoặc điều chỉnh thứ tự `POSITIVE,NEGATIVE,NEUTRAL` cho index 0,1,2
(index 3=NONE) sau khi xem báo cáo hiệu chỉnh và p95. Chỉ sau duyệt mới cấu hình
nhãn vận hành và bắt đầu Phase 2/schema. Không triển khai migration ở lượt này.
