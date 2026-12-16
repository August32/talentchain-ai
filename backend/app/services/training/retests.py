"""Retest drafts require a new HR dispatch approval; differences retain report versions."""

from sqlalchemy import select

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import AssessmentTask
from app.models.talent_history import PaperVersion, PlanStep, TalentMutationReceipt
from app.services.assessments.reports import frozen, history
from app.services.training.evidence import baseline
from app.services.training.learning import load
from app.services.workflow_service import create_approval


async def create(ctx, plan_id, body, key):
    row = await load(ctx, plan_id)
    talent = await ctx.talent(row.talent_id, lock=True, resource="training")
    if ctx.access is not None:
        if not ctx.access.has_identity("hr"):
            raise AppException(ErrorCode.FORBIDDEN)
        await ctx.access.authorize("training", "edit", ctx.access.ref(talent))
    elif ctx.user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN)
    if row.status != "completed" or not row.quiz_passed:
        raise AppException(ErrorCode.INVALID_PARAMS, "请先完成学习及随堂测验")
    step = await ctx.pg.get(PlanStep, body.step_id, with_for_update=True, populate_existing=True)
    if not step or step.plan_id != row.id or not step.dimensions.get("completed"):
        raise AppException(ErrorCode.INVALID_PARAMS, "培养阶段尚未完成")
    token, stamp = Intent(
        ctx.access.space if ctx.access else "legacy", ctx.user.user_id,
        "POST", f"/training/plans/{plan_id}/retests", key,
    ).fingerprint(body.model_dump(mode="json"))
    prior = await ctx.pg.scalar(select(TalentMutationReceipt).where(
        TalentMutationReceipt.intent_hash == token,
    ))
    if prior:
        if prior.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        assessment = await ctx.pg.get(AssessmentTask, prior.result_id)
        if not assessment or assessment.talent_id != row.talent_id:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await ctx.talent(assessment.talent_id, resource="assessment")
        version = await frozen(ctx, assessment)
        approval = await ctx.mysql.scalar(select(HITLApproval).where(
            HITLApproval.id == step.dimensions.get("retest_approval_id"),
        ))
        if not approval:
            approval = await request_approval(ctx, row, assessment, version)
            step.dimensions = {**step.dimensions, "retest_approval_id": approval.id}
            await ctx.save()
        return result(row, step, assessment, approval)
    check_version(f'"{body.expected_version}"', step.row_version)
    if step.retest_id:
        raise AppException(ErrorCode.VERSION_CONFLICT, "该阶段已有复测，请回查原任务")
    source, _ = await baseline(ctx, row.talent_id, row.comparable_dimensions["job_id"], row.baseline_id)
    version = await ctx.pg.get(PaperVersion, body.paper_version_id or source.paper_version_id)
    if not version:
        raise AppException(ErrorCode.NOT_FOUND)
    questions = version.snapshot.get("questions", [])
    if not questions:
        raise AppException(ErrorCode.INVALID_PARAMS, "复测卷缺少题目")
    if version.id != source.paper_version_id:
        from app.models.mysql_models import Position

        job = await ctx.mysql.get(Position, source.job_id)
        uncovered = set(row.comparable_dimensions["targets"]) - {q.get("capability_dim") for q in questions}
        if (not job or job.deleted_at or uncovered
                or any(q.get("job_category") != job.job_category for q in questions)):
            raise AppException(ErrorCode.INVALID_PARAMS, "复测卷岗位或维度覆盖不匹配")
    assessment = AssessmentTask(talent_id=row.talent_id, job_id=source.job_id,
                                paper_title=row.plan_title + "·阶段复测", paper_version_id=version.id,
                                questions_snapshot=questions, time_limit_minutes=body.time_limit_minutes)
    ctx.pg.add(assessment)
    await ctx.pg.flush()
    await frozen(ctx, assessment)
    if ctx.access is not None:
        await ctx.access.authorize("assessment", "edit", ctx.access.ref(talent))
    approval = await request_approval(ctx, row, assessment, version)
    step.retest_id = assessment.id
    step.dimensions = {**step.dimensions, "retest_approval_id": approval.id}
    row.retest_id = assessment.id
    await ctx.pg.flush()
    ctx.pg.add(TalentMutationReceipt(intent_hash=token, request_digest=stamp,
                                     result_id=assessment.id, result_version=step.row_version))
    await ctx.save()
    return result(row, step, assessment, approval)


async def request_approval(ctx, row, assessment, version):
    return await create_approval(ctx, "task_dispatch", row.talent_id, {
        "dispatch_kind": "assessment", "assessment_id": assessment.id, "talent_id": row.talent_id,
        "paper_title": assessment.paper_title, "paper_version_id": version.id,
        "paper_content_hash": version.content_hash, "time_limit_minutes": assessment.time_limit_minutes,
        "source_assessment_id": row.baseline_id,
        "source_report_version": row.comparable_dimensions["report_version"],
    }, assessment.paper_title + "派发审批", "学习完成不代表能力提升，复测须独立HR审批",
        idempotency_key=f"training-retest:{assessment.id}")


def result(row, step, assessment, approval):
    return {"plan_id": row.id, "step_id": step.id, "assessment_id": assessment.id,
            "approval_id": approval.id, "status": "draft"}


async def effects(ctx, plan_id):
    row = await load(ctx, plan_id)
    original = await ctx.pg.get(AssessmentTask, row.baseline_id)
    before = (await history(ctx, original))[-1]
    after_task = await ctx.pg.get(AssessmentTask, row.retest_id) if row.retest_id else None
    after = None
    if after_task and after_task.status == "completed":
        reports = await history(ctx, after_task)
        after = reports[-1] if reports else None
    items = []
    for dim in row.comparable_dimensions["targets"]:
        a = before.dimension_scores.get(dim)
        b = after.dimension_scores.get(dim) if after else None
        before_items = [q for q in before.payload["items"] if q["capability_dim"] == dim]
        after_items = [q for q in after.payload["items"] if q["capability_dim"] == dim] if after else []
        def signature(questions):
            return [(q.get("question_version_id"), q.get("rubric"), q.get("score_weight"),
                     q.get("grading_method")) for q in questions]
        comparable = bool(after and a is not None and b is not None and before_items and after_items
                          and before.paper_version_id == after.paper_version_id
                          and signature(before_items) == signature(after_items)
                          and before.payload.get("template_version")
                          == after.payload.get("template_version")
                          and before.payload.get("model_config") == after.payload.get("model_config")
                          and not any(q.get("review_required") for q in after_items))
        items.append({
            "dimension": dim, "comparable": comparable,
            "reason": ("同卷、同量规、同评分口径" if comparable
                       else "复测未完成、缺分项或试卷/量规/复核口径不同"),
            "baseline_assessment_id": original.id, "baseline_report_version": before.report_version,
            "retest_assessment_id": after_task.id if after_task else None,
            "retest_report_version": after.report_version if after else None,
            "baseline_paper_version_id": before.paper_version_id,
            "retest_paper_version_id": after.paper_version_id if after else None,
            "baseline_score": a, "retest_score": b, "delta": round(b - a, 3) if comparable else None,
        })
    if after and row.differences != {"items": items}:
        from app.models.pgsql_models import GrowthEvent

        row.differences = {"items": items}
        ctx.pg.add(GrowthEvent(
            talent_id=row.talent_id, event_type="training_retest_effect",
            event_title="培养复测效果核对",
            snapshot_json={"plan_id": row.id, "items": items},
        ))
        await ctx.save()
    await ctx.recheck_access()
    return {"plan_id": row.id, "talent_id": row.talent_id, "items": items, "formal_level_changed": False}
