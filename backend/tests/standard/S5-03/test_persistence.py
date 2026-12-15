"""Persisted result round trips and live source reauthorization using isolated ORM sessions."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.core.exceptions import AppException
from app.models.pgsql_models import ChatMessage, ChatSession
from app.schemas.knowledge import PolicyResult, PolicySource
from app.services.kb_service import read_sources, validate_policy_message


async def store(world, result):
    async with world.pg() as db:
        session = ChatSession(user_id=1, session_type="policy_rag", title="synthetic", context_meta={})
        db.add(session)
        await db.flush()
        message = ChatMessage(
            session_id=session.id,
            sender_role="assistant",
            content=result.answer,
            generation_status="completed",
            policy_result=result.model_dump(mode="json"),
        )
        db.add(message)
        await db.commit()
        return message.id


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "outcome,answer",
    [
        ("no_evidence", "在当前可查的有效制度中，未找到能支持该结论的条款。"),
        ("clarification", "请补充所指的制度事项和适用对象。"),
    ],
)
async def test_empty_evidence_outcome_and_trace_survive_roundtrip(world, monkeypatch, outcome, answer):
    result = PolicyResult(
        outcome=outcome,
        answer=answer,
        sources=[],
        retrieval_trace=[dict(round=1, stage="rewrite", reason="clarification_required")],
    )
    message_id = await store(world, result)
    monkeypatch.setattr("app.services.kb_service.versioned_chunks", AsyncMock(return_value=[]))
    async with world.pg() as db:
        ctx = SimpleNamespace(pg=db, access=None, user=SimpleNamespace(user_id=1))
        recovered = await read_sources(ctx, message_id)
        assert recovered.outcome == outcome and recovered.retrieval_trace == result.retrieval_trace
        await validate_policy_message(ctx, await db.get(ChatMessage, message_id))
        message = await db.get(ChatMessage, message_id)
        message.content = "篡改的旧答案"
        await db.commit()
        with pytest.raises(AppException):
            await validate_policy_message(ctx, message)


@pytest.mark.asyncio
async def test_support_roundtrip_rechecks_every_source_and_sentence(world, monkeypatch):
    source = PolicySource(
        evidence_id="e1",
        kb_doc_id=1,
        policy_version_id=1,
        chunk_id=1,
        doc_title="synthetic",
        version_no=1,
        clause="培训申请",
        locator={"page": 1},
        snippet="培训申请需审批。",
        retrieval_round=2,
        score=0.8,
    )
    result = PolicyResult(
        outcome="answered",
        answer="培训申请需审批。 [来源1]",
        sources=[source],
        sentence_support=[dict(sentence="培训申请需审批。", evidence_ids=["e1"])],
        retrieval_trace=[dict(round=2, stage="verification", reason="selected")],
    )
    message_id = await store(world, result)
    authority = AsyncMock(return_value=[{"source": source}])
    monkeypatch.setattr("app.services.kb_service.versioned_chunks", authority)
    async with world.pg() as db:
        ctx = SimpleNamespace(pg=db, access=None, user=SimpleNamespace(user_id=1))
        recovered = await read_sources(ctx, message_id)
        assert recovered.sentence_support == result.sentence_support
        assert recovered.sources[0].retrieval_round == 2
        authority.return_value = []
        with pytest.raises(AppException):
            await read_sources(ctx, message_id)
        authority.return_value = [{"source": source}]
        message = await db.get(ChatMessage, message_id)
        poisoned = result.model_dump(mode="json")
        poisoned["sentence_support"][0]["sentence"] = "不需要审批。"
        message.policy_result = poisoned
        await db.commit()
        with pytest.raises(AppException):
            await read_sources(ctx, message_id)


@pytest.mark.asyncio
async def test_production_stream_persists_no_evidence_trace_without_fake_citation(world, monkeypatch):
    import re

    from sqlalchemy import select

    result = PolicyResult(
        outcome="no_evidence",
        answer="在当前可查的有效制度中，未找到能支持该结论的条款。",
        sources=[],
        retrieval_trace=[dict(round=2, stage="rerank", reason="rerank_below_threshold")],
    )
    monkeypatch.setattr("app.services.kb_service.single_policy_result", AsyncMock(return_value=result))
    monkeypatch.setattr("app.services.kb_service.versioned_chunks", AsyncMock(return_value=[]))
    response = await world.request(
        "POST", "/policy/stream", json={"question": "培训材料", "retrieval_mode": "bounded"}
    )
    assert response.status_code == 200 and "event: done" in response.text
    message_id = int(re.search(r'"message_id": (\d+)', response.text).group(1))
    async with world.pg() as db:
        stored = await db.scalar(select(ChatMessage).where(ChatMessage.id == message_id))
        assert stored.policy_result["outcome"] == "no_evidence"
        assert stored.policy_result["retrieval_trace"] == result.model_dump()["retrieval_trace"]
        assert stored.citations == []
    sources = await world.request("GET", f"/chat/messages/{message_id}/sources")
    assert sources.status_code == 200
    assert sources.json()["data"]["outcome"] == "no_evidence"
    assert sources.json()["data"]["retrieval_trace"][0]["round"] == 2
