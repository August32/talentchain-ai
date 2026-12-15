"""Acceptance of implemented guards, not proof of the missing live execution chain."""

import pytest
from pydantic import BaseModel
from sqlalchemy import select

from app.ai.llm_gateway import LLMGateway
from app.core.config import Settings
from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import ModelRoute, RoleRule, UserRoleBinding
from app.schemas.access import AccessRuleInput
from app.services.access.engine import AccessService
from app.services.access.management import initialize_role
from app.services.model_routes.routing import Registry


class Result(BaseModel):
    value: int


@pytest.mark.parametrize("entry", ["structured", "stream", "embed", "rerank"])
async def test_all_live_gateway_entries_block_before_network(monkeypatch, entry):
    calls = []

    def forbidden_network(*args, **kwargs):
        calls.append(True)
        raise AssertionError("Network client must never be constructed")

    monkeypatch.setenv("OPENAI_API_KEY", "synthetic-not-a-real-key")
    monkeypatch.setenv("RERANK_API_KEY", "synthetic-not-a-real-key")
    monkeypatch.setenv("RERANK_BASE_URL", "https://private.invalid")
    monkeypatch.setattr("app.ai.llm_gateway.AsyncOpenAI", forbidden_network)
    monkeypatch.setattr("app.ai.llm_gateway.httpx.AsyncClient", forbidden_network)
    gateway = LLMGateway(settings=Settings(ai_mock_mode="false"), audit=False)
    with pytest.raises(AppException) as exc:
        if entry == "structured":
            await gateway.structured("resume_parse", {"data": "synthetic"}, Result, mock_data={"value": 1})
        elif entry == "stream":
            async for _ in gateway.stream("policy_rag", {"question": "synthetic"}):
                pytest.fail("Blocked stream must not emit content")
        elif entry == "embed":
            await gateway.embed(["synthetic sensitive input"])
        else:
            await gateway.rerank("synthetic", [{"chunk_text": "synthetic sensitive source"}])
    assert exc.value.code == 50302
    assert calls == []


async def test_probe_zero_network_and_write_replay_reauthorizes(world, monkeypatch):
    token = create_access_token(
        user_id=2, username="hr2", display_name="Synthetic HR", role_code="hr", auth_epoch=1
    )[0]
    async with world.mysql() as db, world.pg() as pg:
        boot = AccessService(db, pg, decode_access_token(token), "m4-acceptance")
        role = await initialize_role(
            boot,
            "acceptance_operator",
            [
                AccessRuleInput(
                    resource="operations", action=action, scope_type="all", effect="allow", targets=[]
                )
                for action in ("read", "manage")
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        await db.commit()
        role_id = role.id
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "m4-acceptance"
    world.app.state.model_endpoint_registry = Registry(
        [
            dict(
                endpoint_ref="synthetic_cloud",
                label="Synthetic cloud",
                domain="cloud",
                capabilities=["chat"],
                models=["synthetic-model"],
                available=True,
            )
        ]
    )
    headers = {"Authorization": "Bearer " + token, "Idempotency-Key": "acceptance-intent"}
    body = dict(
        route=dict(
            scenario="synthetic",
            data_class="public",
            capability="chat",
            endpoint_ref="synthetic_cloud",
            model_name="synthetic-model",
            priority=0,
            status="active",
        )
    )
    response = await world.client.put("/api/v1/admin/model-routes", headers=headers, json=body)
    assert response.status_code == 200, response.text
    route_id = response.json()["data"]["id"]
    repeated = await world.client.put("/api/v1/admin/model-routes", headers=headers, json=body)
    assert repeated.status_code == 200 and repeated.json()["data"]["id"] == route_id

    calls = []

    def forbidden_network(*args, **kwargs):
        calls.append(True)
        raise AssertionError("Probe may not instantiate an upstream network client")

    # The ASGI client is already constructed; only future upstream clients are forbidden.
    monkeypatch.setattr("app.ai.llm_gateway.AsyncOpenAI", forbidden_network)
    monkeypatch.setattr("app.ai.llm_gateway.httpx.AsyncClient", forbidden_network)
    for mode, expected in (("simulated", "succeeded"), ("live", "blocked")):
        response = await world.client.post(
            f"/api/v1/admin/model-routes/{route_id}/probe", headers=headers, json={"mode": mode}
        )
        assert response.status_code == 200, response.text
        assert response.json()["data"]["status"] == expected
        assert "private.invalid" not in response.text and "synthetic-not-a-real-key" not in response.text
    assert calls == []
    # Current deny must take precedence over both the role's allow and a stored receipt.
    async with world.mysql() as db:
        db.add(
            RoleRule(
                role_id=role_id, resource="operations", action="manage", effect="deny", scope_type="all"
            )
        )
        await db.commit()
    response = await world.client.put("/api/v1/admin/model-routes", headers=headers, json=body)
    assert response.status_code == 403, response.text
    response = await world.client.post(
        f"/api/v1/admin/model-routes/{route_id}/probe", headers=headers, json={"mode": "simulated"}
    )
    assert response.status_code == 403
    response = await world.request("GET", "/admin/model-routes")
    assert response.status_code == 200 and response.json()["data"]["can_manage"] is False
    async with world.mysql() as db:
        assert len((await db.scalars(select(ModelRoute))).all()) == 1
