from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.ai.rag.located import split_policy
from app.ai.rag.single import SingleRound, rewrite
from app.core.exceptions import AppException
from app.schemas.knowledge import PolicySource
from app.services.kb_service import create_policy_version


def chunk():
    return {
        "chunk_text": "培训申请需审批",
        "source": PolicySource(
            evidence_id="a",
            kb_doc_id=1,
            policy_version_id=1,
            chunk_id=1,
            doc_title="培训办法",
            version_no=1,
            clause="第一条",
            locator={"page": 1},
            snippet="培训申请需审批",
            retrieval_round=1,
            score=0.35,
        ),
    }


def test_locators_roundtrip_and_parent_containment():
    text = "第一条 培训\n" + "申请审批。" * 400 + "\n第二条 外派\n另行审批"
    parents, children = split_policy([(text, {"page": 2})])
    assert children and len(parents) > 1
    for c in children:
        loc = c["locator"]
        assert text[loc["start"] : loc["end"]] == c["body"]
        assert c["body"] in parents[c["parent"]]["body"]
        assert loc["page"] == 2
        assert len(c["body"]) <= 350


def test_rewrite_preserves_exception_and_negation():
    question = "外派也一样吗，不含住宿？"
    assert rewrite(question, [{"role": "user", "content": "培训申请交什么材料？"}]).endswith(question)
    assert rewrite("晋升条件是什么？", []) == "晋升条件是什么？"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "score,outcome", [(0.349, "no_evidence"), (0.35, "answered"), (float("nan"), "no_evidence")]
)
async def test_threshold(score, outcome):
    gateway = SimpleNamespace(
        embed=AsyncMock(return_value=[[1.0, 0.0], [1.0, 0.0]]), rerank=AsyncMock(return_value=[(0, score)])
    )
    result = await SingleRound(gateway).answer("培训", [], [chunk()])
    assert result.outcome == outcome
    if result.sources:
        assert result.sources[0].snippet in result.answer


@pytest.mark.asyncio
async def test_service_failure_is_not_refusal():
    gateway = SimpleNamespace(embed=AsyncMock(side_effect=RuntimeError("offline")))
    result = await SingleRound(gateway).answer("培训", [], [chunk()])
    assert result.outcome == "service_unavailable"
    assert not result.sources


@pytest.mark.asyncio
async def test_registration_fails_closed_without_file_authority(monkeypatch):
    monkeypatch.setattr("app.services.kb_service.begin_policy_operation", AsyncMock())
    monkeypatch.setattr("app.services.kb_service.policy_versions", AsyncMock())
    with pytest.raises(AppException):
        await create_policy_version(
            SimpleNamespace(
                access=None,
                user=SimpleNamespace(role_code="hr"),
                mysql=SimpleNamespace(get=AsyncMock(return_value=None)),
            ),
            1,
            SimpleNamespace(scope={"type": "all"}, visibility="public", file_id=1),
        )


@pytest.mark.asyncio
async def test_parent_expansion_must_independently_pass_threshold():
    child = chunk()
    parent = chunk()
    parent["source"] = parent["source"].model_copy(
        update={"evidence_id": "parent", "snippet": "培训申请需审批；外派另需备案。"}
    )
    child["parent"] = parent
    for parent_score, evidence in ((0.34, "a"), (0.9, "parent")):
        gateway = SimpleNamespace(
            embed=AsyncMock(return_value=[[1.0, 0.0], [1.0, 0.0]]),
            rerank=AsyncMock(side_effect=[[(0, 0.8)], [(0, parent_score)]]),
        )
        result = await SingleRound(gateway).answer("培训", [], [child])
        assert result.sources[0].evidence_id == evidence


@pytest.mark.asyncio
@pytest.mark.parametrize("ext", ["txt", "docx", "xlsx", "pdf"])
async def test_parse_formats_preserves_location(world, ext):
    from io import BytesIO

    from app.ai.rag.located import parse_policy
    from app.services.storage_service import get_storage_provider

    buf = BytesIO()
    if ext == "txt":
        raw = "第一条 培训审批".encode()
    elif ext == "docx":
        from docx import Document

        doc = Document()
        doc.add_paragraph("synthetic policy")
        doc.save(buf)
        raw = buf.getvalue()
    elif ext == "xlsx":
        from openpyxl import Workbook

        book = Workbook()
        book.active.append(["requirement", "value"])
        book.active.append(["training", 0])
        book.save(buf)
        raw = buf.getvalue()
    else:
        import pymupdf

        with pymupdf.open() as doc:
            page = doc.new_page()
            page.insert_text((72, 72), "synthetic policy")
            raw = doc.tobytes()
    key = get_storage_provider().save_bytes("policies", "synthetic." + ext, raw)
    units, checksum = await parse_policy(key, None)
    assert len(checksum) == 64 and units[0][0].strip()
    assert units[0][1]
    if ext == "xlsx":
        assert "0" in units[1][0] and units[1][1]["row"] == 2


@pytest.mark.asyncio
async def test_legacy_entry_delegates_revised_sources_without_false_refusal(monkeypatch):
    from app.services.kb_service import policy_stream

    monkeypatch.setattr(
        "app.services.kb_service.begin_policy_operation", AsyncMock(return_value=["public"])
    )
    delegated = AsyncMock(return_value="versioned-response")
    monkeypatch.setattr("app.services.kb_service.versioned_policy_stream", delegated)
    ctx = SimpleNamespace(mysql=SimpleNamespace(scalar=AsyncMock(return_value=2)))
    body = SimpleNamespace(question="培训申请", session_id=3)
    assert await policy_stream(ctx, None, body) == "versioned-response"
    request = delegated.await_args.args[2]
    assert request.question == body.question and request.session_id == 3
    assert request.retrieval_mode == "single" and request.as_of is None
