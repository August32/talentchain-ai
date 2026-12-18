# ruff: noqa: B023, BLE001
"""Lightweight local P95 concurrency load test against live Standard services.

Measures:
  1. Core business APIs @ 10 / 30 / 50 concurrency (P50 / P95 / P99 / QPS / error rate)
  2. RBAC 403 gate @ 30 concurrency
  3. Milvus 1024-dim HNSW vector retrieval @ 10 / 30 / 50 concurrency + E2E semantic-search
  4. Async Word export pipeline (POST -> Redis Streams worker -> .docx download) @ 3 / 5 / 10 concurrency
  5. Real LLM SSE TTFT & full stream duration @ 3 / 5 concurrency (/policy/stream & /ask-data/stream)

Does not touch Lite or modify frozen evaluation datasets.
"""

import asyncio
import json
import math
import os
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "backend"))

from interview_api import ACCOUNTS

BASE_URL = "http://127.0.0.1:8000"
OUT_DIR = ROOT / ".standard-local/perf"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def percentile(values: list[float], pct: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = max(0, min(len(ordered) - 1, math.ceil(pct * len(ordered)) - 1))
    return round(ordered[idx], 2)


def summarize(name: str, concurrency: int, latencies_ms: list[float], errors: list[str], elapsed_s: float) -> dict:
    total = len(latencies_ms) + len(errors)
    ok = len(latencies_ms)
    return {
        "name": name,
        "concurrency": concurrency,
        "total": total,
        "success": ok,
        "errors": len(errors),
        "error_rate_pct": round((len(errors) / total) * 100, 2) if total else 0.0,
        "qps": round(total / elapsed_s, 2) if elapsed_s > 0 else 0.0,
        "p50_ms": percentile(latencies_ms, 0.50),
        "p95_ms": percentile(latencies_ms, 0.95),
        "p99_ms": percentile(latencies_ms, 0.99),
        "max_ms": round(max(latencies_ms), 2) if latencies_ms else 0.0,
        "elapsed_s": round(elapsed_s, 2),
        "error_samples": errors[:5],
    }


async def login_all(client: httpx.AsyncClient) -> dict[str, dict[str, str]]:
    headers = {}
    for key, info in ACCOUNTS.items():
        resp = await client.post(
            "/api/v1/auth/login",
            json=info,
        )
        resp.raise_for_status()
        token = resp.json()["data"]["access_token"]
        headers[key] = {"Authorization": f"Bearer {token}"}
    return headers


async def ensure_active_budget(client: httpx.AsyncClient, admin_headers: dict[str, str]) -> dict:
    rt = (await client.get("/api/v1/admin/model-runtime", headers=admin_headers)).json()["data"]
    budget = rt.get("budget")
    if budget and budget.get("status") == "approved":
        return rt
    if budget and budget.get("status") in ("expired", "exhausted"):
        stop_resp = await client.post(
            "/api/v1/admin/model-runtime/stop",
            headers=admin_headers,
            json={"confirmed": True},
        )
        stop_resp.raise_for_status()
    create_resp = await client.post(
        "/api/v1/admin/model-runtime/budgets",
        headers={**admin_headers, "Idempotency-Key": f"perf-eval-budget-{datetime.now(UTC):%Y%m%d}"},
        json={"budget": "2.50", "call_limit": 200, "confirmed": True},
    )
    create_resp.raise_for_status()
    return create_resp.json()["data"]


async def run_http_tier(
    client: httpx.AsyncClient,
    name: str,
    concurrency: int,
    total_requests: int,
    make_call,
    expected_status: int = 200,
) -> dict:
    sem = asyncio.Semaphore(concurrency)
    latencies: list[float] = []
    errors: list[str] = []

    async def worker(i: int):
        async with sem:
            t0 = time.perf_counter()
            try:
                resp = await make_call(i)
                dt = (time.perf_counter() - t0) * 1000
                if resp.status_code == expected_status:
                    latencies.append(dt)
                else:
                    errors.append(f"HTTP {resp.status_code}: {resp.text[:120]}")
            except Exception as exc:
                errors.append(f"{type(exc).__name__}: {exc}")

    t_start = time.perf_counter()
    await asyncio.gather(*(worker(i) for i in range(total_requests)))
    return summarize(name, concurrency, latencies, errors, time.perf_counter() - t_start)


async def run_direct_milvus_bench(concurrency_levels: list[int], total_per_tier: int = 150) -> list[dict]:
    """Direct Milvus 1024-dim HNSW retrieval benchmark using a real embedding vector."""
    os.environ["TC_AI_MODE"] = "real"
    from app.ai.rag.vectors import get_vectors
    from app.core.model_runtime_config import MODELS, credentials
    from app.services.model_routes.provider_capabilities import (
        OfficialCapabilityTransport,
    )

    cfg = credentials()
    if not cfg:
        raise RuntimeError("Missing official Standard credentials for embedding query vector")
    embedder = OfficialCapabilityTransport(
        base_url=cfg["base_url"],
        api_key=cfg["api_key"],
        capability="embedding",
        model=MODELS["embedding"],
    )
    emb_res = await embedder(MODELS["embedding"], "embedding", {"texts": ["Python分布式架构与数据治理资深工程师"]})
    query_vec = emb_res["data"][0]

    vs = get_vectors()
    # Warm-up
    for _ in range(5):
        await vs.search("col_talent_resumes", query_vec, limit=10)

    results = []
    for conc in concurrency_levels:
        sem = asyncio.Semaphore(conc)
        latencies: list[float] = []
        errors: list[str] = []

        async def search_once(i: int):
            async with sem:
                col = "col_talent_resumes" if i % 2 == 0 else "col_policy_chunks"
                t0 = time.perf_counter()
                try:
                    hits = await vs.search(col, query_vec, limit=10)
                    dt = (time.perf_counter() - t0) * 1000
                    if isinstance(hits, list):
                        latencies.append(dt)
                    else:
                        errors.append("Non-list vector search response")
                except Exception as exc:
                    errors.append(f"{type(exc).__name__}: {exc}")

        t_start = time.perf_counter()
        await asyncio.gather(*(search_once(i) for i in range(total_per_tier)))
        results.append(summarize("Milvus 1024维 HNSW 向量检索(服务端直连)", conc, latencies, errors, time.perf_counter() - t_start))
    return results


async def run_async_export_bench(client: httpx.AsyncClient, hr_headers: dict[str, str]) -> list[dict]:
    """Benchmark async Word export pipeline at 3 / 5 / 10 concurrency."""
    # First get a fresh live ask-data message under current auth_epoch using standard M8 scope
    resp = await client.post(
        "/api/v1/ask-data/stream",
        headers={**hr_headers, "Idempotency-Key": f"perf-export-seed-{uuid.uuid4().hex[:8]}"},
        json={
            "question": "按部门统计当前在职人才人数与占比分布",
            "scope": {"metric": "structure", "dimension": "department", "population": "active"},
        },
        timeout=60,
    )
    resp.raise_for_status()
    ev = {}
    for frame in resp.text.split("\n\n"):
        if frame.startswith("event: ") and "\ndata: " in frame:
            name, data = frame.split("\ndata: ", 1)
            ev[name[7:]] = json.loads(data)
    meta = ev.get("meta") or {}
    chart = ev.get("chart_data") or {}
    ar = chart.get("analytics_result") or {}
    if not (meta.get("session_id") and meta.get("message_id") and ar.get("query_id")):
        raise RuntimeError(f"Failed to seed live ask-data message for export benchmark: keys={list(ev.keys())}")

    export_body = {
        "session_id": meta["session_id"],
        "message_id": meta["message_id"],
        "query_id": ar["query_id"],
        "export_format": "docx",
    }

    results = []
    for conc in (3, 5, 10):
        submit_lat: list[float] = []
        e2e_lat: list[float] = []
        errors: list[str] = []

        async def export_once(i: int):
            t0 = time.perf_counter()
            try:
                r = await client.post(
                    "/api/v1/ask-data/exports",
                    headers={**hr_headers, "Idempotency-Key": f"perf-exp-{conc}-{i}-{uuid.uuid4().hex[:8]}"},
                    json=export_body,
                    timeout=30,
                )
                dt_submit = (time.perf_counter() - t0) * 1000
                if r.status_code != 200:
                    errors.append(f"submit HTTP {r.status_code}: {r.text[:120]}")
                    return
                submit_lat.append(dt_submit)
                task_id = r.json()["data"]["task_id"]
                deadline = time.perf_counter() + 60
                while time.perf_counter() < deadline:
                    st = await client.get(f"/api/v1/tasks/{task_id}", headers=hr_headers, timeout=15)
                    if st.status_code == 200:
                        status = st.json()["data"]["status"]
                        if status == "succeeded":
                            break
                        if status in ("failed", "canceled"):
                            errors.append(f"task {task_id} {status}")
                            return
                    await asyncio.sleep(0.25)
                else:
                    errors.append(f"task {task_id} timeout")
                    return
                dl = await client.get(f"/api/v1/ask-data/exports/{task_id}/download", headers=hr_headers, timeout=30)
                if dl.status_code != 200 or not dl.content.startswith(b"PK"):
                    errors.append(f"download HTTP {dl.status_code} len={len(dl.content)}")
                    return
                e2e_lat.append((time.perf_counter() - t0) * 1000)
            except Exception as exc:
                errors.append(f"{type(exc).__name__}: {exc}")

        t_start = time.perf_counter()
        await asyncio.gather(*(export_once(i) for i in range(conc)))
        elapsed = time.perf_counter() - t_start
        entry = summarize("异步报告导出(Word端到端含Worker+下载)", conc, e2e_lat, errors, elapsed)
        entry["enqueue_p50_ms"] = percentile(submit_lat, 0.50)
        entry["enqueue_p95_ms"] = percentile(submit_lat, 0.95)
        results.append(entry)
    return results


async def run_sse_bench(client: httpx.AsyncClient, headers_map: dict[str, dict[str, str]]) -> list[dict]:
    """Measure real LLM SSE TTFT (first non-empty delta) & total completion at 3 and 5 concurrency."""
    reviewer_key = next((k for k in headers_map if "review" in k), "hr")
    policy_actors = [headers_map["hr"], headers_map["executive"], headers_map[reviewer_key], headers_map["employee"]]
    ask_actors = [headers_map["hr"], headers_map["executive"], headers_map[reviewer_key]]

    policy_questions = [
        "在职员工每年必须完成多少学时的数字化与AI培训？",
        "年度绩效与数字化人才评定有什么基本要求？",
        "员工参加外部专业培训或认证需要满足什么条件？",
    ]
    ask_questions = [
        "统计当前各部门在职人才分布情况",
        "按部门统计在职员工人数和占比",
    ]

    async def measure_sse(endpoint: str, actor_headers: dict[str, str], body: dict, idem: str):
        t0 = time.perf_counter()
        ttft_ms = None
        done_seen = False
        err_msg = None
        async with client.stream(
            "POST",
            endpoint,
            headers={**actor_headers, "Idempotency-Key": idem},
            json=body,
            timeout=90,
        ) as resp:
            if resp.status_code != 200:
                text = await resp.aread()
                return None, None, f"HTTP {resp.status_code}: {text[:120]!r}"
            event_name = None
            async for line in resp.aiter_lines():
                if line.startswith("event: "):
                    event_name = line[7:].strip()
                elif line.startswith("data: "):
                    raw = line[6:].strip()
                    try:
                        payload = json.loads(raw)
                    except ValueError:
                        payload = {}
                    if event_name == "delta" and payload.get("content") and ttft_ms is None:
                        ttft_ms = (time.perf_counter() - t0) * 1000
                    elif event_name == "done":
                        done_seen = True
                    elif event_name == "error":
                        err_msg = f"SSE error: {payload.get('message') or payload}"
        total_ms = (time.perf_counter() - t0) * 1000
        if err_msg:
            return None, None, err_msg
        if not done_seen or ttft_ms is None:
            return None, None, f"incomplete stream done={done_seen} ttft={ttft_ms}"
        return ttft_ms, total_ms, None

    results = []
    for label, endpoint, actors, questions, tiers in [
        ("制度RAG SSE流式(真实Embedding+Rerank+Qwen)", "/api/v1/policy/stream", policy_actors, policy_questions, [(3, 9), (5, 10)]),
        ("智能问数 SSE流式(真实统计+Qwen事实解读)", "/api/v1/ask-data/stream", ask_actors, ask_questions, [(3, 9), (5, 10)]),
    ]:
        for conc, total_reqs in tiers:
            sem = asyncio.Semaphore(conc)
            ttfts: list[float] = []
            totals: list[float] = []
            errors: list[str] = []

            async def one(i: int):
                async with sem:
                    q = questions[i % len(questions)]
                    body = (
                        {"question": q, "retrieval_mode": "single"}
                        if "policy" in endpoint
                        else {
                            "question": q,
                            "scope": {"metric": "structure", "dimension": "department", "population": "active"},
                        }
                    )
                    actor = actors[i % len(actors)]
                    idem = f"perf-sse-{conc}-{i}-{uuid.uuid4().hex[:8]}"
                    try:
                        ttft, tot, err = await measure_sse(endpoint, actor, body, idem)
                        if err:
                            errors.append(err)
                        else:
                            ttfts.append(ttft)
                            totals.append(tot)
                    except Exception as exc:
                        errors.append(f"{type(exc).__name__}: {exc}")

            t_start = time.perf_counter()
            await asyncio.gather(*(one(i) for i in range(total_reqs)))
            elapsed = time.perf_counter() - t_start
            entry = summarize(label + " [TTFT首字]", conc, ttfts, errors, elapsed)
            entry["full_stream_p50_ms"] = percentile(totals, 0.50)
            entry["full_stream_p95_ms"] = percentile(totals, 0.95)
            entry["full_stream_max_ms"] = round(max(totals), 2) if totals else 0.0
            results.append(entry)
    return results


async def main():
    os.environ.setdefault("TC_STANDARD", "m0")
    limits = httpx.Limits(max_connections=120, max_keepalive_connections=60)
    async with httpx.AsyncClient(base_url=BASE_URL, limits=limits, timeout=60, trust_env=False) as client:
        headers_map = await login_all(client)
        budget_before = await ensure_active_budget(client, headers_map["admin"])
        print("BUDGET_BEFORE:", json.dumps(budget_before["budget"], ensure_ascii=False), flush=True)

        report = {
            "timestamp": datetime.now(UTC).isoformat(),
            "environment": {
                "os": "Windows",
                "target": BASE_URL,
                "ai_mode": budget_before["mode"],
                "models": budget_before["models"],
                "index_status": budget_before["index_status"],
            },
            "budget_before": budget_before["budget"],
            "api_tiers": [],
            "rbac_gate": None,
            "vector_direct": [],
            "vector_e2e": None,
            "async_export": [],
            "sse_real": [],
        }

        part2_only = "--part2-only" in sys.argv
        if not part2_only:
            # Warm-up core APIs
            for _ in range(10):
                await client.get("/api/v1/talents?page=1&page_size=20", headers=headers_map["hr"])
                await client.get(
                    "/api/v1/dashboard/metrics?metric=structure&dimension=department",
                    headers=headers_map["executive"],
                )

            # 1. Core APIs @ 10 / 30 / 50 concurrency (100 reqs each per 07 §5.1 >=100 valid observations)
            for conc in (10, 30, 50):
                r_cap = await run_http_tier(
                    client,
                    "GET /api/v1/capabilities (轻量鉴权能力探针)",
                    conc,
                    100,
                    lambda i: client.get("/api/v1/capabilities", headers=headers_map["hr" if i % 2 == 0 else "executive"]),
                )
                r_talents = await run_http_tier(
                    client,
                    "GET /api/v1/talents (人才台账分页+RBAC字段脱敏)",
                    conc,
                    100,
                    lambda i: client.get("/api/v1/talents?page=1&page_size=20", headers=headers_map["hr" if i % 2 == 0 else "executive"]),
                )
                r_dash = await run_http_tier(
                    client,
                    "GET /api/v1/dashboard/metrics (组织驾驶舱实时聚合)",
                    conc,
                    100,
                    lambda i: client.get(
                        "/api/v1/dashboard/metrics?metric=structure&dimension=department",
                        headers=headers_map["executive" if i % 2 == 0 else "hr"],
                    ),
                )
                r_mixed = await run_http_tier(
                    client,
                    "混合业务查表 (/positions + /approvals + /talents/summary)",
                    conc,
                    100,
                    lambda i: client.get(
                        ["/api/v1/positions", "/api/v1/approvals?page=1&page_size=20", "/api/v1/talents/summary"][i % 3],
                        headers=headers_map["hr"],
                    ),
                )
                for item in (r_cap, r_talents, r_dash, r_mixed):
                    report["api_tiers"].append(item)
                    print(json.dumps(item, ensure_ascii=False), flush=True)

            # 2. RBAC 403 Gate @ 30 concurrency
            rbac = await run_http_tier(
                client,
                "RBAC越权拦截 (employee 访问 /admin/audit-logs -> 403)",
                30,
                100,
                lambda i: client.get("/api/v1/admin/audit-logs", headers=headers_map["employee"]),
                expected_status=403,
            )
            report["rbac_gate"] = rbac
            print(json.dumps(rbac, ensure_ascii=False), flush=True)

            # 3a. Direct Milvus HNSW Vector Retrieval @ 10 / 30 / 50 concurrency
            report["vector_direct"] = await run_direct_milvus_bench([10, 30, 50], total_per_tier=100)
            for item in report["vector_direct"]:
                print(json.dumps(item, ensure_ascii=False), flush=True)

        # 3b. E2E semantic-search API @ 10 concurrency (warm cache 1x first, then 30 reqs across 3 accounts)
        reviewer_key = next((k for k in headers_map if "review" in k), "hr")
        sem_actors = [headers_map["hr"], headers_map["executive"], headers_map[reviewer_key]]
        warm_sem = await client.post(
            "/api/v1/talents/semantic-search",
            headers=sem_actors[0],
            json={"query": "Python 数据治理 架构经验", "top_k": 10},
        )
        print("SEMANTIC_WARM:", warm_sem.status_code, flush=True)
        sem_e2e = await run_http_tier(
            client,
            "POST /api/v1/talents/semantic-search (端到端含Embedding缓存+Milvus+PG权限)",
            10,
            30,
            lambda i: client.post(
                "/api/v1/talents/semantic-search",
                headers=sem_actors[i % len(sem_actors)],
                json={"query": "Python 数据治理 架构经验", "top_k": 10},
            ),
        )
        report["vector_e2e"] = sem_e2e
        print(json.dumps(sem_e2e, ensure_ascii=False), flush=True)

        # 4. Async Word Export @ 3 / 5 / 10 concurrency
        report["async_export"] = await run_async_export_bench(client, headers_map["hr"])
        for item in report["async_export"]:
            print(json.dumps(item, ensure_ascii=False), flush=True)

        # 5. Real LLM SSE @ 3 / 5 concurrency
        report["sse_real"] = await run_sse_bench(client, headers_map)
        for item in report["sse_real"]:
            print(json.dumps(item, ensure_ascii=False), flush=True)

        budget_after = (await client.get("/api/v1/admin/model-runtime", headers=headers_map["admin"])).json()["data"]
        report["budget_after"] = budget_after["budget"]
        print("BUDGET_AFTER:", json.dumps(budget_after["budget"], ensure_ascii=False), flush=True)

        out_name = "p95-part2-20261218.json" if part2_only else "p95-results-20261218.json"
        out_path = OUT_DIR / out_name
        out_path.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
        print("SAVED:", str(out_path), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
