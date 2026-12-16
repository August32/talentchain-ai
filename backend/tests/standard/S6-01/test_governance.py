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
            ctx, tag_id, TagGraphMappingWrite(node_key=f"skill:{tag_id}", reason="同义映射"), '"1"', "map1"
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
            TagGraphMappingWrite(node_key=f"skill:{tag_id}", reason="追加新映射版本"),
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


@pytest.mark.asyncio
async def test_numeric_mapping_target_deleted_replay_and_put_intent(world):
    from sqlalchemy import select

    from app.core.contracts import Intent
    from app.models.records import utc_now
    from app.models.talent_history import TalentMutationReceipt

    async with context(world) as ctx:
        source, target = (
            SkillTag(category="技术", canonical_name="Source"),
            SkillTag(category="技术", canonical_name="Target"),
        )
        ctx.pg.add_all([source, target])
        await ctx.pg.commit()
        ids = source.id, target.id
        body = TagGraphMappingWrite(node_key=f"skill:{target.id}", reason="真实技能实体")
        mapping = await governance.submit_mapping(ctx, source.id, body, '"1"', "put-target")
        token, _ = Intent(
            "legacy", 2, "PUT", f"/talents/tags/{source.id}/graph-mapping", "put-target"
        ).fingerprint({})
        assert await ctx.pg.scalar(
            select(TalentMutationReceipt).where(TalentMutationReceipt.intent_hash == token)
        )
        target.deleted_at = utc_now()
        await ctx.pg.commit()
        with pytest.raises(AppException) as error:
            await governance.submit_mapping(ctx, source.id, body, '"1"', "put-target")
        assert error.value.code == ErrorCode.NOT_FOUND
        with pytest.raises(AppException):
            await governance.mapping_target(ctx, f"skill:{2**53}")
    async with context(world, 5) as ctx:
        with pytest.raises(AppException) as error:
            await governance.review_mapping(
                ctx,
                ids[0],
                mapping["id"],
                TalentSkillReviewRequest(status="approved", note="目标已删"),
                '"1"',
                "review-deleted",
            )
        assert error.value.code == ErrorCode.NOT_FOUND


@pytest.mark.asyncio
async def test_proficiency_rejects_archive_years_training_and_preserves_assessment_zero(world):
    from app.models.pgsql_models import AssessmentTask, TrainingPlan
    from app.services.versions import capture

    async with context(world) as ctx:
        owner = await ctx.talent(1)
        owner.ai_summary = "Python 7年经验"
        await capture(ctx.pg, "archive", owner, 2)
        tag = SkillTag(category="技术", canonical_name="Python")
        assessment = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="Synthetic",
            status="completed",
            dimension_scores={"Python": 0, "Other": 7},
        )
        training = TrainingPlan(
            talent_id=1,
            plan_title="PRIVATE_FREE_TEXT",
            status="completed",
            weakness_diagnosis=[{"private": "PRIVATE_DIAGNOSIS"}],
        )
        ctx.pg.add_all([tag, assessment, training])
        await ctx.pg.commit()
        archive = TalentEvidence(
            talent_id=1,
            source_type="archive",
            source_id=1,
            source_version=1,
            label="履历",
            excerpt="7年经验",
        )
        with pytest.raises(AppException):
            await governance.submit_skill(
                ctx,
                1,
                TalentSkillWrite(tag_id=tag.id, original_label="Python", proficiency=7, evidence=archive),
                "year-not-score",
            )
        train_source = TalentEvidence(
            talent_id=1,
            source_type="training",
            source_id=training.id,
            source_version=training.row_version,
            label="培训",
            excerpt="completed",
        )
        await governance.evidence(ctx, owner, train_source)
        with pytest.raises(AppException):
            await governance.proficiency(ctx, tag.id, "Python", 7, train_source)
        with pytest.raises(AppException):
            await governance.evidence(
                ctx, owner, train_source.model_copy(update={"excerpt": "PRIVATE_FREE_TEXT"})
            )
        source = TalentEvidence(
            talent_id=1,
            source_type="assessment",
            source_id=assessment.id,
            source_version=assessment.row_version,
            label="测评",
            excerpt='"Python": 0',
        )
        result = await governance.submit_skill(
            ctx,
            1,
            TalentSkillWrite(tag_id=tag.id, original_label="Python", proficiency=0, evidence=source),
            "real-zero",
        )
        assert result["proficiency"] == 0
        with pytest.raises(AppException):
            await governance.proficiency(ctx, tag.id, "Python", 7, source)


@pytest.mark.asyncio
async def test_mapping_review_commits_one_graph_event_per_approved_skill(world):
    import json
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from sqlalchemy import select

    from app.models.talent_history import AnalyticsEvent, TalentSkill

    async with context(world) as ctx:
        tag = SkillTag(category="技术", canonical_name="Python")
        ctx.pg.add(tag)
        await ctx.pg.flush()
        skill = TalentSkill(
            talent_id=1,
            tag_id=tag.id,
            proficiency=None,
            original_label="Python",
            source_type="archive",
            source_id=1,
            source_version=1,
            source_locator={},
            submitted_by=2,
            review_status="approved",
        )
        ctx.pg.add(skill)
        await ctx.pg.commit()
        tag_id = tag.id
        mapping = await governance.submit_mapping(
            ctx,
            tag_id,
            TagGraphMappingWrite(node_key=f"skill:{tag_id}", reason="安全映射"),
            '"1"',
            "graph-map",
        )
    async with context(world, 5) as ctx:
        ctx.access = SimpleNamespace(
            space="m0", admin=False, refresh=AsyncMock(), authorized_talent_ids=AsyncMock(return_value=[1])
        )
        ctx.recheck_access = AsyncMock()
        # The test isolates access rechecks; ORM transaction/outbox writes remain real SQLite.
        original_save = ctx.save

        async def save():
            await ctx.pg.commit()
            await ctx.mysql.commit()

        ctx.save = save
        body = TalentSkillReviewRequest(status="approved", note="复核")
        await governance.review_mapping(ctx, tag_id, mapping["id"], body, '"1"', "graph-review")
        await governance.review_mapping(ctx, tag_id, mapping["id"], body, '"1"', "graph-review")
        events = (
            await ctx.pg.scalars(
                select(AnalyticsEvent).where(AnalyticsEvent.action == "talent_skill_graph")
            )
        ).all()
        assert len(events) == 1
        assert events[0].object_type == "talent_skill" and events[0].source_version == 1
        assert json.loads(events[0].payload_ref) == {"actor_id": 5, "space": "m0", "auth_epoch": 1}
        ctx.save = original_save
