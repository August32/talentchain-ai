import asyncio
import base64
import binascii
from io import BytesIO
from xml.sax.saxutils import escape

from PIL import Image

from app.core.exceptions import AppException, ErrorCode

# Retain the public storage seam for callers; synchronous exports return bytes only.
from app.services.storage_service import get_storage_provider as get_storage_provider


def decode_chart(value):
    if value is None:
        return None
    if not value.startswith("data:image/png;base64,") or len(value) > 12 * 1024 * 1024:
        raise AppException(ErrorCode.INVALID_PARAMS, "图表须为PNG Base64且不超过8MB")
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        if len(raw) > 8 * 1024 * 1024:
            raise ValueError("size")
        with Image.open(BytesIO(raw)) as image:
            if (
                image.format != "PNG"
                or image.width > 8192
                or image.height > 8192
                or image.width * image.height > 32000000
            ):
                raise ValueError("format")
            image.verify()
        return raw
    except (ValueError, binascii.Error, OSError, Image.DecompressionBombError):
        raise AppException(ErrorCode.INVALID_PARAMS, "图表PNG数据无效") from None


def build_report(title, format, content, chart, image):
    buffer = BytesIO()
    columns = chart.get("columns", [])
    rows = chart.get("rows", [])
    if format == "docx":
        from docx import Document
        from docx.shared import Inches

        doc = Document()
        doc.add_heading(title, 0)
        doc.add_paragraph(content)
        if image:
            doc.add_picture(BytesIO(image), width=Inches(6))
        if columns:
            table = doc.add_table(rows=1, cols=len(columns))
            table.style = "Table Grid"
            for cell, column in zip(table.rows[0].cells, columns, strict=True):
                cell.text = column
            for row in rows:
                for cell, column in zip(table.add_row().cells, columns, strict=True):
                    cell.text = str(row.get(column, ""))
        doc.save(buffer)
    else:
        from reportlab.lib import colors
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.lib.utils import ImageReader
        from reportlab.pdfbase import pdfmetrics
        from reportlab.pdfbase.cidfonts import UnicodeCIDFont
        from reportlab.platypus import Image as PDFImage
        from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

        pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
        style = ParagraphStyle("Chinese", fontName="STSong-Light", fontSize=10, leading=16, wordWrap="CJK")
        heading = ParagraphStyle("ChineseHeading", parent=style, fontSize=18, leading=26, spaceAfter=12)
        parts = [
            Paragraph(escape(title), heading),
            Paragraph(escape(content).replace("\n", "<br/>"), style),
            Spacer(1, 12),
        ]
        if image:
            width, height = ImageReader(BytesIO(image)).getSize()
            scale = min(450 / width, 500 / height)
            parts.extend(
                [PDFImage(BytesIO(image), width=width * scale, height=height * scale), Spacer(1, 12)]
            )
        if columns:
            data = [[Paragraph(escape(str(c)), style) for c in columns]]
            data.extend([[Paragraph(escape(str(row.get(c, ""))), style) for c in columns] for row in rows])
            table = Table(data, colWidths=[450 / max(1, len(columns))] * len(columns), repeatRows=1)
            table.setStyle(
                TableStyle(
                    [("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("VALIGN", (0, 0), (-1, -1), "TOP")]
                )
            )
            parts.append(table)
        SimpleDocTemplate(buffer, title=title, author="TalentChain", leftMargin=50, rightMargin=50).build(
            parts
        )
    return buffer.getvalue()


async def export_report(ctx, body, message, readonly=None, *, audit=True):
    await ctx.recheck_access()
    report_text, chart = message.content, message.chart_payload or {}
    image = None
    structured = chart.get("analytics_result")
    if structured:
        from app.schemas.analytics_m8 import AnalyticsScope
        from app.services.analytics import compute, fingerprint, summary, validate_message

        await validate_message(ctx, message)
        if not message.chart_payload:
            raise AppException(ErrorCode.FORBIDDEN, "来源或权限已变化，请重新查询")
        value = await compute(ctx, AnalyticsScope.model_validate(structured["scope"]), action="export")
        prior = dict(structured)
        prior.pop("query_id", None)
        prior.pop("data_as_of", None)
        if value.status != "ready" or fingerprint(prior) != fingerprint(
            value.model_dump(mode="json", exclude={"query_id", "data_as_of"})
        ):
            raise AppException(ErrorCode.FORBIDDEN, "导出与原统计范围不一致，请重新统计")
        chart = value.model_dump(mode="json")
        report_text = summary(value)
    elif ctx.access is not None:
        source = getattr(message, "source_query", None)
        if (
            readonly is None
            or not isinstance(source, dict)
            or source.get("version") != 1
            or source.get("resource") != "analytics"
            or source.get("auth_epoch") != ctx.user.auth_epoch
            or not isinstance(source.get("sql"), str)
        ):
            raise AppException(ErrorCode.FORBIDDEN, "该历史结果缺少可核验来源，请重新统计")
        from app.ai.agents.data_decision import chart_type
        from app.ai.vanna_engine.engine import execute_with_repair

        ids, hidden = await ctx.access.analytics_projection("export", action="export")
        detail_ids = await ctx.access.analytics_detail_ids("export")
        read_ids = set(await ctx.access.authorized_talent_ids("analytics", "read"))
        ids = [i for i in ids if i in read_ids]
        if not ids:
            raise AppException(ErrorCode.FORBIDDEN)
        if audit:
            await ctx.mysql.commit()

        async def no_repair(*args):
            raise AppException(ErrorCode.FORBIDDEN, "该历史统计无法按当前导出权限重建，请重新统计")

        _, rows = await execute_with_repair(
            readonly,
            source["sql"],
            no_repair,
            talent_ids=ids,
            forbidden_columns=hidden,
            detail_ids=detail_ids,
        )
        chart = {
            "recommended_chart": chart_type(rows),
            "columns": list(rows[0]) if rows else [],
            "rows": rows,
        }
        report_text = "按当前导出权限重新核验的统计结果。"
    else:
        image = decode_chart(body.chart_image_base64)
    if len(body.report_title) > 255 or not body.report_title.strip():
        raise AppException(ErrorCode.INVALID_PARAMS)
    if ctx.access is not None:
        # Release authorization read locks before document rendering.
        if audit:
            await ctx.mysql.commit()
    raw = await asyncio.to_thread(
        build_report,
        body.report_title,
        body.export_format,
        report_text,
        chart,
        image,
    )
    await ctx.recheck_access()
    if audit:
        ctx.audit(
            "export_report",
            "chat_message",
            message.id,
            {"export_format": body.export_format},
        )
        await ctx.save()
    await ctx.recheck_access()
    return raw
