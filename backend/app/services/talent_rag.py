"""Bounded extractive talent answers with per-person, per-version support."""

import json

from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import TalentArchive
from app.services.privacy_service import redact_private
from app.services.tasks.ledger import digest

FIELDS = {
    "job_role": "岗位与层级",
    "highest_education": "学历",
    "school_major": "院校与专业",
    "work_years": "工作年限",
    "skills": "核心技能与领域",
    "radar_scores": "六维能力雷达",
    "work_experiences": "工作履历",
    "project_experiences": "项目经历",
}


class TalentQuote(BaseModel):
    evidence_id: int = Field(ge=1)
    quote: str = Field(min_length=1, max_length=1600)


class TalentFinding(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    analysis: str = Field(min_length=1, max_length=1200)
    evidence_ids: list[int] = Field(min_length=1, max_length=12)


class TalentAnswerDraft(BaseModel):
    quotes: list[TalentQuote] = Field(default_factory=list, max_length=30)
    findings: list[TalentFinding] = Field(default_factory=list, max_length=8)


def _format_job_role(row: TalentArchive) -> str:
    parts: list[str] = []
    if row.dept_name:
        parts.append(f"所属部门：{row.dept_name}")
    if row.job_name:
        parts.append(f"当前岗位：{row.job_name}")
    status_label = "在职" if row.person_status == "in_service" else "储备人才"
    parts.append(f"人员状态：{status_label}")
    if row.talent_level:
        parts.append(f"能力等级：{row.talent_level}")
    if row.potential_grade:
        parts.append(f"潜力评级：{row.potential_grade}")
    return "；".join(parts)


def _format_school_major(row: TalentArchive) -> str:
    return " · ".join(p for p in (row.school_name, row.major) if p)


def _format_skills(row: TalentArchive) -> str:
    tags = row.profile_tags if isinstance(row.profile_tags, dict) else {}
    parts: list[str] = []
    skills = [str(s).strip() for s in (tags.get("skills") or []) if str(s).strip()]
    domains = [str(s).strip() for s in (tags.get("domain_tags") or []) if str(s).strip()]
    fits = [str(s).strip() for s in (tags.get("fit_positions") or []) if str(s).strip()]
    if skills:
        parts.append(f"核心技能：{'、'.join(skills)}")
    if domains:
        parts.append(f"领域标签：{'、'.join(domains)}")
    if fits:
        parts.append(f"适配岗位：{'、'.join(fits)}")
    return "；".join(parts)


def _format_radar(row: TalentArchive) -> str:
    scores = row.radar_scores if isinstance(row.radar_scores, dict) else {}
    numeric: list[tuple[str, float]] = []
    for dim, val in scores.items():
        if isinstance(val, (int, float)) and not isinstance(val, bool):
            numeric.append((str(dim), float(val)))
    if not numeric:
        return ""
    ordered = sorted(numeric, key=lambda item: (-item[1], item[0]))
    detail = "、".join(f"{dim} {val:g}分" for dim, val in ordered)
    if len(ordered) >= 4:
        top = "、".join(f"{dim} {val:g}分" for dim, val in ordered[:2])
        low = "、".join(f"{dim} {val:g}分" for dim, val in ordered[-2:])
        return f"{detail}（相对优势：{top}；相对薄弱：{low}）"
    if len(ordered) >= 2:
        top = f"{ordered[0][0]} {ordered[0][1]:g}分"
        low = f"{ordered[-1][0]} {ordered[-1][1]:g}分"
        return f"{detail}（相对优势：{top}；相对薄弱：{low}）"
    return detail


def _format_structured_value(value) -> str:
    if isinstance(value, list) and value and all(isinstance(item, dict) for item in value):
        lines: list[str] = []
        for item in value:
            segs = [
                f"{k}:{v}"
                if not isinstance(v, list)
                else f"{k}:{'、'.join(str(x) for x in v)}"
                for k, v in item.items()
                if v not in (None, "", [])
            ]
            if segs:
                lines.append("，".join(segs))
        if lines:
            return "；".join(lines)
    if isinstance(value, (list, dict)):
        return json.dumps(value, ensure_ascii=False, default=str)
    return str(value)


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

        # Non-PII structured capability fields already authorized under talent_archive:read.
        values = {
            "job_role": _format_job_role(row),
            "highest_education": row.highest_education,
            "school_major": _format_school_major(row),
            "work_years": f"{float(row.work_years):g}年",
            "skills": _format_skills(row),
            "radar_scores": _format_radar(row),
        }
        # Sensitive narrative fields stay strictly governed by S3-01 page & model masks.
        sensitive_values = {
            "work_experiences": row.work_experiences,
            "project_experiences": row.project_experiences,
        }
        if ctx.access is not None:
            model_values = await ctx.access.mask_values(
                "talent_archive", "model", ctx.access.ref(row), sensitive_values,
            )
            page_values = await ctx.access.mask_values(
                "talent_archive", "page", ctx.access.ref(row), sensitive_values,
            )
            values.update({
                key: value if page_values.get(key) == value else None
                for key, value in model_values.items()
            })
        else:
            values.update(redact_private(sensitive_values))

        for field, value in values.items():
            if value is None or value == [] or value == {} or value == "":
                continue
            text = _format_structured_value(value)[:1400]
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


def verify_findings(draft, quotes):
    verified_ids = {q["source"]["evidence_id"] for q in quotes}
    findings = []
    for item in getattr(draft, "findings", []) or []:
        eids: list[int] = []
        for eid in item.evidence_ids:
            if eid not in verified_ids:
                raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "研判结论引用了未核验依据，请重试")
            if eid not in eids:
                eids.append(eid)
        if eids:
            findings.append({
                "title": item.title.strip(),
                "analysis": item.analysis.strip(),
                "evidence_ids": eids,
            })
    return findings


def _cite_tag(source: dict) -> str:
    return f'【档案{source["talent_id"]}·v{source["version"]}·{source["field"]}】'


def render(quotes, findings=None):
    if not quotes:
        return "当前授权档案中没有可核验的相关证据，请补充材料。"
    if findings:
        by_id = {q["source"]["evidence_id"]: q["source"] for q in quotes}
        blocks: list[str] = []
        for item in findings:
            tags = "".join(_cite_tag(by_id[eid]) for eid in item["evidence_ids"] if eid in by_id)
            blocks.append(f'### {item["title"]}\n{item["analysis"]}{tags}')
        evidence_lines = "\n".join(
            f'- **{q["source"]["label"]}**：{q["quote"]}{_cite_tag(q["source"])}'
            for q in quotes
        )
        blocks.append(f"---\n### 已核验档案依据\n{evidence_lines}")
        return "\n\n".join(blocks)
    return "\n".join(
        f'{q["source"]["label"]}：{q["quote"]}{_cite_tag(q["source"])}'
        for q in quotes
    )


async def validate_talent_message(ctx, message):
    if message.sender_role != "assistant" or not message.content:
        return
    result = message.talent_result
    if message.generation_status != "completed" or not result:
        raise AppException(ErrorCode.FORBIDDEN, "历史研判缺少完整可核验依据，请重新查询")
    quotes = result.get("quotes", [])
    findings = result.get("findings") or None
    if message.content != render(quotes, findings):
        raise AppException(ErrorCode.FORBIDDEN, "历史研判内容与依据不一致")
    current = await sources(ctx, result.get("talent_ids", []))
    valid = {item["digest"]: item for item in current}
    verified_eids: set[int] = set()
    for quote in quotes:
        source = quote.get("source", {})
        if (
            valid.get(source.get("digest")) != source
            or quote.get("quote", "") not in source.get("text", "")
        ):
            raise AppException(ErrorCode.FORBIDDEN, "历史研判来源或授权已变化，请重新查询")
        verified_eids.add(source.get("evidence_id"))
    for item in findings or []:
        eids = item.get("evidence_ids") or []
        if not eids or any(eid not in verified_eids for eid in eids):
            raise AppException(ErrorCode.FORBIDDEN, "历史研判依据不完整，请重新查询")
