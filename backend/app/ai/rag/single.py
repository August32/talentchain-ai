"""Single-round hybrid retrieval over already authorized authoritative chunks."""

import math
import re
from collections import Counter

from app.core.exceptions import AppException, ErrorCode
from app.schemas.knowledge import PolicyResult


def tokens(text):
    return re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]", text.lower())


def rewrite(question, history):
    if re.search(r"这|那|也|一样|上述|外派", question):
        previous = next((h["content"] for h in reversed(history) if h["role"] == "user"), "")
        if previous:
            return previous + "\n追问：" + question
    return question


def quote_sources(sources):
    # A source may contain multiple lines; bind every emitted line to its citation.
    return "\n".join(
        f"{line.strip()} [来源{index}]"
        for index, source in enumerate(sources, 1)
        for line in source.snippet.splitlines()
        if line.strip()
    )


class SingleRound:
    def __init__(self, gateway, trace=None, retrieval_round=1, before_call=None):
        self.gateway = gateway
        self.trace = trace if trace is not None else []
        self.retrieval_round = retrieval_round
        self.before_call = before_call

    async def authorize(self):
        if self.before_call is not None:
            await self.before_call()

    def record(self, stage, reason):
        self.trace.append(dict(round=self.retrieval_round, stage=stage, reason=reason))

    async def retrieve(self, question, history, chunks, semantic_ids=None):
        if not chunks:
            return []
        queries = list(dict.fromkeys([question, rewrite(question, history)]))
        vectors = None
        if semantic_ids is None:
            await self.authorize()
            vectors = await self.gateway.embed([c["chunk_text"] for c in chunks] + queries)
        corpus = [Counter(tokens(c["chunk_text"])) for c in chunks]
        avg = sum(sum(c.values()) for c in corpus) / len(corpus) or 1
        fused = Counter()
        for qi, query in enumerate(queries):
            qv = vectors[len(chunks) + qi] if vectors else None

            def cosine(v, qv=qv):
                denominator = math.sqrt(sum(x * x for x in v) * sum(x * x for x in qv))
                return sum(a * b for a, b in zip(v, qv, strict=True)) / denominator if denominator else 0

            semantic = (
                sorted(range(len(chunks)), key=lambda i: -cosine(vectors[i]))[:10]
                if semantic_ids is None
                else [
                    i
                    for hit in semantic_ids[qi]
                    for i, c in enumerate(chunks)
                    if c["source"].chunk_id == hit
                ]
            )
            lexical = []
            for i, counts in enumerate(corpus):
                score = 0
                for word in set(tokens(query)):
                    df = sum(word in c for c in corpus)
                    tf = counts[word]
                    score += (
                        math.log(1 + (len(corpus) - df + 0.5) / (df + 0.5))
                        * tf
                        * 2.5
                        / (tf + 1.5 * (0.25 + 0.75 * sum(counts.values()) / avg))
                    )
                if score:
                    lexical.append((score, i))
            for channel in (semantic, [i for _, i in sorted(lexical, reverse=True)[:10]]):
                for rank, i in enumerate(channel, 1):
                    fused[i] += 1 / (60 + rank)
        candidates = [chunks[i] for i, _ in fused.most_common(20)]
        if len(candidates) < len(chunks):
            self.record("retrieval", "not_retrieved")
        await self.authorize()
        ranked = await self.gateway.rerank(question, candidates)
        if any(not math.isfinite(score) or score < 0.35 for _, score in ranked):
            self.record("rerank", "rerank_below_threshold")
        if sum(math.isfinite(score) and 0.35 <= score <= 1 for _, score in ranked) > 5:
            self.record("rerank", "top_k_limit")
        return [
            (candidates[i], score)
            for i, score in ranked
            if 0 <= i < len(candidates) and math.isfinite(score) and 0.35 <= score <= 1
        ][:5]

    async def answer(self, question, history, chunks, semantic_ids=None):
        try:
            selected = await self.retrieve(question, history, chunks, semantic_ids)
            expanded = []
            for child, score in selected:
                parent = child.get("parent")
                if parent:
                    await self.authorize()
                    ranked_parent = await self.gateway.rerank(question, [parent])
                    parent_score = next((s for i, s in ranked_parent if i == 0 and 0.35 <= s <= 1), None)
                    if parent_score is not None:
                        self.record("parent", "selected")
                        expanded.append((parent, parent_score))
                        continue
                if parent:
                    self.record("parent", "parent_below_threshold")
                expanded.append((child, score))
            selected = list({c["source"].evidence_id: (c, s) for c, s in expanded}.values())
        except AppException as exc:
            if exc.code == ErrorCode.FORBIDDEN:
                raise
            self.record("retrieval", "service_unavailable")
            return PolicyResult(
                outcome="service_unavailable", answer="制度检索暂时不可用，请稍后重试。", sources=[]
            )
        except Exception:
            self.record("retrieval", "service_unavailable")
            return PolicyResult(
                outcome="service_unavailable", answer="制度检索暂时不可用，请稍后重试。", sources=[]
            )
        if not selected:
            return PolicyResult(
                outcome="no_evidence",
                answer="在当前可查的有效制度中，未找到能支持该结论的条款。",
                sources=[],
            )
        # Extractive first release: every sentence is the exact located source text.
        sources = [c["source"].model_copy(update={"score": score}) for c, score in selected]
        return PolicyResult(
            outcome="answered",
            answer=quote_sources(sources),
            sources=sources,
        )
