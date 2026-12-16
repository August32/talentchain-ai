import sys
from types import SimpleNamespace

import pytest

from app.core.exceptions import AppException
from app.services import document_service as service


class Document(list):
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def page(text):
    return SimpleNamespace(
        get_text=lambda: text,
        get_images=lambda: [],
        get_pixmap=lambda **kwargs: SimpleNamespace(tobytes=lambda fmt: b"image"),
    )


async def test_mixed_pdf_preserves_ocr_page_order(monkeypatch):
    monkeypatch.setattr(
        service, "get_storage_provider", lambda: SimpleNamespace(read_bytes=lambda p: b"pdf")
    )
    monkeypatch.setitem(sys.modules, "pymupdf", SimpleNamespace(
        open=lambda **kwargs: Document([page(""), page("second"), page("")]),
    ))
    answers = iter(["first", "third"])

    async def structured(*args, **kwargs):
        return service.OCRText(text=next(answers))

    gateway = SimpleNamespace(structured=structured, settings=SimpleNamespace(llm_vision_model="synthetic"))
    result = await service.extract_text("synthetic.pdf", gateway)
    assert result == "第1页\nfirst\n第2页\nsecond\n第3页\nthird"


async def test_mock_ocr_placeholder_is_not_success(monkeypatch):
    monkeypatch.setattr(
        service, "get_storage_provider", lambda: SimpleNamespace(read_bytes=lambda p: b"image")
    )

    async def structured(*args, **kwargs):
        return service.OCRText(text=kwargs["mock_data"]["text"])

    gateway = SimpleNamespace(structured=structured, settings=SimpleNamespace(llm_vision_model="synthetic"))
    with pytest.raises(AppException, match="扫描件尚未识别"):
        await service.extract_text("synthetic.png", gateway)
