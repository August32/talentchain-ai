"""A deterministic, at-most-two-round policy evidence pipeline.

This release quotes authoritative text. It does not claim general semantic
contradiction detection or permit model-generated facts without source support.
"""

import re
from dataclasses import dataclass, field

from app.ai.rag.single import SingleRound, rewrite
from app.core.exceptions import AppException, ErrorCode
from app.schemas.knowledge import PolicyResult


@dataclass
class VerifiedResult:
    result: PolicyResult
    support: list[dict] = field(default_factory=list)
    trace: list[dict] = field(default_factory=list)


def sentences(text):
    return [s.strip() for s in re.findall(r"[^。！？!?\n]+[。！？!?]?", text) if s.strip()]


def verify_answer(answer, sources):
    """Reject missing, wrong, and unsupported citations; exact extractive support."""
    support, accepted, rejected = [], [], False
    by_number = {i: source for i, source in enumerate(sources, 1)}
    for line in answer.splitlines():
        citations = [int(i) for i in re.findall(r"\[来源(\d+)\]", line)]
        body = re.sub(r"\s*\[来源\d+\]", "", line).strip()
        for sentence in sentences(body):
            ids = [
                by_number[i].evidence_id
                for i in citations
                if i in by_number and sentence in by_number[i].snippet
            ]
            if not ids:
                rejected = True
                continue
            accepted.append(
                sentence
                + " "
                + " ".join(
                    f"[来源{i}]" for i in citations if i in by_number and by_number[i].evidence_id in ids
                )
            )
            support.append(dict(sentence=sentence, evidence_ids=list(dict.fromkeys(ids))))
    return "\n".join(accepted), support, rejected


def unresolved_reference(question, history):
    return bool(re.search(r"^(?:这个|那个|上述|它|这项|那项)|也一样|也适用", question)) and not any(
        h.get("role") == "user" and h.get("content", "").strip() for h in history
    )


def supplemental_question(question, history, first):
    resolved = rewrite(question, history)
    if (
        first.outcome == "no_evidence"
        or resolved != question
        or re.search(r"例外|外派|分别|以及|同时|、|除外|但是", question)
    ):
        # One supplemental query; preserve the full original constraints, including negation.
        pieces = re.split(r"以及|同时|分别|、", resolved)
        focus = pieces[-1].strip()
        return resolved if focus == resolved else resolved + "\n" + focus
    return None


def conflicting_sources(sources):
    """Conservative conflicts for concurrently applicable same-subject clauses."""
    groups = {}
    for source in sources:
        title = re.sub(r"^第[一二三四五六七八九十百零0-9]+[条章节]\s*", "", source.clause).strip()
        # A pure numbered clause alone cannot equate unrelated documents.
        key = ("topic", title) if len(title) >= 4 else ("document", source.kb_doc_id, source.clause)
        subject = re.split(
            r"不需要|无需|必须|应|须|不得|可以|需要|需|禁止|允许|为|\d", source.snippet, maxsplit=1
        )[0].strip()
        groups.setdefault((*key, subject), []).append(source)
    conflicts = []
    for group in groups.values():
        for i, a in enumerate(group):
            for b in group[i + 1 :]:
                if a.evidence_id == b.evidence_id or a.policy_version_id == b.policy_version_id:
                    continue
                # Require distinct normative values (numbers or opposing obligations).
                nums_a, nums_b = (
                    re.findall(r"\d+(?:\.\d+)?", a.snippet),
                    re.findall(r"\d+(?:\.\d+)?", b.snippet),
                )
                opposed = ("不得" in a.snippet and "可以" in b.snippet) or (
                    "不得" in b.snippet and "可以" in a.snippet
                )
                opposed = opposed or any(
                    (yes in a.snippet and no in b.snippet) or (yes in b.snippet and no in a.snippet)
                    for yes, no in (("必须", "无需"), ("需要", "不需要"), ("允许", "禁止"))
                )
                if opposed or (nums_a and nums_b and nums_a != nums_b):
                    conflicts.extend([a.evidence_id, b.evidence_id])
    return set(conflicts)


async def run_policy(question, history, chunks, gateway, retrieve, *, bounded=False, before_call=None):
    trace = []
    if unresolved_reference(question, history):
        trace.append(dict(round=1, stage="rewrite", reason="clarification_required"))
        return VerifiedResult(
            PolicyResult(outcome="clarification", answer="请补充所指的制度事项和适用对象。", sources=[]),
            trace=trace,
        )
    if rewrite(question, history) != question:
        trace.append(dict(round=1, stage="rewrite", reason="rewrite_applied"))

    async def run_round(query, round_no):
        try:
            if before_call is not None:
                await before_call()
            semantic_ids = await retrieve(query, history, chunks)
        except AppException as exc:
            if exc.code == ErrorCode.FORBIDDEN:
                raise
            trace.append(dict(round=round_no, stage="retrieval", reason="service_unavailable"))
            return PolicyResult(
                outcome="service_unavailable", answer="制度检索暂时不可用，请稍后重试。", sources=[]
            )
        except Exception:
            trace.append(dict(round=round_no, stage="retrieval", reason="service_unavailable"))
            return PolicyResult(
                outcome="service_unavailable", answer="制度检索暂时不可用，请稍后重试。", sources=[]
            )
        result = await SingleRound(gateway, trace, round_no, before_call).answer(
            query, history, chunks, semantic_ids
        )
        if result.sources:
            trace.append(dict(round=round_no, stage="rerank", reason="selected"))
        return result.model_copy(
            update={"sources": [s.model_copy(update={"retrieval_round": round_no}) for s in result.sources]}
        )

    first = await run_round(question, 1)
    if first.outcome == "service_unavailable":
        return VerifiedResult(first, trace=trace)
    combined = first
    supplement = supplemental_question(question, history, first) if bounded else None
    if supplement:
        trace.append(dict(round=2, stage="retrieval", reason="supplement_requested"))
        second = await run_round(supplement, 2)
        if second.outcome == "service_unavailable":
            return VerifiedResult(second, trace=trace)
        merged = {s.evidence_id: s for s in first.sources}
        for source in second.sources:
            if source.evidence_id not in merged or source.score > merged[source.evidence_id].score:
                merged[source.evidence_id] = source
        sources = sorted(merged.values(), key=lambda s: -s.score)[:5]
        combined = PolicyResult(
            outcome="answered" if sources else "no_evidence",
            answer="\n".join(f"{s.snippet} [来源{i}]" for i, s in enumerate(sources, 1))
            if sources
            else first.answer,
            sources=sources,
        )
    elif bounded:
        trace.append(dict(round=1, stage="retrieval", reason="supplement_not_needed"))
    if not combined.sources:
        return VerifiedResult(combined, trace=trace)
    answer, support, rejected = verify_answer(combined.answer, combined.sources)
    if rejected:
        trace.append(
            dict(round=2 if supplement else 1, stage="verification", reason="unsupported_sentence")
        )
    if support:
        trace.append(dict(round=2 if supplement else 1, stage="verification", reason="selected"))
    if not support:
        return VerifiedResult(
            PolicyResult(outcome="no_evidence", answer="当前可查制度无法支持该结论。", sources=[]),
            trace=trace,
        )
    conflict = conflicting_sources(combined.sources) if bounded else set()
    used = {eid for item in support for eid in item["evidence_ids"]}
    sources = [s for s in combined.sources if s.evidence_id in used]
    numbers = {s.evidence_id: i for i, s in enumerate(sources, 1)}
    answer = "\n".join(
        item["sentence"] + " " + " ".join(f"[来源{numbers[eid]}]" for eid in item["evidence_ids"])
        for item in support
    )
    if conflict:
        trace.append(dict(round=2 if supplement else 1, stage="conflict", reason="concurrent_conflict"))
        answer += "\n同期条款存在冲突，请联系HR核实后执行。"
    return VerifiedResult(
        PolicyResult(outcome="conflict" if conflict else "answered", answer=answer, sources=sources),
        support=support,
        trace=trace,
    )
