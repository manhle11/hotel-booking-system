"""Tải đúng snapshot CSV hiệu chỉnh đã ghim; dữ liệu không được đưa vào Git/image."""

import argparse
import hashlib
import json
import shutil
import tempfile
import urllib.request
from pathlib import Path

from app.config import ROOT


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--destination", type=Path, default=ROOT / "data")
    args = parser.parse_args()
    lock = json.loads((ROOT / "dataset-lock.json").read_text())
    args.destination.mkdir(parents=True, exist_ok=True)
    target = args.destination / lock["filename"]
    url = (
        f"https://huggingface.co/datasets/{lock['repo_id']}/resolve/"
        f"{lock['revision']}/{lock['filename']}"
    )
    with tempfile.NamedTemporaryFile(dir=args.destination, delete=False) as stream:
        temporary = Path(stream.name)
    try:
        with urllib.request.urlopen(url, timeout=120) as response, temporary.open("wb") as output:
            shutil.copyfileobj(response, output)
        with temporary.open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if digest != lock["sha256"]:
            raise ValueError("Checksum dataset không khớp snapshot đã ghim")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
