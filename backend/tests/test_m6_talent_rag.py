import json
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from app.core.exceptions import AppException
from app.models.pgsql_models import ChatMessage, TalentArchive
from app.services.talent_rag import TalentAnswerDraft, verify


def test_unrelated_quote_is_rejected_instead_of_becoming_a_claim():
    draft = TalentAnswerDraft(quotes=[{"evidence_id": 1, "quote": "不存在的任职经历"}])
    with pytest.raises(AppException):
        verify(draft, [{"evidence_id": 1, "text": "本科"}])


async def test_multi_archive_quotes_persist_and_deleted_source_blocks_history(world):
    result = await world.request(
        "POST", "/talents/rag/stream", json={"talent_ids": [1, 2], "question": "逐人对比工作经验"},
    )
    assert "event: done" in result.text and "event: error" not in result.text
    meta = json.loads(result.text.split("data: ", 1)[1].splitlines()[0])
    async with world.pg() as db:
        message = await db.get(ChatMessage, meta["message_id"])
        assert {q["source"]["talent_id"] for q in message.talent_result["quotes"]} == {1, 2}
        assert "【档案1·v" in message.content and "【档案2·v" in message.content
    history = await world.request("GET", f'/chat/sessions/{meta["session_id"]}/messages')
    assert history.status_code == 200, history.text
    async with world.pg() as db:
        source = await db.get(TalentArchive, 2)
        source.deleted_at = datetime.now(UTC)
        await db.commit()
    blocked = await world.request("GET", f'/chat/sessions/{meta["session_id"]}/messages')
    assert blocked.status_code in (403, 404)
    assert "【档案1·v" not in blocked.text


async def test_source_changed_during_generation_emits_no_answer(world, monkeypatch):
    from app.ai.llm_gateway import LLMGateway

    original = LLMGateway.structured

    async def changed(gateway, scene, *args, **kwargs):
        if scene == "talent_evidence_answer":
            async with world.pg() as db:
                source = await db.get(TalentArchive, 1)
                source.work_years = 9
                await db.commit()
        return await original(gateway, scene, *args, **kwargs)

    monkeypatch.setattr(LLMGateway, "structured", changed)
    result = await world.request(
        "POST", "/talents/rag/stream", json={"talent_ids": [1], "question": "概括工作经历"},
    )
    assert "event: error" in result.text and "event: delta" not in result.text
    async with world.pg() as db:
        message = await db.scalar(select(ChatMessage).where(ChatMessage.sender_role == "assistant"))
        assert message.generation_status == "failed" and not message.content
