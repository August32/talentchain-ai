import asyncio
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from pydantic import BaseModel

from app.core.exceptions import AppException
from app.models.governance import BudgetBatch, ModelRoute
from app.models.model_execution import ModelExecutionApproval
from app.services.model_routes.execution import RoutedExecution, digest
from app.services.model_routes.routing import AuthorizedInputs, Registry


async def test_competing_budget_only_one_reaches_transport(world):
    payload = dict(question="synthetic", history=[], tools=[], derived=[])
    async with world.mysql() as db:
        approval_id, _ = await setup(db, payload, attempts=1)
        approval = await db.get(ModelExecutionApproval, approval_id)
        approval.scope = {**approval.scope, "input_limit": 1000000, "output_limit": 0, "cost_limit": "6"}
        await db.commit()
    choices = registry().choices()
    choices[0].price.input_per_million = "6"
    choices[0].price.output_per_million = "0"
    entered, finish = asyncio.Event(), asyncio.Event()
    calls = []

    async def transport(*args):
        calls.append(True)
        entered.set()
        await finish.wait()
        return dict(data={"value": 1}, input_tokens=1, output_tokens=0)

    def execution(key):
        return RoutedExecution(
            world.mysql, Registry(choices), {"local": transport}, authority, 2, approval_id, key
        )

    first = asyncio.create_task(execution("first").execute("test", "chat", payload, Result.model_validate))
    await asyncio.wait_for(entered.wait(), 5)
    try:
        with pytest.raises(AppException):
            await execution("second").execute("test", "chat", payload, Result.model_validate)
        assert calls == [True]
    finally:
        finish.set()
        await first
    await execution("first").execute("test", "chat", payload, Result.model_validate)
    assert calls == [True]


class Result(BaseModel):
    value: int


async def setup(db, payload, attempts=2, level="sensitive"):
    batch = BudgetBatch(
        approver_id=1, unit_price=1, currency="CNY", budget=10, reserved=0, spent=0, status="approved"
    )
    db.add(batch)
    await db.flush()
    approval = ModelExecutionApproval(
        batch_id=batch.id,
        actor_id=2,
        payload_digest=digest(payload),
        expires_at=datetime.now(UTC) + timedelta(hours=1),
        scope=dict(
            scene="test",
            capability="chat",
            data_class=level,
            attempts=attempts,
            input_limit=10000,
            output_limit=1000,
            cost_limit="10",
            endpoints=["local"],
            models=["m"],
        ),
    )
    db.add(approval)
    db.add(
        ModelRoute(
            scenario="test",
            data_class=level,
            capability="chat",
            endpoint_ref="local",
            model_name="m",
            priority=0,
            status="active",
        )
    )
    await db.commit()
    return approval.id, batch.id


def registry():
    return Registry(
        [
            dict(
                endpoint_ref="local",
                label="Synthetic",
                domain="local",
                capabilities=["chat"],
                models=["m"],
                available=True,
                price=dict(currency="CNY", input_per_million="1", output_per_million="1"),
            )
        ]
    )


async def authority(payload):
    # Test owner verifies the complete payload including history and derived values.
    assert set(payload) == {"question", "history", "tools", "derived"}
    return AuthorizedInputs(("public", "internal", "sensitive", "sensitive"), True)


async def test_batch_call_slots_survive_money_settlement_and_new_executor(world):
    payload = dict(question="synthetic", history=[], tools=[], derived=[])
    async with world.mysql() as db:
        approval_id, _ = await setup(db, payload, attempts=2)
        approval = await db.get(ModelExecutionApproval, approval_id)
        approval.scope = {**approval.scope, "batch_call_limit": 3}
        await db.commit()
    calls = []

    async def transport(*args):
        calls.append(True)
        return dict(data={"value": 1}, input_tokens=1, output_tokens=1)

    def execution(key):
        return RoutedExecution(
            world.mysql, registry(), {"local": transport}, authority, 2, approval_id, key
        )

    await execution("count-first").execute("test", "chat", payload, Result.model_validate)
    # Two slots stay charged even when the first attempt succeeded and money settled.
    with pytest.raises(AppException, match="调用次数"):
        await execution("count-second").execute("test", "chat", payload, Result.model_validate)
    await execution("count-first").execute("test", "chat", payload, Result.model_validate)
    assert len(calls) == 1


async def test_execution_repair_budget_and_replay(world):
    payload = dict(question="synthetic", history=[], tools=[], derived=[])
    async with world.mysql() as db:
        approval_id, batch_id = await setup(db, payload)
    calls = []

    async def transport(model, capability, data, repair):
        calls.append(repair)
        return dict(data={"value": 7} if repair else {"invalid": True}, input_tokens=10, output_tokens=2)

    execution = RoutedExecution(
        world.mysql, registry(), {"local": transport}, authority, 2, approval_id, "call"
    )
    assert (await execution.execute("test", "chat", payload, Result.model_validate)).value == 7
    assert (await execution.execute("test", "chat", payload, Result.model_validate)).value == 7
    assert calls == [False, True]
    async with world.mysql() as db:
        batch = await db.get(BudgetBatch, batch_id)
        assert batch.reserved == 0 and batch.spent == Decimal("0.000024")
    with pytest.raises(AppException):
        await execution.execute("test", "chat", {**payload, "history": ["forged"]}, Result.model_validate)
    assert len(calls) == 2


async def test_gateway_uses_durable_execution(world):
    from app.ai.llm_gateway import LLMGateway
    from app.ai.prompts import render_prompt
    from app.core.config import Settings

    payload = {
        "data": {"synthetic": True},
        "images": None,
        "response_format": {"type": "json_object"},
        "preference": None,
        "prompt": render_prompt(
            "structured", {"synthetic": True, "output_schema": Result.model_json_schema()}
        ),
        "max_tokens": 4096,
        "temperature": 0.1,
    }
    async with world.mysql() as db:
        approval_id, _ = await setup(db, payload)
        approval = await db.get(ModelExecutionApproval, approval_id)
        approval.scope = {**approval.scope, "scene": "structured", "output_limit": 4096}
        route = await db.get(ModelRoute, 1)
        route.scenario = "structured"
        await db.commit()

    async def authorize(data):
        assert data == payload
        return AuthorizedInputs(("sensitive",), True)

    async def transport(*args):
        return dict(data={"value": 3}, input_tokens=1, output_tokens=1)

    execution = RoutedExecution(
        world.mysql, registry(), {"local": transport}, authorize, 2, approval_id, "gateway"
    )
    gateway = LLMGateway(settings=Settings(ai_mock_mode="false"), audit=False, execution=execution)
    assert (
        await gateway.structured("structured", {"synthetic": True}, Result, mock_data={"value": 0})
    ).value == 3


async def test_invalid_draft_is_quarantined_and_cannot_be_replayed_as_valid(world):
    from sqlalchemy import select

    from app.models.model_execution import ModelDispatch

    payload = dict(question="synthetic", history=[], tools=[], derived=[])
    async with world.mysql() as db:
        approval_id, _ = await setup(db, payload, attempts=1)
    calls = []

    async def transport(*args):
        calls.append(True)
        return dict(data={"missing_required_value": True}, input_tokens=2, output_tokens=2)

    execution = RoutedExecution(world.mysql, registry(), {"local": transport}, authority,
                                2, approval_id, "quarantined")
    with pytest.raises(AppException, match="草稿已隔离"):
        await execution.execute("test", "chat", payload, Result.model_validate)
    async with world.mysql() as db:
        row = await db.scalar(select(ModelDispatch).where(ModelDispatch.call_key == "quarantined"))
        assert row.status == "failed" and row.result["review_required"]
        assert row.result["unvalidated_draft"] == {"missing_required_value": True}
        assert row.result["validation_errors"][0]["location"] == ["value"]
    with pytest.raises(AppException):
        await execution.execute("test", "chat", payload, Result.model_validate)
    assert calls == [True]


async def test_sensitive_timeout_retains_reservation_and_no_cloud(world):
    payload = dict(question="synthetic", history=[], tools=[], derived=[])
    async with world.mysql() as db:
        approval_id, batch_id = await setup(db, payload)
    calls = []

    async def local(*args):
        calls.append("local")
        raise TimeoutError

    async def cloud(*args):
        calls.append("cloud")
        raise AssertionError

    execution = RoutedExecution(
        world.mysql, registry(), {"local": local, "cloud": cloud}, authority, 2, approval_id, "timeout"
    )
    for _ in range(2):
        with pytest.raises(AppException):
            await execution.execute("test", "chat", payload, Result.model_validate)
    assert calls == ["local"]
    async with world.mysql() as db:
        assert (await db.get(BudgetBatch, batch_id)).reserved > 0


async def test_fixed_live_probe_uses_approved_chain_and_replay(world):
    from types import SimpleNamespace

    from app.ai.prompts import render_prompt
    from app.schemas.model_routes import ModelProbeInput
    from app.services.model_routes.api import probe_route

    payload = {"prompt": render_prompt("model_probe", {}), "max_tokens": 8}
    async with world.mysql() as db:
        approval_id, batch_id = await setup(db, payload)
    calls = []

    async def authorize(value):
        assert value == payload
        return AuthorizedInputs(("sensitive",), True)

    async def transport(*args):
        calls.append(True)
        return dict(data="OK", input_tokens=1, output_tokens=1)

    class Access:
        space = "synthetic"
        user = SimpleNamespace(id=2)

        async def refresh(self):
            pass

        async def authorize(self, resource, action):
            assert (resource, action) == ("operations", "manage")

    async with world.mysql() as db:
        ctx = SimpleNamespace(mysql=db, access=Access(), model_endpoint_registry=registry())
        ctx.model_execution_factory = lambda context, code, agent: RoutedExecution(
            world.mysql, registry(), {"local": transport}, authorize, 2, approval_id, context.model_call_key
        )
        for _ in range(2):
            response = await probe_route(
                ctx,
                1,
                ModelProbeInput(mode="live", budget_batch_id=batch_id),
                "stable-probe",
                "/api/v1/admin/model-routes/1/probe",
            )
            assert response.status == "succeeded"
        assert calls == [True]
