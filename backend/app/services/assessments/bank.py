"""Immutable question and paper snapshots; shared persistence models remain authoritative."""

import hashlib
import json
import unicodedata
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import ExamQuestion
from app.models.talent_history import Paper, PaperItem, PaperVersion, QuestionVersion


def digest(value):
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    ).hexdigest()


def fingerprint(question):
    """Detect copied stems despite formatting, case and Unicode width changes."""
    return "".join(unicodedata.normalize("NFKC", question["stem"]).casefold().split())


def quality(versions, required_dimensions):
    seen, question_ids, duplicates = set(), set(), []
    for version in versions:
        key = fingerprint(version.snapshot)
        if key in seen or version.question_id in question_ids:
            duplicates.append(version.question_id)
        seen.add(key)
        question_ids.add(version.question_id)
    covered = {v.snapshot["capability_dim"] for v in versions}
    return duplicates, sorted(set(required_dimensions) - covered)


async def manager(ctx):
    # Question bank includes reference answers. Never infer bank rights from talent read scope.
    if ctx.access is not None:
        await ctx.recheck_access()
        if not ctx.access.has_identity("hr"):
            raise AppException(ErrorCode.FORBIDDEN)
    elif ctx.user.role_code != "hr":
        raise AppException(ErrorCode.FORBIDDEN)


async def write_question(ctx, body, *, question_id=None, expected_version=None):
    await manager(ctx)
    payload = body.model_dump(mode="json")
    if body.question_type in ("single", "multi"):
        if not body.options_json or len(body.options_json) < 2:
            raise AppException(ErrorCode.INVALID_PARAMS, "客观题至少需要两个选项")
    if question_id is None:
        row = ExamQuestion()
        ctx.pg.add(row)
        previous = None
    else:
        row = await ctx.pg.scalar(
            select(ExamQuestion)
            .where(ExamQuestion.id == question_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        if row is None:
            raise AppException(ErrorCode.NOT_FOUND)
        if row.row_version != expected_version:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        previous = await ctx.pg.get(QuestionVersion, row.current_version_id)
    for field in (
        "job_category",
        "capability_dim",
        "difficulty_level",
        "question_type",
        "stem",
        "options_json",
        "reference_answer",
        "score_weight",
    ):
        setattr(row, field, payload[field])
    await ctx.pg.flush()
    version = QuestionVersion(
        question_id=row.id,
        version_no=previous.version_no + 1 if previous else 1,
        previous_id=previous.id if previous else None,
        operator_id=ctx.user.user_id,
        reason=body.reason,
        source=body.source,
        changes=payload,
        snapshot=payload,
        content_hash=digest(payload),
        valid_from=datetime.now(UTC),
        difficulty=int(body.difficulty_level[1:]),
        knowledge_point=body.knowledge_point,
        answer=body.reference_answer,
        rubric=body.rubric,
    )
    ctx.pg.add(version)
    await ctx.pg.flush()
    row.current_version_id = version.id
    await ctx.pg.flush()
    return {**payload, "id": row.id, "row_version": row.row_version, "question_version_id": version.id}


async def freeze_paper(ctx, body):
    await manager(ctx)
    versions = list(
        (
            await ctx.pg.scalars(
                select(QuestionVersion).where(QuestionVersion.id.in_(body.question_version_ids))
            )
        ).all()
    )
    by_id = {v.id: v for v in versions}
    if len(by_id) != len(body.question_version_ids):
        raise AppException(ErrorCode.NOT_FOUND, "题目版本不存在")
    versions = [by_id[key] for key in body.question_version_ids]
    duplicates, missing = quality(versions, body.required_dimensions)
    if duplicates or missing:
        raise AppException(ErrorCode.INVALID_PARAMS, f"重复题目{duplicates}；缺少维度{missing}")
    payload = body.model_dump(mode="json")
    payload["questions"] = [
        {**v.snapshot, "question_idx": i, "question_version_id": v.id} for i, v in enumerate(versions)
    ]
    paper = Paper(code=uuid4().hex, title=body.title)
    ctx.pg.add(paper)
    await ctx.pg.flush()
    version = PaperVersion(
        paper_id=paper.id,
        version_no=1,
        operator_id=ctx.user.user_id,
        reason="冻结去重及覆盖校验后的试卷",
        source="assessment_m7",
        changes=payload,
        snapshot=payload,
        content_hash=digest(payload),
        valid_from=datetime.now(UTC),
    )
    ctx.pg.add(version)
    await ctx.pg.flush()
    paper.current_version_id = version.id
    for ordinal, question in enumerate(versions):
        ctx.pg.add(
            PaperItem(
                paper_version_id=version.id,
                ordinal=ordinal,
                question_version_id=question.id,
            )
        )
    await ctx.pg.flush()
    return {
        "id": paper.id,
        "paper_version_id": version.id,
        "title": paper.title,
        "question_version_ids": body.question_version_ids,
        "duplicate_question_ids": [],
        "missing_dimensions": [],
        "content_hash": version.content_hash,
    }


async def question_out(ctx, version_id):
    version = await ctx.pg.get(QuestionVersion, version_id)
    if version is None:
        raise AppException(ErrorCode.NOT_FOUND)
    row = await ctx.pg.get(ExamQuestion, version.question_id)
    return {
        **version.snapshot,
        "id": row.id,
        "row_version": row.row_version,
        "question_version_id": version.id,
    }


async def paper_out(ctx, paper_id):
    paper = await ctx.pg.get(Paper, paper_id)
    if paper is None or paper.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    version = await ctx.pg.get(PaperVersion, paper.current_version_id)
    return {
        "id": paper.id,
        "paper_version_id": version.id,
        "title": paper.title,
        "question_version_ids": version.snapshot["question_version_ids"],
        "duplicate_question_ids": [],
        "missing_dimensions": [],
        "content_hash": version.content_hash,
    }


async def mutate(ctx, body, key, *, question_id=None, expected_version=None, paper=False):
    from sqlalchemy.exc import IntegrityError

    from app.core.contracts import Intent
    from app.models.talent_history import TalentMutationReceipt

    await manager(ctx)
    path = "/papers" if paper else f"/questions/{question_id or 'new'}"
    payload = {"body": body.model_dump(mode="json"), "expected_version": expected_version}
    token, stamp = Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "PUT" if question_id else "POST",
        path,
        key,
    ).fingerprint(payload)
    receipt = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(
            TalentMutationReceipt.intent_hash == token,
        )
    )
    if receipt:
        if receipt.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if paper:
            return await paper_out(ctx, receipt.result_id)
        result = await question_out(ctx, receipt.result_id)
        result["row_version"] = receipt.result_version
        return result
    result = (
        await freeze_paper(ctx, body)
        if paper
        else await write_question(
            ctx,
            body,
            question_id=question_id,
            expected_version=expected_version,
        )
    )
    ctx.pg.add(
        TalentMutationReceipt(
            intent_hash=token,
            request_digest=stamp,
            result_id=result["id"] if paper else result["question_version_id"],
            result_version=result.get("row_version", 1),
        )
    )
    try:
        await ctx.recheck_access()
        await ctx.save()
    except IntegrityError as error:
        await ctx.pg.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from error
    return result
