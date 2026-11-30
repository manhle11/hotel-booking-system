import csv
import hashlib
import io
import json
from datetime import date

import pytest

from app.catalog import ASPECTS
from scripts import seed_from_vlsp as seed


def fixture(tmp_path, monkeypatch):
    dataset = tmp_path / "sample.csv"
    base = dict.fromkeys(ASPECTS, "0")
    with dataset.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, ["type", "Review", *ASPECTS])
        writer.writeheader()
        for split, label in (("train", "2"), ("test", "1"), ("train", "3")):
            writer.writerow(
                {
                    **base,
                    "ROOMS#CLEANLINESS": label,
                    "type": split,
                    "Review": "private@example.test",
                }
            )
    digest = hashlib.sha256(dataset.read_bytes()).hexdigest()
    (tmp_path / "dataset-lock.json").write_text(json.dumps({"sha256": digest}))
    monkeypatch.setattr(seed, "ROOT", tmp_path)
    return dataset


def test_seed_uses_train_labels_and_renders_private_data_free_demo(tmp_path, monkeypatch):
    dataset = fixture(tmp_path, monkeypatch)
    end = date(2026, 8, 31)
    data = seed.csv_bytes(seed.sample_rows(dataset, 2, end, 2018))
    assert data == seed.csv_bytes(seed.sample_rows(dataset, 2, end, 2018))
    assert b"private@example.test" not in data

    rows = list(csv.DictReader(io.StringIO(data.decode())))
    assert {row["external_id"] for row in rows} == {"demo-vlsp2018-1", "demo-vlsp2018-3"}
    assert {row["text"] for row in rows} == {"Phòng còn bẩn.", "Phòng có vệ sinh hằng ngày."}
    assert {row["source"] for row in rows} == {"CSV"}
    assert seed.six_months_before(end) == date(2026, 2, 28)
    assert all(date(2026, 2, 28) <= date.fromisoformat(row["review_date"]) <= end for row in rows)


def test_seed_rejects_modified_snapshot(tmp_path, monkeypatch):
    dataset = fixture(tmp_path, monkeypatch)
    dataset.write_text("modified")
    with pytest.raises(ValueError, match="Checksum"):
        list(seed.sample_rows(dataset, 1, date(2026, 11, 30), 2018))


def test_upload_posts_multipart_to_protected_endpoint(monkeypatch):
    def open_request(request, timeout):
        assert request.get_method() == "POST"
        assert request.full_url.endswith("/api/v1/quality/reviews/import")
        assert request.headers["Authorization"] == "Bearer test-token"
        assert b'filename="vlsp-demo.csv"' in request.data
        assert b"text\nexample" in request.data
        assert timeout == 90
        return io.BytesIO(b'{"success": true, "data": {"processed": 1}}')

    class Opener:
        open = staticmethod(open_request)

    monkeypatch.setattr(seed.urllib.request, "build_opener", lambda _: Opener())
    assert seed.upload("http://localhost:8080/api/v1", b"text\nexample", "test-token") == 1
    with pytest.raises(ValueError, match="HTTPS"):
        seed.upload("http://example.test", b"", "test-token")
