"""HR reviewed talent skills and versioned graph mappings."""

import json
import re

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.contracts import Intent, check_version
from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask, TrainingPlan
from app.models.records import utc_now
from app.models.talent_history import (
    ArchiveVersion,
    SkillTag,
    TagGraphMapping,
    TalentMutationReceipt,
    TalentSkill,
    TalentSkillReview,
)
from app.schemas.talent_m6 import TagGraphMappingOut, TalentEvidence


def fail(message="标签治理版本冲突", code=ErrorCode.VERSION_CONFLICT):
    raise AppException(code, message)


async def hr(ctx):
    from app.models.governance import AuthEpoch
    from app.models.mysql_models import User

    actor = await ctx.mysql.get(User, ctx.user.user_id, populate_existing=True)
    epoch = await ctx.mysql.scalar(select(AuthEpoch.epoch).where(AuthEpoch.user_id == ctx.user.user_id))
    if (
        not actor
        or actor.deleted_at
        or not actor.is_active
        or actor.role_code != "hr"
        or epoch != ctx.user.auth_epoch
    ):
        fail("标签治理身份已失效", ErrorCode.FORBIDDEN)
    if ctx.user.role_code != "hr":
        fail("标签治理需要HR身份", ErrorCode.FORBIDDEN)
    await ctx.recheck_access()
    if ctx.access is not None:
        await ctx.access.refresh(write=True)
        if ctx.access.admin or not await ctx.access.authorized_talent_ids("talent_archive", "edit"):
            fail("当前没有人才治理权限", ErrorCode.FORBIDDEN)


async def talent(ctx, talent_id, write=False):
    row = await ctx.talent(talent_id, lock=write)
    if ctx.access is not None and write:
        await ctx.access.authorize("talent_archive", "edit", ctx.access.ref(row))
    return row


async def tag(ctx, tag_id):
    row = await ctx.pg.get(SkillTag, tag_id, with_for_update=True, populate_existing=True)
    if not row or row.deleted_at:
        fail("技能标签不存在", ErrorCode.NOT_FOUND)
    return row


async def evidence(ctx, row, source):
    if source.talent_id != row.id or not source.excerpt.strip():
        fail("证据归属不匹配", ErrorCode.INVALID_PARAMS)
    if source.source_type == "archive":
        record = await ctx.pg.scalar(
            select(ArchiveVersion).where(
                ArchiveVersion.talent_id == row.id, ArchiveVersion.version_no == source.source_version
            )
        )
        if not record or source.source_id != row.id:
            fail("履历证据版本不存在", ErrorCode.INVALID_PARAMS)
        body = record.snapshot
        if ctx.access is not None:
            from app.services.versions import visible_snapshot

            body = await visible_snapshot(ctx, "archive", row, body)
    else:
        kind, model = (
            ("assessment", AssessmentTask)
            if source.source_type == "assessment"
            else ("training", TrainingPlan)
        )
        record = await ctx.pg.get(model, source.source_id, populate_existing=True)
        if not record or record.talent_id != row.id or record.row_version != source.source_version:
            fail("来源版本不存在或已改变", ErrorCode.INVALID_PARAMS)
        if ctx.access is not None:
            await ctx.access.authorize(kind, "read", ctx.access.ref(row))
        from sqlalchemy import inspect

        body = {c.key: getattr(record, c.key) for c in inspect(model).columns}
        if ctx.access is not None:
            body = await ctx.access.mask_values(kind, "page", ctx.access.ref(row), body)
    if source.excerpt not in json.dumps(body, ensure_ascii=False, default=str):
        fail("引用原文不在当前可见来源中", ErrorCode.INVALID_PARAMS)


async def receipt(ctx, path, key, payload):
    intent = Intent(ctx.access.space if ctx.access else "legacy", ctx.user.user_id, "POST", path, key or "")
    token, stamp = intent.fingerprint(payload)
    old = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token).with_for_update()
    )
    if old and old.request_digest != stamp:
        fail()
    return token, stamp, old


async def save(ctx, token, stamp, row):
    try:
        await ctx.pg.flush()
        ctx.pg.add(
            TalentMutationReceipt(
                intent_hash=token, request_digest=stamp, result_id=row.id, result_version=row.row_version
            )
        )
        await ctx.recheck_access()
        await ctx.save()
    except IntegrityError as exc:
        await ctx.pg.rollback()
        raise AppException(ErrorCode.VERSION_CONFLICT) from exc
    return row


async def skill_view(ctx, row):
    owner = await talent(ctx, row.talent_id)
    source = TalentEvidence.model_validate(row.source_locator)
    await evidence(ctx, owner, source)
    reviews = (
        await ctx.pg.scalars(
            select(TalentSkillReview)
            .where(TalentSkillReview.skill_id == row.id)
            .order_by(TalentSkillReview.id)
        )
    ).all()
    return {
        "id": row.id,
        "talent_id": row.talent_id,
        "tag_id": row.tag_id,
        "original_label": row.original_label,
        "proficiency": float(row.proficiency) if row.proficiency is not None else None,
        "evidence": source.model_dump(mode="json"),
        "row_version": row.row_version,
        "submitted_by": row.submitted_by,
        "review_status": row.review_status,
        "reviews": [
            {
                "id": r.id,
                "reviewer_id": r.reviewer_id,
                "status": r.status,
                "note": r.note,
                "before_snapshot": r.before_snapshot,
                "after_snapshot": r.after_snapshot,
            }
            for r in reviews
        ],
    }


async def list_skills(ctx, talent_id):
    await talent(ctx, talent_id)
    rows = (
        await ctx.pg.scalars(
            select(TalentSkill).where(TalentSkill.talent_id == talent_id).order_by(TalentSkill.id)
        )
    ).all()
    result = {"items": [await skill_view(ctx, row) for row in rows]}
    await ctx.recheck_access()
    return result


async def submit_skill(ctx, talent_id, body, key):
    await hr(ctx)
    owner = await talent(ctx, talent_id, True)
    await tag(ctx, body.tag_id)
    await evidence(ctx, owner, body.evidence)
    if body.proficiency is not None:
        numbers = re.findall(r"(?<![0-9.])[0-9]+(?:\.[0-9]+)?(?![0-9.])", body.evidence.excerpt)
        if not any(float(number) == body.proficiency for number in numbers):
            fail("熟练度数值必须出现在引用证据中，缺失时请留空", ErrorCode.INVALID_PARAMS)
    token, stamp, old = await receipt(
        ctx, f"/talents/{talent_id}/skills", key, body.model_dump(mode="json")
    )
    if old:
        row = await ctx.pg.get(TalentSkill, old.result_id)
        return await skill_view(ctx, row)
    row = TalentSkill(
        talent_id=talent_id,
        tag_id=body.tag_id,
        original_label=body.original_label,
        proficiency=body.proficiency,
        source_type=body.evidence.source_type,
        source_id=body.evidence.source_id,
        source_version=body.evidence.source_version,
        source_locator=body.evidence.model_dump(mode="json"),
        submitted_by=ctx.user.user_id,
        review_status="pending",
    )
    ctx.pg.add(row)
    await save(ctx, token, stamp, row)
    return await skill_view(ctx, row)


async def review_skill(ctx, talent_id, skill_id, body, version, key):
    await hr(ctx)
    owner = await talent(ctx, talent_id, True)
    row = await ctx.pg.get(TalentSkill, skill_id, with_for_update=True, populate_existing=True)
    if not row or row.talent_id != talent_id:
        fail("技能记录不存在", ErrorCode.NOT_FOUND)
    if row.submitted_by == ctx.user.user_id:
        fail("经办人与审核人必须分离", ErrorCode.FORBIDDEN)
    await evidence(ctx, owner, TalentEvidence.model_validate(row.source_locator))
    token, stamp, old = await receipt(
        ctx,
        f"/talents/{talent_id}/skills/{skill_id}/review",
        key,
        {"body": body.model_dump(), "if_match": version},
    )
    if not old:
        check_version(version, row.row_version)
        if row.review_status != "pending":
            fail("已审核记录不可覆盖，请提交新来源版本")
        before = {
            "review_status": row.review_status,
            "proficiency": float(row.proficiency) if row.proficiency is not None else None,
        }
        row.review_status = body.status
        ctx.pg.add(
            TalentSkillReview(
                skill_id=row.id,
                reviewer_id=ctx.user.user_id,
                status=body.status,
                note=body.note,
                before_snapshot=before,
                after_snapshot={**before, "review_status": body.status},
            )
        )
        await save(ctx, token, stamp, row)
    return await skill_view(ctx, row)


async def list_mappings(ctx, tag_id):
    await hr(ctx)
    await tag(ctx, tag_id)
    rows = (
        await ctx.pg.scalars(
            select(TagGraphMapping)
            .where(TagGraphMapping.tag_id == tag_id)
            .order_by(TagGraphMapping.version_no.desc())
        )
    ).all()
    return {
        "items": [
            TagGraphMappingOut.model_validate(row, from_attributes=True).model_dump(mode="json")
            for row in rows
        ]
    }


async def submit_mapping(ctx, tag_id, body, version, key):
    await hr(ctx)
    parent = await tag(ctx, tag_id)
    latest = await ctx.pg.scalar(
        select(TagGraphMapping)
        .where(TagGraphMapping.tag_id == tag_id)
        .order_by(TagGraphMapping.version_no.desc())
        .limit(1)
        .with_for_update()
    )
    token, stamp, old = await receipt(
        ctx, f"/talents/tags/{tag_id}/graph-mapping", key, {"body": body.model_dump(), "if_match": version}
    )
    if old:
        row = await ctx.pg.get(TagGraphMapping, old.result_id)
    else:
        check_version(version, latest.row_version if latest else parent.row_version)
        row = TagGraphMapping(
            tag_id=tag_id,
            version_no=latest.version_no + 1 if latest else 1,
            node_key=body.node_key,
            reason=body.reason,
            review_status="pending",
            submitted_by=ctx.user.user_id,
        )
        ctx.pg.add(row)
        await save(ctx, token, stamp, row)
    return TagGraphMappingOut.model_validate(row, from_attributes=True).model_dump(mode="json")


async def review_mapping(ctx, tag_id, mapping_id, body, version, key):
    await hr(ctx)
    await tag(ctx, tag_id)
    row = await ctx.pg.get(TagGraphMapping, mapping_id, with_for_update=True, populate_existing=True)
    if not row or row.tag_id != tag_id:
        fail("图谱映射不存在", ErrorCode.NOT_FOUND)
    if row.submitted_by == ctx.user.user_id:
        fail("经办人与审核人必须分离", ErrorCode.FORBIDDEN)
    token, stamp, old = await receipt(
        ctx,
        f"/talents/tags/{tag_id}/graph-mapping/{mapping_id}/review",
        key,
        {"body": body.model_dump(), "if_match": version},
    )
    if not old:
        check_version(version, row.row_version)
        latest_id = await ctx.pg.scalar(
            select(TagGraphMapping.id)
            .where(TagGraphMapping.tag_id == tag_id)
            .order_by(TagGraphMapping.version_no.desc())
            .limit(1)
        )
        if latest_id != row.id:
            fail("映射已有更新版本，请重新审核")
        if row.review_status != "pending":
            fail("审核记录不可覆盖")
        row.review_status, row.reviewer_id = body.status, ctx.user.user_id
        row.reviewed_at, row.review_note = utc_now(), body.note
        await save(ctx, token, stamp, row)
    return TagGraphMappingOut.model_validate(row, from_attributes=True).model_dump(mode="json")
