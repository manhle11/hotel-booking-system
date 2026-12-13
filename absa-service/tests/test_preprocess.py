import unicodedata

from app.preprocess import mask_pii, normalize, token_chunks


class TinyTokenizer:
    def num_special_tokens_to_add(self, pair=False):
        return 2

    def encode(self, text, add_special_tokens=False):
        return [ord(char) for char in text]


def test_unicode_html_and_spaces():
    text = unicodedata.normalize("NFD", "Phòng") + " &amp;\n\t sạch"
    assert normalize(text) == "Phòng & sạch"


def test_contact_and_known_name_masking():
    text = "NGUYỄN VĂN AN, email an+hotel@example.test, số +84 912 345 678; 0912.345.678"
    cleaned = mask_pii(text, ["Nguyễn Văn An"])
    assert "NGUYỄN" not in cleaned
    assert "@" not in cleaned
    assert "0912" not in cleaned
    assert "+84" not in cleaned
    assert cleaned.count("[SỐ ĐIỆN THOẠI]") == 2


def test_contextual_names_and_aspect_text():
    assert "Nguyễn Văn An" not in mask_pii("tôi tên là Nguyễn Văn An. Phòng sạch.")
    assert mask_pii("Phòng sạch, nhân viên nhiệt tình.") == "Phòng sạch, nhân viên nhiệt tình."


def test_sentence_boundaries_are_preferred():
    assert token_chunks("abc. def.", TinyTokenizer(), 8) == [
        [ord(c) for c in "abc."],
        [ord(c) for c in "def."],
    ]


def test_single_long_sentence_preserves_every_token_and_budget():
    original = "a" * 1000
    chunks = token_chunks(original, TinyTokenizer())
    assert len(chunks) == 4
    assert all(len(chunk) + 2 <= 256 for chunk in chunks)
    assert [token for chunk in chunks for token in chunk] == [ord(c) for c in original]


def test_empty_text_has_no_chunks():
    assert token_chunks(" \n\t ", TinyTokenizer()) == []
