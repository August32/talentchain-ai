"""Explicit real-service smoke: run with uv run python -m tests.live_smoke.

Does not print credentials or response bodies. Creates owned chat/match records and removes them.
"""

import asyncio
import json
import logging
import uuid
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, text

from app.ai.bootstrap import bootstrap_ai
from app.ai.llm_gateway import LLMGateway
from app.ai.vanna_engine.engine import seed_samples
from app.ai.vanna_engine.guard import guard_sql
from app.core.database import close_db_and_redis, get_pg_db, get_pg_readonly_db
from app.main import create_app
from app.models.pgsql_models import ChatMessage, ChatSession, JobMatchResult
from app.services import workflow_service


def parse_events(raw):
    result = []
    for part in raw.strip().split("\n\n"):
        lines = part.splitlines()
        result.append((lines[0].removeprefix("event: "), json.loads(lines[1].removeprefix("data: "))))
    return result


async def main():
    logging.getLogger("httpx").setLevel(logging.WARNING)
    evidence = {}
    sessions, match_ids = [], []
    thread = "tc_accept_" + uuid.uuid4().hex
    try:
        assert not LLMGateway(audit=False).mock, "This smoke requires a configured real key"
        await bootstrap_ai()
        evidence["bootstrap"] = "passed"
        await workflow_service.suspend(thread, {"talent_id": 1, "new_level": "L4"})
        assert await workflow_service.decision(thread) is None
        result = await workflow_service.resume(thread, {"talent_id": 1, "new_level": "L3"}, {})
        assert result["new_level"] == "L3"
        assert (await workflow_service.decision(thread))["new_level"] == "L3"
        evidence["postgres_checkpoint_interrupt_resume"] = "passed"
        async for db in get_pg_readonly_db():
            result = await db.execute(text("SELECT current_user"))
            assert result.scalar_one() == "vanna_readonly"
            for sample in seed_samples():
                await db.execute(text(guard_sql(sample["sql"], [1])))
            await db.rollback()
        evidence["readonly_role_and_20_guarded_samples"] = "passed"
        async with AsyncClient(
            transport=ASGITransport(app=create_app()), base_url="http://test", timeout=120
        ) as client:
            response = await client.post(
                "/api/v1/auth/login", json={"username": "hr_demo", "password": "Talent@2026"}
            )
            assert response.status_code == 200
            client.headers["Authorization"] = "Bearer " + response.json()["data"]["access_token"]
            evidence["real_login"] = "passed"
            response = await client.post(
                "/api/v1/talents/semantic-search", json={"query": "政企AI平台开发骨干", "top_k": 3}
            )
            assert response.status_code == 200 and response.json()["data"]["items"]
            evidence["real_embedding_milvus_search"] = "passed"
            response = await client.post("/api/v1/matching/job-to-talents", json={"job_id": 1, "top_k": 1})
            assert response.status_code == 200 and response.json()["data"]["items"]
            match_ids.extend(row["id"] for row in response.json()["data"]["items"])
            evidence["real_match_explanation"] = "passed"
            for path, question in [
                ("/ask-data/stream", "统计各部门在职员工与外部储备人才数量分布"),
                ("/kb/chat/stream", "员工每年需要完成多少培训学时？"),
            ]:
                response = await client.post("/api/v1" + path, json={"question": question})
                assert response.status_code == 200
                stream = parse_events(response.text)
                sessions.append(stream[0][1]["session_id"])
                assert stream[-1][0] == "done", [(n, d.get("code")) for n, d in stream]
                if path.startswith("/ask-data"):
                    assert any(n == "chart_data" and d["rows"] for n, d in stream)
                    ids = stream[0][1]
                    for format in ("docx", "pdf"):
                        exported = await client.post(
                            "/api/v1/ask-data/export",
                            json={
                                **{k: ids[k] for k in ("session_id", "message_id")},
                                "export_format": format,
                                "report_title": "人才统计核验报告",
                            },
                        )
                        assert exported.status_code == 200 and len(exported.content) > 1000
                    evidence["real_vanna_sse_and_exports"] = "passed"
                else:
                    assert any(n == "citations" and d["citations"] for n, d in stream)
                    evidence["real_rerank_policy_stream"] = "passed"
        evidence["status"] = "passed"
    except Exception as exc:
        evidence["status"] = "failed"
        evidence["failure_type"] = type(exc).__name__
        print(json.dumps(evidence, ensure_ascii=False))
        raise SystemExit(1) from None
    finally:
        async for db in get_pg_db():
            if sessions:
                await db.execute(delete(ChatMessage).where(ChatMessage.session_id.in_(sessions)))
                await db.execute(delete(ChatSession).where(ChatSession.id.in_(sessions)))
            if match_ids:
                await db.execute(delete(JobMatchResult).where(JobMatchResult.id.in_(match_ids)))
            await db.commit()

        async def cleanup():
            async with workflow_service.checkpointer() as saver:
                await saver.adelete_thread(thread)

        await workflow_service._run(cleanup)
        await close_db_and_redis()
        target = Path(__file__).parent / "evidence" / "live-smoke.json"
        target.parent.mkdir(exist_ok=True)
        target.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(evidence, ensure_ascii=False))


if __name__ == "__main__":
    asyncio.run(main())
