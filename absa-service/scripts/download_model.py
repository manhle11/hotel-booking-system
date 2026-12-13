"""Chỉ tải snapshot đã kiểm tra; không dùng main/latest hoặc thực thi Python model."""

import argparse
import hashlib
import json
import os
import shutil
import tempfile
import urllib.request
from pathlib import Path

from app.config import ROOT


def download(destination: Path, revision: str, source: Path | None = None):
    lock = json.loads((ROOT / "model-lock.json").read_text())
    if revision != lock["revision"]:
        raise ValueError("Revision chưa được kiểm tra trong model-lock.json")
    destination.mkdir(parents=True, exist_ok=True)
    for name, expected in lock["files"].items():
        target = destination / name
        if target.exists():
            with target.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() == expected["sha256"]:
                    continue
        with tempfile.NamedTemporaryFile(dir=destination, delete=False) as temp:
            temporary = Path(temp.name)
        try:
            if source:
                shutil.copyfile(source / name, temporary)
            else:
                url = f"https://huggingface.co/{lock['repo_id']}/resolve/{revision}/{name}"
                with (
                    urllib.request.urlopen(url, timeout=120) as response,
                    temporary.open("wb") as out,
                ):
                    shutil.copyfileobj(response, out)
            with temporary.open("rb") as stream:
                actual = hashlib.file_digest(stream, "sha256").hexdigest()
            if actual != expected["sha256"]:
                raise ValueError(f"Checksum không khớp: {name}")
            temporary.chmod(0o644)
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", type=Path, default=ROOT / "models")
    parser.add_argument("--source", type=Path, help="Copy snapshot local, vẫn xác minh checksum")
    args = parser.parse_args()
    download(args.destination, os.environ["MODEL_REVISION"], args.source)


if __name__ == "__main__":
    main()
