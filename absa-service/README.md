# ABSA service

FastAPI chạy model khách sạn trên CPU. Worker PMS gọi API nội bộ để nhận
nhãn khía cạnh và độ tin cậy. Hướng dẫn chạy cùng Spring và theo dõi hệ thống
nằm trong [tài liệu vận hành Quality](../docs/quality-module/README.md).

## Chạy local

Cần Python 3.11. Chạy lệnh từ thư mục `absa-service`:

```sh
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements-dev.txt
cp .env.example .env
set -a
. ./.env
set +a
.venv/bin/python -m scripts.download_model
```

Có thể dùng snapshot local sẵn có, vẫn xác minh checksum từng file:

```sh
.venv/bin/python -m scripts.download_model --source ../ml/models/visobert-absa-hotel
```

Không thay revision hoặc dùng `main/latest`. `MODEL_REVISION` bắt buộc khớp
[model-lock.json](model-lock.json). Model chỉ tải ở bước chuẩn bị/build; runtime
nạp file local và kiểm tra checksum trước khi thực thi custom code.

CHECKPOINT 1 đã được người dùng duyệt ngày 29/11/2026. Template cấu hình dùng
`ABSA_LABEL_ORDER=POSITIVE,NEGATIVE,NEUTRAL` theo index 0,1,2; index 3 là `NONE`.
Nếu đã có `.env` cũ, cập nhật biến này rồi nạp lại biến môi trường. Khi để trống,
`/health` trả 503 với `model_loaded=true`,
`status=awaiting_label_confirmation`; `/v1/analyze` cũng trả 503.

```sh
.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1 --no-access-log
```

`ABSA_LABEL_ORDER` vẫn là cấu hình môi trường, không có mặc định hard-code trong Python.
Service không thể kiểm chứng việc duyệt ở ngoài hệ thống; script hiệu chỉnh không
tự ghi biến này. Nhãn giả trong test và ánh xạ tạm trong benchmark không cấp phép
cho sử dụng production.

## API

- `GET /health`: trạng thái sẵn sàng, model đã nạp hay chưa, phiên bản và tình
  trạng cấu hình nhãn. Model lỗi hoặc thiếu cấu hình trả 503.
- `POST /v1/analyze`: `{ "texts": ["Phòng sạch nhưng ăn sáng ít món"] }`.
  Từ 1 đến 32 chuỗi, mỗi chuỗi từ 1 đến 16.000 ký tự; sai dữ liệu trả 422.
  Kết quả gồm `model_version`, `results[].aspects[]` với `aspect`, `sentiment`,
  `confidence`. Văn bản toàn khoảng trắng trả danh sách aspect rỗng.
- Lỗi validation hoặc inference không trả nội dung input/exception về client và
  không ghi review vào log. Không mở service trực tiếp ra Internet; đây là API nội
  bộ cho PMS. Container chỉ có một Uvicorn worker để tránh nhân bản model trong RAM.

Tiền xử lý: HTML unescape một lần, NFC, gom whitespace, che email/số điện thoại
và tên có ngữ cảnh; chia theo câu và chia tiếp câu quá dài ở mức token ID. Mỗi
chunk tối đa 256 token kể cả special token. Microbatch mặc định 8 chunk; softmax
trên bốn lớp; bỏ NONE và confidence dưới `ABSA_THRESHOLD` (mặc định 0,5). Gộp
aspect của các chunk bằng confidence cao nhất; NONE ở chunk khác không xóa aspect.

Tên khách xuất hiện tự do không thể được che đầy đủ bằng regex. Khi xây ingestion
ở các phase sau, phải che tên từ booking/contact đã biết và bổ sung nhận diện tên
tự do trước khi lưu `text_clean` hoặc gửi UI. Helper `mask_pii(..., guest_names=...)`
có hỗ trợ tên đã biết; riêng Phase 1 không lưu hay hiển thị text review. Không xem
test regex là bằng chứng hoàn tất điều kiện PII của toàn hệ thống.

## Hiệu chỉnh nhãn và đo CPU

```sh
.venv/bin/python -m scripts.download_dataset
.venv/bin/python -m scripts.calibrate_labels \
  --dataset data/VLSP2018-ABSA-Hotel.csv \
  --output reports/calibration.json
```

[dataset-lock.json](dataset-lock.json) ghim revision và checksum CSV. Đánh giá chỉ
dùng 600 dòng `type=test`, không dùng train/dev. CSV quy định 0=NONE, 1=POSITIVE,
2=NEGATIVE, 3=NEUTRAL; đây là encoding ground truth, độc lập với index logits.
Script chạy 20 probe và đủ sáu hoán vị; macro-F1 ba cảm xúc là thước đo chọn nhãn,
NONE vẫn tính vào false positive/negative. Báo cáo có micro-F1, macro-F1 gồm NONE,
confusion matrix và support. Không ghi text dataset vào báo cáo. Khi không có
`--dataset`, chỉ có probe, không đưa ra thứ tự đề xuất.

```sh
# Chỉ dùng ánh xạ tạm để đo; không xuất ABSA_LABEL_ORDER trong môi trường vận hành.
.venv/bin/python -m scripts.benchmark_cpu \
  --benchmark-label-order POSITIVE,NEGATIVE,NEUTRAL \
  --repeats 30 --warmup 3 --output reports/latency.json
```

Benchmark CPU thật qua FastAPI TestClient, năm kịch bản, 30 mẫu/kịch bản sau ba
warmup; có p50/p95/max, thông tin môi trường và peak RSS. Local dùng hai luồng
PyTorch nhưng không có CPU quota/RAM limit. Không dùng số local để cam kết staging.

## Kiểm thử

```sh
.venv/bin/ruff check app scripts tests
.venv/bin/ruff format --check app scripts tests
.venv/bin/python -m pytest -q --cov=app --cov-report=term-missing
ABSA_RUN_MODEL_TESTS=1 .venv/bin/python -m pytest -q --cov=app --cov-report=term-missing
```

Các test model thật cần snapshot và `MODEL_REVISION`; bật offline như `.env.example`.
Kiểm tra logits/34 classifier, trọng số toàn model khớp checkpoint, tokenizer dài,
health khi chưa có nhãn, endpoint/batch limit, lỗi không lộ input, checksum/revision,
ngưỡng và gộp chunk, encoding CSV và F1 đủ sáu hoán vị. Không mặc định tải model
khi chạy unit test; suite thường đánh dấu skip các test model thật.

## Docker

```sh
docker build -t hanbay-absa:phase1 .
docker run --rm --cpus 2 --memory 2g --memory-swap 2g \
  -p 127.0.0.1:8000:8000 \
  -e MODEL_REVISION -e ABSA_LABEL_ORDER hanbay-absa:phase1
```

Model đầy đủ tải và kiểm tra checksum trong build; Docker dùng PyTorch CPU,
user 10001, một worker, offline mode và không có trọng số ngẫu nhiên dự phòng.
Image không chứa dataset, `.env`, virtualenv local hay trọng số trong `ml/`.
File upstream `model.safetensors` chỉ chứa backbone; runtime dùng full checkpoint
`pytorch_model.bin` đã xác minh, `torch.load(weights_only=True, mmap=True)` và
`load_state_dict(strict=True)`. Không gọi `from_pretrained` tùy biến upstream vì
loader đó dùng `strict=False` và có thể bỏ qua lỗi. Chi tiết tại
[báo cáo Phase 1](../docs/quality-module/PHASE-1-REPORT.md).

`scripts/benchmark_container.py` có thể chạy qua
`docker exec -i <container> python - < scripts/benchmark_container.py` để đo HTTP
loopback thật và ghi CPU quota/memory peak từ cgroup. Container benchmark phải
được cấu hình nhãn tạm riêng, `--network none`, `--cpus 2 --memory 2g`, rồi xóa sau đo.

Đo riêng phương án chia request tám văn bản dài:

```sh
docker exec -i <container> python - --scenario batch8_256_tokens < scripts/benchmark_container.py
```

Trên container được kiểm tra, batch 32 × 256 token vượt timeout HTTP 10 giây của
PLAN; batch tám văn bản dài có p95 khoảng 2,72 giây. Phase 3 cần giữ batch claim
32 review nhưng chia request theo budget token, không mặc định gửi cả 32 văn bản
dài một lần. Xem báo cáo Phase 1 để biết điều kiện đo và giới hạn.

Xem [cấu hình Compose và metric](../docs/quality-module/README.md) để kiểm tra
model và hàng đợi trong PMS.

## Dữ liệu demo Quality

`scripts.seed_from_vlsp` đọc nhãn của split train từ snapshot đã ghim và tạo
câu tiếng Việt theo mẫu. CSV sinh ra có mã nguồn ổn định, ngày rải ngẫu nhiên
trong sáu tháng và không chứa nhận xét gốc từ dataset.

```sh
.venv/bin/python -m scripts.download_dataset
.venv/bin/python -m scripts.seed_from_vlsp --output /tmp/quality-demo.csv
```

Có thể dùng trang `/quality/import` hoặc chỉ định `--api-url http://localhost:8080/api/v1`
và đặt `QUALITY_SEED_TOKEN` trong môi trường với token của QM_ADMIN/QM_MANAGER.
Mặc định tạo 500 dòng. Chạy với cùng mẫu sẽ bỏ qua mã đã tồn tại. Worker cần
`QUALITY_ENABLED=true` và ABSA sẵn sàng để phân tích các review sau khi nhập.
