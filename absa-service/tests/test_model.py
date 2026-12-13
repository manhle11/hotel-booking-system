import hashlib
import json
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pytest
import torch

from app.catalog import ASPECTS
from app.model import AbsaModel, verify_snapshot
from tests.test_preprocess import TinyTokenizer


class FakeTokenizer(TinyTokenizer):
    def prepare_for_model(self, ids, **kwargs):
        return {"input_ids": [0, *ids, 2], "attention_mask": [1] * (len(ids) + 2)}

    def pad(self, chunks, return_tensors):
        width = max(len(chunk["input_ids"]) for chunk in chunks)
        assert width <= 256
        return {
            name: torch.tensor([chunk[name] + [0] * (width - len(chunk[name])) for chunk in chunks])
            for name in ("input_ids", "attention_mask")
        }


class FakeModel:
    def __init__(self, logits):
        self.logits = logits
        self.seen = 0

    def __call__(self, **batch):
        size = batch["input_ids"].shape[0]
        result = self.logits[self.seen : self.seen + size]
        self.seen += size
        return SimpleNamespace(logits=result)


def engine(settings, logits):
    result = AbsaModel(settings)
    result.tokenizer = FakeTokenizer()
    result.model = FakeModel(logits)
    result.loaded = True
    return result


def all_none(chunks):
    logits = torch.zeros(chunks, 34, 4)
    logits[:, :, 3] = 10
    return logits


def test_merge_ignores_none_and_chooses_highest_confidence(settings):
    logits = all_none(3)
    # Một text ba chunk: pos thấp, neg cao, NONE cao nhất không được xóa aspect.
    logits[0, 19] = torch.tensor([3.0, 0, 0, 0])
    logits[1, 19] = torch.tensor([0, 5.0, 0, 0])
    result = engine(settings, logits).analyze(["a" * 600])
    aspects = result["results"][0]["aspects"]
    assert len(aspects) == 1
    assert aspects[0]["aspect"] == "ROOMS#CLEANLINESS"
    assert aspects[0]["sentiment"] == "NEGATIVE"
    assert aspects[0]["confidence"] > 0.97


def test_threshold_and_review_ownership_across_microbatches(settings):
    config = replace(settings, threshold=0.7, inference_batch_size=1)
    logits = all_none(2)
    logits[0, 19] = torch.tensor([1.0, 0, 0, 0])  # <0.5
    logits[1, 33] = torch.tensor([0, 0, 5.0, 0])
    result = engine(config, logits).analyze(["first", "second", "  "])["results"]
    assert result[0]["aspects"] == result[2]["aspects"] == []
    assert result[1]["aspects"][0]["aspect"] == "SERVICE#GENERAL"
    assert result[1]["aspects"][0]["sentiment"] == "NEUTRAL"


@pytest.mark.parametrize("logits", [torch.zeros(1, 33, 4), torch.full((1, 34, 4), float("nan"))])
def test_invalid_model_output_is_rejected(settings, logits):
    with pytest.raises(ValueError):
        engine(settings, logits).analyze(["text"])


def test_labels_are_never_guessed(settings):
    with pytest.raises(RuntimeError):
        engine(replace(settings, label_order=None), all_none(1)).analyze(["text"])


def test_revision_threshold_and_label_settings_validation(settings, monkeypatch):
    for change in (
        {"revision": "main"},
        {"threshold": float("nan")},
        {"threshold": 1.1},
        {"label_order": ("POSITIVE",) * 3},
        {"cpu_threads": 0},
        {"inference_batch_size": 33},
    ):
        with pytest.raises(ValueError):
            replace(settings, **change)
    monkeypatch.setenv("MODEL_REVISION", settings.revision)
    monkeypatch.delenv("ABSA_LABEL_ORDER", raising=False)
    from app.config import Settings

    assert Settings.from_env().label_order is None


def test_snapshot_tamper_and_unreviewed_code_rejected(tmp_path, monkeypatch):
    files = {"models.py": b"# audited", "__init__.py": b"", "config.json": b"{}"}
    lock = {
        "revision": "a" * 40,
        "files": {
            name: {"sha256": hashlib.sha256(data).hexdigest()} for name, data in files.items()
        },
    }
    root = tmp_path / "service"
    root.mkdir()
    (root / "model-lock.json").write_text(json.dumps(lock))
    snapshot = tmp_path / "model"
    snapshot.mkdir()
    for name, data in files.items():
        (snapshot / name).write_bytes(data)
    monkeypatch.setattr("app.model.ROOT", root)
    verify_snapshot(snapshot, "a" * 40)
    (snapshot / "unreviewed.py").write_text("raise RuntimeError()")
    with pytest.raises(ValueError, match="Python"):
        verify_snapshot(snapshot, "a" * 40)
    (snapshot / "unreviewed.py").unlink()
    (snapshot / "config.json").write_text("changed")
    with pytest.raises(ValueError, match="Checksum"):
        verify_snapshot(snapshot, "a" * 40)


def test_catalog_has_all_outputs_in_model_order():
    assert len(ASPECTS) == len(set(ASPECTS)) == 34
    assert ASPECTS[19] == "ROOMS#CLEANLINESS"
    assert ASPECTS[-1] == "SERVICE#GENERAL"


def test_raw_predictions_preserve_shape(settings):
    predictions = engine(settings, all_none(1)).predict_indices(["text"])
    assert predictions[0].shape == (34, 2)
    assert np.all(predictions[0][:, 0] == 3)
