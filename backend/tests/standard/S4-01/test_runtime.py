from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from sqlalchemy import func, select

from app.core.exceptions import AppException
from app.models.governance import BudgetBatch
from app.models.model_execution import ModelDispatch
from app.services.model_routes import runtime


async def test_runtime_read_never_opens_budget_and_requires_operations_role(
    world, monkeypatch, operations_policy
):
    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    world.app.state.access_space_key = "synthetic-runtime"
    world.app.state.access_policy_ready = True
    monkeypatch.setattr(runtime, "configured", lambda: True)
    response = await world.request("GET", "/admin/model-runtime", role="admin")
    assert response.status_code == 200 and response.json()["data"]["budget"] is None
    denied = await world.request("GET", "/admin/model-runtime", role="employee")
    assert denied.status_code == 403
    async with world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(BudgetBatch)) == 0


async def test_explicit_future_budget_stop_and_replay_do_not_renew(world, monkeypatch, operations_policy):
    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    world.app.state.access_space_key = "synthetic-runtime"
    world.app.state.access_policy_ready = True
    monkeypatch.setattr(runtime, "configured", lambda: True)
    monkeypatch.setattr(runtime, "mode", lambda: "real")
    world.client.headers["Idempotency-Key"] = "local-fixture-budget-only"
    body = {"budget": "2.50", "call_limit": 30, "confirmed": True}
    missing = await world.request(
        "POST", "/admin/model-runtime/budgets", role="admin", json={**body, "confirmed": False}
    )
    assert missing.status_code == 400 and missing.json()["code"] == 40001
    created = await world.request("POST", "/admin/model-runtime/budgets", role="admin", json=body)
    assert created.status_code == 200, created.text
    assert created.json()["data"]["budget"]["calls_claimed"] == 0
    assert created.json()["data"]["budget"]["budget"] == "2.50"
    stopped = await world.request(
        "POST", "/admin/model-runtime/stop", role="admin", json={"confirmed": True}
    )
    assert stopped.status_code == 200 and stopped.json()["data"]["budget"]["status"] == "stopped"
    replay = await world.request("POST", "/admin/model-runtime/budgets", role="admin", json=body)
    assert replay.status_code == 200 and replay.json()["data"]["budget"]["status"] == "stopped"
    async with world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(BudgetBatch)) == 1
        assert await db.scalar(select(func.count()).select_from(ModelDispatch)) == 0


async def test_real_executor_without_budget_never_constructs_transport(world, monkeypatch):
    from app.core import standard

    monkeypatch.setattr(runtime, "configured", lambda: True)
    monkeypatch.setattr(runtime, "policy", lambda: {"approved_users": ["synthetic-test"]})
    monkeypatch.setattr(standard, "validate", lambda *args: None)

    def forbidden_transport(**kwargs):
        pytest.fail("No budget: transport must not even be constructed")

    monkeypatch.setattr(runtime, "OfficialChatTransport", forbidden_transport)
    async with world.mysql() as db:
        ctx = SimpleNamespace(
            mysql=db,
            user=SimpleNamespace(user_id=2, username="synthetic-test"),
            request_id="local-request",
            recheck_access=AsyncMock(),
            access=SimpleNamespace(refresh=AsyncMock(), any_authorized=AsyncMock(return_value=True)),
        )
        executor = runtime.RuntimeExecution(ctx, "skill_training_plan")
        with pytest.raises(AppException, match="等待管理员批准"):
            await executor.execute(
                "training_m7_plan", "chat", {"prompt": "synthetic", "max_tokens": 8}, str
            )
        assert await db.scalar(select(func.count()).select_from(ModelDispatch)) == 0


def test_real_and_demo_collections_never_mix(monkeypatch):
    from app.services.model_routes import indexes

    monkeypatch.setattr(indexes, "mode", lambda: "real")
    assert indexes.collection("col_talent_resumes").startswith("col_talent_resumes_real_")
    monkeypatch.setattr(indexes, "mode", lambda: "demo")
    assert indexes.collection("col_talent_resumes") == "col_talent_resumes"


async def test_normal_executor_uses_durable_budget_and_replay(world, monkeypatch, operations_policy):
    from pydantic import BaseModel

    from app.core import standard

    class Answer(BaseModel):
        value: int

    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    world.app.state.access_space_key = "synthetic-runtime"
    world.app.state.access_policy_ready = True
    monkeypatch.setattr(runtime, "configured", lambda: True)
    monkeypatch.setattr(runtime, "mode", lambda: "real")
    monkeypatch.setattr(runtime, "policy", lambda: {"approved_users": ["synthetic-test"]})
    monkeypatch.setattr(runtime, "credentials", lambda: {"base_url": "synthetic", "api_key": "fake"})
    monkeypatch.setattr(standard, "validate", lambda *args: None)
    world.client.headers["Idempotency-Key"] = "controlled-budget-fixture"
    approved = await world.request(
        "POST",
        "/admin/model-runtime/budgets",
        role="admin",
        json={"budget": "5.00", "call_limit": 2, "confirmed": True},
    )
    assert approved.status_code == 200
    calls = []

    def transport(**kwargs):
        async def send(*args):
            calls.append(True)
            return dict(data={"value": 7}, input_tokens=2, output_tokens=2)

        return send

    monkeypatch.setattr(runtime, "OfficialChatTransport", transport)
    async with world.mysql() as db:
        ctx = SimpleNamespace(
            mysql=db,
            user=SimpleNamespace(user_id=2, username="synthetic-test"),
            request_id="controlled-request",
            recheck_access=AsyncMock(),
            access=SimpleNamespace(refresh=AsyncMock(), any_authorized=AsyncMock(return_value=True)),
        )
        executor = runtime.RuntimeExecution(ctx, "skill_training_plan")
        payload = {"prompt": "synthetic", "max_tokens": 8, "derived_source": Answer(value=1)}
        first = await executor.execute("training_m7_plan", "chat", payload, Answer.model_validate)
        repeated = await executor.execute("training_m7_plan", "chat", payload, Answer.model_validate)
        assert first.value == repeated.value == 7 and calls == [True]
        await executor.execute(
            "training_m7_plan", "chat", {**payload, "prompt": "second"}, Answer.model_validate
        )
        with pytest.raises(AppException, match="调用次数"):
            await executor.execute(
                "training_m7_plan", "chat", {**payload, "prompt": "third"}, Answer.model_validate
            )
        assert calls == [True, True]
        await db.rollback()
        batch_id = approved.json()["data"]["budget"]["batch_id"]
        changed = await world.request(
            "POST",
            "/admin/model-runtime/call-limit",
            role="admin",
            json={"batch_id": batch_id, "call_limit": 100, "confirmed": True},
        )
        assert changed.status_code == 200, changed.text
        value = changed.json()["data"]["budget"]
        assert value["call_limit"] == 100 and value["calls_claimed"] == 2
        assert value["budget"] == "5.000000" and value["status"] == "approved"
        await executor.execute(
            "training_m7_plan", "chat", {**payload, "prompt": "third"}, Answer.model_validate
        )
        assert calls == [True, True, True]
        await db.rollback()
        unlimited = await world.request(
            "POST",
            "/admin/model-runtime/call-limit",
            role="admin",
            json={"batch_id": batch_id, "call_limit": None, "confirmed": True},
        )
        assert unlimited.status_code == 200, unlimited.text
        u_value = unlimited.json()["data"]["budget"]
        assert u_value["call_limit"] is None and u_value["status"] == "approved"
        await executor.execute(
            "training_m7_plan", "chat", {**payload, "prompt": "fourth"}, Answer.model_validate
        )
        assert calls == [True, True, True, True]


async def test_runtime_embedding_cache_reuses_identical_payload(world, monkeypatch, operations_policy):
    from app.core import standard

    runtime._EMBEDDING_CACHE.clear()
    async with world.mysql() as db:
        await operations_policy(db, 1)
        await db.commit()
    world.app.state.access_space_key = "synthetic-runtime"
    world.app.state.access_policy_ready = True
    monkeypatch.setattr(runtime, "configured", lambda: True)
    monkeypatch.setattr(runtime, "mode", lambda: "real")
    monkeypatch.setattr(runtime, "policy", lambda: {"approved_users": ["synthetic-test"]})
    monkeypatch.setattr(runtime, "credentials", lambda: {"base_url": "synthetic", "api_key": "fake"})
    monkeypatch.setattr(standard, "validate", lambda *args: None)
    world.client.headers["Idempotency-Key"] = "unlimited-embed-cache-fixture"
    approved = await world.request(
        "POST",
        "/admin/model-runtime/budgets",
        role="admin",
        json={"budget": "2.50", "call_limit": None, "confirmed": True},
    )
    assert approved.status_code == 200 and approved.json()["data"]["budget"]["call_limit"] is None
    embed_calls = []

    def cap_transport(**kwargs):
        async def send(*args):
            embed_calls.append(True)
            return dict(data=[[0.1, 0.2, 0.3]], input_tokens=4, output_tokens=0)

        return send

    monkeypatch.setattr(runtime, "OfficialCapabilityTransport", cap_transport)
    async with world.mysql() as db:
        ctx1 = SimpleNamespace(
            mysql=db,
            user=SimpleNamespace(user_id=2, username="synthetic-test"),
            request_id="embed-req-1",
            recheck_access=AsyncMock(),
            access=SimpleNamespace(refresh=AsyncMock(), any_authorized=AsyncMock(return_value=True)),
        )
        ctx2 = SimpleNamespace(
            mysql=db,
            user=SimpleNamespace(user_id=2, username="synthetic-test"),
            request_id="embed-req-2",
            recheck_access=AsyncMock(),
            access=SimpleNamespace(refresh=AsyncMock(), any_authorized=AsyncMock(return_value=True)),
        )
        first = await runtime.RuntimeExecution(ctx1, "skill_job_match").execute(
            "embedding", "embedding", {"texts": ["same-jd"]}, lambda v: v
        )
        second = await runtime.RuntimeExecution(ctx2, "skill_job_match").execute(
            "embedding", "embedding", {"texts": ["same-jd"]}, lambda v: v
        )
        assert first == [[0.1, 0.2, 0.3]] and second == [[0.1, 0.2, 0.3]]
        assert len(embed_calls) == 1
        assert ctx2.recheck_access.await_count == 1


def test_policy_real_projection_names_and_metadata_are_separate(monkeypatch):
    from app.ai.rag.index import target
    from app.core import model_runtime_config
    from app.services.model_routes import indexes

    monkeypatch.setattr(model_runtime_config, "mode", lambda: "real")
    monkeypatch.setattr(indexes, "mode", lambda: "real")
    physical = "standard_m0_col_policy_chunks_g1"
    real = indexes.collection(physical)
    assert real != physical and indexes.collection(real) == real
    assert target() == "policy_vectors:text-embedding-v4"
    monkeypatch.setattr(model_runtime_config, "mode", lambda: "demo")
    assert target() == "policy_vectors"
