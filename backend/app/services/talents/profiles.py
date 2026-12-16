from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.talent_history import ProfileVersion, SkillTag, TagAlias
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
        # Source-specific score evidence integration is not installed yet.
        dimensions = [{"dimension": name, "score": None, "evidence": []} for name in DIMENSIONS]
        items.append(
            TalentProfileSnapshot(
                id=version.id,
                talent_id=row.id,
                version_no=version.version_no,
                valid_from=version.valid_from,
                valid_to=version.valid_to,
                reason="评分证据读取尚未接入，维度未评分",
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
    from app.core.contracts import Intent

    Intent(
        ctx.access.space if ctx.access else "legacy",
        ctx.user.user_id,
        "PUT" if tag_id else "POST",
        f"/talents/tags/{tag_id or ''}",
        key or "",
    )
    raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "标签写入等待同库幂等回执契约接入")
