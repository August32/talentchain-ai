"""Idempotent HR plan drafts with server-owned evidence and approval linkage."""

from sqlalchemy import select

from app.core.contracts import Intent
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import TrainingPlan
from app.models.talent_history import SuccessionCandidate, TalentMutationReceipt
from app.services.assessment_service import position_for_exam
from app.services.training.evidence import validate
from app.services.training_service import create_plan_approval, draft_plan, plan_out


async def generate(ctx, body, key):
    talent = await ctx.talent(body.talent_id, lock=True, resource="training")
    if ctx.access is not None:
        if not ctx.access.has_identity("hr"):
            raise AppException(ErrorCode.FORBIDDEN)
        await ctx.access.authorize("training", "edit", ctx.access.ref(talent))
    elif ctx.user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN)
    token, stamp = Intent(ctx.access.space if ctx.access else "legacy", ctx.user.user_id,
                          "POST", "/training/plans/generate", key).fingerprint(body.model_dump(mode="json"))
    prior = await ctx.pg.scalar(select(TalentMutationReceipt).where(
        TalentMutationReceipt.intent_hash == token,
    ))
    if prior:
        if prior.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        row = await ctx.pg.get(TrainingPlan, prior.result_id)
        if not row or row.talent_id != talent.id:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await validate(ctx, row)
        approval = await ctx.mysql.scalar(select(HITLApproval).where(
            HITLApproval.draft_payload["plan_id"].as_integer() == row.id,
            HITLApproval.target_talent_id == talent.id,
        ).order_by(HITLApproval.id.desc()).limit(1))
        if not approval:
            approval = await create_plan_approval(ctx, talent, row)
            await ctx.save()
        return {"approval_id": approval.id, "plan": plan_out(row, ctx.user)}
    job_id = talent.job_id
    if body.succession_candidate_id:
        candidate = await ctx.pg.get(SuccessionCandidate, body.succession_candidate_id)
        if not candidate or candidate.talent_id != talent.id:
            raise AppException(ErrorCode.FORBIDDEN)
        job_id = candidate.job_id
    await ctx.skill("skill_training_plan", rate=True)
    result = await draft_plan(ctx, talent, await position_for_exam(ctx, job_id),
                              baseline_id=body.baseline_assessment_id,
                              succession_id=body.succession_candidate_id)
    ctx.pg.add(TalentMutationReceipt(intent_hash=token, request_digest=stamp,
                                     result_id=result["plan"]["id"], result_version=1))
    await ctx.save()
    return result
