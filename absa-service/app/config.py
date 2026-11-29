import os
from dataclasses import dataclass
from pathlib import Path

from app.catalog import SENTIMENTS

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Settings:
    revision: str
    model_dir: Path
    threshold: float = 0.5
    label_order: tuple[str, ...] | None = None
    cpu_threads: int = 2
    inference_batch_size: int = 8

    def __post_init__(self):
        import json

        lock = json.loads((ROOT / "model-lock.json").read_text())
        if self.revision != lock["revision"]:
            raise ValueError("MODEL_REVISION phải trùng revision đã kiểm tra trong model-lock.json")
        if not 0 <= self.threshold <= 1:
            raise ValueError("ABSA_THRESHOLD phải nằm trong [0, 1]")
        if self.label_order is not None and (
            len(self.label_order) != 3 or set(self.label_order) != SENTIMENTS
        ):
            raise ValueError("ABSA_LABEL_ORDER phải là hoán vị ba nhãn cảm xúc")
        if not 1 <= self.cpu_threads <= 16 or not 1 <= self.inference_batch_size <= 32:
            raise ValueError("Số luồng CPU hoặc kích thước batch không hợp lệ")

    @classmethod
    def from_env(cls):
        labels = os.getenv("ABSA_LABEL_ORDER", "").strip()
        return cls(
            revision=os.environ["MODEL_REVISION"],
            model_dir=Path(os.getenv("MODEL_DIR", str(ROOT / "models"))),
            threshold=float(os.getenv("ABSA_THRESHOLD", "0.5")),
            label_order=tuple(item.strip().upper() for item in labels.split(","))
            if labels
            else None,
            cpu_threads=int(os.getenv("ABSA_CPU_THREADS", "2")),
            inference_batch_size=int(os.getenv("ABSA_INFERENCE_BATCH_SIZE", "8")),
        )

    @property
    def model_version(self):
        return f"visobert-absa-hotel@{self.revision}"
