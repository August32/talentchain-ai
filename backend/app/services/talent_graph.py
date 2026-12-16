"""Produce graph candidates only from independently reviewed skill facts and mappings."""

import hashlib
from datetime import UTC, datetime

from sqlalchemy import select

from app.ai.graph.adapter import GraphAdapter
from app.ai.graph.authority import GraphAuthority
from app.ai.graph.service import edge_view
from app.models.talent_history import RelationEvidence, TalentSkill


async def project_skills(ctx, talent_id, adapter=None):
    await ctx.talent(talent_id)
    authority, adapter = GraphAuthority(ctx), adapter or GraphAdapter()
    skills = (await ctx.pg.scalars(select(TalentSkill).where(
        TalentSkill.talent_id == talent_id,
    ))).all()
    published = 0
    for skill in skills:
        key = hashlib.sha256(f"talent-skill:{skill.id}".encode()).hexdigest()
        latest = await ctx.pg.scalar(select(RelationEvidence).where(
            RelationEvidence.relation_key == key,
        ).order_by(RelationEvidence.version_no.desc()).limit(1).with_for_update())
        evidence = await authority.resolve("talent_skill", skill.id, skill.row_version)
        if evidence is None:
            await adapter.delete(key)
            continue
        target_id = evidence.locator["target_tag_id"]
        if (
            latest is None or latest.source_version != skill.row_version or latest.end_id != target_id
            or latest.review_record.get("mapping_id") != evidence.locator["mapping_id"]
        ):
            latest = RelationEvidence(
                relation_key=key, version_no=latest.version_no + 1 if latest else 1,
                start_type="talent", start_id=talent_id, end_type="skill", end_id=target_id,
                relation_type="has_skill", source_type="talent_skill", source_id=skill.id,
                source_version=skill.row_version, nature="verified", confidence=1,
                valid_from=datetime.now(UTC), review_status="approved",
                review_record={"mapping_id": evidence.locator["mapping_id"]},
            )
            ctx.pg.add(latest)
            await ctx.pg.flush()
        view = await edge_view(ctx, latest, authority)
        if view is None:
            await adapter.delete(key)
            continue
        _, start, end = view
        # Neo4j relationship endpoints are immutable. Replacing a mapping must
        # remove the old projection before republishing the same stable key.
        await adapter.delete(key)
        await adapter.publish({
            "key": key, "version": latest.version_no,
            "start": start["key"], "start_type": "talent", "start_id": talent_id,
            "start_version": start["version"], "end": end["key"], "end_type": "skill",
            "end_id": target_id, "end_version": end["version"], "kind": "has_skill",
            "source_type": "talent_skill", "source_id": skill.id, "source_version": skill.row_version,
        })
        published += 1
    await ctx.recheck_access()
    await ctx.pg.commit()
    return published
