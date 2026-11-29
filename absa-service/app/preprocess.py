import html
import re
import unicodedata
from collections.abc import Iterable

from app.catalog import MAX_TOKENS

EMAIL = re.compile(r"[\w.+-]+@[\w.-]+\.[^\W\d_]{2,}", re.UNICODE)
PHONE = re.compile(r"(?<!\w)(?:\+?84|0)(?:[ .()-]*\d){8,10}(?!\w)")
CONTEXT_NAME = re.compile(
    r"(?P<prefix>\b(?:tên (?:tôi|mình|khách)(?: là)?|tôi tên(?: là)?|khách hàng)\s*[:：]?\s*)"
    r"[A-ZĐÀ-Ỹ][a-zđà-ỹ]+(?:\s+[A-ZĐÀ-Ỹ][a-zđà-ỹ]+){1,5}",
)


def normalize(text: str) -> str:
    return " ".join(unicodedata.normalize("NFC", html.unescape(text)).split())


def mask_pii(text: str, guest_names: Iterable[str] = ()) -> str:
    """Che contact và tên đã biết; không thay thế NER tên tự do ở ingestion PMS."""
    text = normalize(text)
    text = EMAIL.sub("[EMAIL]", text)
    text = PHONE.sub("[SỐ ĐIỆN THOẠI]", text)
    for name in sorted(
        filter(None, (normalize(name) for name in guest_names)), key=len, reverse=True
    ):
        text = re.sub(r"(?<!\w)" + re.escape(name) + r"(?!\w)", "[TÊN KHÁCH]", text, flags=re.I)
    return CONTEXT_NAME.sub(lambda match: match["prefix"] + "[TÊN KHÁCH]", text)


def token_chunks(text: str, tokenizer, max_tokens: int = MAX_TOKENS) -> list[list[int]]:
    """Chia theo câu, chia tiếp câu dài bằng token ID; không decode/re-encode làm mất token."""
    budget = max_tokens - tokenizer.num_special_tokens_to_add(pair=False)
    if budget <= 0:
        raise ValueError("Không đủ chỗ cho special token")
    chunks, current = [], []
    # text đã qua normalize/mask_pii; không html.unescape lần hai sau khi che PII.
    cleaned = " ".join(unicodedata.normalize("NFC", text).split())
    for sentence in re.split(r"(?<=[.!?…;])\s+", cleaned):
        ids = tokenizer.encode(sentence, add_special_tokens=False)
        if not ids:
            continue
        if len(current) + len(ids) <= budget:
            current.extend(ids)
            continue
        if current:
            chunks.append(current)
            current = []
        while len(ids) > budget:
            chunks.append(ids[:budget])
            ids = ids[budget:]
        current = ids
    if current:
        chunks.append(current)
    return chunks
