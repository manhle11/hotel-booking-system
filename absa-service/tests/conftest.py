import json

import pytest

from app.config import ROOT, Settings


@pytest.fixture
def settings():
    return Settings(
        revision=json.loads((ROOT / "model-lock.json").read_text())["revision"],
        model_dir=ROOT / "models",
        # Thứ tự giả lập cho test contract; không dùng để chốt nhãn model thật.
        label_order=("POSITIVE", "NEGATIVE", "NEUTRAL"),
    )
