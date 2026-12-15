from datetime import UTC, datetime

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.ai.rag.policy import REFUSAL, PolicyRAG, allowed_levels, policy_sources
from app.core.exceptions import AppException, ErrorCode
from app.models.governance import RoleRule
from app.models.mysql_models import KBDocument
from app.services.access.engine import AccessService, ObjectRef
from app.services.chat_service import streaming
from app.services.document_service import extract_text, save_upload


async def authorize_policy(ctx, action):
    """Current global policy action plus the existing visibility ceiling.

    KB documents have no authoritative department/project membership mapping.
    Any matching action's non-global rule/binding is unsupported and fails
    closed, including a scoped deny beside a global allow. Legacy behavior is
    retained only when the request is explicitly in legacy mode.

    Use a short independent MySQL transaction so model/file/vector waits do not
    retain authorization locks or implicitly commit an in-flight upload row.
    """
    if ctx.access is None:
        if action == "edit" and ctx.user.role_code not in ("hr", "admin"):
            raise AppException(ErrorCode.FORBIDDEN)
        return allowed_levels(ctx.user.role_code)
    await ctx.recheck_access()
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        service = AccessService(db, None, ctx.user, ctx.access.space)
        await service.refresh()
        rules = (
            await db.scalars(
                select(RoleRule).where(
                    RoleRule.role_id.in_(service.roles),
                    RoleRule.resource == "policy_kb",
                    RoleRule.action == action,
                    RoleRule.deleted_at.is_(None),
                )
            )
        ).all()
        if any(
            rule.scope_type != "all" or service.bindings[rule.role_id].scope_type != "all" for rule in rules
        ):
            raise AppException(ErrorCode.FORBIDDEN, "知识库当前仅支持全局授权范围")
        await service.authorize("policy_kb", action, ObjectRef())
        return allowed_levels(service.user.role_code)


async def begin_policy_operation(ctx, action):
    levels = await authorize_policy(ctx, action)
    if ctx.access is not None:
        # get_context's initial AccessService refresh also acquires read locks.
        # Release those without committing or discarding another caller's work.
        if ctx.mysql.new or ctx.mysql.dirty or ctx.mysql.deleted:
            raise AppException(ErrorCode.VERSION_CONFLICT, "调用知识库前须完成已有业务写事务")
        await ctx.mysql.rollback()
    return levels


async def upload_document(ctx, file, title, visibility):
    levels = await begin_policy_operation(ctx, "edit")
    if len(title) > 255 or not title.strip():
        raise AppException(ErrorCode.INVALID_PARAMS)
    if visibility not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    path = await save_upload(file, "policies")
    gateway = ctx.gateway("skill_policy_rag", "policy_kb")
    await authorize_policy(ctx, "edit")
    text = await extract_text(path, gateway)
    row = KBDocument(
        doc_title=title,
        file_path=path,
        file_ext=path.rsplit(".", 1)[-1],
        visibility_level=visibility,
        uploaded_by=ctx.user.user_id,
        index_status="indexing",
    )
    if ctx.access is None:
        ctx.mysql.add(row)
        await ctx.mysql.flush()
    published = False
    try:
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=600, chunk_overlap=100, separators=["\n\n", "\n", "。", "；", " ", ""]
        )
        documents = splitter.split_documents([Document(page_content=text, metadata={"doc_title": title})])
        rows = []
        for start in range(0, len(documents), 20):
            batch = documents[start : start + 20]
            await authorize_policy(ctx, "edit")
            embeddings = await gateway.embed([d.page_content for d in batch])
            rows.extend(
                {
                    "kb_doc_id": row.id,
                    "visibility_level": visibility,
                    "doc_title": title,
                    "section_title": f"第{start + i + 1}段",
                    "chunk_text": doc.page_content,
                    "embedding": embedding,
                }
                for i, (doc, embedding) in enumerate(zip(batch, embeddings, strict=True))
            )
        await authorize_policy(ctx, "edit")
        if ctx.access is not None:
            # No source write transaction is held while awaiting embeddings.
            ctx.mysql.add(row)
            await ctx.mysql.flush()
            for chunk in rows:
                chunk["kb_doc_id"] = row.id
        published = True
        await ctx.vectors.upsert("col_policy_chunks", rows, auto_id=True)
        row.chunk_count, row.index_status = len(rows), "ready"
        await authorize_policy(ctx, "edit")
        if ctx.access is not None:
            from app.services.versions import capture

            await capture(ctx.mysql, "policy", row, ctx.user.user_id, "制度上传")
        await ctx.save()
        return row
    except Exception:
        # Cleanup may remove this upload's own partial vector publication; it
        # never deletes someone else's source after an authorization rejection.
        if published:
            await ctx.vectors.delete("col_policy_chunks", f"kb_doc_id == {row.id}")
        if ctx.access is None:
            row.index_status = "failed"
            await ctx.save()
        raise


async def policy_stream(ctx, request, body):
    levels = await begin_policy_operation(ctx, "read")
    skill = await ctx.skill("skill_policy_rag", rate=True)
    gateway = ctx.gateway("skill_policy_rag", "policy_kb", request.state.request_id)
    documents = (
        await ctx.mysql.scalars(
            select(KBDocument.id).where(
                KBDocument.deleted_at.is_(None),
                KBDocument.index_status == "ready",
                KBDocument.visibility_level.in_(levels),
            )
        )
    ).all()

    async def produce(history):
        await authorize_policy(ctx, "read")
        rag = PolicyRAG(gateway)
        yield "step_status", {"step": "retrieving", "label": "正在检索可访问的制度条款..."}
        await authorize_policy(ctx, "read")
        chunks = await rag.retrieve(ctx.vectors, body.question, ctx.user.role_code, list(documents))
        await authorize_policy(ctx, "read")
        yield "step_status", {"step": "reranking", "label": "正在核验条款相关性与出处..."}
        await authorize_policy(ctx, "read")
        selected, citations = await rag.select(body.question, chunks)
        await authorize_policy(ctx, "read")
        yield "citations", {"citations": citations}
        if not selected:
            yield "delta", {"content": REFUSAL}
            return
        await authorize_policy(ctx, "read")
        async for chunk in gateway.stream(
            "policy_rag",
            {
                "question": body.question,
                "chat_history": history,
                "retrieved_chunks_with_id": policy_sources(selected),
            },
            mock_text=selected[0]["chunk_text"] + " [来源1]",
            preference=skill.custom_preference_rule,
        ):
            await authorize_policy(ctx, "read")
            yield "delta", {"content": chunk}

    return await streaming(ctx, request, "policy_rag", body, gateway, produce)


async def delete_document(ctx, id):
    levels = await begin_policy_operation(ctx, "edit")
    row = await ctx.mysql.get(KBDocument, id)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    if row.visibility_level not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    await authorize_policy(ctx, "edit")
    row.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    await ctx.vectors.delete("col_policy_chunks", f"kb_doc_id == {id}")
    await ctx.save()


async def restore_policy_index(ctx, row, snapshot):
    """Prepare embeddings outside locks, then pin the current source before publication."""
    levels = await authorize_policy(ctx, "edit")
    if snapshot["visibility_level"] not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    object_id = row.id
    await ctx.mysql.commit()
    expected = row.row_version
    gateway = ctx.gateway("skill_policy_rag", "policy_kb")
    await authorize_policy(ctx, "edit")
    text = await extract_text(snapshot["file_path"], gateway)
    documents = RecursiveCharacterTextSplitter(chunk_size=600, chunk_overlap=100).split_documents(
        [Document(page_content=text)]
    )
    chunks = []
    for start in range(0, len(documents), 20):
        await authorize_policy(ctx, "edit")
        batch = documents[start : start + 20]
        embeddings = await gateway.embed([d.page_content for d in batch])
        chunks.extend(
            {
                "kb_doc_id": object_id,
                "visibility_level": snapshot["visibility_level"],
                "doc_title": snapshot["doc_title"],
                "section_title": f"第{start + i + 1}段",
                "chunk_text": doc.page_content,
                "embedding": embedding,
            }
            for i, (doc, embedding) in enumerate(zip(batch, embeddings, strict=True))
        )
    await authorize_policy(ctx, "edit")
    live = await ctx.mysql.get(KBDocument, object_id, with_for_update=True, populate_existing=True)
    if not live or live.deleted_at or live.row_version != expected:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    try:
        await ctx.vectors.delete("col_policy_chunks", f"kb_doc_id == {object_id}")
        await ctx.vectors.upsert("col_policy_chunks", chunks, auto_id=True)
    except Exception:
        live.index_status = "failed"
        await ctx.mysql.commit()
        raise
    for field, value in snapshot.items():
        setattr(live, field, value)
    live.chunk_count, live.index_status = len(chunks), "ready"
