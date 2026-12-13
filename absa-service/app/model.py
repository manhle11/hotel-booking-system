import hashlib
import json
import threading
from pathlib import Path

import numpy as np

from app.catalog import ASPECTS, MAX_TOKENS, NONE_INDEX
from app.config import ROOT, Settings
from app.preprocess import mask_pii, token_chunks


def verify_snapshot(directory: Path, revision: str):
    lock = json.loads((ROOT / "model-lock.json").read_text())
    if revision != lock["revision"]:
        raise ValueError("Revision model chưa được kiểm tra")
    for filename, expected in lock["files"].items():
        path = directory / filename
        with path.open("rb") as stream:
            actual = hashlib.file_digest(stream, "sha256").hexdigest()
        if actual != expected["sha256"]:
            raise ValueError(f"Checksum model không khớp: {filename}")
    # Không cho auto loader chạy Python ngoài danh sách đã kiểm tra.
    if {p.relative_to(directory).as_posix() for p in directory.rglob("*.py")} != {
        "models.py",
        "__init__.py",
    }:
        raise ValueError("Snapshot chứa Python ngoài danh sách kiểm tra")


class AbsaModel:
    def __init__(self, settings: Settings):
        self.settings = settings
        self.loaded = False
        self.lock = threading.Lock()

    def load(self):
        import torch
        from transformers import AutoConfig, AutoModel, AutoTokenizer

        verify_snapshot(self.settings.model_dir, self.settings.revision)
        torch.set_num_threads(self.settings.cpu_threads)
        directory = str(self.settings.model_dir.resolve())
        config = AutoConfig.from_pretrained(directory, local_files_only=True)
        if (config.num_aspects, config.num_sentiments) != (34, 3):
            raise ValueError("Kích thước model không khớp 34 × 4")
        # Không gọi from_pretrained tùy biến: upstream có thể bỏ qua lỗi load classifier.
        # Safetensors upstream chỉ chứa backbone, không có 34 classifier.
        # Nạp bin đã xác minh bằng weights_only=True, không chạy loader upstream.
        config._name_or_path = directory
        self.model = AutoModel.from_config(
            config,
            trust_remote_code=True,
            code_revision=self.settings.revision,
        )
        state = torch.load(
            self.settings.model_dir / "pytorch_model.bin",
            map_location="cpu",
            weights_only=True,
            mmap=True,
        )
        self.model.load_state_dict(state, strict=True)
        del state
        self.model.to("cpu").eval()
        self.tokenizer = AutoTokenizer.from_pretrained(
            directory,
            local_files_only=True,
            trust_remote_code=False,
            use_fast=False,
        )
        self.loaded = True

    def predict_indices(self, texts: list[str]) -> list[np.ndarray]:
        """[34, 2]: class index và confidence. Không gán nghĩa sentiment trước duyệt."""
        import torch

        chunks, owners = [], []
        for owner, text in enumerate(texts):
            for ids in token_chunks(mask_pii(text), self.tokenizer):
                chunks.append(
                    self.tokenizer.prepare_for_model(
                        ids,
                        add_special_tokens=True,
                        return_token_type_ids=False,
                        return_attention_mask=True,
                        truncation=False,
                    )
                )
                owners.append(owner)
        # NONE confidence=1 cho text chỉ có khoảng trắng; không tạo aspect giả.
        merged = [np.column_stack((np.full(34, NONE_INDEX), np.ones(34))) for _ in texts]
        best = [np.full(34, -1.0) for _ in texts]
        size = self.settings.inference_batch_size
        with self.lock, torch.inference_mode():
            for start in range(0, len(chunks), size):
                batch = self.tokenizer.pad(chunks[start : start + size], return_tensors="pt")
                if batch["input_ids"].shape[1] > MAX_TOKENS:
                    raise ValueError("Chunk vượt quá giới hạn token")
                logits = self.model(**batch).logits
                if tuple(logits.shape) != (len(owners[start : start + size]), 34, 4):
                    raise ValueError("Model trả về logits sai kích thước")
                probs = torch.softmax(logits, dim=-1)
                if not torch.isfinite(probs).all():
                    raise ValueError("Model trả về xác suất không hữu hạn")
                confidences, indices = probs.max(dim=-1)
                for offset, (idx, conf) in enumerate(
                    zip(indices.numpy(), confidences.numpy(), strict=True)
                ):
                    owner = owners[start + offset]
                    # NONE của câu khác không xóa một aspect đã tìm thấy.
                    update = (idx != NONE_INDEX) & (conf > best[owner])
                    merged[owner][update, 0] = idx[update]
                    merged[owner][update, 1] = conf[update]
                    best[owner][update] = conf[update]
        return merged

    def analyze(self, texts: list[str]):
        if not self.loaded or self.settings.label_order is None:
            raise RuntimeError("Model hoặc nhãn chưa sẵn sàng")
        results = []
        for prediction in self.predict_indices(texts):
            aspects = []
            for code, (index, confidence) in zip(ASPECTS, prediction, strict=True):
                if int(index) != NONE_INDEX and confidence >= self.settings.threshold:
                    aspects.append(
                        {
                            "aspect": code,
                            "sentiment": self.settings.label_order[int(index)],
                            "confidence": float(confidence),
                        }
                    )
            results.append({"aspects": aspects})
        return {"model_version": self.settings.model_version, "results": results}
