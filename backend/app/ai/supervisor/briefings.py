"""Deterministic evidence rules; never auto-dispatch a suggested action."""

from datetime import UTC

from sqlalchemy import select

from app.ai.mcp import active
from app.core.exceptions import AppException, ErrorCode
from app.models.assistant import AssistantRun, AssistantState
from app.schemas.assistant import AssistantBriefing, AssistantBriefings

PAGES = {
    "dashboard", "talents", "analytics", "training", "positions", "knowledge", "comparison",
    "matching", "assessments", "graph", "approvals", "skills", "operations", "admin",
}


async def briefings(ctx, page):
    from app.services.assistant_service import owned
    from app.services.model_routes.execution import digest

    await active(ctx)
    if page not in PAGES:
        raise AppException(ErrorCode.INVALID_PARAMS, "不支持的页面摘要入口")
    # Read checkpoints instead of generating new model claims. Existing owner/source,
    # epoch and deleted-object checks are the same as the M4 run detail endpoint.
    rows = (
        await ctx.pg.scalars(
            select(AssistantRun)
            .where(
                AssistantRun.user_id == ctx.user.user_id,
                AssistantRun.auth_epoch == ctx.user.auth_epoch,
                AssistantRun.status == "completed",
            )
            .order_by(AssistantRun.updated_at.desc())
            .limit(20)
        )
    ).all()
    setting = await ctx.pg.scalar(select(AssistantState).where(AssistantState.user_id == ctx.user.user_id))
    generation = setting.generation if setting else None
    locators = [r.id for r in rows]
    items = {}
    for run_id in locators:
        try:
            run = await owned(ctx, run_id)
            if (
                run.status != "completed"
                or run.memory_generation != generation
                or not run.results
                or not run.checks
            ):
                continue
            module = run.plan[-1] if run.plan else None
            resource = {
                "archive": "talent_archive",
                "assessment": "assessment",
                "matching": "position_matching",
                "training": "training",
                "analytics": "analytics",
            }.get(module)
            if not resource or not await ctx.access.any_authorized(resource):
                continue
            await ctx.skill(
                {
                    "archive": "skill_resume_parse",
                    "assessment": "skill_adaptive_exam",
                    "matching": "skill_job_match",
                    "training": "skill_training_plan",
                    "analytics": "skill_vanna_ask",
                }[module],
                record=False,
            )
            evidence = [
                {"source_type": "assistant_run", "source_id": run.id, "source_version": run.row_version}
            ]
            evidence.extend(
                {"source_type": "talent", "source_id": s["id"], "source_version": s["version"]}
                for r in run.results
                for s in r.get("evidence", [])
            )
            key = digest([ctx.user.user_id, ctx.user.auth_epoch, page, evidence])
            items[key] = AssistantBriefing(
                key=key,
                title="助手预览待人工核对",
                summary=f"已有{run.cursor}个步骤保存检查点。请核对来源与检查项后决定后续操作，预览不代表审批生效。",
                evidence=evidence[:20],
                data_as_of=run.updated_at.replace(tzinfo=UTC).isoformat(),
                talent_ids=run.tags[:5],
                action_path={
                    "archive": "/talents",
                    "assessment": "/assessments",
                    "matching": "/matching",
                    "training": "/training",
                    "analytics": "/analytics",
                }[module],
            )
        except AppException as exc:
            if exc.code in (
                ErrorCode.FORBIDDEN,
                ErrorCode.NOT_FOUND,
                ErrorCode.VERSION_CONFLICT,
                ErrorCode.SKILL_DISABLED,
            ):
                continue
            raise
    await active(ctx)
    ctx.audit("assistant_briefings", "assistant", request_id=ctx.request_id)
    await ctx.mysql.commit()
    return AssistantBriefings(items=list(items.values())[:20])
