"""Version binding and immutable report/review history."""

from copy import deepcopy

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import HITLApproval
from app.models.talent_history import (
    AssessmentReport,
    Paper,
    PaperVersion,
    ScoreReview,
    TalentMutationReceipt,
)
from app.services.assessments.bank import digest
from app.services.assessments.scoring import aggregate


async def current_identity(ctx):
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import User

    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    epoch = await ctx.mysql.scalar(
        select(AuthEpoch)
        .where(
            AuthEpoch.user_id == ctx.user.user_id,
        )
        .execution_options(populate_existing=True)
    )
    if (
        not actor
        or not actor.is_active
        or actor.deleted_at
        or not epoch
        or epoch.blocked_by
        or epoch.epoch != ctx.user.auth_epoch
    ):
        raise AppException(ErrorCode.FORBIDDEN, "账号或授权已变化")
    await ctx.recheck_access()


async def frozen(ctx, row):
    version = (
        await ctx.pg.get(PaperVersion, row.paper_version_id, populate_existing=True)
        if row.paper_version_id
        else None
    )
    paper = await ctx.pg.get(Paper, version.paper_id, populate_existing=True) if version else None
    if (
        not version
        or not paper
        or paper.deleted_at
        or digest(version.snapshot) != version.content_hash
        or row.questions_snapshot != version.snapshot.get("questions")
    ):
        raise AppException(ErrorCode.VERSION_CONFLICT, "试卷版本或来源已失效")
    return version


async def history(ctx, row):
    await frozen(ctx, row)
    talent = await ctx.talent(row.talent_id, resource="assessment")
    if ctx.access is not None:
        methods = await ctx.access.field_methods("assessment", "page", ctx.access.ref(talent))
        if any(
            methods.get(field) != "reveal"
            for field in (
                "answers_json",
                "dimension_scores",
                "ai_evaluation_report",
            )
        ):
            raise AppException(ErrorCode.FORBIDDEN, "当前授权不允许读取评分证据")
    reports = list(
        (
            await ctx.pg.scalars(
                select(AssessmentReport)
                .where(
                    AssessmentReport.assessment_id == row.id,
                )
                .order_by(AssessmentReport.report_version)
            )
        ).all()
    )
    await current_identity(ctx)
    return reports


def report_out(report, previous):
    return {
        "assessment_id": report.assessment_id,
        "report_version": report.report_version,
        "paper_version_id": report.paper_version_id,
        "original_score": float(previous.total_score),
        "new_score": float(report.total_score),
        "basis": report.basis,
        "reviewer_id": report.reviewer_id,
        "created_at": report.created_at,
        "question_idx": report.payload.get("question_idx"),
        "evidence_quote": report.payload.get("evidence_quote"),
        "dimension_scores": report.dimension_scores,
        "items": report.payload["items"],
    }


async def review(ctx, row, body, key):
    from app.core.contracts import Intent

    reports = await history(ctx, row)
    talent = await ctx.talent(row.talent_id, resource="assessment")
    if talent.user_id == ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "受试者不能复核本人评分")
    if ctx.access is not None:
        if not ctx.access.has_identity("hr"):
            raise AppException(ErrorCode.FORBIDDEN)
        await ctx.access.authorize("assessment", "edit", ctx.access.ref(talent))
    elif ctx.user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN)
    approvals = (
        await ctx.mysql.scalars(
            select(HITLApproval).where(
                HITLApproval.target_talent_id == row.talent_id,
                HITLApproval.approval_type == "task_dispatch",
            )
        )
    ).all()
    if any(
        a.draft_payload.get("assessment_id") == row.id and a.initiator_id == ctx.user.user_id
        for a in approvals
    ):
        raise AppException(ErrorCode.FORBIDDEN, "派发经办人不能复核本次评分")
    if not reports or row.status != "completed":
        raise AppException(ErrorCode.INVALID_PARAMS, "试卷尚无可复核报告")
    token, stamp = Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "POST",
        f"/assessments/{row.id}/reviews",
        key,
    ).fingerprint(body.model_dump(mode="json"))
    receipt = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token)
    )
    if receipt:
        if receipt.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        report = next((r for r in reports if r.id == receipt.result_id), None)
        if not report:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        index = reports.index(report)
        return report_out(report, reports[max(0, index - 1)])
    latest = reports[-1]
    if latest.reviewer_id == ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "复核人不能自审上一版复核报告")
    if latest.report_version != body.expected_report_version:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    items = deepcopy(latest.payload["items"])
    item = next((q for q in items if q["question_idx"] == body.question_idx), None)
    if item is None or body.evidence_quote not in item["answer"]:
        raise AppException(ErrorCode.INVALID_PARAMS, "复核引文必须来自原作答")
    if item["question_type"] != "scenario" and body.new_score != item["score"]:
        raise AppException(ErrorCode.INVALID_PARAMS, "客观题以原答案程序复算，不接受人工覆盖")
    item.update(
        score=body.new_score,
        review_basis=body.basis,
        review_evidence=body.evidence_quote,
        review_required=False,
    )
    scores = aggregate(items)
    await invalidate_drafts(ctx, row)
    report = AssessmentReport(
        assessment_id=row.id,
        paper_version_id=row.paper_version_id,
        report_version=latest.report_version + 1,
        **scores,
        payload={
            **deepcopy(latest.payload),
            "items": items,
            "question_idx": body.question_idx,
            "evidence_quote": body.evidence_quote,
        },
        reviewer_id=ctx.user.user_id,
        basis=body.basis,
    )
    ctx.pg.add(report)
    ctx.pg.add(
        ScoreReview(
            assessment_id=row.id,
            report_version=report.report_version,
            original_score=latest.total_score,
            new_score=scores["total_score"],
            basis=body.basis,
            reviewer_id=ctx.user.user_id,
        )
    )
    # Serialize reviewers against submissions and each other through the locked task/version.
    row.total_score, row.dimension_scores = scores["total_score"], scores["dimension_scores"]
    row.ai_evaluation_report = (
        f"复核报告v{report.report_version}，得分{scores['total_score']}。依据：{body.basis}"
    )
    row.suggested_level = None
    talent = await ctx.talent(row.talent_id, lock=True, resource="assessment")
    talent.radar_scores = {**talent.radar_scores, **scores["dimension_scores"]}
    from app.services.talents.profile_versions import capture_profile

    await capture_profile(ctx, talent, row)
    await ctx.pg.flush()
    ctx.pg.add(
        TalentMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            result_id=report.id,
            result_version=report.report_version,
        )
    )
    await current_identity(ctx)
    await ctx.save()
    return report_out(report, latest)


async def invalidate_drafts(ctx, row):
    from app.models.pgsql_models import TrainingPlan

    plan_ids = set(
        (
            await ctx.pg.scalars(
                select(TrainingPlan.id).where(
                    TrainingPlan.source_assessment_id == row.id,
                )
            )
        ).all()
    )
    approvals = (
        await ctx.mysql.scalars(
            select(HITLApproval)
            .where(
                HITLApproval.target_talent_id == row.talent_id,
                HITLApproval.status == "pending",
            )
            .with_for_update()
        )
    ).all()
    for approval in approvals:
        payload = approval.draft_payload
        if payload.get("source_assessment_id") == row.id or payload.get("plan_id") in plan_ids:
            approval.status = "superseded"
    # Invalidate first: a later PG failure may require recomputation but cannot leave old advice actionable.
    await current_identity(ctx)
    await ctx.mysql.commit()
