"""Server-owned assessment session state and optimistic answer saving."""

from datetime import UTC, datetime

from sqlalchemy import select, update

from app.ai.agents.assessment_analyst import validate_answers
from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask


async def owner(ctx, row):
    talent = await ctx.talent(row.talent_id, resource="assessment")
    if talent.user_id != ctx.user.user_id:
        raise AppException(ErrorCode.FORBIDDEN, "只能操作本人试卷")
    if row.status not in ("assigned", "completed"):
        raise AppException(ErrorCode.NOT_FOUND)
    if ctx.access is not None:
        methods = await ctx.access.field_methods("assessment", "page", ctx.access.ref(talent))
        if methods.get("answers_json") != "reveal":
            raise AppException(ErrorCode.FORBIDDEN, "当前授权不允许恢复或保存作答")
    return talent


def session_state(row):
    from app.services.assessment_service import utc

    return {
        "assessment_id": row.id,
        "row_version": row.row_version,
        "paper_version_id": row.paper_version_id,
        "server_now": datetime.now(UTC),
        "deadline_at": utc(row.deadline_at),
        "answers_json": row.answers_json or [],
        "status": row.status,
    }


async def save_answers(ctx, row, body, key):
    from app.core.contracts import Intent
    from app.models.talent_history import TalentMutationReceipt
    from app.services.assessment_service import utc
    from app.services.assessments.reports import frozen

    await owner(ctx, row)
    await frozen(ctx, row)
    token, stamp = Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "PUT",
        f"/assessments/{row.id}/answers",
        key,
    ).fingerprint(body.model_dump(mode="json"))
    receipt = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(
            TalentMutationReceipt.intent_hash == token,
        )
    )
    if receipt:
        if receipt.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        await ctx.recheck_access()
        return session_state(row)
    if row.status != "assigned" or row.started_at is None or row.submitted_at is not None:
        raise AppException(ErrorCode.INVALID_PARAMS, "试卷不在作答中")
    if row.deadline_at is None or datetime.now(UTC) >= utc(row.deadline_at):
        raise AppException(ErrorCode.INVALID_PARAMS, "服务器作答时间已结束")
    answers = [answer.model_dump() for answer in body.answers_json]
    validate_answers(row.questions_snapshot, answers)
    result = await ctx.pg.execute(
        update(AssessmentTask)
        .where(
            AssessmentTask.id == row.id,
            AssessmentTask.row_version == body.expected_version,
            AssessmentTask.status == "assigned",
            AssessmentTask.submitted_at.is_(None),
            AssessmentTask.deadline_at > datetime.now(UTC),
        )
        .values(answers_json=answers, row_version=AssessmentTask.row_version + 1)
        .execution_options(synchronize_session=False)
    )
    if result.rowcount != 1:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    ctx.pg.add(
        TalentMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            result_id=row.id,
            result_version=body.expected_version + 1,
        )
    )
    await ctx.pg.refresh(row)
    await ctx.recheck_access()
    await ctx.save()
    return session_state(row)
