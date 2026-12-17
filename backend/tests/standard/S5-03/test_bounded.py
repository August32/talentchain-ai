"""Synthetic development cases, independent from the frozen 660 evaluation set."""

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from app.ai.rag.bounded import conflicting_sources, run_policy, verify_answer
from app.schemas.knowledge import PolicySource


def source(eid, snippet="培训申请需要5天审批。", clause="第一条 培训申请审批", version=1):
    return PolicySource(
        evidence_id=eid,
        kb_doc_id=version,
        policy_version_id=version,
        chunk_id=version,
        doc_title="合成制度",
        version_no=1,
        clause=clause,
        locator={"page": 1},
        snippet=snippet,
        retrieval_round=1,
        score=0.8,
    )


def test_sentence_verification_rejects_missing_wrong_and_invented_citations():
    original = source("e1")
    answer, support, rejected = verify_answer(
        "培训申请需要5天审批。 [来源1]\n无需任何审批。 [来源1]\n"
        "培训申请需要5天审批。 [来源9]\n无来源事实。",
        [original],
    )
    assert rejected and len(support) == 1
    assert support[0]["evidence_ids"] == ["e1"]
    assert "无需" not in answer and "无来源" not in answer


def test_conflict_requires_same_subject_and_distinct_applicable_versions():
    first = source("a")
    second = source("b", "培训申请需要10天审批。", version=2)
    exception = source("c", "外派培训申请需要10天审批。", version=3)
    assert conflicting_sources([first, second]) == {"a", "b"}
    assert conflicting_sources([first, exception]) == set()
    assert conflicting_sources([first, first.model_copy(update={"evidence_id": "same-version"})]) == set()


@pytest.mark.asyncio
async def test_bounded_supplements_at_most_once_and_keeps_original_constraints():
    evidence = source("e1", "外派培训申请不得省略审批。")
    chunks = [{"chunk_text": evidence.snippet, "source": evidence}]
    gateway = SimpleNamespace(rerank=AsyncMock(side_effect=[[(0, 0.2)], [(0, 0.9)]]))
    retrieve = AsyncMock(return_value=[[1], [1]])
    question = "外派也一样吗，不含住宿？"
    history = [{"role": "user", "content": "培训申请交什么材料？"}]
    result = await run_policy(question, history, chunks, gateway, retrieve, bounded=True)
    assert result.result.outcome == "answered" and retrieve.await_count == 2
    supplement = retrieve.await_args_list[1].args[0]
    assert question in supplement and history[0]["content"] in supplement
    assert result.result.sources[0].retrieval_round == 2
    assert result.support and any(t["reason"] == "rerank_below_threshold" for t in result.trace)


@pytest.mark.asyncio
@pytest.mark.parametrize("bounded", [False, True])
async def test_same_question_no_evidence_never_gets_unqualified_answer(bounded):
    evidence = source("e1")
    gateway = SimpleNamespace(rerank=AsyncMock(return_value=[(0, 0.349)]))
    retrieve = AsyncMock(return_value=[[1]])
    result = await run_policy(
        "制度是否允许带宠物？",
        [],
        [{"chunk_text": evidence.snippet, "source": evidence}],
        gateway,
        retrieve,
        bounded=bounded,
    )
    assert result.result.outcome == "no_evidence" and not result.result.sources
    assert retrieve.await_count == (2 if bounded else 1)


@pytest.mark.asyncio
async def test_conflict_is_exposed_with_verified_sentence_sources():
    one = source("one")
    two = source("two", "培训申请需要10天审批。", version=2)
    gateway = SimpleNamespace(rerank=AsyncMock(return_value=[(0, 0.9), (1, 0.8)]))
    retrieve = AsyncMock(return_value=[[1, 2]])
    result = await run_policy(
        "培训申请要多久？",
        [],
        [{"chunk_text": s.snippet, "source": s} for s in [one, two]],
        gateway,
        retrieve,
        bounded=True,
    )
    assert result.result.outcome == "conflict" and len(result.support) == 2
    assert len(result.result.sources) == 2 and "HR" in result.result.answer
    assert retrieve.await_count == 1


@pytest.mark.asyncio
async def test_missing_reference_clarifies_without_retrieval():
    retrieve = AsyncMock()
    result = await run_policy("它也一样吗？", [], [], SimpleNamespace(), retrieve, bounded=True)
    assert result.result.outcome == "clarification"
    retrieve.assert_not_awaited()


@pytest.mark.asyncio
async def test_single_bounded_development_comparison_keeps_false_refusals_separate():
    # Development-only cases; no frozen evaluation material is loaded.
    cases = [("direct", True, 0.9, 0.9), ("followup", True, 0.2, 0.9), ("absent", False, 0.2, 0.2)]
    metrics = {mode: {"false_refusal": 0, "unsupported_answer": 0} for mode in ("single", "bounded")}
    for name, has_evidence, first_score, second_score in cases:
        evidence = source("one", "外派培训申请需要5天审批。")
        question = {
            "followup": "外派也一样吗？",
            "direct": "外派培训申请需几天？",
            "absent": "制度是否允许携带宠物？",
        }[name]
        history = [{"role": "user", "content": "培训申请材料是什么？"}] if name == "followup" else []
        for mode in metrics:
            gateway = SimpleNamespace(
                rerank=AsyncMock(side_effect=[[(0, first_score)], [(0, second_score)]])
            )
            result = await run_policy(
                question,
                history,
                [{"chunk_text": evidence.snippet, "source": evidence}],
                gateway,
                AsyncMock(return_value=[[1], [1]]),
                bounded=mode == "bounded",
            )
            metrics[mode]["false_refusal"] += int(has_evidence and result.result.outcome == "no_evidence")
            metrics[mode]["unsupported_answer"] += int(
                not has_evidence and result.result.outcome == "answered"
            )
    assert sum(has_evidence for _, has_evidence, _, _ in cases) == 2
    assert sum(not has_evidence for _, has_evidence, _, _ in cases) == 1
    assert metrics == {
        "single": {"false_refusal": 1, "unsupported_answer": 0},
        "bounded": {"false_refusal": 0, "unsupported_answer": 0},
    }


@pytest.mark.asyncio
async def test_supplement_failure_and_permission_denial_never_count_as_no_evidence():
    from app.core.exceptions import AppException, ErrorCode

    evidence = source("one")
    gateway = SimpleNamespace(rerank=AsyncMock(return_value=[(0, 0.2)]))
    retrieve = AsyncMock(side_effect=[[[1]], RuntimeError("private unavailable endpoint")])
    result = await run_policy(
        "培训申请",
        [],
        [{"chunk_text": evidence.snippet, "source": evidence}],
        gateway,
        retrieve,
        bounded=True,
    )
    assert result.result.outcome == "service_unavailable"
    assert result.trace[-1] == {"round": 2, "stage": "retrieval", "reason": "service_unavailable"}
    retrieve = AsyncMock(side_effect=AppException(ErrorCode.FORBIDDEN))
    with pytest.raises(AppException):
        await run_policy("培训申请", [], [], gateway, retrieve, bounded=True)


@pytest.mark.asyncio
async def test_single_and_bounded_parent_both_must_pass_point_35():
    child = source("child", "外派培训需要审批。")
    parent = source("parent", "外派培训需要审批。外派住宿另行申请。")
    chunks = [
        {
            "chunk_text": child.snippet,
            "source": child,
            "parent": {"chunk_text": parent.snippet, "source": parent},
        }
    ]
    for bounded in (False, True):
        gateway = SimpleNamespace(rerank=AsyncMock(side_effect=[[(0, 0.8)], [(0, 0.349)]]))
        result = await run_policy(
            "培训申请", [], chunks, gateway, AsyncMock(return_value=[[1]]), bounded=bounded
        )
        assert [s.evidence_id for s in result.result.sources] == ["child"]
        assert any(t["reason"] == "parent_below_threshold" for t in result.trace)


@pytest.mark.asyncio
async def test_permission_revoked_between_retrieval_and_rerank_blocks_model_call():
    from app.core.exceptions import AppException, ErrorCode

    evidence = source("one")
    gateway = SimpleNamespace(rerank=AsyncMock())
    guard = AsyncMock(side_effect=[None, AppException(ErrorCode.FORBIDDEN)])
    with pytest.raises(AppException):
        await run_policy(
            "培训材料",
            [],
            [{"chunk_text": evidence.snippet, "source": evidence}],
            gateway,
            AsyncMock(return_value=[[1]]),
            bounded=True,
            before_call=guard,
        )
    gateway.rerank.assert_not_awaited()


def test_same_subject_opposing_obligations_are_conflict():
    one = source("one", "培训申请必须审批。")
    two = source("two", "培训申请无需审批。", version=2)
    assert conflicting_sources([one, two]) == {"one", "two"}


@pytest.mark.asyncio
async def test_empty_bounded_result_retains_explicit_refusal_text():
    result = await run_policy(
        "培训申请", [], [], SimpleNamespace(), AsyncMock(return_value=[[]]), bounded=True
    )
    assert result.result.outcome == "no_evidence"
    assert result.result.answer and not result.support


def test_multiline_source_keeps_citation_on_each_supported_line():
    from app.ai.rag.single import quote_sources

    item = source("multiline", "每年完成24学时培训。\n未经审批不得调级。")
    answer, support, rejected = verify_answer(quote_sources([item]), [item])
    assert "24学时" in answer and "不得调级" in answer
    assert not rejected and len(support) == 2
