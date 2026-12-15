"""Persistent publication tests with a counted vector adapter, no live infrastructure."""

import hashlib
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.milvus_init import STANDARD_SPACE, deterministic_text_vector
from app.ai.rag.index import indexed_candidates, rebuild_policy_index, state
from app.core.exceptions import AppException
from app.models.governance import FileObject, PolicyChunk, PolicyVersion
from app.models.mysql_models import KBDocument


class Vectors:
    def __init__(self):
        self.rows = {}
        self.fail = False
        self.after_publish = None

    async def publish(self, collection, version_id, rows):
        self.rows = {r["id"]: r for r in rows}
        if self.fail:
            raise RuntimeError("private transport endpoint must not leak")
        if self.after_publish:
            await self.after_publish()

    async def verify(self, collection, version_id, ids, model):
        if set(ids) != set(self.rows) or any(r["model_version"] != model for r in self.rows.values()):
            raise AppException(50301)

    async def search(self, collection, vector, ids):
        return [i for i in ids if i in self.rows][:10]


async def setup(world, monkeypatch):
    monkeypatch.setattr("app.services.kb_service.authorize_policy", AsyncMock(return_value=["public"]))
    monkeypatch.setattr("app.services.kb_service.policy_versions", AsyncMock())
    db = world.mysql()
    await db.__aenter__()
    doc = KBDocument(
        doc_title="synthetic",
        file_path="policies/index.txt",
        file_ext="txt",
        visibility_level="public",
        uploaded_by=1,
        index_status="ready",
    )
    file = FileObject(
        backend="local", object_key="policies/index.txt", size_bytes=1, checksum="a" * 64, status="ready"
    )
    db.add_all([doc, file])
    await db.flush()
    version = PolicyVersion(
        document_id=doc.id,
        version_no=1,
        file_id=file.id,
        scope={"type": "all"},
        visibility="public",
        status="active",
        valid_from=datetime(2020, 1, 1, tzinfo=UTC),
        operator_id=1,
        reason="synthetic",
        source="test",
        changes={},
        snapshot={},
        content_hash="a" * 64,
    )
    db.add(version)
    await db.flush()
    chunk = PolicyChunk(
        policy_version_id=version.id,
        depth=1,
        ordinal=0,
        title_path="a",
        clause="a",
        locator={"page": 1},
        body="training approval",
        rule_version=1,
        content_hash=hashlib.sha256(b"training approval").hexdigest(),
    )
    db.add(chunk)
    await db.commit()
    gateway = SimpleNamespace(
        mock=True, embed=AsyncMock(side_effect=lambda texts: [deterministic_text_vector(t) for t in texts])
    )
    monkeypatch.setattr("app.services.kb_service.policy_versions", AsyncMock(return_value=[version]))
    ctx = SimpleNamespace(
        mysql=db, access=object(), policy_projection_namespace=STANDARD_SPACE, gateway=lambda *a: gateway
    )
    return ctx, version, chunk, gateway


@pytest.mark.asyncio
async def test_publish_manifest_persists_and_query_never_reembeds_corpus(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()
    try:
        candidates = [{"source": SimpleNamespace(policy_version_id=version.id, chunk_id=chunk.id)}]
        with pytest.raises(AppException):
            await indexed_candidates(ctx, candidates, gateway, ["training"], adapter)
        result = await rebuild_policy_index(ctx, version.id, adapter)
        assert result.status == "ready"
        async with AsyncSession(bind=ctx.mysql.bind) as independent:
            assert (await state(independent, version.id)).watermark == result.watermark
        gateway.embed.reset_mock()
        assert await indexed_candidates(ctx, candidates, gateway, ["training"], adapter) == [[chunk.id]]
        gateway.embed.assert_awaited_once_with(["training"])
        assert adapter.rows[chunk.id]["policy_version_id"] == version.id
        assert "chunk_text" not in adapter.rows[chunk.id]
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_failure_is_durable_sanitized_and_rebuild_recovers(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()
    adapter.fail = True
    try:
        with pytest.raises(RuntimeError):
            await rebuild_policy_index(ctx, version.id, adapter)
        async with AsyncSession(bind=ctx.mysql.bind) as independent:
            row = await state(independent, version.id)
            assert row.status == "failed" and row.failures == 1 and row.error == "projection_failed"
        adapter.fail = False
        assert (await rebuild_policy_index(ctx, version.id, adapter)).status == "ready"
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_parallel_build_is_rejected_and_delete_during_publish_never_ready(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()

    async def during_publish():
        with pytest.raises(AppException):
            await rebuild_policy_index(ctx, version.id, adapter)
        async with AsyncSession(bind=ctx.mysql.bind) as independent:
            doc = await independent.get(KBDocument, version.document_id)
            doc.deleted_at = datetime.now(UTC)
            await independent.commit()

    adapter.after_publish = during_publish
    try:
        with pytest.raises(AppException):
            await rebuild_policy_index(ctx, version.id, adapter)
        async with AsyncSession(bind=ctx.mysql.bind) as independent:
            assert (await state(independent, version.id)).status == "failed"
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_missing_vectors_model_change_and_namespace_fail_closed(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()
    candidates = [{"source": SimpleNamespace(policy_version_id=version.id, chunk_id=chunk.id)}]
    try:
        await rebuild_policy_index(ctx, version.id, adapter)
        adapter.rows.clear()
        with pytest.raises(AppException):
            await indexed_candidates(ctx, candidates, gateway, ["query"], adapter)
        gateway.mock = False
        with pytest.raises(AppException):
            await indexed_candidates(ctx, candidates, gateway, ["query"], adapter)
        gateway.policy_embedding_pin = "different-fixed-model"
        with pytest.raises(AppException):
            await indexed_candidates(ctx, candidates, gateway, ["query"], adapter)
        gateway.mock = True
        ctx.policy_projection_namespace = "client-invented-space"
        with pytest.raises(AppException):
            await indexed_candidates(ctx, candidates, gateway, ["query"], adapter)
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_stale_document_version_prevents_any_vector_write(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()
    try:
        with pytest.raises(AppException):
            await rebuild_policy_index(ctx, version.id, adapter, expected_version=99)
        assert not adapter.rows
        gateway.embed.assert_not_awaited()
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_stopped_build_recovery_requires_server_proof_and_exact_state(world, monkeypatch):
    from app.ai.rag.index import recover_stopped_build

    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    try:
        await rebuild_policy_index(ctx, version.id, Vectors())
        async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
            row = await state(db, version.id, True)
            row.status = "building"
            await db.commit()
            token, fingerprint = row.row_version, row.watermark
        with pytest.raises(AppException):
            await recover_stopped_build(ctx, version.id, token, fingerprint, worker_stopped=False)
        with pytest.raises(AppException):
            await recover_stopped_build(ctx, version.id, token + 1, fingerprint, worker_stopped=True)
        await recover_stopped_build(ctx, version.id, token, fingerprint, worker_stopped=True)
        assert (await rebuild_policy_index(ctx, version.id, Vectors())).status == "ready"
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_authority_revocation_and_expiry_override_stale_projection_metadata(world, monkeypatch):
    from app.services.kb_service import versioned_chunks

    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()
    try:
        await rebuild_policy_index(ctx, version.id, adapter)
        assert adapter.rows[chunk.id]["visibility"] == "public"
        assert len(await versioned_chunks(ctx)) == 1
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            doc = await db.get(KBDocument, version.document_id)
            doc.visibility_level = "executive"
            await db.commit()
        assert await versioned_chunks(ctx) == []
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            doc = await db.get(KBDocument, version.document_id)
            doc.visibility_level = "public"
            current = await db.get(PolicyVersion, version.id)
            current.valid_to = datetime(2021, 1, 1, tzinfo=UTC)
            await db.commit()
        assert adapter.rows[chunk.id]["valid_to"] == 0
        assert await versioned_chunks(ctx) == []
        assert len(await versioned_chunks(ctx, datetime(2020, 6, 1, tzinfo=UTC))) == 1
    finally:
        await ctx.mysql.close()


def test_projection_epoch_treats_mysql_naive_timestamps_as_utc():
    from app.ai.rag.index import epoch

    assert epoch(datetime(2020, 1, 1)) == epoch(datetime(2020, 1, 1, tzinfo=UTC))


@pytest.mark.asyncio
async def test_embedding_model_identity_change_cannot_publish_ready(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()

    async def changed(texts):
        gateway.mock = False
        gateway.policy_embedding_pin = "another-model"
        return [deterministic_text_vector(t) for t in texts]

    gateway.embed.side_effect = changed
    try:
        with pytest.raises(AppException):
            await rebuild_policy_index(ctx, version.id, adapter)
        assert not adapter.rows
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            assert (await state(db, version.id)).status == "failed"
    finally:
        await ctx.mysql.close()


@pytest.mark.asyncio
async def test_visibility_change_during_publish_prevents_ready(world, monkeypatch):
    ctx, version, chunk, gateway = await setup(world, monkeypatch)
    adapter = Vectors()

    async def restrict_document():
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            doc = await db.get(KBDocument, version.document_id)
            doc.visibility_level = "executive"
            await db.commit()

    adapter.after_publish = restrict_document
    try:
        with pytest.raises(AppException):
            await rebuild_policy_index(ctx, version.id, adapter)
        async with AsyncSession(bind=ctx.mysql.bind) as db:
            assert (await state(db, version.id)).status == "failed"
    finally:
        await ctx.mysql.close()
