"""Bounded dispatcher. Read-only graph work produces previews; writes stay in HITL."""

import json
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Position

RESOURCES = {
    "archive": "talent_archive",
    "assessment": "assessment",
    "matching": "position_matching",
    "training": "training",
    "analytics": "analytics",
}


def plan(question, modules):
    if modules:
        return modules
    terms = (
        ("archive", ("档案", "简历", "画像")),
        ("assessment", ("测评", "评分")),
        ("matching", ("匹配", "继任", "岗位")),
        ("training", ("培养", "培训")),
        ("analytics", ("统计", "问数", "分析")),
    )
    selected = [module for module, words in terms if any(word in question for word in words)]
    return selected or ["archive"]


class StepState(TypedDict):
    result: dict


async def invoke(ctx, module, talent_ids, question):
    if module not in RESOURCES or ctx.access is None:
        raise AppException(ErrorCode.FORBIDDEN)
    if not talent_ids:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先添加获准人才标签")
    await ctx.skill(
        {
            "archive": "skill_resume_parse",
            "assessment": "skill_adaptive_exam",
            "matching": "skill_job_match",
            "training": "skill_training_plan",
            "analytics": "skill_vanna_ask",
        }[module],
        rate=True,
    )
    talents = [await ctx.talent(id, resource=RESOURCES[module]) for id in talent_ids]
    # Model payload is projected again for the specific resource, not the primary role.
    for talent in talents:
        await ctx.access.authorize(RESOURCES[module], "read", ctx.access.ref(talent))

    async def step(state):
        rows = []
        for talent in talents:
            if module == "archive":
                from app.ai.agents.archive_parser import parse_archive

                safe = await ctx.access.mask_values(
                    "talent_archive", "model", ctx.access.ref(talent), vars(talent)
                )
                parsed = await parse_archive(ctx, json.dumps(safe, default=str), None)
                rows.append(
                    {"profile": parsed.get("extracted"), "duplicate_id": parsed.get("duplicate_id")}
                )
            elif module == "analytics":
                from app.ai.agents.data_decision import summarize_selected

                rows.append(await summarize_selected(ctx, talents))
                break
            else:
                job = await ctx.mysql.get(Position, talent.job_id)
                if job is None or job.deleted_at:
                    raise AppException(ErrorCode.NOT_FOUND, "岗位数据不可用")
                if module == "matching":
                    from app.ai.agents.job_matcher import explain_match

                    rows.append(await explain_match(ctx, job, talent, None))
                elif module == "training":
                    from app.ai.agents.training_coach import coach

                    rows.append(await coach(ctx, talent, job, None))
                else:
                    # Existing grading graph is invoked only with a frozen source answer set.
                    from sqlalchemy import select

                    from app.models.pgsql_models import AssessmentTask

                    source = await ctx.pg.scalar(
                        select(AssessmentTask)
                        .where(AssessmentTask.talent_id == talent.id, AssessmentTask.status == "completed")
                        .order_by(AssessmentTask.id.desc())
                        .limit(1)
                    )
                    if source is None:
                        rows.append({"talent_id": talent.id, "status": "missing_assessment"})
                    else:
                        from app.ai.agents.assessment_analyst import grade

                        fields = await ctx.access.field_methods(
                            "assessment", "model", ctx.access.ref(talent)
                        )
                        rows.append(
                            await grade(
                                ctx,
                                source.questions_snapshot,
                                source.answers_json or [],
                                model_fields=fields,
                            )
                        )
        # The outer graph is the supervisor's dispatch node, and existing matching/training
        # graphs remain the owners of those model operations. Archive/assessment/analytics
        # summaries do not regenerate or mutate an existing business record.
        return {
            "result": {
                "module": module,
                "rows": json.loads(json.dumps(rows, default=str)),
                "status": "preview",
                "needs_approval": module == "training",
            }
        }

    graph = StateGraph(StepState)
    graph.add_node(module, step)
    graph.add_edge(START, module)
    graph.add_edge(module, END)
    return (await graph.compile().ainvoke({"result": {}}))["result"]
