"""M5 boundary and generated wire drift checks; no external services."""
import runpy
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.knowledge import GraphPathsRequest, PolicyQuestion, PolicySource
from app.services.policy_files import policy_key


def test_generated_knowledge_contract():
    root = Path(__file__).resolve().parents[2]
    generator = runpy.run_path(str(root / "scripts/knowledge_contracts.py"))
    assert (root / "frontend/src/types/knowledge.ts").read_text(encoding="utf-8") == generator["output"]()


def test_m5_bounds():
    assert PolicyQuestion(question="制度规定").retrieval_mode == "single"
    for hops in (0, 4):
        with pytest.raises(ValidationError):
            GraphPathsRequest(entity_key="example", hops=hops)
    source = dict(evidence_id="e1", kb_doc_id=1, policy_version_id=1, chunk_id=1,
                  doc_title="合成制度", version_no=1, clause="第一条", locator={},
                  snippet="合成原文", retrieval_round=1, score=0.35)
    assert PolicySource.model_validate(source).score == 0.35
    with pytest.raises(ValidationError):
        PolicySource.model_validate({**source, "score": 0.349})


@pytest.mark.parametrize("key", [
    "resumes/x.pdf", "policies/../x", "policies/C:x", "policies/a/b", "policies/a\\b",
])
def test_policy_key_rejects_untrusted_paths(key):
    from app.core.exceptions import AppException

    with pytest.raises(AppException):
        policy_key(key)


def test_policy_retirement_is_one_way_and_preserves_snapshot():
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace

    from sqlalchemy.orm import make_transient_to_detached

    from app.models.governance import PolicyVersion
    from app.models.history import protect_history

    now = datetime.now(UTC)
    row = PolicyVersion(id=1, status="active", repealed_at=None,
                        valid_from=now - timedelta(days=1), reason="original")
    make_transient_to_detached(row)
    row.status, row.repealed_at = "retired", now
    session = SimpleNamespace(dirty={row}, deleted=set())
    protect_history(session, None, None)
    row.reason = "overwrite"
    with pytest.raises(ValueError, match="Immutable"):
        protect_history(session, None, None)


@pytest.mark.parametrize("entry", ["messages", "model_history"])
async def test_policy_history_entry_blocks_unverifiable_body(world, entry):
    from types import SimpleNamespace

    from app.api.v1.ask_data import messages
    from app.core.exceptions import AppException
    from app.models.pgsql_models import ChatMessage, ChatSession
    from app.services.chat_service import begin

    async with world.pg() as db:
        db.add(ChatSession(id=701, user_id=1, session_type="policy_rag", title="合成制度"))
        await db.flush()
        db.add(ChatMessage(id=801, session_id=701, sender_role="assistant",
                           content="旧受限正文", citations=None, generation_status="completed"))
        await db.commit()
        ctx = SimpleNamespace(pg=db, access=None, user=SimpleNamespace(user_id=1))
        with pytest.raises(AppException) as error:
            if entry == "messages":
                await messages(701, None, ctx)
            else:
                await begin(ctx, "policy_rag", "新问题", session_id=701)
        assert error.value.code == 40301


def test_policy_manifest_fingerprint_tracks_source_and_model():
    from app.schemas.policy_index import PolicyIndexManifest

    data = dict(space="standard_m0", policy_version_id=1, rule_version=1,
                model_identity="synthetic:hash-v1", source_hash="a" * 64,
                chunks=[{"id": 2, "content_hash": "b" * 64},
                        {"id": 1, "content_hash": "c" * 64}])
    manifest = PolicyIndexManifest(**data)
    assert manifest.watermark() == PolicyIndexManifest(
        **{**data, "chunks": list(reversed(data["chunks"]))}
    ).watermark()
    assert manifest.watermark() != PolicyIndexManifest(
        **{**data, "model_identity": "synthetic:hash-v2"}
    ).watermark()
    for change in ({"space": "lite"}, {"chunks": [data["chunks"][0]] * 2}):
        with pytest.raises(ValidationError):
            PolicyIndexManifest(**{**data, **change})


def test_policy_result_migration_matches_model(monkeypatch):
    from sqlalchemy.dialects.postgresql import dialect

    from alembic import op
    from app.models.pgsql_models import ChatMessage

    root = Path(__file__).resolve().parents[2]
    migration = runpy.run_path(str(root / "backend/alembic/versions/pgsql/0005_pgsql_policy_result.py"))
    columns = []
    monkeypatch.setattr(op, "add_column", lambda table, col: columns.append((table, col)))
    migration["upgrade"]()
    assert migration["down_revision"] == "0004_pgsql_assistant"
    table, column = columns[0]
    assert table == "chat_messages" and column.name == "policy_result" and column.nullable
    assert str(column.type) == str(ChatMessage.__table__.c.policy_result.type.compile(dialect=dialect()))


async def test_policy_result_roundtrips_without_citations(world):
    from app.models.pgsql_models import ChatMessage, ChatSession
    from app.schemas.knowledge import PolicyResult, PolicyRetrievalTrace

    result = PolicyResult(outcome="no_evidence", answer="未找到条款", sources=[],
                          retrieval_trace=[PolicyRetrievalTrace(
                              round=1, stage="retrieval", reason="not_retrieved")])
    async with world.pg() as db:
        db.add(ChatSession(id=702, user_id=2, session_type="policy_rag", title="无据合成问题"))
        await db.flush()
        db.add(ChatMessage(id=802, session_id=702, sender_role="assistant", content=result.answer,
                           citations=[], policy_result=result.model_dump(mode="json")))
        await db.commit()
    async with world.pg() as db:
        assert PolicyResult.model_validate((await db.get(ChatMessage, 802)).policy_result) == result


def test_graph_correction_requires_version_and_sync_is_bounded():
    from app.schemas.knowledge import GraphCorrection, GraphEdge, GraphSyncRequest

    with pytest.raises(ValidationError):
        GraphCorrection(relation_key="a" * 64, reason="合成纠错", evidence_ids=["e1"])
    for invalid in ({"generation": 2}, {"relation_ids": [1] * 201}):
        with pytest.raises(ValidationError):
            GraphSyncRequest(**invalid)
    with pytest.raises(ValidationError):
        GraphEdge(key="e1", start="n1", end="n2", kind="has_skill", layer="inference",
                  evidence=[], source_type="archive", source_id=1, source_version=1)


def test_stateless_meta_has_no_fabricated_conversation_ids():
    from app.schemas.common import SSEMetaPayload

    assert SSEMetaPayload(mode="stateless", session_id=None, message_id=None,
                          request_id="synthetic").mode == "stateless"
    for mode, session in (("conversation", None), ("stateless", 1)):
        with pytest.raises(ValidationError):
            SSEMetaPayload(mode=mode, session_id=session, message_id=session, request_id="synthetic")


def test_graph_task_view_never_exposes_hidden_cleanup_counts():
    from types import SimpleNamespace

    from app.services.tasks.ledger import view

    data = view(SimpleNamespace(task_type="graph_sync", id=1, status="running", progress=0,
                                row_version=1, stage="syncing", error_code=None,
                                plan={"items": [{"id": i} for i in range(12)], "refs": ["hidden:1"]}))
    assert data.succeeded == data.failed == data.unexecuted == 0
    assert data.result_refs == [] and data.actions == []
