import os
from dataclasses import replace

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.model import AbsaModel

pytestmark = [
    pytest.mark.model,
    pytest.mark.skipif(
        os.getenv("ABSA_RUN_MODEL_TESTS") != "1",
        reason="Cần snapshot thật và ABSA_RUN_MODEL_TESTS=1",
    ),
]


@pytest.fixture(scope="module")
def actual_model():
    model = AbsaModel(Settings.from_env())
    model.load()
    return model


def test_real_model_offline_full_classifier_weights_and_shape(actual_model):
    assert actual_model.loaded
    assert len(actual_model.model.sentiment_classifiers) == 34
    assert actual_model.model.sentiment_classifiers[0].out_features == 4
    outputs = actual_model.predict_indices(["Phòng rất bẩn", "Nhân viên rất nhiệt tình"])
    assert len(outputs) == 2
    assert all(pred.shape == (34, 2) and np.isfinite(pred).all() for pred in outputs)
    assert int(outputs[0][19, 0]) != 3
    assert int(outputs[1][33, 0]) != 3


def test_real_model_health_is_not_ready_before_label_approval(actual_model):
    with TestClient(
        create_app(replace(actual_model.settings, label_order=None), actual_model)
    ) as client:
        health = client.get("/health")
        assert health.status_code == 503
        assert health.json()["model_loaded"] is True
        assert client.post("/v1/analyze", json={"texts": ["Phòng sạch"]}).status_code == 503


def test_all_classifier_weights_equal_the_verified_checkpoint(actual_model):
    import torch

    state = torch.load(
        actual_model.settings.model_dir / "pytorch_model.bin",
        map_location="cpu",
        weights_only=True,
        mmap=True,
    )
    actual = actual_model.model.state_dict()
    assert set(actual) == set(state)
    for name, value in state.items():
        assert torch.equal(actual[name], value), name


def test_real_tokenizer_long_review_is_not_truncated(actual_model):
    from app.preprocess import token_chunks

    text = "Phòng sạch. " * 200
    chunks = token_chunks(text, actual_model.tokenizer)
    assert len(chunks) > 1
    assert all(
        len(ids) + actual_model.tokenizer.num_special_tokens_to_add(False) <= 256 for ids in chunks
    )
    result = actual_model.predict_indices([text])
    assert result[0].shape == (34, 2)
