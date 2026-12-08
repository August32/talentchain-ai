from datetime import UTC, datetime

from sqlalchemy import select

from app.ai.agents.assessment_analyst import Paper, grade
from app.ai.agents.training_coach import coach
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import TrainingCourse
from app.models.pgsql_models import GrowthEvent, TrainingPlan
from app.schemas.modules import TrainingPlanOut
from app.services.assessment_service import without_answers
from app.services.context import out
from app.services.workflow_service import create_approval


async def diagnosis(ctx, talent, job):
    return {
        "talent_id": talent.id,
        "full_name": talent.full_name,
        "job_name": talent.job_name,
        "weaknesses": [
            {
                "dimension": d,
                "standard_score": float(s),
                "actual_score": float(talent.radar_scores.get(d, 0)),
                "gap": round(float(s) - float(talent.radar_scores.get(d, 0)), 2),
            }
            for d, s in job.standard_radar_json.items()
            if float(talent.radar_scores.get(d, 0)) < s
        ],
    }


async def draft_plan(ctx, talent, job, source_assessment_id=None):
    skill = await ctx.skill("skill_training_plan")
    state = await coach(ctx, talent, job, skill.custom_preference_rule)
    row = TrainingPlan(
        talent_id=talent.id,
        source_assessment_id=source_assessment_id,
        plan_title=state["plan_title"],
        weakness_diagnosis=state["weaknesses"],
        course_items_json=state["course_items"],
    )
    ctx.pg.add(row)
    await ctx.pg.flush()
    approval = await create_approval(
        ctx,
        "task_dispatch",
        talent.id,
        {
            "dispatch_kind": "training_plan",
            "plan_id": row.id,
            "talent_id": talent.id,
            "plan_title": row.plan_title,
            "recommended_course_ids": [c["course_id"] for c in row.course_items_json],
            "due_days": 21,
        },
        talent.full_name + "个性化培训计划下发确认",
        "依据测评与岗位能力差距配课，待HR确认后下发",
    )
    return {"approval_id": approval.id, "plan": out(row, TrainingPlanOut)}


async def plan(ctx, id):
    row = await ctx.pg.scalar(
        select(TrainingPlan)
        .where(TrainingPlan.id == id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    await ctx.talent(row.talent_id, lock=True)
    if ctx.user.role_code == "employee" and row.status == "draft":
        raise AppException(ErrorCode.NOT_FOUND)
    return row


def plan_out(row, user):
    data = out(row, TrainingPlanOut)
    if user.role_code not in ("hr", "admin") and not row.quiz_passed:
        data["quiz_questions_json"] = without_answers(data["quiz_questions_json"])
    return data


async def checkin(ctx, row, course_id):
    if row.status not in ("active", "overdue"):
        raise AppException(ErrorCode.INVALID_PARAMS, "计划未激活或已完成")
    if course_id not in {c["course_id"] for c in row.course_items_json}:
        raise AppException(ErrorCode.INVALID_PARAMS, "课程不属于本培训计划")
    items = [dict(c) for c in row.course_items_json]
    for c in items:
        if c["course_id"] == course_id and not c.get("is_completed"):
            c.update(is_completed=True, completed_at=datetime.now(UTC).isoformat())
    row.course_items_json = items
    row.progress_pct = int(sum(bool(c.get("is_completed")) for c in items) * 100 / max(1, len(items)))
    await ctx.save()
    return plan_out(row, ctx.user)


async def quiz_generate(ctx, row):
    if row.status not in ("active", "overdue") or row.progress_pct != 100:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先完成计划中的全部课程")
    skill = await ctx.skill("skill_training_plan")
    if not row.quiz_questions_json:
        ids = [c["course_id"] for c in row.course_items_json]
        courses = (
            await ctx.mysql.scalars(
                select(TrainingCourse).where(
                    TrainingCourse.id.in_(ids), TrainingCourse.deleted_at.is_(None)
                )
            )
        ).all()
        mock = [
            {
                "question_idx": i,
                "question_type": "single",
                "capability_dim": c.target_dimension,
                "stem": c.course_title + "学习后，如何在岗位实践中落实？",
                "options_json": ["A.结合课件方法并验证效果", "B.忽略业务场景", "C.跳过结果验证"],
                "reference_answer": "A",
                "score_weight": 10,
            }
            for i, c in enumerate(courses[:3])
        ]
        result = await ctx.gateway("skill_training_plan", "training_coach").structured(
            "structured",
            {
                "scene": "依据课件生成随堂测验",
                "question_count": 3,
                "courses": [
                    {"course_id": c.id, "capability_dim": c.target_dimension, "summary": c.course_summary}
                    for c in courses
                ],
            },
            Paper,
            mock_data={"questions": mock},
            preference=skill.custom_preference_rule,
            max_tokens=2048,
        )
        if any(not q.reference_answer for q in result.questions):
            raise AppException(ErrorCode.AI_UPSTREAM_ERROR)
        row.quiz_questions_json = [
            {**q.model_dump(), "question_idx": i} for i, q in enumerate(result.questions)
        ]
        await ctx.save()
    return {"questions": without_answers(row.quiz_questions_json)}


async def quiz_submit(ctx, row, answers):
    if row.status not in ("active", "overdue") or row.progress_pct != 100 or not row.quiz_questions_json:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先完成学习并生成测验")
    await ctx.skill("skill_training_plan")
    result = await grade(ctx, row.quiz_questions_json, [a.model_dump() for a in answers])
    row.quiz_score, row.quiz_passed = result["total_score"], result["total_score"] >= 60
    if row.quiz_passed:
        row.status = "completed"
        talent = await ctx.talent(row.talent_id)
        ctx.pg.add(
            GrowthEvent(
                talent_id=row.talent_id,
                event_type="training_passed",
                event_title="个性化培训通过",
                summary=row.plan_title,
                snapshot_json={
                    "plan_id": row.id,
                    "quiz_score": row.quiz_score,
                    "radar_scores": talent.radar_scores,
                },
            )
        )
    await ctx.save()
    return plan_out(row, ctx.user)
