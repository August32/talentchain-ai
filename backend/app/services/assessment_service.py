from datetime import UTC, datetime, timedelta

from sqlalchemy import select, update

from app.ai.agents.assessment_analyst import generate_paper, grade
from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask, GrowthEvent
from app.schemas.modules import AssessmentOut
from app.services.context import out
from app.services.match_service import position
from app.services.workflow_service import create_approval


def utc(value):
    return value.replace(tzinfo=UTC) if value and value.tzinfo is None else value


def without_answers(value):
    if isinstance(value, dict):
        return {
            k: without_answers(v)
            for k, v in value.items()
            if k not in ("reference_answer", "correct_answer")
        }
    if isinstance(value, list):
        return [without_answers(v) for v in value]
    return value


def assessment_out(row, user):
    data = out(row, AssessmentOut)
    if user.role_code not in ("admin", "hr") and row.status != "completed":
        data["questions_snapshot"] = without_answers(data["questions_snapshot"])
    if row.started_at and row.status == "assigned":
        data["remaining_seconds"] = max(
            0,
            int(
                (
                    utc(row.started_at) + timedelta(minutes=row.time_limit_minutes) - datetime.now(UTC)
                ).total_seconds()
            ),
        )
    return data


async def protected_assessment_out(ctx, row):
    data = assessment_out(row, ctx.user)
    if ctx.access is None:
        return data
    talent = await ctx.talent(row.talent_id, resource="assessment")
    obj = ctx.access.ref(talent)
    methods = await ctx.access.field_methods("assessment", "page", obj)
    # These fields are rebuilt from the assigned assessment, never an opaque archive snapshot.
    for field in ("answers_json", "dimension_scores", "ai_evaluation_report"):
        if methods.get(field) != "reveal":
            data[field] = None
    if data.get("answers_json") is not None:
        data["answers_json"] = [
            {"question_idx": a["question_idx"], "answer": a["answer"]}
            for a in data["answers_json"]
            if isinstance(a, dict)
            and type(a.get("question_idx")) is int
            and isinstance(a.get("answer"), str)
        ]
    edit_effects, _ = await ctx.access.effects("assessment", "edit", obj)
    if row.status != "completed" and (talent.user_id == ctx.user.user_id or edit_effects != {"allow"}):
        data["questions_snapshot"] = without_answers(data["questions_snapshot"])
    return data


async def task(ctx, id, *, start=False):
    row = await ctx.pg.scalar(
        select(AssessmentTask)
        .where(AssessmentTask.id == id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    if not row:
        raise AppException(ErrorCode.NOT_FOUND)
    talent = await ctx.talent(row.talent_id, lock=True, resource="assessment")
    owner = talent.user_id == ctx.user.user_id
    if ctx.user.role_code == "employee" and row.status not in ("assigned", "completed"):
        raise AppException(ErrorCode.NOT_FOUND)
    if (
        row.status == "assigned"
        and not row.started_at
        and utc(row.assigned_at)
        and (datetime.now(UTC) > utc(row.assigned_at) + timedelta(days=7))
    ):
        row.status = "expired"
        await ctx.save()
        raise AppException(ErrorCode.INVALID_PARAMS, "测评任务已过期")
    if (
        start
        and row.status == "assigned"
        and (
            ctx.access.has_identity("employee")
            if ctx.access is not None
            else ctx.user.role_code == "employee"
        )
        and owner
        and not row.started_at
    ):
        row.started_at = datetime.now(UTC)
        row.deadline_at = row.started_at + timedelta(minutes=row.time_limit_minutes)
        await ctx.pg.flush()
    if start and owner and row.status == "assigned" and row.started_at and not row.deadline_at:
        row.deadline_at = utc(row.started_at) + timedelta(minutes=row.time_limit_minutes)
        await ctx.pg.flush()
    return row


async def generate(ctx, body):
    skill = await ctx.skill("skill_adaptive_exam", rate=True)
    if ctx.access is None:
        job = await position(ctx, body.job_id)
    else:
        from app.services.access.engine import ObjectRef

        job = await position_for_exam(ctx, body.job_id)
        await ctx.access.authorize("assessment", "edit", ObjectRef(dept_id=job.dept_id))
    papers, ids = [], []
    for talent_id in dict.fromkeys(body.talent_ids):
        talent = await ctx.talent(talent_id, lock=True, resource="assessment")
        if ctx.access is not None:
            await ctx.access.authorize("assessment", "edit", ctx.access.ref(talent))
        questions = await generate_paper(ctx, job, talent, body, skill.custom_preference_rule)
        row = AssessmentTask(
            talent_id=talent_id,
            job_id=job.id,
            paper_title=job.job_name + "·" + talent.full_name + "能力测评",
            questions_snapshot=questions,
            time_limit_minutes=body.time_limit_minutes,
        )
        ctx.pg.add(row)
        await ctx.pg.flush()
        approval = await create_approval(
            ctx,
            "task_dispatch",
            talent_id,
            {
                "dispatch_kind": "assessment",
                "assessment_id": row.id,
                "talent_id": talent_id,
                "paper_title": row.paper_title,
                "time_limit_minutes": row.time_limit_minutes,
            },
            row.paper_title + "下发确认",
            "AI已完成按岗差异化组卷，待HR确认",
        )
        ids.append(approval.id)
        papers.append(await protected_assessment_out(ctx, row))
    await ctx.save()
    return {"approval_ids": ids, "preview_papers": papers}


async def submit(ctx, row, body):
    talent = await ctx.talent(row.talent_id, resource="assessment")
    if talent.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "只能提交本人已分配试卷")
    if row.status != "assigned" or not row.started_at:
        raise AppException(ErrorCode.INVALID_PARAMS, "试卷尚未开始或已交卷")
    if not row.submitted_at and datetime.now(UTC) > utc(row.started_at) + timedelta(
        minutes=row.time_limit_minutes, seconds=30
    ):
        raise AppException(ErrorCode.INVALID_PARAMS, "交卷超过服务器截止时间及30秒宽限")
    from app.ai.agents.assessment_analyst import validate_answers

    answers = [a.model_dump() for a in body.answers_json]
    validate_answers(row.questions_snapshot, answers)
    if row.submitted_at and row.answers_json != answers:
        raise AppException(ErrorCode.INVALID_PARAMS, "已提交的作答不可修改")
    if not row.submitted_at:
        row.answers_json, row.submitted_at = answers, datetime.now(UTC)
        await ctx.pg.commit()  # Preserve on-time submission even if AI or optional relay is unavailable.
        row = await task(ctx, row.id)
        if row.status != "assigned":
            raise AppException(ErrorCode.INVALID_PARAMS, "试卷已完成")
    await ctx.skill("skill_adaptive_exam")
    model_fields = None
    if ctx.access is not None:
        model_fields = await ctx.access.field_methods("assessment", "model", ctx.access.ref(talent))
        await ctx.mysql.commit()
        await ctx.recheck_access()
    result = await grade(
        ctx, row.questions_snapshot, [a.model_dump() for a in body.answers_json], model_fields=model_fields
    )
    await ctx.recheck_access()
    row.answers_json = [a.model_dump() for a in body.answers_json]
    row.total_score, row.dimension_scores = result["total_score"], result["dimension_scores"]
    row.ai_evaluation_report, row.status, row.submitted_at = (
        result["report"],
        "completed",
        datetime.now(UTC),
    )
    talent = await ctx.talent(row.talent_id, lock=True, resource="assessment")
    talent.radar_scores = {**talent.radar_scores, **result["dimension_scores"]}
    from app.services.talents.profile_versions import capture_profile

    await capture_profile(ctx, talent, row)
    next_level = (
        min(5, int(talent.talent_level[1:]) + 1) if row.total_score >= 80 else int(talent.talent_level[1:])
    )
    row.suggested_level = f"L{next_level}"
    ctx.pg.add(
        GrowthEvent(
            talent_id=talent.id,
            event_type="assessment_completed",
            event_title="能力测评完成",
            summary=result["report"],
            snapshot_json={
                "assessment_id": row.id,
                "total_score": row.total_score,
                "radar_scores": talent.radar_scores,
                "talent_level": talent.talent_level,
            },
        )
    )
    await ctx.save()
    assessment_id = row.id
    try:
        # Optional relay cannot discard a completed assessment.
        if row.suggested_level != talent.talent_level:
            await create_approval(
                ctx,
                "level_change",
                talent.id,
                {"talent_id": talent.id, "new_level": row.suggested_level, "source_assessment_id": row.id},
                talent.full_name + "能力等级调整建议",
                "测评成绩达到等级提升建议线，待HR审查",
            )
        from app.services.training_service import draft_plan

        job = await position_for_exam(ctx, row.job_id)
        if any(
            float(talent.radar_scores.get(d, 0)) < value for d, value in job.standard_radar_json.items()
        ):
            await draft_plan(ctx, talent, job, source_assessment_id=row.id)
        from app.services.talent_service import index_talent

        await index_talent(ctx, talent)
        await ctx.save()
    except Exception:
        await ctx.pg.rollback()
        await ctx.mysql.rollback()
        row = await ctx.pg.get(AssessmentTask, assessment_id)
        row.ai_evaluation_report += "\n成绩已保存；后续建议暂未生成，HR可手动重试培训计划。"
        ctx.audit("assessment_relay_failed", "assessment", row.id)
        await ctx.save()
    return await protected_assessment_out(ctx, row)


async def position_for_exam(ctx, id):
    from app.models.mysql_models import Position

    row = await ctx.mysql.get(Position, id)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    return row


async def tab_switch(ctx, row):
    talent = await ctx.talent(row.talent_id, resource="assessment")
    if talent.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "只能记录本人试卷操作")
    if row.status != "assigned" or not row.started_at:
        raise AppException(ErrorCode.INVALID_PARAMS, "当前试卷不在作答中")
    await ctx.pg.execute(
        update(AssessmentTask)
        .where(AssessmentTask.id == row.id)
        .values(tab_switch_count=AssessmentTask.tab_switch_count + 1)
    )
    await ctx.pg.refresh(row)
    await ctx.save()
    return {
        "tab_switch_count": row.tab_switch_count,
        "warning": f"系统已记录第 {row.tab_switch_count} 次切屏操作，请专注作答",
    }
