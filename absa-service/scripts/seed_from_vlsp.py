"""Tạo hoặc nhập review demo từ phân bố nhãn VLSP. Không xuất văn bản gốc."""

import argparse
import calendar
import csv
import hashlib
import io
import json
import os
import random
import urllib.error
import urllib.request
import uuid
from datetime import date, datetime, timedelta
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from app.catalog import ASPECTS
from app.config import ROOT

SUBJECTS = {
    "FACILITIES": "khu vực tiện ích",
    "FOOD&DRINKS": "đồ ăn và thức uống",
    "HOTEL": "khách sạn",
    "LOCATION": "vị trí",
    "ROOMS": "phòng",
    "ROOM_AMENITIES": "tiện nghi trong phòng",
    "SERVICE": "nhân viên",
}
OPINIONS = {
    "CLEANLINESS": ("rất sạch", "còn bẩn", "có vệ sinh hằng ngày"),
    "COMFORT": ("khá thoải mái", "gây khó chịu", "ở mức bình thường"),
    "DESIGN&FEATURES": ("có thiết kế đẹp", "bố trí bất tiện", "có kiểu bố trí đơn giản"),
    "GENERAL": ("rất tốt", "chưa đạt mong đợi", "ở mức bình thường"),
    "MISCELLANEOUS": ("có nhiều điểm đáng thích", "còn nhiều bất tiện", "khá bình thường"),
    "PRICES": ("có giá hợp lý", "có giá quá cao", "có giá tầm trung"),
    "QUALITY": ("có chất lượng tốt", "có chất lượng kém", "có chất lượng trung bình"),
    "STYLE&OPTIONS": ("có thực đơn đa dạng", "ít món để chọn", "có các món cơ bản"),
}
SPECIFIC = {
    "SERVICE#GENERAL": ("phục vụ nhiệt tình", "phục vụ thiếu lịch sự", "làm việc theo quy trình"),
    "LOCATION#GENERAL": ("thuận tiện đi lại", "xa các điểm tham quan", "nằm gần đường chính"),
    "FOOD&DRINKS#QUALITY": ("rất ngon", "không ngon", "có vị vừa phải"),
}
FIELDS = ("external_id", "review_date", "source", "lang", "text")


def six_months_before(day: date) -> date:
    year, month = divmod(day.year * 12 + day.month - 7, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def sentence(aspect: str, label: int) -> str:
    subject, attribute = aspect.split("#")
    opinion = SPECIFIC.get(aspect, OPINIONS[attribute])[label - 1]
    text = f"{SUBJECTS[subject]} {opinion}"
    return text[0].upper() + text[1:]


def sample_rows(dataset: Path, count: int, end: date, seed: int):
    if not 1 <= count <= 1000:
        raise ValueError("Số mẫu phải từ 1 đến 1.000")
    lock = json.loads((ROOT / "dataset-lock.json").read_text(encoding="utf-8"))
    with dataset.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != lock["sha256"]:
            raise ValueError("Checksum dataset không khớp snapshot đã ghim")
    with dataset.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.DictReader(stream)
        candidates = []
        for index, row in enumerate(reader, start=1):
            if row["type"] != "train":
                continue
            labels = [(aspect, int(row[aspect])) for aspect in ASPECTS if row[aspect] != "0"]
            if labels:
                candidates.append((index, labels))
    if count > len(candidates):
        raise ValueError("Tập train có ít mẫu hợp lệ hơn số mẫu yêu cầu")
    rng = random.Random(seed)
    start = six_months_before(end)
    for index, labels in rng.sample(candidates, count):
        day = start + timedelta(days=rng.randrange((end - start).days + 1))
        yield {
            "external_id": f"demo-vlsp2018-{index}",
            "review_date": day.isoformat(),
            "source": "CSV",
            "lang": "vi",
            "text": ". ".join(sentence(aspect, label) for aspect, label in labels) + ".",
        }


def csv_bytes(rows) -> bytes:
    stream = io.StringIO(newline="")
    writer = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return stream.getvalue().encode("utf-8")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def upload(api_url: str, payload: bytes, token: str) -> int:
    url = urlsplit(api_url)
    local = url.scheme == "http" and url.hostname in {"localhost", "127.0.0.1", "::1"}
    if (
        not (url.scheme == "https" or local)
        or not url.hostname
        or url.username is not None
        or url.query
        or url.fragment
    ):
        raise ValueError("URL API cần HTTPS hoặc HTTP localhost")
    boundary = uuid.uuid4().hex
    body = (
        (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
            'filename="vlsp-demo.csv"\r\nContent-Type: text/csv\r\n\r\n'
        ).encode()
        + payload
        + f"\r\n--{boundary}--\r\n".encode()
    )
    request = urllib.request.Request(
        api_url.rstrip("/") + "/quality/reviews/import",
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
        },
        method="POST",
    )
    with urllib.request.build_opener(NoRedirect()).open(request, timeout=90) as response:
        result = json.load(response)
    if not result.get("success") or not isinstance(result.get("data", {}).get("processed"), int):
        raise ValueError("API không trả số bản ghi đã xử lý")
    return result["data"]["processed"]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, default=ROOT / "data" / "VLSP2018-ABSA-Hotel.csv")
    parser.add_argument("--output", type=Path, help="Đường dẫn CSV demo local")
    parser.add_argument("--api-url", help="Prefix API đích, ví dụ http://localhost:8080/api/v1")
    parser.add_argument("--count", type=int, default=500)
    parser.add_argument("--seed", type=int, default=2018)
    parser.add_argument("--end-date", type=date.fromisoformat)
    args = parser.parse_args()
    if not args.output and not args.api_url:
        parser.error("Cần --output hoặc --api-url")
    token = os.environ.get("QUALITY_SEED_TOKEN", "").strip()
    if args.api_url and not token:
        parser.error("Đặt QUALITY_SEED_TOKEN của tài khoản QM_ADMIN hoặc QM_MANAGER")
    end = args.end_date or datetime.now(ZoneInfo("Asia/Ho_Chi_Minh")).date()
    try:
        payload = csv_bytes(sample_rows(args.dataset, args.count, end, args.seed))
        if args.output:
            args.output.write_bytes(payload)
            print(f"Đã tạo {args.count} review demo.")
        if args.api_url:
            print(f"API đã xử lý {upload(args.api_url, payload, token)} bản ghi demo.")
    except urllib.error.HTTPError as error:
        parser.exit(1, f"API trả HTTP {error.code}.\n")
    except urllib.error.URLError:
        parser.exit(1, "Không thể kết nối API quality.\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
