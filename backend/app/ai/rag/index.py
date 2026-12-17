"""Durable policy vector publication; ORM remains the source authority."""

import asyncio
import json
from datetime import UTC

import anyio
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.milvus_init import STANDARD_SPACE, normalized_embedding, physical_collection
from app.core import standard
from app.core.config import get_settings
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import FileObject, PolicyChunk, PolicyVersion, SyncState
from app.models.mysql_models import KBDocument

TARGET = "policy_vectors"


def target():
    from app.core.model_runtime_config import MODELS, mode

    return TARGET + ":" + MODELS["embedding"] if mode() == "real" else TARGET
SYNTHETIC_MODEL = "synthetic:deterministic_text_vector:1024:v1"


def epoch(value):
    return int((value.replace(tzinfo=UTC) if value.tzinfo is None else value).timestamp())


def unavailable():
    return AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "制度版本索引尚未就绪")


def model_identity(gateway):
    if getattr(gateway, "mock", False):
        return SYNTHETIC_MODEL
    # An owning gateway API must bind this identity to every embedding call.
    pin = getattr(gateway, "policy_embedding_pin", None)
    if not isinstance(pin, str) or not pin or len(pin) > 128:
        raise unavailable()
    return pin


def namespace(ctx):
    if ctx.access is None:
        raise unavailable()
    # Explicit server-owned mapping only; caller-provided space names are not namespaces.
    mapping = getattr(ctx, "policy_projection_namespace", None)
    if mapping != STANDARD_SPACE:
        raise unavailable()
    return mapping


def manifest(version, chunks, space, model):
    from app.services.model_routes.indexes import collection as real_collection

    collection = real_collection(physical_collection("col_policy_chunks", 1, space))
    from app.schemas.policy_index import IndexedPolicyChunk, PolicyIndexManifest

    value = PolicyIndexManifest(
        space=space,
        policy_version_id=version.id,
        rule_version=1,
        model_identity=model,
        source_hash=version.content_hash,
        chunks=[IndexedPolicyChunk(id=c.id, content_hash=c.content_hash) for c in chunks],
    )
    return collection, value.watermark()


class PolicyVectorIndex:
    """No schema initialization or service startup on request paths."""

    async def call(self, method, **kwargs):
        def run():
            from app.services.model_routes.indexes import collection

            if "collection_name" in kwargs:
                kwargs["collection_name"] = collection(kwargs["collection_name"])
            client = standard.vector(get_settings())
            try:
                return getattr(client, method)(**kwargs, timeout=30)
            finally:
                client.close()

        return await asyncio.to_thread(run)

    async def publish(self, collection, version_id, rows):
        # Existing generation must already have been provisioned by the coordinator.
        await self.call("delete", collection_name=collection, filter=f"policy_version_id == {version_id}")
        if rows:
            await self.call("upsert", collection_name=collection, data=rows)
        found = await self.call(
            "query",
            collection_name=collection,
            filter=f"policy_version_id == {version_id}",
            output_fields=["id", "model_version"],
            limit=len(rows) + 1,
            consistency_level="Strong",
        )
        if {(r["id"], r["model_version"]) for r in found} != {(r["id"], r["model_version"]) for r in rows}:
            raise unavailable()

    async def verify(self, collection, version_id, ids, model):
        found = await self.call(
            "query",
            collection_name=collection,
            filter=f"policy_version_id == {version_id}",
            output_fields=["id", "model_version"],
            limit=len(ids) + 1,
            consistency_level="Strong",
        )
        if {(r["id"], r["model_version"]) for r in found} != {(i, model) for i in ids}:
            raise unavailable()

    async def search(self, collection, vector, ids):
        found = await self.call(
            "search",
            collection_name=collection,
            data=[vector],
            filter="id in " + json.dumps(ids),
            limit=10,
            output_fields=["id"],
            consistency_level="Strong",
            search_params={"metric_type": "COSINE", "params": {"ef": 64}},
        )
        return [h["entity"]["id"] for h in found[0]]


async def source(db, version_id, lock=False):
    seed = await db.get(PolicyVersion, version_id, populate_existing=True)
    if seed is None:
        raise unavailable()
    document_id = seed.document_id
    doc = await db.get(KBDocument, document_id, with_for_update=lock, populate_existing=True)
    version = await db.get(PolicyVersion, version_id, with_for_update=lock, populate_existing=True)
    if doc is None or doc.deleted_at or version is None or version.document_id != document_id:
        raise unavailable()
    file = await db.get(FileObject, version.file_id)
    if file is None or file.deleted_at or file.status != "ready" or version.scope != {"type": "all"}:
        raise unavailable()
    chunks = list(
        (
            await db.scalars(
                select(PolicyChunk)
                .where(PolicyChunk.policy_version_id == version_id, PolicyChunk.depth == 1)
                .order_by(PolicyChunk.id)
            )
        ).all()
    )
    if not chunks or any(c.rule_version != 1 for c in chunks):
        raise unavailable()
    return version, chunks


async def state(db, version_id, lock=False):
    return await db.scalar(
        select(SyncState)
        .where(
            SyncState.target == target(),
            SyncState.generation == 1,
            SyncState.object_type == "policy_version",
            SyncState.object_id == version_id,
        )
        .with_for_update()
        if lock
        else select(SyncState).where(
            SyncState.target == target(),
            SyncState.generation == 1,
            SyncState.object_type == "policy_version",
            SyncState.object_id == version_id,
        )
    )


async def rebuild_policy_index(ctx, version_id, adapter=None, expected_version=None):
    from app.services.kb_service import authorize_policy, policy_versions

    await authorize_policy(ctx, "edit")
    gateway = ctx.gateway("skill_policy_rag", "policy_kb")
    model, space = model_identity(gateway), namespace(ctx)
    adapter = adapter or PolicyVectorIndex()
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        version, chunks = await source(db, version_id, True)
        doc = await db.get(KBDocument, version.document_id)
        if expected_version is not None and doc.row_version != expected_version:
            raise AppException(ErrorCode.VERSION_CONFLICT)
        if version_id not in {v.id for v in await policy_versions(ctx, version.document_id, "edit")}:
            raise AppException(ErrorCode.FORBIDDEN)
        collection, watermark = manifest(version, chunks, space, model)
        row = await state(db, version_id, True)
        if row and row.status == "building":
            raise AppException(ErrorCode.VERSION_CONFLICT, "制度索引正在构建")
        if row is None:
            row = SyncState(
                target=target(),
                generation=1,
                object_type="policy_version",
                object_id=version_id,
                source_version=1,
                failures=0,
                watermark=watermark,
                status="building",
            )
            db.add(row)
        row.status, row.watermark, row.error = "building", watermark, None
        await db.commit()
        token = row.row_version
    try:
        embeddings = await gateway.embed([c.body for c in chunks])
        if model_identity(gateway) != model:
            raise unavailable()
        rows = [
            dict(
                id=c.id,
                source_id=c.id,
                source_version=1,
                scope_key=space,
                model_version=model,
                chunk_version=1,
                document_id=version.document_id,
                policy_version_id=version.id,
                visibility=version.visibility,
                valid_from=epoch(version.valid_from),
                valid_to=epoch(version.valid_to) if version.valid_to else 0,
                embedding=normalized_embedding(v),
            )
            for c, v in zip(chunks, embeddings, strict=True)
        ]
        await authorize_policy(ctx, "edit")
        await adapter.publish(collection, version_id, rows)
        levels = await authorize_policy(ctx, "edit")
        async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
            current, current_chunks = await source(db, version_id, True)
            row = await state(db, version_id, True)
            if (
                row is None
                or row.row_version != token
                or row.status != "building"
                or manifest(current, current_chunks, space, model)[1] != watermark
            ):
                raise unavailable()
            doc = await db.get(KBDocument, current.document_id)
            if current.visibility not in levels or doc.visibility_level not in levels:
                raise AppException(ErrorCode.FORBIDDEN)
            row.status = "ready"
            if doc.current_version_id == version_id:
                doc.index_status = "ready"
            await db.commit()
        return await policy_index_status(ctx, version_id)
    except BaseException:
        with anyio.CancelScope(shield=True):
            async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
                doc = await db.get(KBDocument, version.document_id, with_for_update=True)
                row = await state(db, version_id, True)
                if row and row.row_version == token and row.status == "building":
                    row.status, row.error = "failed", "projection_failed"
                    row.failures += 1
                    if doc and doc.current_version_id == version_id:
                        doc.index_status = "failed"
                    await db.commit()
        raise


async def indexed_candidates(ctx, chunks, gateway, queries, adapter=None):
    if not chunks:
        return [[] for _ in queries]
    model, space = model_identity(gateway), namespace(ctx)
    adapter = adapter or PolicyVectorIndex()
    grouped = {}
    for c in chunks:
        grouped.setdefault(c["source"].policy_version_id, []).append(c["source"].chunk_id)
    inventories = []
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        for version_id in grouped:
            version, source_chunks = await source(db, version_id)
            collection, watermark = manifest(version, source_chunks, space, model)
            row = await state(db, version_id)
            if (
                row is None
                or row.status != "ready"
                or row.source_version != 1
                or row.watermark != watermark
            ):
                raise unavailable()
            inventories.append((collection, version_id, [c.id for c in source_chunks]))
    for collection, version_id, source_ids in inventories:
        await adapter.verify(collection, version_id, source_ids, model)
    ids = [c["source"].chunk_id for c in chunks]
    embeddings = await gateway.embed(queries)
    if model_identity(gateway) != model:
        raise unavailable()
    return [await adapter.search(collection, normalized_embedding(v), ids) for v in embeddings]


async def policy_index_status(ctx, version_id):
    from app.schemas.knowledge import PolicyIndexStatus
    from app.services.kb_service import policy_versions

    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        version, _ = await source(db, version_id)
        if version_id not in {v.id for v in await policy_versions(ctx, version.document_id)}:
            raise AppException(ErrorCode.FORBIDDEN)
        row = await state(db, version_id)
        return PolicyIndexStatus(
            policy_version_id=version_id,
            generation=1,
            status=row.status if row else "missing",
            watermark=row.watermark if row else None,
            failures=row.failures if row else 0,
        )


async def recover_stopped_build(
    ctx, version_id, expected_state_version, expected_watermark, *, worker_stopped
):
    """Management-only operation; never expose worker_stopped as client input."""
    from app.services.kb_service import authorize_policy, policy_versions

    if worker_stopped is not True:
        raise AppException(ErrorCode.FORBIDDEN, "必须先由协调者确认构建进程已停止")
    await authorize_policy(ctx, "edit")
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        version, _ = await source(db, version_id, True)
        if version_id not in {v.id for v in await policy_versions(ctx, version.document_id, "edit")}:
            raise AppException(ErrorCode.FORBIDDEN)
        row = await state(db, version_id, True)
        if (
            row is None
            or row.status != "building"
            or row.row_version != expected_state_version
            or row.watermark != expected_watermark
        ):
            raise AppException(ErrorCode.VERSION_CONFLICT)
        row.status, row.error = "failed", "stopped_build_recovered"
        row.failures += 1
        await db.commit()
