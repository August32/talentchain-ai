from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.exceptions import AppException, ErrorCode
from app.models.pgsql_models import AssessmentTask
from app.models.talent_history import ProfileVersion, SkillTag, TagAlias, TalentMutationReceipt
from app.schemas.talent_m6 import TalentProfileSnapshot

DIMENSIONS = ("专业技能", "项目经验", "能力层级", "适配岗位", "潜力评级")


async def profile_history(ctx, talent_id):
    from app.services.versions import current

    _, row = await current(ctx, "archive", talent_id)
    versions = (
        await ctx.pg.scalars(
            select(ProfileVersion)
            .where(ProfileVersion.talent_id == row.id)
            .order_by(ProfileVersion.version_no.desc())
            .limit(100)
        )
    ).all()
    items = []
    for version in versions:
        records = (version.evidence or {}).get("dimensions", {})
        dimensions = []
        for name in dict.fromkeys([*DIMENSIONS, *records]):
            dim = {"dimension": name, "score": None, "evidence": []}
            record = records.get(name, {})
            if record.get("source_type") == "assessment":
                source = await ctx.pg.get(AssessmentTask, record.get("source_id"))
                valid = bool(
                    source and source.talent_id == row.id and source.status == "completed"
                    and source.row_version == record.get("source_version")
                    and (source.dimension_scores or {}).get(name) == record.get("score")
                )
                if valid and ctx.access is not None:
                    effects, _ = await ctx.access.effects("assessment", "read", ctx.access.ref(row))
                    valid = effects == {"allow"}
                    if valid:
                        methods = await ctx.access.field_methods("assessment", "page", ctx.access.ref(row))
                        valid = methods.get("dimension_scores") == "reveal"
                score = record.get("score")
                if valid and type(score) in (int, float) and 0 <= score <= 100:
                    dim = {
                        "dimension": name, "score": score,
                        "evidence": [{
                            "talent_id": row.id, "source_type": "assessment", "source_id": source.id,
                            "source_version": source.row_version, "label": source.paper_title,
                            "excerpt": f"{name}：{score}分（已完成测评记录）",
                        }],
                    }
            dimensions.append(dim)
        items.append(
            TalentProfileSnapshot(
                id=version.id,
                talent_id=row.id,
                version_no=version.version_no,
                valid_from=version.valid_from,
                valid_to=version.valid_to,
                reason=version.reason,
                dimensions=dimensions,
            ).model_dump(mode="json")
        )
    await ctx.recheck_access()
    return {"items": items}


async def tag_list(ctx):
    if ctx.access is not None:
        await ctx.access.refresh()
        if ctx.access.admin or not await ctx.access.authorized_talent_ids("talent_archive", "read"):
            raise AppException(ErrorCode.FORBIDDEN)
    tags = (
        await ctx.pg.scalars(
            select(SkillTag)
            .where(SkillTag.deleted_at.is_(None))
            .order_by(SkillTag.category, SkillTag.canonical_name)
        )
    ).all()
    aliases = (await ctx.pg.scalars(select(TagAlias).where(TagAlias.deleted_at.is_(None)))).all()
    await ctx.recheck_access()
    return {
        "items": [
            {
                "id": tag.id,
                "category": tag.category,
                "canonical_name": tag.canonical_name,
                "row_version": tag.row_version,
                "aliases": sorted(a.alias for a in aliases if a.tag_id == tag.id),
            }
            for tag in tags
        ]
    }


async def write_tag(ctx, body, key, version=None, tag_id=None):
    from app.core.contracts import Intent, check_version

    if ctx.access is not None:
        await ctx.access.refresh(write=True)
        if ctx.access.admin or not await ctx.access.authorized_talent_ids("talent_archive", "edit"):
            raise AppException(ErrorCode.FORBIDDEN)
    intent = Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "PUT" if tag_id else "POST",
        f"/talents/tags/{tag_id or ''}",
        key or "",
    )
    token, stamp = intent.fingerprint({"body": body.model_dump(mode="json"), "if_match": version})
    receipt = await ctx.pg.scalar(
        select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token).with_for_update()
    )
    if receipt:
        if receipt.request_digest != stamp:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        tag_id = receipt.result_id
    tag = await ctx.pg.get(SkillTag, tag_id, with_for_update=True) if tag_id else None
    if tag_id and (not tag or tag.deleted_at):
        raise AppException(ErrorCode.NOT_FOUND)
    if not receipt:
        if tag:
            check_version(version, tag.row_version)
            tag.row_version += 1
        else:
            tag = SkillTag(category=body.category, canonical_name=body.canonical_name)
            ctx.pg.add(tag)
        try:
            tag.category, tag.canonical_name = body.category, body.canonical_name
            await ctx.pg.flush()
            aliases = (await ctx.pg.scalars(select(TagAlias).where(TagAlias.tag_id == tag.id))).all()
            from app.models.records import utc_now

            for alias in aliases:
                alias.deleted_at = utc_now()
            for value in body.aliases:
                alias = await ctx.pg.scalar(select(TagAlias).where(
                    TagAlias.category == body.category, TagAlias.alias == value,
                ).with_for_update())
                if alias and alias.tag_id != tag.id:
                    raise AppException(ErrorCode.VERSION_CONFLICT, "别名已映射到其他标签")
                if alias:
                    alias.deleted_at = None
                else:
                    ctx.pg.add(TagAlias(tag_id=tag.id, category=body.category, alias=value))
            await ctx.pg.flush()
            ctx.pg.add(TalentMutationReceipt(
                intent_hash=token, request_digest=stamp,
                result_id=tag.id, result_version=tag.row_version,
            ))
            await ctx.save()
        except IntegrityError as exc:
            await ctx.pg.rollback()
            raise AppException(ErrorCode.VERSION_CONFLICT) from exc
    await ctx.recheck_access()
    result = await tag_list(ctx)
    return next(item for item in result["items"] if item["id"] == tag.id)
