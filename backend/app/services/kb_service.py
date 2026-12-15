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
    located_units = None
    if ctx.access is not None:
        from app.ai.rag.located import parse_policy

        located_units, _ = await parse_policy(path, gateway)
        text = "\n".join(text for text, _ in located_units)
    else:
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

            version = await capture(ctx.mysql, "policy", row, ctx.user.user_id, "制度上传")
            await write_policy_chunks(ctx.mysql, version.id, located_units)
            row.index_status = "indexing"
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
    from app.models.governance import PolicyVersion

    revision = await ctx.mysql.scalar(
        select(PolicyVersion.id)
        .join(KBDocument, KBDocument.current_version_id == PolicyVersion.id)
        .where(
            KBDocument.deleted_at.is_(None),
            KBDocument.visibility_level.in_(levels),
            PolicyVersion.version_no > 1,
        )
        .limit(1)
    )
    if revision is not None:
        from app.schemas.knowledge import PolicyQuestion

        return await versioned_policy_stream(
            ctx, request, PolicyQuestion(question=body.question, session_id=body.session_id)
        )
    skill = await ctx.skill("skill_policy_rag", rate=True)
    gateway = ctx.gateway("skill_policy_rag", "policy_kb", request.state.request_id)
    documents = await legacy_policy_ids(ctx, levels)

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
        await validate_legacy_selection(ctx, selected)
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
            await validate_legacy_selection(ctx, selected)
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


# M5 authoritative source access; no vector metadata is trusted as evidence.
def _utc(value):
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


async def policy_versions(ctx, document_id, action="read"):
    from app.models.governance import PolicyVersion

    levels = await authorize_policy(ctx, action)
    doc = await ctx.mysql.get(KBDocument, document_id, populate_existing=True)
    if not doc or doc.deleted_at:
        raise AppException(ErrorCode.NOT_FOUND)
    if doc.visibility_level not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    return list(
        (
            await ctx.mysql.scalars(
                select(PolicyVersion)
                .where(PolicyVersion.document_id == document_id, PolicyVersion.visibility.in_(levels))
                .order_by(PolicyVersion.version_no)
            )
        ).all()
    )


async def versioned_chunks(ctx, as_of=None):
    # Independent short read transactions avoid MySQL repeatable-read snapshots
    # hiding a source deletion/revocation during the model wait.
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        return await _versioned_chunks_db(ctx, as_of, db)


async def _versioned_chunks_db(ctx, as_of, db):
    from app.models.governance import FileObject, PolicyChunk, PolicyVersion
    from app.schemas.knowledge import PolicySource

    levels = await authorize_policy(ctx, "read")
    at = _utc(as_of or datetime.now(UTC))
    rows = (
        await db.execute(
            select(PolicyChunk, PolicyVersion, KBDocument)
            .join(PolicyVersion, PolicyChunk.policy_version_id == PolicyVersion.id)
            .join(KBDocument, PolicyVersion.document_id == KBDocument.id)
            .join(FileObject, PolicyVersion.file_id == FileObject.id)
            .where(
                KBDocument.deleted_at.is_(None),
                KBDocument.visibility_level.in_(levels),
                PolicyVersion.visibility.in_(levels),
                PolicyChunk.depth == 1,
                FileObject.deleted_at.is_(None),
                FileObject.status == "ready",
            )
        )
    ).all()
    # Replacement metadata is evaluated even when the replacement itself is hidden.
    # Otherwise restricting a new version could revive an obsolete public predecessor.
    replacements = (
        (
            await db.scalars(
                select(PolicyVersion).where(PolicyVersion.document_id.in_({doc.id for _, _, doc in rows}))
            )
        ).all()
        if rows
        else []
    )
    superseded = {
        v.replaces_id
        for v in replacements
        if v.replaces_id and v.status in ("active", "retired") and _utc(v.valid_from) <= at
    }
    parent_ids = {chunk.parent_id for chunk, _, _ in rows if chunk.parent_id}
    parents = (
        {
            p.id: p
            for p in (await db.scalars(select(PolicyChunk).where(PolicyChunk.id.in_(parent_ids)))).all()
        }
        if parent_ids
        else {}
    )
    result = []
    for chunk, version, doc in rows:
        if version.id in superseded:
            continue
        if version.scope != {"type": "all"} or version.status not in ("active", "retired"):
            continue
        if _utc(version.valid_from) > at or (version.valid_to and at >= _utc(version.valid_to)):
            continue
        if version.repealed_at and (as_of is None or at >= _utc(version.repealed_at)):
            continue
        source = PolicySource(
            evidence_id=f"policy:{version.id}:{chunk.id}:{chunk.content_hash}",
            kb_doc_id=doc.id,
            policy_version_id=version.id,
            chunk_id=chunk.id,
            doc_title=version.snapshot.get("doc_title", doc.doc_title),
            version_no=version.version_no,
            clause=chunk.clause,
            locator=chunk.locator,
            snippet=chunk.body,
            retrieval_round=1,
            score=0.35,
        )
        item = {"chunk_text": chunk.body, "source": source}
        parent = parents.get(chunk.parent_id)
        if parent and parent.policy_version_id == version.id:
            item["parent"] = {
                "chunk_text": parent.body,
                "source": source.model_copy(
                    update={
                        "evidence_id": f"policy:{version.id}:{parent.id}:{parent.content_hash}",
                        "chunk_id": parent.id,
                        "snippet": parent.body,
                        "locator": parent.locator,
                    }
                ),
            }
        result.append(item)
    return result


async def single_policy_result(ctx, body, history=()):
    from app.ai.rag.bounded import run_policy
    from app.ai.rag.index import indexed_candidates
    from app.ai.rag.single import rewrite
    from app.schemas.knowledge import PolicyResult

    await begin_policy_operation(ctx, "read")
    chunks = await versioned_chunks(ctx, body.as_of)
    gateway = ctx.gateway("skill_policy_rag", "policy_kb")

    async def guard():
        live = {
            item["source"].evidence_id: item["source"].snippet
            for c in await versioned_chunks(ctx, body.as_of)
            for item in ([c, c["parent"]] if c.get("parent") else [c])
        }
        original = [item for c in chunks for item in ([c, c["parent"]] if c.get("parent") else [c])]
        if any(live.get(c["source"].evidence_id) != c["source"].snippet for c in original):
            raise AppException(ErrorCode.FORBIDDEN, "制度来源已变化，请重新查询")

    async def retrieve(query, authorized_history, authorized_chunks):
        queries = list(dict.fromkeys([query, rewrite(query, authorized_history)]))
        return await indexed_candidates(ctx, authorized_chunks, gateway, queries)

    try:
        verified = await run_policy(
            body.question,
            history,
            chunks,
            gateway,
            retrieve,
            bounded=body.retrieval_mode == "bounded",
            before_call=guard,
        )
    except AppException as exc:
        if exc.code == ErrorCode.FORBIDDEN:
            raise
        return PolicyResult(
            outcome="service_unavailable",
            answer="制度索引暂时不可用，请重建后重试。",
            sources=[],
            retrieval_trace=[dict(round=1, stage="retrieval", reason="service_unavailable")],
        )
    except Exception:
        return PolicyResult(
            outcome="service_unavailable",
            answer="制度索引暂时不可用，请重建后重试。",
            sources=[],
            retrieval_trace=[dict(round=1, stage="retrieval", reason="service_unavailable")],
        )
    result = PolicyResult(
        **{
            **verified.result.model_dump(),
            "sentence_support": verified.support,
            "retrieval_trace": verified.trace,
            "elimination_reasons": list(
                dict.fromkeys(
                    t["reason"]
                    for t in verified.trace
                    if t["reason"]
                    not in ("selected", "rewrite_applied", "supplement_requested", "supplement_not_needed")
                )
            ),
        }
    )
    live = {
        item["source"].evidence_id: item["source"]
        for c in await versioned_chunks(ctx, body.as_of)
        for item in ([c, c["parent"]] if c.get("parent") else [c])
    }
    if any(s.evidence_id not in live or live[s.evidence_id].snippet != s.snippet for s in result.sources):
        raise AppException(ErrorCode.FORBIDDEN, "制度来源已变化，请重新查询")
    return result


async def create_policy_version(ctx, document_id, body, file_authority=None):
    from app.ai.rag.located import digest, parse_policy, split_policy
    from app.models.governance import PolicyChunk, PolicyVersion

    await begin_policy_operation(ctx, "edit")
    await policy_versions(ctx, document_id, "edit")
    if file_authority is None:
        from app.services.policy_files import resolve_policy_file

        file_authority = resolve_policy_file
    levels = await authorize_policy(ctx, "edit")
    if body.scope != {"type": "all"} or body.visibility not in levels:
        raise AppException(ErrorCode.FORBIDDEN)
    from app.models.governance import FileObject

    path = await file_authority(ctx, body.file_id)
    file = await ctx.mysql.get(FileObject, body.file_id, populate_existing=True)
    units, checksum = await parse_policy(path, ctx.gateway("skill_policy_rag", "policy_kb"))
    if file.checksum != checksum:
        raise AppException(ErrorCode.VERSION_CONFLICT, "制度原件校验失败")
    parents, children = split_policy(units)
    await authorize_policy(ctx, "edit")
    await file_authority(ctx, body.file_id)
    doc = await ctx.mysql.get(KBDocument, document_id, with_for_update=True, populate_existing=True)
    if not doc or doc.deleted_at or doc.row_version != body.expected_version:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    versions = await policy_versions(ctx, document_id, "edit")
    if body.replaces_id is not None and body.replaces_id not in {v.id for v in versions}:
        raise AppException(ErrorCode.INVALID_PARAMS)
    version = PolicyVersion(
        document_id=document_id,
        version_no=max((v.version_no for v in versions), default=0) + 1,
        previous_id=doc.current_version_id,
        operator_id=ctx.user.user_id,
        reason="制度版本注册",
        source="policy",
        changes={},
        snapshot={"doc_title": doc.doc_title},
        content_hash=checksum,
        valid_from=body.valid_from,
        valid_to=body.valid_to,
        file_id=file.id,
        scope=body.scope,
        visibility=body.visibility,
        status="active",
        replaces_id=body.replaces_id,
    )
    ctx.mysql.add(version)
    await ctx.mysql.flush()
    parent_ids = []
    for depth, items in ((0, parents), (1, children)):
        for ordinal, item in enumerate(items):
            data = {k: v for k, v in item.items() if k != "parent"}
            row = PolicyChunk(
                **data,
                policy_version_id=version.id,
                depth=depth,
                ordinal=ordinal,
                parent_id=parent_ids[item["parent"]] if depth else None,
                content_hash=digest(item["body"]),
                rule_version=1,
            )
            ctx.mysql.add(row)
            await ctx.mysql.flush()
            if depth == 0:
                parent_ids.append(row.id)
    doc.current_version_id = version.id
    doc.chunk_count, doc.index_status = len(children), "indexing"
    await ctx.save()
    return version


async def retire_policy_version(ctx, version_id, body):
    from app.models.governance import PolicyVersion

    await begin_policy_operation(ctx, "edit")
    version = await ctx.mysql.get(PolicyVersion, version_id)
    if version is None:
        raise AppException(ErrorCode.NOT_FOUND)
    if version_id not in {v.id for v in await policy_versions(ctx, version.document_id, "edit")}:
        raise AppException(ErrorCode.FORBIDDEN)
    doc = await ctx.mysql.get(KBDocument, version.document_id, with_for_update=True, populate_existing=True)
    if doc.row_version != body.expected_version:
        raise AppException(ErrorCode.VERSION_CONFLICT)
    version = await ctx.mysql.get(PolicyVersion, version_id, with_for_update=True, populate_existing=True)
    now = datetime.now(UTC)
    if _utc(version.valid_from) >= now:
        raise AppException(ErrorCode.INVALID_PARAMS, "未生效版本需要独立撤销契约")
    if version.status != "active" or version.repealed_at is not None:
        raise AppException(ErrorCode.VERSION_CONFLICT, "版本已废止")
    version.valid_to = min(_utc(version.valid_to), now) if version.valid_to else now
    version.status, version.repealed_at = "retired", now
    from app.services.policy_files import record_policy_retirement

    await record_policy_retirement(ctx, doc.id, body.reason)
    doc.row_version += 1
    await ctx.save()


async def versioned_policy_stream(ctx, request, body):
    await begin_policy_operation(ctx, "read")
    if body.session_id:
        from app.services.chat_service import owned_session

        session = await owned_session(ctx, body.session_id, "policy_rag")
        expected = body.as_of.isoformat() if body.as_of else None
        if (session.context_meta or {}).get("policy_as_of") != expected:
            raise AppException(ErrorCode.INVALID_PARAMS, "适用日期改变时请新建会话")
    await ctx.skill("skill_policy_rag", rate=True)
    gateway = ctx.gateway("skill_policy_rag", "policy_kb", request.state.request_id)

    async def produce(history):
        result = await single_policy_result(ctx, body, history)
        ctx.policy_result = result.model_dump(mode="json")
        if result.outcome == "service_unavailable":
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, result.answer)
        citations = [
            dict(
                kb_doc_id=s.kb_doc_id,
                doc_title=s.doc_title,
                section_title=s.clause,
                snippet=s.snippet,
                policy_source=s.model_dump(mode="json"),
            )
            for s in result.sources
        ]
        yield "citations", {"citations": citations}
        live = {
            item["source"].evidence_id: item["source"].snippet
            for c in await versioned_chunks(ctx, body.as_of)
            for item in ([c, c["parent"]] if c.get("parent") else [c])
        }
        if any(live.get(source.evidence_id) != source.snippet for source in result.sources):
            raise AppException(ErrorCode.FORBIDDEN, "制度来源已变化，请重新查询")
        yield "delta", {"content": result.answer}

    return await streaming(
        ctx,
        request,
        "policy_rag",
        body,
        gateway,
        produce,
        meta={"policy_as_of": body.as_of.isoformat() if body.as_of else None},
    )


async def read_sources(ctx, message_id):
    from app.models.pgsql_models import ChatMessage
    from app.schemas.knowledge import PolicyResult, PolicySource
    from app.services.chat_service import owned_session

    message = await ctx.pg.get(ChatMessage, message_id)
    if message is None:
        raise AppException(ErrorCode.NOT_FOUND)
    session = await owned_session(ctx, message.session_id, "policy_rag")
    if message.generation_status != "completed":
        return PolicyResult(outcome="service_unavailable", answer="制度回答尚未成功完成。", sources=[])
    as_of = (session.context_meta or {}).get("policy_as_of")
    at = datetime.fromisoformat(as_of) if as_of else None
    live = {
        item["source"].evidence_id: item["source"]
        for c in await versioned_chunks(ctx, at)
        for item in ([c, c["parent"]] if c.get("parent") else [c])
    }
    stored = getattr(message, "policy_result", None)
    if stored is not None:
        persisted = PolicyResult.model_validate(stored)
        persisted.elimination_reasons = list(
            dict.fromkeys(
                trace.reason
                for trace in persisted.retrieval_trace
                if trace.reason
                not in ("selected", "rewrite_applied", "supplement_requested", "supplement_not_needed")
            )
        )
        if message.content != persisted.answer:
            raise AppException(ErrorCode.FORBIDDEN, "历史正文与证据结果不一致")
        sources = []
        for source in persisted.sources:
            current = live.get(source.evidence_id)
            if current is None or current.snippet != source.snippet:
                raise AppException(ErrorCode.FORBIDDEN, "制度来源已失效")
            sources.append(
                current.model_copy(
                    update={"score": source.score, "retrieval_round": source.retrieval_round}
                )
            )
        if not sources:
            messages = {
                "no_evidence": "在当前可查的有效制度中，未找到能支持该结论的条款。",
                "clarification": "请补充所指的制度事项和适用对象。",
                "service_unavailable": "制度检索暂时不可用，请稍后重试。",
            }
            permitted = set(messages.values()) | {"当前可查制度无法支持该结论。"}
            if (
                persisted.outcome not in messages
                or persisted.answer not in permitted
                or persisted.sentence_support
            ):
                raise AppException(ErrorCode.FORBIDDEN, "历史结果缺少有效证据")
            return persisted.model_copy(
                update={"answer": messages[persisted.outcome], "sentence_support": []}
            )
        if persisted.outcome not in ("answered", "conflict") or not persisted.sentence_support:
            raise AppException(ErrorCode.FORBIDDEN, "历史结论缺少逐句出处")
        by_id = {s.evidence_id: s for s in sources}
        numbers = {s.evidence_id: i for i, s in enumerate(sources, 1)}
        for support in persisted.sentence_support:
            if any(
                eid not in by_id or support.sentence not in by_id[eid].snippet
                for eid in support.evidence_ids
            ):
                raise AppException(ErrorCode.FORBIDDEN, "历史结论出处不匹配")
        answer = "\n".join(
            item.sentence + " " + " ".join(f"[来源{numbers[eid]}]" for eid in item.evidence_ids)
            for item in persisted.sentence_support
        )
        if persisted.outcome == "conflict":
            from app.ai.rag.bounded import conflicting_sources

            if not conflicting_sources(sources):
                raise AppException(ErrorCode.FORBIDDEN, "历史冲突结论未通过复验")
            answer += "\n同期条款存在冲突，请联系HR核实后执行。"
        if answer != message.content:
            raise AppException(ErrorCode.FORBIDDEN, "历史正文未通过逐句复验")
        return persisted.model_copy(update={"answer": answer, "sources": sources})
    sources = []
    for citation in message.citations or []:
        if not citation.get("policy_source"):
            continue
        source = PolicySource.model_validate(citation["policy_source"])
        current = live.get(source.evidence_id)
        if current is None or current.snippet != source.snippet:
            raise AppException(ErrorCode.FORBIDDEN, "制度来源已失效")
        sources.append(current.model_copy(update={"score": source.score}))
    return PolicyResult(
        outcome="answered" if sources else "no_evidence",
        answer=message.content if sources else "当前没有可核验的制度来源。",
        sources=sources,
    )


async def validate_policy_message(ctx, message):
    """Coordinator hook for history reads; legacy unversioned citations fail closed."""
    if message.sender_role != "assistant":
        return
    if message.content and getattr(message, "generation_status", None) != "completed":
        # A partial answer is never eligible for history, even when the source
        # endpoint returns an availability result without inspecting evidence.
        raise AppException(ErrorCode.FORBIDDEN, "未完成的制度回答不能进入历史")
    if getattr(message, "policy_result", None) is not None:
        await read_sources(ctx, message.id)
        return
    if not message.citations:
        # Text without evidence cannot be re-authorized, including legacy generations.
        if message.content:
            raise AppException(ErrorCode.FORBIDDEN, "历史制度回答缺少可核验来源")
        return
    if any(not c.get("policy_source") for c in message.citations):
        raise AppException(ErrorCode.FORBIDDEN, "历史制度来源需要重新查询")
    await read_sources(ctx, message.id)


async def write_policy_chunks(db, version_id, units):
    from app.ai.rag.located import digest, split_policy
    from app.models.governance import PolicyChunk

    parents, children = split_policy(units)
    parent_ids = []
    for depth, items in ((0, parents), (1, children)):
        for ordinal, item in enumerate(items):
            row = PolicyChunk(
                **{k: v for k, v in item.items() if k != "parent"},
                policy_version_id=version_id,
                depth=depth,
                ordinal=ordinal,
                parent_id=parent_ids[item["parent"]] if depth else None,
                content_hash=digest(item["body"]),
                rule_version=1,
            )
            db.add(row)
            await db.flush()
            if depth == 0:
                parent_ids.append(row.id)
    return len(children)


async def legacy_policy_ids(ctx, levels):
    from sqlalchemy import and_, or_

    from app.models.governance import PolicyVersion

    now = datetime.now(UTC)
    async with AsyncSession(bind=ctx.mysql.bind, expire_on_commit=False) as db:
        return list(
            (
                await db.scalars(
                    select(KBDocument.id)
                    .outerjoin(PolicyVersion, KBDocument.current_version_id == PolicyVersion.id)
                    .where(
                        KBDocument.deleted_at.is_(None),
                        KBDocument.index_status.in_(("ready", "indexing")),
                        KBDocument.visibility_level.in_(levels),
                        or_(
                            KBDocument.current_version_id.is_(None),
                            and_(
                                PolicyVersion.version_no == 1,
                                PolicyVersion.status == "active",
                                PolicyVersion.visibility.in_(levels),
                                PolicyVersion.valid_from <= now,
                                or_(PolicyVersion.valid_to.is_(None), PolicyVersion.valid_to > now),
                            ),
                        ),
                    )
                )
            ).all()
        )


async def validate_legacy_selection(ctx, selected):
    levels = await authorize_policy(ctx, "read")
    ids = set(await legacy_policy_ids(ctx, levels))
    if any(c["kb_doc_id"] not in ids for c in selected):
        raise AppException(ErrorCode.FORBIDDEN, "制度来源已变化，请使用版本化制度查询")
