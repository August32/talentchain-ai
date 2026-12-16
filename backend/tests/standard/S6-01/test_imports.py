from contextlib import asynccontextmanager

import pytest
from sqlalchemy import func, select

from app.core.security import create_access_token, decode_access_token
from app.models.governance import ControlEvent, Task
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import ExecutionReceipt
from app.services.context import Context
from app.services.talents import imports


def source_file():
    from app.services.storage_service import get_storage_provider

    return get_storage_provider().save_bytes("resumes", "one.txt", b"synthetic resume")


@asynccontextmanager
async def context(world, actor=2):
    token, _ = create_access_token(
        user_id=actor,
        username="hr2",
        display_name="hr",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )
    async with world.mysql() as mysql, world.pg() as pg:
        yield Context(mysql, pg, decode_access_token(token))


@pytest.mark.asyncio
async def test_durable_progress_without_redis_and_owner_boundary(world):
    async with context(world) as ctx:
        await imports.create_import(ctx, "tsk_persist", [("one.txt", source_file())], {"dept_id": 1}, None)
    world.redis.data.clear()
    async with context(world) as ctx:
        result = await imports.import_progress(ctx, "tsk_persist")
        assert result["total"] == 1 and result["items"] == []
        assert await ctx.mysql.scalar(select(func.count()).select_from(ControlEvent)) == 1
    async with context(world, 5) as ctx:
        from app.core.exceptions import AppException

        with pytest.raises(AppException):
            await imports.import_progress(ctx, "tsk_persist")


@pytest.mark.asyncio
async def test_receipt_recovers_crash_after_pg_commit_once(world, monkeypatch):
    from app.services import talent_service

    calls = []

    async def text(*args):
        return "synthetic resume"

    async def parse(*args):
        calls.append("parse")
        return {
            "extracted": {
                "basic_info": {"full_name": "Synthetic Unique"},
                "profile_tags": {},
                "work_experiences": [],
                "project_experiences": [],
                "ai_summary": "evidence",
            },
            "duplicate_id": None,
            "embedding": [0.1],
        }

    async def index(*args):
        calls.append("index")

    monkeypatch.setattr(talent_service, "extract_text", text)
    monkeypatch.setattr(talent_service, "parse_archive", parse)
    monkeypatch.setattr(talent_service, "index_talent", index)
    async with context(world) as ctx:
        await imports.create_import(ctx, "tsk_crash", [("one.txt", source_file())], {"dept_id": 1}, None)
    original = imports.get_import
    count = 0

    async def crash(*args, **kwargs):
        nonlocal count
        count += 1
        ctx = args[0]
        receipt = await ctx.pg.scalar(select(ExecutionReceipt))
        if receipt is not None and count < 20:
            raise RuntimeError("crash after PG receipt before MySQL checkpoint")
        return await original(*args, **kwargs)

    monkeypatch.setattr(imports, "get_import", crash)
    async with context(world) as ctx:
        with pytest.raises(RuntimeError):
            await imports.run_import(ctx, "tsk_crash")
    monkeypatch.setattr(imports, "get_import", original)
    async with context(world) as ctx:
        await imports.run_import(ctx, "tsk_crash")
        await imports.run_import(ctx, "tsk_crash")
        result = await imports.import_progress(ctx, "tsk_crash")
        assert result["status"] == "completed" and result["done"] == 1
        assert await ctx.pg.scalar(select(func.count()).select_from(TalentArchive)) == 4
        assert await ctx.pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
        assert (await ctx.mysql.scalar(select(Task))).status == "succeeded"
    assert calls == ["parse"]


@pytest.mark.asyncio
async def test_vocabulary_alias_resolution_preserves_original_and_missing_score(world):
    from app.models.talent_history import SkillTag, TagAlias
    from app.services.talents.tags import resolve_labels

    async with context(world) as ctx:
        tag = SkillTag(category="技术", canonical_name="Python")
        ctx.pg.add(tag)
        await ctx.pg.flush()
        ctx.pg.add(TagAlias(tag_id=tag.id, category="技术", alias="派森"))
        await ctx.pg.commit()
        results = await resolve_labels(ctx, "技术", ["派森", "Python", "未知技能"])
        assert results[0]["tag_id"] == results[1]["tag_id"] == tag.id
        assert results[0]["original_label"] == "派森"
        assert results[2]["tag_id"] is None
        assert all(r["proficiency"] is None and r["review_status"] == "pending" for r in results)


@pytest.mark.asyncio
async def test_duplicate_approval_commit_before_pg_receipt_recovers_same_approval(world, monkeypatch):
    from app.models.mysql_models import HITLApproval
    from app.services import talent_service, workflow_service

    async def text(*args):
        return "synthetic duplicate"

    async def parse(*args):
        return {
            "extracted": {
                "basic_info": {"full_name": "人才1"},
                "profile_tags": {},
                "work_experiences": [],
                "project_experiences": [],
                "ai_summary": "evidence",
            },
            "duplicate_id": 1,
            "embedding": [0.1],
        }

    async def ensure(ctx, kind, talent_id, payload, title, reason, *, idempotency_key):
        key = idempotency_key
        old = await ctx.mysql.scalar(select(HITLApproval).where(HITLApproval.thread_id == key))
        if old:
            return old
        row = HITLApproval(
            initiator_id=ctx.user.user_id,
            approval_type="archive_merge",
            thread_id=key,
            target_talent_id=talent_id,
            title=title,
            ai_reason=reason,
            draft_payload=payload,
        )
        ctx.mysql.add(row)
        await ctx.mysql.flush()
        return row

    monkeypatch.setattr(talent_service, "extract_text", text)
    monkeypatch.setattr(talent_service, "parse_archive", parse)
    monkeypatch.setattr(workflow_service, "create_approval", ensure)
    async with context(world) as ctx:
        await imports.create_import(
            ctx, "tsk_duplicate", [("one.txt", source_file())], {"dept_id": 1}, None
        )
    async with context(world) as ctx:

        async def crash():
            raise RuntimeError("after approval commit before PG receipt")

        monkeypatch.setattr(ctx.pg, "commit", crash)
        with pytest.raises(RuntimeError):
            await imports.run_import(ctx, "tsk_duplicate")
    async with context(world) as ctx:
        await imports.run_import(ctx, "tsk_duplicate")
        assert await ctx.mysql.scalar(select(func.count()).select_from(HITLApproval)) == 1
        assert await ctx.pg.scalar(select(func.count()).select_from(TalentArchive)) == 3
        result = await imports.import_progress(ctx, "tsk_duplicate")
        assert result["hitl_count"] == 1


@pytest.mark.asyncio
async def test_original_replacement_refuses_old_receipt(world, monkeypatch):
    from app.core.exceptions import AppException, ErrorCode
    from app.services.storage_service import get_storage_provider

    path = source_file()
    async with context(world) as ctx:
        task = await imports.create_import(ctx, "tsk_tamper", [("one.txt", path)], {"dept_id": 1}, None)
        original_reader = get_storage_provider().read_bytes
        from app.services.talents import imports as service

        provider = get_storage_provider()
        monkeypatch.setattr(provider, "read_bytes", lambda _: b"replacement")
        monkeypatch.setattr("app.services.storage_service.get_storage_provider", lambda: provider)
        with pytest.raises(AppException) as error:
            await service._file(ctx, task, 0)
        assert error.value.code == ErrorCode.VERSION_CONFLICT
        monkeypatch.setattr(provider, "read_bytes", original_reader)


@pytest.mark.asyncio
async def test_same_task_concurrent_consumers_leave_one_business_result(world, monkeypatch):
    import asyncio

    from app.services import talent_service

    async def text(*args):
        return "synthetic resume"

    async def parse(*args):
        return {
            "extracted": {
                "basic_info": {"full_name": "Concurrent Synthetic"},
                "profile_tags": {},
                "work_experiences": [],
                "project_experiences": [],
                "ai_summary": "facts",
            },
            "duplicate_id": None,
            "embedding": [0.1],
        }

    monkeypatch.setattr(talent_service, "extract_text", text)
    monkeypatch.setattr(talent_service, "parse_archive", parse)
    async with context(world) as ctx:
        await imports.create_import(ctx, "tsk_parallel", [("one.txt", source_file())], {"dept_id": 1}, None)

    async def consume():
        async with context(world) as ctx:
            await imports.run_import(ctx, "tsk_parallel")

    await asyncio.gather(consume(), consume(), return_exceptions=True)
    await consume()
    async with context(world) as ctx:
        assert await ctx.pg.scalar(select(func.count()).select_from(TalentArchive)) == 4
        assert await ctx.pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
        assert (await imports.import_progress(ctx, "tsk_parallel"))["done"] == 1
        row = await ctx.talent(4)
        from app.models.records import utc_now

        row.deleted_at = utc_now()
        await ctx.pg.commit()
    async with context(world) as ctx:
        from app.core.exceptions import AppException, ErrorCode

        with pytest.raises(AppException) as error:
            await imports.run_import(ctx, "tsk_parallel")
        assert error.value.code == ErrorCode.NOT_FOUND
        with pytest.raises(AppException):
            await imports.import_progress(ctx, "tsk_parallel")

@pytest.mark.asyncio
async def test_import_list_is_durable_and_scoped_to_current_actor(world):
    async with context(world) as ctx:
        await imports.create_import(ctx, "tsk_list", [("one.txt", source_file())], {"dept_id": 1}, None)
    world.redis.data.clear()
    response = await world.request("GET", "/talents/tasks")
    assert response.status_code == 200
    assert [item["task_id"] for item in response.json()["data"]["items"]] == ["tsk_list"]
    assert (await world.request("GET", "/talents/tasks", role="dept_hr")).json()["data"]["items"] == []
