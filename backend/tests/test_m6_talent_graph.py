from types import SimpleNamespace
from unittest.mock import AsyncMock

from sqlalchemy import select
from test_versions_audit import vw  # noqa: F401

from app.ai.graph.authority import GraphAuthority
from app.core.security import create_access_token, decode_access_token
from app.models.governance import Role, RoleRule
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import SkillTag, TagGraphMapping, TalentSkill
from app.services.access.engine import AccessService
from app.services.context import Context
from app.services.talent_graph import project_skills


async def test_graph_skill_requires_reviewed_mapping_and_live_source(vw):  # noqa: F811
    async with vw.world.mysql() as my:
        role = await my.scalar(select(Role).where(Role.code == "hr"))
        my.add(
            RoleRule(role_id=role.id, resource="skills", action="read", effect="allow", scope_type="all")
        )
        await my.commit()
    async with vw.world.pg() as pg:
        tag = SkillTag(category="技术", canonical_name="Python")
        pg.add(tag)
        await pg.flush()
        skill = TalentSkill(
            talent_id=1,
            tag_id=tag.id,
            original_label="Python",
            proficiency=None,
            submitted_by=2,
            review_status="approved",
            source_type="archive",
            source_id=1,
            source_version=2,
            source_locator={
                "talent_id": 1,
                "source_type": "archive",
                "source_id": 1,
                "source_version": 2,
                "label": "履历",
                "excerpt": "本科",
            },
        )
        mapping = TagGraphMapping(
            tag_id=tag.id,
            version_no=1,
            node_key=f"skill:{tag.id}",
            reason="合成同义映射",
            review_status="pending",
            submitted_by=2,
        )
        pg.add_all([skill, mapping])
        await pg.commit()
        skill_id, mapping_id, tag_id = skill.id, mapping.id, tag.id
    identity = decode_access_token(
        create_access_token(
            user_id=2,
            username="hr2",
            display_name="HR",
            role_code="hr",
            dept_id=1,
            data_scope="all",
            auth_epoch=1,
        )[0]
    )
    async with vw.world.mysql() as my, vw.world.pg() as pg:
        ctx = Context(my, pg, identity)
        ctx.access = AccessService(my, pg, identity, "versions-test")
        await ctx.access.refresh()
        authority = GraphAuthority(ctx)
        assert await authority.resolve("talent_skill", skill_id) is None
    async with vw.world.pg() as pg:
        mapping = await pg.get(TagGraphMapping, mapping_id)
        mapping.review_status = "approved"
        mapping.reviewer_id = 5
        await pg.commit()
    async with vw.world.mysql() as my, vw.world.pg() as pg:
        ctx = Context(my, pg, identity)
        ctx.access = AccessService(my, pg, identity, "versions-test")
        await ctx.access.refresh()
        evidence = await GraphAuthority(ctx).resolve("talent_skill", skill_id)
        assert evidence.locator["target_tag_id"] == tag_id
        adapter = SimpleNamespace(publish=AsyncMock(), delete=AsyncMock())
        count = await project_skills(ctx, 1, adapter)
        assert count == 1
        assert adapter.publish.call_args.args[0]["source_type"] == "talent_skill"
    async with vw.world.pg() as pg:
        (await pg.get(TalentArchive, 1)).deleted_at = __import__("datetime").datetime.now()
        await pg.commit()
    async with vw.world.mysql() as my, vw.world.pg() as pg:
        ctx = Context(my, pg, identity)
        ctx.access = AccessService(my, pg, identity, "versions-test")
        await ctx.access.refresh()
        assert await GraphAuthority(ctx).resolve("talent_skill", skill_id) is None
