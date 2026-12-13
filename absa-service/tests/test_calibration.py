import csv
import hashlib
import json
from types import SimpleNamespace

import numpy as np
import pytest

from app.catalog import ASPECTS
from scripts.calibrate_labels import PROBES, evaluate_orders, load_test_csv, metrics, run
from scripts.download_model import download


def write_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=["Review", "type", *ASPECTS])
        writer.writeheader()
        for text, split, value in rows:
            writer.writerow({"Review": text, "type": split, **dict.fromkeys(ASPECTS, value)})


def test_csv_ground_truth_is_independent_of_model_indices(tmp_path):
    path = tmp_path / "data.csv"
    write_csv(path, [("train", "train", 2), ("dev", "dev", 3), ("test", "test", 1)])
    texts, truth, counts = load_test_csv(path)
    assert texts == ["test"]
    assert np.all(truth == 2)  # CSV 1=POSITIVE; canonical metric index 2=POSITIVE.
    assert counts == {"train": 1, "dev": 1, "test": 1}


@pytest.mark.parametrize("rows", [[("text", "train", 0)], [("text", "test", 9)]])
def test_bad_dataset_does_not_generate_a_result(tmp_path, rows):
    path = tmp_path / "data.csv"
    write_csv(path, rows)
    with pytest.raises(ValueError):
        load_test_csv(path)


def test_all_six_permutations_find_correct_mapping_and_none_is_fixed():
    # Model giả: index 0=NEUTRAL, 1=POSITIVE, 2=NEGATIVE, 3=NONE.
    predictions = [np.array([[0, 0.9], [1, 0.9], [2, 0.9], [3, 1.0]])]
    truth = np.array([[1, 2, 0, 3]])
    ranking = evaluate_orders(truth, predictions, 0.5)
    assert len(ranking) == 6
    assert ranking[0]["index_order"] == ["NEUTRAL", "POSITIVE", "NEGATIVE"]
    assert ranking[0]["macro_f1_present"] == 1
    assert ranking[0]["micro_f1_present"] == 1
    assert ranking[-1]["macro_f1_present"] == 0


def test_none_does_not_inflate_present_f1_and_low_confidence_counts_as_miss():
    assert metrics(np.array([3] * 100), np.array([3] * 100))["macro_f1_present"] == 0
    ranks = evaluate_orders(np.array([[0]]), [np.array([[0, 0.49]])], 0.5)
    assert all(rank["micro_f1_present"] == 0 for rank in ranks)


def test_probes_only_report_is_incomplete_and_does_not_choose_labels(settings, tmp_path):
    model = SimpleNamespace(
        settings=settings,
        predict_indices=lambda texts: [
            np.column_stack((np.full(34, 3), np.ones(34))) for _ in texts
        ],
    )
    output = tmp_path / "report.json"
    report = run(model, None, output)
    assert len(report["probes"]) == len(PROBES) == 20
    assert report["approval_status"] == "PENDING_HUMAN_CONFIRMATION"
    assert report["suggested_order"] is None
    assert all(probe["confidence"] is None for probe in report["probes"])
    assert report["test_rankings"] == []
    assert json.loads(output.read_text())["dataset"] is None


def test_downloader_checks_revision_and_checksum_before_install(tmp_path, monkeypatch):
    root, source, destination = (tmp_path / name for name in ("root", "source", "dest"))
    root.mkdir()
    source.mkdir()
    (source / "models.py").write_bytes(b"# audited")
    lock = {
        "revision": "a" * 40,
        "repo_id": "unused",
        "files": {
            "models.py": {"sha256": hashlib.sha256(b"# audited").hexdigest()},
        },
    }
    (root / "model-lock.json").write_text(json.dumps(lock))
    monkeypatch.setattr("scripts.download_model.ROOT", root)
    with pytest.raises(ValueError, match="Revision"):
        download(destination, "main", source)
    download(destination, "a" * 40, source)
    assert (destination / "models.py").read_bytes() == b"# audited"
    (destination / "models.py").unlink()
    (source / "models.py").write_bytes(b"# tampered")
    with pytest.raises(ValueError, match="Checksum"):
        download(destination, "a" * 40, source)
    assert not list(destination.iterdir())
