"""Bounded model focus selection; numeric explanations remain server-owned."""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.core.exceptions import ErrorCode
from app.services.matching import engine as e


class Focus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    talent_id: int
    factor: Literal["skill_fit", "experience_fit", "assessment_fit", "vector_score"]


class MatchFocus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Focus]


async def explain(ctx, job_id, candidates, baseline, ids):
    subjects, permitted = [], {}
    for candidate in candidates:
        if candidate["hard_filter_status"] != "passed":
            continue
        factors = [f for f in candidate["factors"] if f["score"] is not None and f["evidence"]]
        if ctx.access is not None:
            row = await ctx.talent(candidate["talent_id"])
            methods = (
                await ctx.access.field_methods("assessment", "model", ctx.access.ref(row))
                if await e.allowed(ctx, "assessment", ctx.access.ref(row))
                else {}
            )
            archive_methods = await ctx.access.field_methods("talent_archive", "model", ctx.access.ref(row))
            required_field = {
                "skill_fit": "profile_tags",
                "experience_fit": "work_years",
                "vector_score": "ai_summary",
            }
            factors = [
                f
                for f in factors
                if f["key"] not in required_field
                or archive_methods.get(required_field[f["key"]]) == "reveal"
            ]
            factors = [
                f
                for f in factors
                if f["key"] != "assessment_fit" or methods.get("dimension_scores") == "reveal"
            ]
        if not factors:
            continue
        permitted[candidate["talent_id"]] = {f["key"] for f in factors}
        subjects.append(
            {
                "talent_id": candidate["talent_id"],
                "factors": [{"key": f["key"], "score": f["score"]} for f in factors],
            }
        )
    if not subjects:
        return
    selection = await ctx.gateway("skill_job_match", "job_matcher").structured(
        "matching_m6_explain",
        {"subjects": subjects},
        MatchFocus,
        mock_data={
            "items": [{"talent_id": s["talent_id"], "factor": s["factors"][0]["key"]} for s in subjects]
        },
    )
    if (
        len(selection.items) != len(permitted)
        or {s.talent_id for s in selection.items} != set(permitted)
        or any(s.factor not in permitted.get(s.talent_id, set()) for s in selection.items)
    ):
        e.fail("模型解释选择越界，需人工复核", ErrorCode.DEPENDENCY_UNAVAILABLE)
    await ctx.pg.rollback()
    await ctx.mysql.rollback()
    await e.authorize(ctx)
    position = await e.job(ctx, job_id)
    people = {t.id: t for t in await e.people(ctx)}
    if set(ids) - people.keys():
        e.fail("来源范围已变化", ErrorCode.FORBIDDEN)
    if await e.source_signature(ctx, position, [people[i] for i in ids]) != baseline:
        e.fail()
    by_id = {c["talent_id"]: c for c in candidates}
    for focus in selection.items:
        candidate = by_id[focus.talent_id]
        fact = next(f for f in candidate["factors"] if f["key"] == focus.factor)
        candidate["advantages"].append(
            f"分项核验：{focus.factor}={fact['score']:g}分；{fact['explanation']}"
        )
        candidate["uncertainty"].append("模型仅选择解释重点，分项与排序由程序复算，继任待人工复核")
