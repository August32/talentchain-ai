"""Located source units and deterministic parent/child slicing (rule version 1)."""

import asyncio
import base64
import hashlib
import re
from io import BytesIO
from pathlib import Path

from app.core.exceptions import AppException, ErrorCode
from app.services.storage_service import get_storage_provider


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


async def parse_policy(path, gateway):
    raw = await asyncio.to_thread(get_storage_provider().read_bytes, path)
    ext = Path(path).suffix.lower()
    scans = []

    def read():
        if ext in (".txt", ".md"):
            return [(raw.decode("utf-8-sig"), {"format": ext[1:], "line": 1})]
        if ext == ".docx":
            from docx import Document

            doc = Document(BytesIO(raw))
            units = [(p.text, {"paragraph": i + 1}) for i, p in enumerate(doc.paragraphs)]
            for t, table in enumerate(doc.tables):
                header = " | ".join(c.text for c in table.rows[0].cells)
                units.extend(
                    (header + "\n" + " | ".join(c.text for c in row.cells), {"table": t + 1, "row": i + 1})
                    for i, row in enumerate(table.rows)
                    if i
                )
            return units
        if ext == ".xlsx":
            from openpyxl import load_workbook

            book = load_workbook(BytesIO(raw), read_only=True, data_only=True)
            try:
                units = []
                for sheet in book:
                    header = ""
                    for i, row in enumerate(sheet.values, 1):
                        text = " | ".join("" if c is None else str(c) for c in row)
                        if i == 1:
                            header = text
                        units.append(
                            (header + "\n" + text if i > 1 else text, {"sheet": sheet.title, "row": i})
                        )
                return units
            finally:
                book.close()
        if ext == ".pdf":
            import pymupdf

            with pymupdf.open(stream=raw, filetype="pdf") as doc:
                if len(doc) > 100:
                    raise AppException(ErrorCode.FILE_LIMIT_EXCEEDED)
                # Blank/scanned pages must never silently disappear or get fabricated text.
                units = [(page.get_text(), {"page": i + 1}) for i, page in enumerate(doc)]
                from app.services.document_service import _page_needs_ocr

                for i, page in enumerate(doc):
                    if _page_needs_ocr(units[i][0], bool(page.get_images())):
                        scans.append(
                            (
                                i,
                                "data:image/png;base64,"
                                + base64.b64encode(page.get_pixmap(dpi=180).tobytes("png")).decode(),
                            )
                        )
                return units
        raise AppException(ErrorCode.UNSUPPORTED_FILE_TYPE)

    units = await asyncio.to_thread(read)
    for i, image in scans:
        from app.services.document_service import OCRText

        if gateway is None or getattr(gateway, "mock", False):
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "扫描页需要可定位OCR适配器")
        result = await gateway.structured(
            "ocr",
            {},
            OCRText,
            images=[image],
            mock_data={"text": ""},
            model=gateway.settings.llm_vision_model,
        )
        if not result.text.strip():
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "扫描页OCR未得到正文")
        units[i] = (result.text, {"page": i + 1, "extraction": "ocr"})
    if not any(text.strip() for text, _ in units):
        raise AppException(ErrorCode.INVALID_PARAMS, "制度正文为空")
    return units, hashlib.sha256(raw).hexdigest()


def split_policy(units):
    parents, children = [], []
    for text, location in units:
        # Every clause is independent; no cross-clause overlap.
        boundaries = list(re.finditer(r"(?m)^(?:第[一二三四五六七八九十百零0-9]+[条章节]|#{1,6} ).*", text))
        offsets = sorted({0, *(m.start() for m in boundaries), len(text)})
        for start, end in zip(offsets, offsets[1:], strict=False):
            clause = text[start:end]
            if not clause.strip():
                continue
            title = clause.splitlines()[0][:255]
            for p in range(0, len(clause), 1200):
                body = clause[p : p + 1200]
                parent = len(parents)
                locator = {**location, "start": start + p, "end": start + p + len(body)}
                parents.append(dict(body=body, clause=title, title_path=title, locator=locator))
                for c in range(0, len(body), 290):
                    child = body[c : c + 350]
                    children.append(
                        dict(
                            body=child,
                            clause=title,
                            title_path=title,
                            parent=parent,
                            locator={**location, "start": start + p + c, "end": start + p + c + len(child)},
                        )
                    )
                    if c + 350 >= len(body):
                        break
    return parents, children
