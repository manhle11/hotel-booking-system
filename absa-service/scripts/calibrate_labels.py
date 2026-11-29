"""Hiệu chỉnh đủ sáu hoán vị; không ghi cấu hình nhãn hoặc tự chấp thuận kết quả."""

import argparse
import csv
import hashlib
import itertools
import json
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from app.catalog import ASPECTS, NONE_INDEX
from app.config import Settings
from app.model import AbsaModel

# Chỉ là mã nhãn ground truth của CSV, tách biệt với class index đầu ra model.
CSV_LABELS = {0: "NONE", 1: "POSITIVE", 2: "NEGATIVE", 3: "NEUTRAL"}
CLASSES = ("NEGATIVE", "NEUTRAL", "POSITIVE", "NONE")
PROBES = (
    ("Phòng rất bẩn, sàn đầy rác.", "ROOMS#CLEANLINESS", "NEGATIVE"),
    ("Phòng rất sạch sẽ, không có bụi.", "ROOMS#CLEANLINESS", "POSITIVE"),
    ("Nhân viên rất nhiệt tình và thân thiện.", "SERVICE#GENERAL", "POSITIVE"),
    ("Nhân viên thô lỗ, thái độ phục vụ rất tệ.", "SERVICE#GENERAL", "NEGATIVE"),
    ("Giá khách sạn quá đắt, không xứng đáng.", "HOTEL#PRICES", "NEGATIVE"),
    ("Giá khách sạn rất hợp lý, đáng tiền.", "HOTEL#PRICES", "POSITIVE"),
    ("Đồ ăn rất ngon và tươi.", "FOOD&DRINKS#QUALITY", "POSITIVE"),
    ("Đồ ăn dở và bị ôi thiu.", "FOOD&DRINKS#QUALITY", "NEGATIVE"),
    ("Ăn sáng rất ít món, không có lựa chọn.", "FOOD&DRINKS#STYLE&OPTIONS", "NEGATIVE"),
    ("Bữa sáng phong phú và đa dạng món.", "FOOD&DRINKS#STYLE&OPTIONS", "POSITIVE"),
    ("Vị trí thuận tiện, ngay trung tâm.", "LOCATION#GENERAL", "POSITIVE"),
    ("Vị trí quá xa trung tâm, đi lại bất tiện.", "LOCATION#GENERAL", "NEGATIVE"),
    ("Phòng rất thoải mái và yên tĩnh.", "ROOMS#COMFORT", "POSITIVE"),
    ("Phòng ồn ào và ngột ngạt, khó ngủ.", "ROOMS#COMFORT", "NEGATIVE"),
    ("Thiết bị trong phòng hư hỏng hết.", "ROOM_AMENITIES#QUALITY", "NEGATIVE"),
    ("Tiện nghi trong phòng tốt, hoạt động hoàn hảo.", "ROOM_AMENITIES#QUALITY", "POSITIVE"),
    ("Khách sạn đẹp, thiết kế sang trọng.", "HOTEL#DESIGN&FEATURES", "POSITIVE"),
    ("Khách sạn rất bẩn và có mùi hôi.", "HOTEL#CLEANLINESS", "NEGATIVE"),
    ("Phòng có hai chiếc giường.", "ROOMS#GENERAL", "NEUTRAL"),
    ("Khách sạn nằm trên đường chính.", "LOCATION#GENERAL", "NEUTRAL"),
)


def load_test_csv(path: Path):
    texts, labels, counts = [], [], Counter()
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        if not {"Review", "type", *ASPECTS}.issubset(reader.fieldnames or []):
            raise ValueError("CSV thiếu Review, type hoặc một trong 34 aspect")
        for row in reader:
            split = row["type"].strip().lower()
            counts[split] += 1
            if split != "test":
                continue
            if not row["Review"].strip():
                raise ValueError("Tập test có review trống")
            try:
                label = [CLASSES.index(CSV_LABELS[int(row[code])]) for code in ASPECTS]
            except (ValueError, KeyError) as exc:
                raise ValueError("CSV chứa mã nhãn không thuộc 0/1/2/3") from exc
            texts.append(row["Review"])
            labels.append(label)
    if not texts:
        raise ValueError("CSV không chứa split test")
    return texts, np.asarray(labels), dict(counts)


def metrics(truth: np.ndarray, predicted: np.ndarray):
    confusion = np.zeros((4, 4), dtype=np.int64)
    np.add.at(confusion, (truth.ravel(), predicted.ravel()), 1)
    tp = np.diag(confusion)
    fp = confusion.sum(axis=0) - tp
    fn = confusion.sum(axis=1) - tp
    denominator = 2 * tp + fp + fn
    f1 = np.divide(2 * tp, denominator, out=np.zeros(4), where=denominator != 0)
    present_denominator = int((2 * tp + fp + fn)[:3].sum())
    return {
        "macro_f1_present": float(f1[:3].mean()),
        "micro_f1_present": float(2 * tp[:3].sum() / present_denominator)
        if present_denominator
        else 0.0,
        "macro_f1_with_none": float(f1.mean()),
        "per_sentiment_f1": dict(zip(CLASSES, f1.tolist(), strict=True)),
        "support": dict(zip(CLASSES, confusion.sum(axis=1).tolist(), strict=True)),
        "confusion_matrix": confusion.tolist(),
        "confusion_axis": list(CLASSES),
    }


def evaluate_orders(truth: np.ndarray, predictions: list[np.ndarray], threshold: float):
    indices = np.asarray([item[:, 0] for item in predictions], dtype=int)
    confidence = np.asarray([item[:, 1] for item in predictions])
    indices = np.where(confidence >= threshold, indices, NONE_INDEX)
    results = []
    for order in itertools.permutations(CLASSES[:3]):
        mapping = np.asarray([CLASSES.index(label) for label in (*order, "NONE")])
        results.append({"index_order": list(order), **metrics(truth, mapping[indices])})
    return sorted(results, key=lambda result: result["macro_f1_present"], reverse=True)


def run(model, dataset: Path | None, output: Path):
    probe_predictions = model.predict_indices([item[0] for item in PROBES])
    probe_truth = np.full((len(PROBES), len(ASPECTS)), NONE_INDEX, dtype=int)
    probes = []
    for i, (text, aspect, expected) in enumerate(PROBES):
        pos = ASPECTS.index(aspect)
        probe_truth[i, pos] = CLASSES.index(expected)
        probes.append(
            {
                "text": text,
                "expected_aspect": aspect,
                "expected_sentiment": expected,
                "raw_index": int(probe_predictions[i][pos, 0]),
                # NONE không xuất ra API; giá trị nội bộ 1 là sentinel, không phải xác suất.
                "confidence": None
                if int(probe_predictions[i][pos, 0]) == NONE_INDEX
                else float(probe_predictions[i][pos, 1]),
            }
        )
    report = {
        "generated_at": datetime.now(UTC).isoformat(),
        "model_version": model.settings.model_version,
        "threshold": model.settings.threshold,
        "approval_status": "PENDING_HUMAN_CONFIRMATION",
        "none_index": NONE_INDEX,
        "probes": probes,
        "probe_rankings": evaluate_orders(probe_truth, probe_predictions, model.settings.threshold),
        "dataset": None,
        "test_rankings": [],
        "suggested_order": None,
    }
    if dataset:
        texts, truth, split_counts = load_test_csv(dataset)
        predictions = []
        for start in range(0, len(texts), 32):
            predictions.extend(model.predict_indices(texts[start : start + 32]))
        rankings = evaluate_orders(truth, predictions, model.settings.threshold)
        with dataset.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        report.update(
            {
                "dataset": {
                    "sha256": digest,
                    "split": "test",
                    "rows": len(texts),
                    "all_split_counts": split_counts,
                    "label_encoding": CSV_LABELS,
                },
                "test_rankings": rankings,
                "suggested_order": rankings[0]["index_order"],
            }
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, help="CSV VLSP có cột type; chỉ đọc split test")
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    model = AbsaModel(Settings.from_env())
    model.load()
    report = run(model, args.dataset, args.output)
    print(
        json.dumps(
            {
                "suggested_order": report["suggested_order"],
                "approval_status": report["approval_status"],
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
