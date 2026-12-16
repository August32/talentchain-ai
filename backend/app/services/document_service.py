import asyncio
import base64
import re
from io import BytesIO
from pathlib import Path

from pydantic import BaseModel

from app.core.exceptions import AppException, ErrorCode
from app.services.storage_service import MAX_SINGLE_FILE_BYTES, get_storage_provider


class OCRText(BaseModel):
    text: str


def _page_needs_ocr(text: str, has_images: bool) -> bool:
    stripped = text.strip()
    if not stripped:
        return True
    if not has_images:
        return False
    # 拦截 BOSS 直聘等扫描件自带的隐形跟踪水印（纯长串字母数字/~~，无实际简历中文内容）
    cjk_count = len(re.findall(r"[\u4e00-\u9fff]", stripped))
    cleaned = re.sub(r"[A-Za-z0-9_/+=-]{20,}~*", "", stripped)
    cleaned = re.sub(r"[~\s]+", "", cleaned)
    return cjk_count < 15 and len(cleaned) < 40


async def extract_text(path, gateway):
    storage = get_storage_provider()
    raw = await asyncio.to_thread(storage.read_bytes, path)
    ext = Path(path).suffix.lower()
    images = []
    page_text = {}

    def read():
        if ext == ".txt" or ext == ".md":
            return raw.decode("utf-8-sig")
        if ext == ".docx":
            from docx import Document

            doc = Document(BytesIO(raw))
            return "\n".join(
                [
                    *(p.text for p in doc.paragraphs),
                    *(" | ".join(c.text for c in row.cells) for t in doc.tables for row in t.rows),
                ]
            )
        if ext == ".xlsx":
            from openpyxl import load_workbook

            book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
            try:
                return "\n".join(" | ".join(str(c or "") for c in row) for s in book for row in s.values)
            finally:
                book.close()
        if ext == ".pdf":
            import pymupdf

            with pymupdf.open(stream=raw, filetype="pdf") as doc:
                if len(doc) > 100:
                    raise AppException(ErrorCode.FILE_LIMIT_EXCEEDED, "文档最多100页")
                pages = []
                for i, page in enumerate(doc):
                    text = page.get_text()
                    if _page_needs_ocr(text, bool(page.get_images())):
                        images.append(
                            (i + 1, "data:image/png;base64,"
                             + base64.b64encode(page.get_pixmap(dpi=180).tobytes("png")).decode())
                        )
                    else:
                        page_text[i + 1] = text
                return "\n".join(pages)
        images.append(
            (1, "data:image/"
            + ("jpeg" if ext in (".jpg", ".jpeg") else "png")
            + ";base64,"
            + base64.b64encode(raw).decode())
        )
        return ""

    try:
        text = await asyncio.to_thread(read)
        for page_no, image in images:
            result = await gateway.structured(
                "ocr",
                {},
                OCRText,
                mock_data={"text": "图像文档待核实"},
                images=[image],
                model=gateway.settings.llm_vision_model,
            )
            if not result.text.strip() or result.text.strip() == "图像文档待核实":
                raise AppException(ErrorCode.INVALID_PARAMS, "扫描件尚未识别，请核对原件后重试")
            page_text[page_no] = result.text
        if page_text:
            text = "\n".join(f"第{number}页\n{value}" for number, value in sorted(page_text.items()))
        if not text.strip():
            raise ValueError("empty document")
        return text[:100000]
    except (ValueError, UnicodeError, OSError):
        raise AppException(ErrorCode.INVALID_PARAMS, "文档无法解析，请检查文件内容") from None


async def save_upload(file, bucket):
    ext = Path(file.filename or "").suffix.lower()
    allowed = (
        {".pdf", ".docx", ".txt", ".png", ".jpg", ".jpeg"}
        if bucket == "resumes"
        else {".pdf", ".docx", ".txt", ".xlsx"}
    )
    if ext not in allowed:
        raise AppException(ErrorCode.UNSUPPORTED_FILE_TYPE)
    content = await file.read(MAX_SINGLE_FILE_BYTES + 1)
    if not content or len(content) > MAX_SINGLE_FILE_BYTES:
        raise AppException(ErrorCode.FILE_LIMIT_EXCEEDED)
    return await asyncio.to_thread(get_storage_provider().save_bytes, bucket, file.filename, content)
