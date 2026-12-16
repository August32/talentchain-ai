"""The model selects only a server-bounded signal; prose and evidence are rebuilt."""

from typing import Literal

from pydantic import BaseModel, ConfigDict

from app.core.exceptions import AppException, ErrorCode
from app.services.reviews.cycles import detail


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    talent_id: int
    signal: Literal["supplement_evidence", "verify_performance", "development_draft", "succession_review"]


class ReviewSignals(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[Selection]


def allowed(item, low, high):
    if item["performance"] is None or item["potential"] is None:
        return ["supplement_evidence"]
    choices = []
    if item["performance"] < low:
        choices.append("verify_performance")
    if item["potential"] >= high and item["performance"] < high:
        choices.append("development_draft")
    if item["potential"] >= high and item["performance"] >= high:
        choices.append("succession_review")
    return choices


def explanation(item, signal, low, high):
    if signal == "supplement_evidence":
        return "当前周期缺少可核验的绩效或潜力证据，请补充后再研判。"
    facts = (
        f"本周期绩效{item['performance']:g}、潜力{item['potential']:g}；低档阈值{low:g}、高档阈值{high:g}。"
    )
    action = {
        "verify_performance": "建议人工核对绩效依据。",
        "development_draft": "建议人工评估培养草稿，不派发培训。",
        "succession_review": "建议人工初筛继任候选，不作任命。",
    }[signal]
    return facts + action


async def suggest(ctx, cycle_id, body):
    snapshot = await detail(ctx, cycle_id)
    requested = set(body.talent_ids)
    visible = {t["talent_id"]: t for t in snapshot["talents"]}
    if requested - visible.keys():
        raise AppException(ErrorCode.FORBIDDEN, "当前有不可见的盘点人才")
    cycle_low, cycle_high = snapshot["low_threshold"], snapshot["high_threshold"]
    subjects = []
    results = []
    for tid in dict.fromkeys(body.talent_ids):
        item = visible[tid]
        signals = allowed(item, cycle_low, cycle_high)
        if not signals:
            continue
        if item["performance"] is None or item["potential"] is None:
            results.append(
                {
                    "talent_id": tid,
                    "calibration_version": item["calibration_version"],
                    "signal": "supplement_evidence",
                    "explanation": explanation(item, "supplement_evidence", cycle_low, cycle_high),
                    "evidence": {},
                }
            )
        else:
            subjects.append(
                {
                    "talent_id": tid,
                    "performance": item["performance"],
                    "potential": item["potential"],
                    "allowed_signals": signals,
                }
            )
    await ctx.skill("skill_semantic_search", rate=True)
    if subjects:
        gateway = ctx.gateway("skill_semantic_search", "archive_parser")
        selection = await gateway.structured(
            "org_m6_suggestions",
            {"subjects": subjects},
            ReviewSignals,
            mock_data={
                "items": [
                    {"talent_id": s["talent_id"], "signal": s["allowed_signals"][0]} for s in subjects
                ]
            },
        )
        permitted = {s["talent_id"]: s["allowed_signals"] for s in subjects}
        if (
            len(selection.items) != len(permitted)
            or {s.talent_id for s in selection.items} != set(permitted)
            or any(s.signal not in permitted.get(s.talent_id, []) for s in selection.items)
        ):
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "盘点建议超出已核验范围，请人工处理")
        for choice in selection.items:
            item = visible[choice.talent_id]
            results.append(
                {
                    "talent_id": choice.talent_id,
                    "calibration_version": item["calibration_version"],
                    "signal": choice.signal,
                    "explanation": explanation(item, choice.signal, cycle_low, cycle_high),
                    "evidence": item["evidence"],
                }
            )
    # Fresh storage transactions after the model call: never reuse a repeatable-read snapshot.
    await ctx.pg.rollback()
    await ctx.mysql.rollback()
    current = await detail(ctx, cycle_id)
    now = {t["talent_id"]: t for t in current["talents"]}
    if any(tid not in now or now[tid] != visible[tid] for tid in requested):
        raise AppException(ErrorCode.VERSION_CONFLICT, "盘点授权或证据已变化，请重新生成建议")
    return {"items": results}
