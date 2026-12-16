"""Persistent learning events and versioned stages; learning never adds capability points."""

from datetime import UTC, datetime

from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import Notification
from app.models.pgsql_models import GrowthEvent, TrainingPlan
from app.models.talent_history import LearningRecord, PlanStep, TalentMutationReceipt
from app.services.training.evidence import validate


def utc(value):
    return value.replace(tzinfo=UTC) if value and value.tzinfo is None else value


async def load(ctx, plan_id, *, personal=False):
    row = await ctx.pg.get(TrainingPlan, plan_id, with_for_update=True, populate_existing=True)
    if row is None:
        raise AppException(ErrorCode.NOT_FOUND)
    talent = await ctx.talent(row.talent_id, lock=True, resource="training")
    if (personal or ctx.user.role_code == "employee") and talent.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN)
    if ctx.user.role_code == "employee" and row.status == "draft":
        raise AppException(ErrorCode.NOT_FOUND)
    await validate(ctx, row)
    return row


async def ensure_steps(ctx, row):
    steps = list((await ctx.pg.scalars(select(PlanStep).where(PlanStep.plan_id == row.id)
                                     .order_by(PlanStep.step_no))).all())
    if steps:
        return steps
    for index, item in enumerate(row.course_items_json, 1):
        step = PlanStep(
            plan_id=row.id, step_no=index, course_version_id=item["course_version_id"],
            baseline_id=row.baseline_id,
            dimensions={"course_id": item["course_id"], "course_title": item["course_title"],
                        "report_version": row.comparable_dimensions["report_version"]},
        )
        ctx.pg.add(step)
        steps.append(step)
    await ctx.pg.flush()
    return steps


async def record(ctx, row, course_id, kind, score=None):
    steps = await ensure_steps(ctx, row)
    for step in steps:
        if course_id is not None and step.dimensions["course_id"] != course_id:
            continue
        key = f"training:{row.id}:{step.id}:{kind}"
        prior = await ctx.pg.scalar(select(LearningRecord).where(
            LearningRecord.step_id == step.id, LearningRecord.event_key == key,
        ))
        if prior is None:
            ctx.pg.add(LearningRecord(step_id=step.id, event_key=key, talent_id=row.talent_id,
                                      event_type=kind, quiz_score=score, occurred_at=datetime.now(UTC)))
    await ctx.pg.flush()


async def step_out(ctx, row, step):
    records = list((await ctx.pg.scalars(select(LearningRecord).where(
        LearningRecord.step_id == step.id, LearningRecord.talent_id == row.talent_id,
    ).order_by(LearningRecord.id))).all())
    done = any(r.event_type == "stage_completed" for r in records)
    overdue = row.due_date and utc(row.due_date) < datetime.now(UTC) and not done
    status = "active" if row.status != "draft" else "pending"
    if done or overdue:
        status = "completed" if done else "overdue"
    return {
        "id": step.id, "row_version": step.row_version, "step_no": step.step_no,
        "course_id": step.dimensions["course_id"], "course_title": step.dimensions["course_title"],
        "course_version_id": step.course_version_id,
        "status": status,
        "baseline_id": step.baseline_id, "retest_id": step.retest_id,
        "learning_record_ids": [r.id for r in records if r.event_type == "checkin"],
        "due_at": utc(row.due_date), "reminder": "阶段已逾期，请完成学习与测验" if overdue else None,
    }


async def steps(ctx, plan_id):
    row = await load(ctx, plan_id)
    result = [await step_out(ctx, row, step) for step in await ensure_steps(ctx, row)]
    await remind(ctx, row)
    await ctx.save()
    return {"items": result}


async def complete(ctx, plan_id, step_id, body, key):
    row = await load(ctx, plan_id, personal=True)
    if row.status not in ("active", "overdue", "completed") or not row.quiz_passed:
        raise AppException(ErrorCode.INVALID_PARAMS, "请完成已派发课程和随堂测验")
    step = await ctx.pg.get(PlanStep, step_id, with_for_update=True, populate_existing=True)
    proof = await ctx.pg.get(LearningRecord, body.learning_record_id)
    if (not step or step.plan_id != row.id or not proof or proof.step_id != step.id
            or proof.talent_id != row.talent_id or proof.event_type != "checkin"):
        raise AppException(ErrorCode.FORBIDDEN, "学习记录不属于本阶段与本人")
    token, stamp = Intent(ctx.access.space if ctx.access else "legacy", ctx.user.user_id,
                          "POST", f"/training/plans/{plan_id}/steps/{step_id}/complete", key).fingerprint(
                              body.model_dump(mode="json"))
    prior = await ctx.pg.scalar(select(TalentMutationReceipt).where(
        TalentMutationReceipt.intent_hash == token,
    ))
    if prior:
        if prior.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        return await step_out(ctx, row, step)
    check_version(f'"{body.expected_version}"', step.row_version)
    done = await ctx.pg.scalar(select(LearningRecord.id).where(
        LearningRecord.step_id == step.id, LearningRecord.event_type == "stage_completed",
    ))
    if not done:
        ctx.pg.add(LearningRecord(step_id=step.id, event_key=f"complete:{step.id}", talent_id=row.talent_id,
                                  event_type="stage_completed", quiz_score=row.quiz_score,
                                  occurred_at=datetime.now(UTC)))
        step.dimensions = {**step.dimensions, "completed": True}
        ctx.pg.add(GrowthEvent(
            talent_id=row.talent_id, event_type="training_stage_completed",
            event_title="培养阶段完成", snapshot_json={"plan_id": row.id, "step_id": step.id},
        ))
        all_steps = await ensure_steps(ctx, row)
        if all(s.dimensions.get("completed") for s in all_steps):
            row.status = "completed"
    await ctx.pg.flush()
    ctx.pg.add(TalentMutationReceipt(intent_hash=token, request_digest=stamp,
                                     result_id=step.id, result_version=step.row_version))
    await ctx.save()
    return await step_out(ctx, row, step)


async def remind(ctx, row):
    talent = await ctx.talent(row.talent_id, resource="training")
    if (row.status not in ("active", "overdue") or not row.due_date
            or utc(row.due_date) >= datetime.now(UTC)):
        return
    row.status = "overdue"
    key = f"training-overdue:{row.id}"
    if talent.user_id and not await ctx.mysql.scalar(select(Notification.id).where(
        Notification.event_key == key, Notification.receiver_user_id == talent.user_id,
    )):
        ctx.mysql.add(Notification(receiver_user_id=talent.user_id, notify_type="training_reminder",
                                    event_key=key, title="培养计划已逾期", content="请完成学习和测验",
                                    target_type="training", target_id=row.id, link_path="/training"))
