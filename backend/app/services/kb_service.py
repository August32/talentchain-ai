from datetime import UTC, datetime

from langchain_core.documents import Document
from langchain_text_splitters import RecursiveCharacterTextSplitter
from sqlalchemy import select

from app.ai.rag.policy import REFUSAL, PolicyRAG, allowed_levels
from app.core.exceptions import AppException, ErrorCode
from app.models.mysql_models import KBDocument
from app.services.chat_service import streaming
from app.services.document_service import extract_text, save_upload


async def upload_document(ctx, file, title, visibility):
    if len(title) > 255 or not title.strip():
        raise AppException(ErrorCode.INVALID_PARAMS)
    if visibility not in allowed_levels(ctx.user.role_code):
        raise AppException(ErrorCode.FORBIDDEN)
    path = await save_upload(file, "policies")
    gateway = ctx.gateway("skill_policy_rag", "policy_kb")
    text = await extract_text(path, gateway)
    row = KBDocument(
        doc_title=title,
        file_path=path,
        file_ext=path.rsplit(".", 1)[-1],
        visibility_level=visibility,
        uploaded_by=ctx.user.user_id,
        index_status="indexing",
    )
    ctx.mysql.add(row)
    await ctx.mysql.flush()
    try:
        splitter = RecursiveCharacterTextSplitter(
            chunk_size=600, chunk_overlap=100, separators=["\n\n", "\n", "。", "；", " ", ""]
        )
        documents = splitter.split_documents([Document(page_content=text, metadata={"doc_title": title})])
        rows = []
        for start in range(0, len(documents), 20):
            batch = documents[start : start + 20]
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
        await ctx.vectors.upsert("col_policy_chunks", rows, auto_id=True)
        row.chunk_count, row.index_status = len(rows), "ready"
        await ctx.save()
        return row
    except Exception:
        await ctx.vectors.delete("col_policy_chunks", f"kb_doc_id == {row.id}")
        row.index_status = "failed"
        await ctx.save()
        raise


async def policy_stream(ctx, request, body):
    skill = await ctx.skill("skill_policy_rag", rate=True)
    gateway = ctx.gateway("skill_policy_rag", "policy_kb", request.state.request_id)
    documents = (
        await ctx.mysql.scalars(
            select(KBDocument.id).where(
                KBDocument.deleted_at.is_(None),
                KBDocument.index_status == "ready",
                KBDocument.visibility_level.in_(allowed_levels(ctx.user.role_code)),
            )
        )
    ).all()

    async def produce(history):
        rag = PolicyRAG(gateway)
        yield "step_status", {"step": "retrieving", "label": "正在检索可访问的制度条款..."}
        chunks = await rag.retrieve(ctx.vectors, body.question, ctx.user.role_code, list(documents))
        yield "step_status", {"step": "reranking", "label": "正在核验条款相关性与出处..."}
        selected, citations = await rag.select(body.question, chunks)
        yield "citations", {"citations": citations}
        if not selected:
            yield "delta", {"content": REFUSAL}
            return
        async for chunk in gateway.stream(
            "policy_rag",
            {
                "question": body.question,
                "chat_history": history,
                "retrieved_chunks_with_id": [{"source_id": i + 1, **c} for i, c in enumerate(selected)],
            },
            mock_text=selected[0]["chunk_text"] + " [来源1]",
            preference=skill.custom_preference_rule,
        ):
            yield "delta", {"content": chunk}

    return await streaming(ctx, request, "policy_rag", body, gateway, produce)


async def delete_document(ctx, id):
    row = await ctx.mysql.get(KBDocument, id)
    if not row or row.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    if row.visibility_level not in allowed_levels(ctx.user.role_code):
        raise AppException(ErrorCode.FORBIDDEN)
    row.deleted_at = datetime.now(UTC).replace(tzinfo=None)
    await ctx.vectors.delete("col_policy_chunks", f"kb_doc_id == {id}")
    await ctx.save()
