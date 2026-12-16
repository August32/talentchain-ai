"""Deterministic vocabulary resolution preserving the submitted spelling."""

from sqlalchemy import select

from app.core.exceptions import AppException, ErrorCode
from app.models.talent_history import SkillTag, TagAlias


async def resolve_labels(ctx, category, labels):
    tags = (
        await ctx.pg.scalars(
            select(SkillTag).where(SkillTag.category == category, SkillTag.deleted_at.is_(None))
        )
    ).all()
    aliases = (
        await ctx.pg.scalars(
            select(TagAlias).where(TagAlias.category == category, TagAlias.deleted_at.is_(None))
        )
    ).all()
    by_id = {tag.id: tag for tag in tags}
    names = {}
    for tag in tags:
        names.setdefault(tag.canonical_name, set()).add(tag.id)
    for alias in aliases:
        if alias.tag_id in by_id:
            names.setdefault(alias.alias, set()).add(alias.tag_id)
    results = []
    for original in labels:
        candidates = names.get(original.strip(), set())
        if len(candidates) > 1:
            raise AppException(ErrorCode.VERSION_CONFLICT, "技能词表存在歧义，需人工纠错")
        tag = by_id[next(iter(candidates))] if candidates else None
        results.append(
            {
                "original_label": original,
                "tag_id": tag.id if tag else None,
                "canonical_name": tag.canonical_name if tag else None,
                "proficiency": None,
                "review_status": "pending",
            }
        )
    return results
