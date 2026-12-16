"""Resume source extraction retaining stable page/paragraph locations."""

import asyncio
import base64
import hashlib
import json
from pathlib import Path

from app.ai.rag.located import parse_policy
from app.core.exceptions import AppException, ErrorCode
from app.services.document_service import OCRText
from app.services.storage_service import get_storage_provider


async def extract_resume(path, gateway):
    if Path(path).suffix.lower() in (".png", ".jpg", ".jpeg"):
        raw = await asyncio.to_thread(get_storage_provider().read_bytes, path)
        if getattr(gateway, "mock", False):
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "扫描件需要可定位OCR适配器")
        mime = "png" if Path(path).suffix.lower() == ".png" else "jpeg"
        image = f"data:image/{mime};base64," + base64.b64encode(raw).decode()
        result = await gateway.structured(
            "ocr",
            {},
            OCRText,
            images=[image],
            mock_data={"text": ""},
            model=gateway.settings.llm_vision_model,
        )
        if not result.text.strip():
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "扫描件OCR未得到正文")
        units, checksum = [(result.text, {"page": 1, "extraction": "ocr"})], hashlib.sha256(raw).hexdigest()
    else:
        units, checksum = await parse_policy(path, gateway)
    text = "\n".join(json.dumps(location, ensure_ascii=False) + "\n" + text for text, location in units)
    if len(text) > 100000:
        raise AppException(ErrorCode.FILE_LIMIT_EXCEEDED, "简历正文超出解析上限")
    return text, {"sha256": checksum, "locations": [location for _, location in units]}


class LocatedResumeText(str):
    def __new__(cls, text, provenance):
        value = super().__new__(cls, text)
        value.provenance = provenance
        return value


async def extract_text(path, gateway):
    text, provenance = await extract_resume(path, gateway)
    return LocatedResumeText(text, provenance)
