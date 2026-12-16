"""Authorization boundary for shared asynchronous report task wiring."""

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import ChatMessage
from app.schemas.analytics_m8 import AnalyticsExportCreate
from app.services.chat_service import owned_session
from app.services.report_service import export_report


async def render_export(ctx, body: AnalyticsExportCreate, readonly=None) -> bytes:
    await owned_session(ctx, body.session_id, "ask_data")
    message = await ctx.pg.get(ChatMessage, body.message_id, populate_existing=True)
    if (
        not message
        or message.session_id != body.session_id
        or message.sender_role != "assistant"
        or message.generation_status != "completed"
    ):
        raise AppException(ErrorCode.NOT_FOUND)
    payload = message.chart_payload or {}
    data = payload.get("analytics_result", {})
    if not data or data.get("query_id") != body.query_id:
        raise AppException(ErrorCode.VERSION_CONFLICT, "报告查询标识与原结果不一致")
    return await export_report(ctx, body, message, readonly, audit=False)
