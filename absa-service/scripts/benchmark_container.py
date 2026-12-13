"""Chạy qua docker exec -i <container> python -, đo HTTP thật trong container offline."""

import argparse
import json
import os
import platform
import statistics
import time
import urllib.request
from datetime import UTC, datetime
from pathlib import Path


def main():
    from transformers import AutoTokenizer

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", choices=["default", "batch8_256_tokens"], default="default")
    args = parser.parse_args()

    tokenizer = AutoTokenizer.from_pretrained(
        os.environ["MODEL_DIR"],
        local_files_only=True,
        use_fast=False,
    )
    short = "Phòng sạch sẽ nhưng ăn sáng ít món, nhân viên nhiệt tình."
    ids = tokenizer.encode((short + " ") * 40, add_special_tokens=False)[:254]
    full = tokenizer.decode(ids)
    while len(tokenizer.encode(full)) > 256:
        ids = ids[:-1]
        full = tokenizer.decode(ids)
    results = []
    scenarios = (
        ("single_short", [short]),
        ("batch32_short", [short] * 32),
        ("single_256_tokens", [full]),
        ("batch32_256_tokens", [full] * 32),
        ("single_long_split", [(short + " ") * 35]),
    )
    if args.scenario == "batch8_256_tokens":
        scenarios = (("batch8_256_tokens", [full] * 8),)
    for name, texts in scenarios:
        samples = []
        for i in range(33):
            request = urllib.request.Request(
                "http://127.0.0.1:8000/v1/analyze",
                data=json.dumps({"texts": texts}).encode(),
                headers={"Content-Type": "application/json"},
            )
            started = time.perf_counter()
            with urllib.request.urlopen(request, timeout=60) as response:
                payload = json.load(response)
            elapsed = (time.perf_counter() - started) * 1000
            assert len(payload["results"]) == len(texts)
            if i >= 3:
                samples.append(elapsed)
        # Cùng nội suy tuyến tính percentile 95 như numpy.percentile.
        ordered = sorted(samples)
        position = 0.95 * (len(ordered) - 1)
        lower = int(position)
        p95 = ordered[lower] + (ordered[lower + 1] - ordered[lower]) * (position - lower)
        results.append(
            {
                "scenario": name,
                "request_texts": len(texts),
                "tokens_per_text_including_special": len(tokenizer.encode(texts[0])),
                "repeats": 30,
                "warmup": 3,
                "p50_ms": statistics.median(samples),
                "p95_ms": p95,
                "max_ms": max(samples),
                "samples_ms": samples,
            }
        )
    cgroup = Path("/sys/fs/cgroup")
    report = {
        "generated_at": datetime.now(UTC).isoformat(),
        "model_version": "visobert-absa-hotel@" + os.environ["MODEL_REVISION"],
        "mapping_status": "UNAPPROVED_BENCHMARK_ONLY",
        "benchmark_label_order": os.environ["ABSA_LABEL_ORDER"].split(","),
        "hardware": {
            "machine": platform.machine(),
            "platform": platform.platform(),
            "python": platform.python_version(),
        },
        "cpu_threads": int(os.environ["ABSA_CPU_THREADS"]),
        "transport": "HTTP loopback, Uvicorn worker=1; serial requests; Docker network=none",
        "cpu_max": (cgroup / "cpu.max").read_text().strip(),
        "memory_max_bytes": int((cgroup / "memory.max").read_text()),
        "cgroup_memory_peak_mib": int((cgroup / "memory.peak").read_text()) / (1024 * 1024),
        "scenarios": results,
    }
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
