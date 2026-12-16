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


async def expand_approved_query(ctx, query):
    """Expand synonyms only for reviewed skills of currently visible people."""
    from app.models.pgsql_models import TalentArchive
    from app.models.talent_history import TalentSkill

    stmt = select(TalentArchive.id).where(TalentArchive.deleted_at.is_(None))
    if ctx.access is not None:
        allowed = await ctx.access.authorized_talent_ids("talent_archive", "read")
        stmt = stmt.where(TalentArchive.id.in_(allowed))
    else:
        stmt = ctx.scope(stmt)
    ids = (await ctx.pg.scalars(stmt)).all()
    from app.schemas.talent_m6 import TalentEvidence
    from app.services.talents.governance import evidence

    skills = (
        await ctx.pg.scalars(
            select(TalentSkill).where(
                TalentSkill.talent_id.in_(ids), TalentSkill.review_status == "approved"
            )
        )
    ).all()
    tags = []
    for skill in skills:
        try:
            owner = await ctx.talent(skill.talent_id)
            await evidence(ctx, owner, TalentEvidence.model_validate(skill.source_locator))
            tags.append(skill.tag_id)
        except (AppException, ValueError):
            continue
    if not tags:
        return query
    vocabulary = (
        await ctx.pg.scalars(select(SkillTag).where(SkillTag.id.in_(tags), SkillTag.deleted_at.is_(None)))
    ).all()
    aliases = (
        await ctx.pg.scalars(
            select(TagAlias).where(TagAlias.tag_id.in_(tags), TagAlias.deleted_at.is_(None))
        )
    ).all()
    extra = [
        t.canonical_name for t in vocabulary if any(a.tag_id == t.id and a.alias in query for a in aliases)
    ]
    return query + " " + " ".join(dict.fromkeys(extra)) if extra else query


async def effective_graph_mapping(ctx, tag_id):
    from app.models.talent_history import TagGraphMapping

    row = await ctx.pg.scalar(
        select(TagGraphMapping)
        .join(SkillTag, SkillTag.id == TagGraphMapping.tag_id)
        .where(
            TagGraphMapping.tag_id == tag_id,
            SkillTag.deleted_at.is_(None),
            TagGraphMapping.review_status == "approved",
        )
        .order_by(TagGraphMapping.version_no.desc())
        .limit(1)
    )
    return row.node_key if row else None
