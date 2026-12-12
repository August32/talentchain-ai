import json
import math
import re
from collections import Counter

from app.ai.llm_gateway import LLMGateway

REFUSAL = "当前企业制度知识库中未检索到相关规定条款，请联系 HR 部门核实。"


def allowed_levels(role: str):
    return {
        "employee": ["public"],
        "hr": ["public", "hr"],
        "executive": ["public", "hr", "executive"],
        "admin": ["public", "hr", "executive"],
    }[role]


def policy_sources(selected):
    return [
        {
            "source_id": i + 1,
            "doc_title": c["doc_title"],
            "section_title": c["section_title"],
            "chunk_text": c["chunk_text"],
        }
        for i, c in enumerate(selected)
    ]


class PolicyRAG:
    def __init__(self, gateway: LLMGateway):
        self.gateway = gateway

    async def retrieve(self, vectors, question, role, document_ids):
        if not document_ids:
            return []
        filter = (
            "visibility_level in "
            + json.dumps(allowed_levels(role))
            + " and kb_doc_id in "
            + json.dumps(document_ids)
        )
        fields = ["chunk_id", "kb_doc_id", "visibility_level", "doc_title", "section_title", "chunk_text"]
        embedding = (await self.gateway.embed([question]))[0]
        semantic = await vectors.search(
            "col_policy_chunks", embedding, filter=filter, limit=15, fields=fields
        )
        corpus = await vectors.query("col_policy_chunks", filter=filter, fields=fields)

        # BM25 lexical channel; Chinese character bigrams avoid an extra tokenizer dependency.
        def tokens(text):
            return re.findall(r"[a-z0-9_]+|[\u4e00-\u9fff]{1,2}", text.lower())

        counters = [Counter(tokens(c["chunk_text"])) for c in corpus]
        average = sum(sum(c.values()) for c in counters) / max(1, len(counters))
        scores = []
        for chunk, counts in zip(corpus, counters, strict=True):
            score = 0
            for word in set(tokens(question)):
                frequency = counts[word]
                df = sum(word in c for c in counters)
                idf = math.log(1 + (len(corpus) - df + 0.5) / (df + 0.5))
                score += (
                    idf
                    * frequency
                    * 2.5
                    / (frequency + 1.5 * (0.25 + 0.75 * sum(counts.values()) / (average or 1)))
                )
            scores.append((score, chunk))
        lexical = [chunk for score, chunk in sorted(scores, key=lambda x: -x[0])[:10] if score > 0]
        return list({c["chunk_id"]: c for c in [*semantic, *lexical]}.values())

    async def select(self, question, chunks):
        ranked = await self.gateway.rerank(question, chunks)
        selected = [chunks[i] for i, score in ranked if score >= 0.35][:5]
        citations = [
            {
                "kb_doc_id": c["kb_doc_id"],
                "doc_title": c["doc_title"],
                "section_title": c["section_title"],
                "snippet": c["chunk_text"],
            }
            for c in selected
        ]
        return selected, citations

    async def answer_from_chunks(self, question, chunks):
        selected, citations = await self.select(question, chunks)
        if not selected:
            return REFUSAL, []
        answer = "".join(
            [
                text
                async for text in self.gateway.stream(
                    "policy_rag",
                    {"question": question, "retrieved_chunks_with_id": policy_sources(selected)},
                    mock_text=selected[0]["chunk_text"] + " [来源1]",
                )
            ]
        )
        return answer, citations
