from dataclasses import replace

import pytest
from fastapi.testclient import TestClient

from app.main import create_app


class FakeEngine:
    loaded = False
    load_count = 0

    def __init__(self, settings, fail_load=False, fail_inference=False):
        self.settings = settings
        self.fail_load = fail_load
        self.fail_inference = fail_inference

    def load(self):
        self.load_count += 1
        if self.fail_load:
            raise RuntimeError("Thông tin nhạy cảm không được ghi ra log")
        self.loaded = True

    def analyze(self, texts):
        if self.fail_inference:
            raise RuntimeError(texts[0])
        return {
            "model_version": self.settings.model_version,
            "results": [
                {
                    "aspects": [
                        {
                            "aspect": "ROOMS#CLEANLINESS",
                            "sentiment": "POSITIVE",
                            "confidence": 0.93,
                        }
                    ]
                }
                for _ in texts
            ],
        }


def test_endpoint_contract_and_single_startup_load(settings):
    engine = FakeEngine(settings)
    with TestClient(create_app(settings, engine)) as client:
        assert client.get("/health").json()["status"] == "ready"
        for size in (1, 32):
            response = client.post("/v1/analyze", json={"texts": ["Phòng sạch"] * size})
            assert response.status_code == 200
            assert response.json()["model_version"] == settings.model_version
            assert len(response.json()["results"]) == size
            assert response.json()["results"][0]["aspects"][0]["confidence"] == 0.93
    assert engine.load_count == 1


@pytest.mark.parametrize(
    "body",
    [
        {"texts": []},
        {"texts": ["x"] * 33},
        {"texts": [""]},
        {"texts": [123]},
        {"texts": [None]},
        {"texts": ["x" * 16001]},
        {"texts": "x"},
        {},
        {"texts": ["a"], "secret": "guest@example.test"},
    ],
)
def test_invalid_requests_do_not_echo_input(settings, body):
    with TestClient(create_app(settings, FakeEngine(settings))) as client:
        response = client.post("/v1/analyze", json=body)
        assert response.status_code == 422
        assert "guest@example.test" not in response.text
        assert set(response.json()) == {"detail"}


def test_malformed_json_does_not_echo_pii(settings):
    with TestClient(create_app(settings, FakeEngine(settings))) as client:
        response = client.post(
            "/v1/analyze",
            content='{"guest@example.test":',
            headers={"Content-Type": "application/json"},
        )
        assert response.status_code == 422
        assert "guest@example.test" not in response.text


def test_unconfirmed_labels_block_api_even_when_model_loaded(settings):
    config = replace(settings, label_order=None)
    with TestClient(create_app(config, FakeEngine(config))) as client:
        health = client.get("/health")
        assert health.status_code == 503
        assert health.json()["model_loaded"] is True
        assert health.json()["status"] == "awaiting_label_confirmation"
        assert client.post("/v1/analyze", json={"texts": ["x"]}).status_code == 503


@pytest.mark.parametrize("failure", ["load", "inference"])
def test_model_failure_is_safe_and_health_truthful(settings, caplog, failure):
    secret = "guest@example.test"
    engine = FakeEngine(
        settings, fail_load=failure == "load", fail_inference=failure == "inference"
    )
    with TestClient(create_app(settings, engine)) as client:
        response = client.post("/v1/analyze", json={"texts": [secret]})
        assert response.status_code == 503
        assert secret not in response.text + caplog.text
        assert "Thông tin nhạy cảm" not in caplog.text
        assert client.get("/health").json()["model_loaded"] == (failure != "load")


def test_missing_configuration_yields_unavailable_health(monkeypatch):
    monkeypatch.delenv("MODEL_REVISION", raising=False)
    with TestClient(create_app()) as client:
        assert client.get("/health").status_code == 503
        assert client.post("/v1/analyze", json={"texts": ["x"]}).status_code == 503
