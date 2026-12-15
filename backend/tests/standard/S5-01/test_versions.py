from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from app.models.governance import FileObject, PolicyChunk, PolicyVersion
from app.models.mysql_models import KBDocument
from app.schemas.knowledge import PolicyRetire
from app.services.kb_service import retire_policy_version, versioned_chunks


def dt(year):
    return datetime(year, 1, 1, tzinfo=UTC)


@pytest.mark.asyncio
async def test_authoritative_version_date_visibility_delete_and_retire(world):
    async with world.mysql() as db:
        file = FileObject(
            backend="local",
            object_key="policies/synthetic.txt",
            size_bytes=1,
            checksum="a" * 64,
            status="ready",
        )
        doc = KBDocument(
            doc_title="合成培训制度",
            file_path="policies/synthetic.txt",
            file_ext="txt",
            visibility_level="public",
            uploaded_by=1,
            index_status="ready",
        )
        db.add_all([file, doc])
        await db.flush()
        versions = []
        for i, year in enumerate((2020, 2024), 1):
            version = PolicyVersion(
                document_id=doc.id,
                version_no=i,
                file_id=file.id,
                scope={"type": "all"},
                visibility="public",
                status="active",
                valid_from=dt(year),
                operator_id=1,
                reason="synthetic",
                source="test",
                changes={},
                snapshot={},
                content_hash="b" * 64,
                replaces_id=versions[0].id if versions else None,
            )
            db.add(version)
            await db.flush()
            db.add(
                PolicyChunk(
                    policy_version_id=version.id,
                    depth=1,
                    ordinal=0,
                    title_path="培训",
                    clause="第一条",
                    locator={"page": i},
                    body=f"培训材料第{i}版",
                    content_hash=str(i) * 64,
                    rule_version=1,
                )
            )
            versions.append(version)
        await db.commit()
        ctx = SimpleNamespace(
            mysql=db,
            access=None,
            user=SimpleNamespace(role_code="hr", user_id=1, username="synthetic"),
            request_id="synthetic-retirement",
            save=db.commit,
            audit=Mock(),
        )
        historical = await versioned_chunks(ctx, dt(2022))
        current = await versioned_chunks(ctx)
        assert [c["source"].version_no for c in historical] == [1]
        assert [c["source"].version_no for c in current] == [2]
        assert historical[0]["source"].locator == {"page": 1}
        await retire_policy_version(
            ctx, versions[1].id, PolicyRetire(expected_version=doc.row_version, reason="废止测试")
        )
        from sqlalchemy import select

        from app.models.mysql_models import AuditLog

        audit = await db.scalar(select(AuditLog).where(AuditLog.action == "policy_retired"))
        assert audit.detail_json == {"reason": "废止测试"}
        from app.api.v1.audit import audit_view

        assert audit_view(SimpleNamespace(access=object()), audit)["detail_json"] == {"redacted": True}
        assert versions[1].status == "retired"
        # Retiring replacement must never resurrect its predecessor.
        assert await versioned_chunks(ctx) == []
        assert len(await versioned_chunks(ctx, dt(2025))) == 1
        doc.visibility_level = "executive"
        await db.commit()
        assert await versioned_chunks(ctx, dt(2022)) == []
        doc.visibility_level = "public"
        doc.deleted_at = dt(2026)
        await db.commit()
        assert await versioned_chunks(ctx, dt(2022)) == []


@pytest.mark.asyncio
async def test_legacy_answer_without_provenance_is_blocked():
    from app.core.exceptions import AppException
    from app.services.kb_service import validate_policy_message

    with pytest.raises(AppException):
        await validate_policy_message(
            SimpleNamespace(),
            SimpleNamespace(sender_role="assistant", content="历史正文", citations=[{"doc_title": "old"}]),
        )


@pytest.mark.asyncio
async def test_source_change_during_retrieval_invalidates_answer(monkeypatch):
    from app.schemas.knowledge import PolicyQuestion, PolicyResult, PolicySource
    from app.services.kb_service import single_policy_result

    source = PolicySource(
        evidence_id="x",
        kb_doc_id=1,
        policy_version_id=1,
        chunk_id=1,
        doc_title="synthetic",
        version_no=1,
        clause="a",
        locator={"page": 1},
        snippet="正文",
        retrieval_round=1,
        score=0.9,
    )
    monkeypatch.setattr("app.services.kb_service.begin_policy_operation", AsyncMock())
    monkeypatch.setattr(
        "app.services.kb_service.versioned_chunks",
        AsyncMock(side_effect=[[{"source": source, "chunk_text": "正文"}], []]),
    )
    monkeypatch.setattr("app.ai.rag.index.indexed_candidates", AsyncMock(return_value=[[1]]))
    monkeypatch.setattr(
        "app.ai.rag.single.SingleRound.answer",
        AsyncMock(return_value=PolicyResult(outcome="answered", answer="正文 [来源1]", sources=[source])),
    )
    from app.core.exceptions import AppException

    with pytest.raises(AppException):
        await single_policy_result(
            SimpleNamespace(gateway=lambda *a: None), PolicyQuestion(question="培训")
        )


@pytest.mark.asyncio
async def test_register_located_version_from_authorized_file(world):
    from app.schemas.knowledge import PolicyVersionCreate
    from app.services.kb_service import create_policy_version
    from app.services.policy_files import register_policy_file
    from app.services.storage_service import get_storage_provider

    key = get_storage_provider().save_bytes("policies", "synthetic.txt", "第一条 培训申请需审批。".encode())
    async with world.mysql() as db:
        doc = KBDocument(
            doc_title="合成",
            file_path=key,
            file_ext="txt",
            visibility_level="public",
            uploaded_by=1,
            index_status="ready",
        )
        db.add(doc)
        await db.commit()
        ctx = SimpleNamespace(
            mysql=db,
            access=None,
            user=SimpleNamespace(role_code="hr", user_id=1),
            save=db.commit,
            gateway=lambda *a: None,
        )
        file = await register_policy_file(ctx, key)
        await db.commit()
        version = await create_policy_version(
            ctx,
            doc.id,
            PolicyVersionCreate(
                file_id=file.id, expected_version=doc.row_version, valid_from=dt(2020), visibility="public"
            ),
        )
        assert version.version_no == 1
        chunks = await versioned_chunks(ctx)
        assert chunks[0]["source"].snippet == "第一条 培训申请需审批。"
        assert chunks[0]["source"].locator["start"] == 0
        assert doc.row_version == 2


@pytest.mark.asyncio
@pytest.mark.parametrize("status", ["failed", "interrupted"])
async def test_partial_policy_history_rejects_revoked_source_after_availability_shortcut(
    monkeypatch, status
):
    from app.core.exceptions import AppException, ErrorCode
    from app.services.kb_service import read_sources, validate_policy_message

    message = SimpleNamespace(
        id=1,
        session_id=2,
        sender_role="assistant",
        generation_status=status,
        content="sensitive partial answer",
        citations=[{"policy_source": {"evidence_id": "revoked-source"}}],
    )
    ctx = SimpleNamespace(pg=SimpleNamespace(get=AsyncMock(return_value=message)))
    monkeypatch.setattr(
        "app.services.chat_service.owned_session", AsyncMock(return_value=SimpleNamespace())
    )
    # A revoked source would no longer be in the authoritative set. The source
    # endpoint does not reach that lookup for unfinished messages.
    live_sources = AsyncMock(return_value=[])
    monkeypatch.setattr("app.services.kb_service.versioned_chunks", live_sources)
    assert (await read_sources(ctx, message.id)).outcome == "service_unavailable"
    live_sources.assert_not_awaited()
    with pytest.raises(AppException) as error:
        await validate_policy_message(ctx, message)
    assert error.value.code == ErrorCode.FORBIDDEN
