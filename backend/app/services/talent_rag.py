"""Bounded extractive talent answers with per-person, per-version support."""

import json

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import TalentArchive
from app.services.privacy_service import redact_private
from app.services.tasks.ledger import digest

FIELDS = {"highest_education": "学历", "work_years": "工作年限", "work_experiences": "工作履历",
          "project_experiences": "项目经历"}


class TalentQuote(BaseModel):
    evidence_id: int = Field(ge=1)
    quote: str = Field(min_length=1, max_length=1600)


class TalentAnswerDraft(BaseModel):
    quotes: list[TalentQuote] = Field(max_length=30)


async def sources(ctx, ids):
    result = []
    for talent_id in sorted(set(ids)):
        async with AsyncSession(bind=ctx.pg.bind, expire_on_commit=False) as db:
            row = await db.get(TalentArchive, talent_id)
        if row is None or row.deleted_at:
            raise AppException(ErrorCode.NOT_FOUND)
        if ctx.access is not None:
            await ctx.access.authorize("talent_archive", "read", ctx.access.ref(row))
        elif (
            (ctx.user.role_code == "employee" and row.user_id != ctx.user.user_id)
            or (ctx.user.data_scope == "dept" and row.dept_id != ctx.user.dept_id)
            or (ctx.user.data_scope == "self" and row.user_id != ctx.user.user_id)
        ):
            raise AppException(ErrorCode.FORBIDDEN)
        values = {"highest_education": row.highest_education, "work_years": float(row.work_years),
                  "work_experiences": row.work_experiences, "project_experiences": row.project_experiences}
        if ctx.access is not None:
            model_values = await ctx.access.mask_values(
                "talent_archive", "model", ctx.access.ref(row), values,
            )
            page_values = await ctx.access.mask_values(
                "talent_archive", "page", ctx.access.ref(row), values,
            )
            values.update({key: value if page_values.get(key) == value else None
                           for key, value in model_values.items()})
        else:
            values = redact_private(values)
        for field, value in values.items():
            if value is None or value == [] or value == {} or value == "":
                continue
            text = (
                json.dumps(value, ensure_ascii=False, default=str)
                if isinstance(value, (list, dict)) else str(value)
            )
            text = text[:1400]
            result.append({
                "evidence_id": len(result) + 1, "talent_id": row.id, "version": row.row_version,
                "field": field, "label": f"{row.full_name}·{FIELDS[field]}",
                "text": text, "digest": digest([row.id, row.row_version, field, text]),
            })
    await ctx.recheck_access()
    return result


def verify(draft, evidence):
    by_id = {item["evidence_id"]: item for item in evidence}
    quotes = []
    seen = set()
    for quote in draft.quotes:
        source = by_id.get(quote.evidence_id)
        if source is None or quote.quote not in source["text"]:
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "研判摘录未通过来源核验，请重试")
        key = (quote.evidence_id, quote.quote)
        if key in seen:
            continue
        seen.add(key)
        quotes.append({"quote": quote.quote, "source": source})
    return quotes


def render(quotes):
    return "\n".join(
        f'{q["source"]["label"]}：{q["quote"]}'
        f'【档案{q["source"]["talent_id"]}·v{q["source"]["version"]}·{q["source"]["field"]}】'
        for q in quotes
    ) or "当前授权档案中没有可核验的相关证据，请补充材料。"


async def validate_talent_message(ctx, message):
    if message.sender_role != "assistant" or not message.content:
        return
    result = message.talent_result
    if message.generation_status != "completed" or not result:
        raise AppException(ErrorCode.FORBIDDEN, "历史研判缺少完整可核验依据，请重新查询")
    quotes = result.get("quotes", [])
    if message.content != render(quotes):
        raise AppException(ErrorCode.FORBIDDEN, "历史研判内容与依据不一致")
    current = await sources(ctx, result.get("talent_ids", []))
    valid = {item["digest"]: item for item in current}
    for quote in quotes:
        source = quote.get("source", {})
        if (
            valid.get(source.get("digest")) != source
            or quote.get("quote", "") not in source.get("text", "")
        ):
            raise AppException(ErrorCode.FORBIDDEN, "历史研判来源或授权已变化，请重新查询")
