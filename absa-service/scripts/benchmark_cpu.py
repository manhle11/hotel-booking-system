"""Đo HTTP in-process với model CPU thật; ánh xạ chỉ dùng đo, không tự duyệt nhãn."""

import argparse
import json
import platform
import resource
import time
from dataclasses import replace
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import AbsaModel

SHORT = "Phòng sạch sẽ nhưng ăn sáng ít món, nhân viên nhiệt tình."


def run(settings: Settings, repeats: int, warmup: int):
    model = AbsaModel(settings)
    started = time.perf_counter()
    model.load()
    load_seconds = time.perf_counter() - started
    token_length = lambda text: len(model.tokenizer.encode(text))  # noqa: E731
    # Tạo input đúng 256 token kể cả special token, không dựa vào độ dài ký tự.
    body = model.tokenizer.encode((SHORT + " ") * 40, add_special_tokens=False)[:254]
    full = model.tokenizer.decode(body)
    while token_length(full) > 256:
        body = body[:-1]
        full = model.tokenizer.decode(body)
    scenarios = (
        ("single_short", [SHORT]),
        ("batch32_short", [SHORT] * 32),
        ("single_256_tokens", [full]),
        ("batch32_256_tokens", [full] * 32),
        ("single_long_split", [(SHORT + " ") * 35]),
    )
    results = []
    with TestClient(create_app(settings, model)) as client:
        assert client.get("/health").status_code == 200
        for name, texts in scenarios:
            elapsed = []
            for i in range(warmup + repeats):
                start = time.perf_counter()
                response = client.post("/v1/analyze", json={"texts": texts})
                seconds = time.perf_counter() - start
                if response.status_code != 200 or len(response.json()["results"]) != len(texts):
                    raise RuntimeError("Endpoint benchmark không trả kết quả hợp lệ")
                if i >= warmup:
                    elapsed.append(seconds * 1000)
            results.append(
                {
                    "scenario": name,
                    "request_texts": len(texts),
                    "tokens_per_text_including_special": token_length(texts[0]),
                    "repeats": repeats,
                    "warmup": warmup,
                    "p50_ms": float(np.percentile(elapsed, 50)),
                    "p95_ms": float(np.percentile(elapsed, 95)),
                    "max_ms": max(elapsed),
                    "samples_ms": elapsed,
                }
            )
            print(f"{name}: p95={results[-1]['p95_ms']:.2f} ms", flush=True)
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return {
        "generated_at": datetime.now(UTC).isoformat(),
        "model_version": settings.model_version,
        "mapping_status": "UNAPPROVED_BENCHMARK_ONLY",
        "benchmark_label_order": settings.label_order,
        "hardware": {
            "machine": platform.machine(),
            "processor": platform.processor(),
            "platform": platform.platform(),
            "python": platform.python_version(),
        },
        "cpu_threads": settings.cpu_threads,
        "inference_batch_size": settings.inference_batch_size,
        "device": "cpu",
        "transport": "FastAPI TestClient in-process, serial requests",
        "cpu_quota_enforced": False,
        "memory_limit_enforced": False,
        "model_load_seconds": load_seconds,
        "process_peak_rss_mib": peak / (1024 * 1024 if platform.system() == "Darwin" else 1024),
        "scenarios": results,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=30)
    parser.add_argument("--warmup", type=int, default=3)
    parser.add_argument(
        "--benchmark-label-order",
        required=True,
        help="Ánh xạ tạm chỉ để đo endpoint, không lưu vào cấu hình",
    )
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if args.repeats < 20 or args.warmup < 1:
        parser.error("Cần ít nhất 20 mẫu và 1 lần warmup mỗi kịch bản")
    config = replace(Settings.from_env(), label_order=tuple(args.benchmark_label_order.split(",")))
    report = run(config, args.repeats, args.warmup)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")


if __name__ == "__main__":
    main()
