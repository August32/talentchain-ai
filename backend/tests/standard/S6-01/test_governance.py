import pytest
from test_imports import context

from app.core.exceptions import AppException, ErrorCode
from app.models.talent_history import SkillTag, TalentSkillReview
from app.schemas.talent_m6 import (
    TagGraphMappingWrite,
    TalentEvidence,
    TalentSkillReviewRequest,
    TalentSkillWrite,
)
from app.services.talents import governance


@pytest.mark.asyncio
async def test_skill_review_evidence_owner_and_idempotence(world):
    from sqlalchemy import func, select

    from app.services.versions import capture

    async with context(world) as ctx:
        owner = await ctx.talent(1)
        await capture(ctx.pg, "archive", owner, 2)
        tag = SkillTag(category="技术", canonical_name="Python")
        ctx.pg.add(tag)
        await ctx.pg.commit()
        tag_id = tag.id
        body = TalentSkillWrite(
            tag_id=tag_id,
            original_label="派森",
            proficiency=None,
            evidence=TalentEvidence(
                talent_id=1,
                source_type="archive",
                source_id=1,
                source_version=1,
                label="履历",
                excerpt="Python",
            ),
        )
        with pytest.raises(AppException) as unsupported:
            await governance.submit_skill(
                ctx, 1, body.model_copy(update={"proficiency": 99}), "unsupported"
            )
        assert unsupported.value.code == ErrorCode.INVALID_PARAMS
        result = await governance.submit_skill(ctx, 1, body, "create1")
        assert result["review_status"] == "pending" and result["proficiency"] is None
        assert (await governance.submit_skill(ctx, 1, body, "create1"))["id"] == result["id"]
        with pytest.raises(AppException) as error:
            await governance.review_skill(
                ctx,
                1,
                result["id"],
                TalentSkillReviewRequest(status="approved", note="self"),
                '"1"',
                "self",
            )
        assert error.value.code == ErrorCode.FORBIDDEN
        await ctx.pg.rollback()
        await ctx.mysql.rollback()
        with pytest.raises(AppException):
            await governance.submit_skill(ctx, 2, body, "cross-owner")
    async with context(world, 5) as ctx:
        body = TalentSkillReviewRequest(status="approved", note="核对原文通过")
        approved = await governance.review_skill(ctx, 1, result["id"], body, '"1"', "review1")
        assert approved["review_status"] == "approved" and approved["original_label"] == "派森"
        replay = await governance.review_skill(ctx, 1, result["id"], body, '"1"', "review1")
        assert replay["row_version"] == approved["row_version"]
        assert await ctx.pg.scalar(select(func.count()).select_from(TalentSkillReview)) == 1
        with pytest.raises(AppException):
            await governance.review_skill(ctx, 1, result["id"], body, '"1"', "review2")


@pytest.mark.asyncio
async def test_mapping_versions_self_review_and_replay(world):
    async with context(world) as ctx:
        tag = SkillTag(category="技术", canonical_name="Python")
        ctx.pg.add(tag)
        await ctx.pg.commit()
        tag_id = tag.id
        mapping = await governance.submit_mapping(
            ctx, tag_id, TagGraphMappingWrite(node_key="skill:python", reason="同义映射"), '"1"', "map1"
        )
        with pytest.raises(AppException) as error:
            await governance.review_mapping(
                ctx,
                tag_id,
                mapping["id"],
                TalentSkillReviewRequest(status="approved", note="self"),
                '"1"',
                "self",
            )
        assert error.value.code == ErrorCode.FORBIDDEN
    async with context(world, 5) as ctx:
        body = TalentSkillReviewRequest(status="approved", note="核对语义一致")
        result = await governance.review_mapping(ctx, tag_id, mapping["id"], body, '"1"', "review")
        assert result["reviewer_id"] == 5 and result["row_version"] == 2
        assert (await governance.review_mapping(ctx, tag_id, mapping["id"], body, '"1"', "review"))[
            "id"
        ] == mapping["id"]
    async with context(world) as ctx:
        second = await governance.submit_mapping(
            ctx,
            tag_id,
            TagGraphMappingWrite(node_key="skill:python3", reason="追加新映射版本"),
            '"2"',
            "map2",
        )
        assert second["version_no"] == 2 and second["review_status"] == "pending"
        records = await governance.list_mappings(ctx, tag_id)
        assert len(records["items"]) == 2 and records["items"][1]["review_status"] == "approved"


@pytest.mark.asyncio
async def test_approved_alias_search_excludes_pending(world):
    from app.models.talent_history import TagAlias
    from app.services.talents.tags import expand_approved_query
    from app.services.versions import capture

    async with context(world) as ctx:
        await capture(ctx.pg, "archive", await ctx.talent(1), 2)
        tag = SkillTag(category="技术", canonical_name="Python")
        ctx.pg.add(tag)
        await ctx.pg.flush()
        ctx.pg.add(TagAlias(tag_id=tag.id, category="技术", alias="派森"))
        await ctx.pg.commit()
        result = await governance.submit_skill(
            ctx,
            1,
            TalentSkillWrite(
                tag_id=tag.id,
                original_label="派森",
                evidence=TalentEvidence(
                    talent_id=1,
                    source_type="archive",
                    source_id=1,
                    source_version=1,
                    label="原始履历",
                    excerpt="Python",
                ),
            ),
            "alias-skill",
        )
        assert await expand_approved_query(ctx, "派森工程师") == "派森工程师"
    async with context(world, 5) as ctx:
        await governance.review_skill(
            ctx,
            1,
            result["id"],
            TalentSkillReviewRequest(status="approved", note="同义词核对"),
            '"1"',
            "alias-review",
        )
        assert await expand_approved_query(ctx, "派森工程师") == "派森工程师 Python"
