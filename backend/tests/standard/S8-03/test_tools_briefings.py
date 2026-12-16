import pytest
import pytest_asyncio
from sqlalchemy import select

from app.core.security import create_access_token, decode_access_token
from app.models.assistant import AssistantState
from app.models.governance import AuthEpoch, UserRoleBinding
from app.models.mysql_models import AuditLog, SkillComponent
from app.models.pgsql_models import TalentArchive
from app.schemas.access import AccessRuleInput
from app.services.access.engine import AccessService
from app.services.access.management import initialize_role


@pytest_asyncio.fixture
async def tools_world(world):
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    async with world.mysql() as db, world.pg() as pg:
        access = AccessService(db, pg, decode_access_token(token), "assistant-test")
        role = await initialize_role(
            access,
            "m8_tools",
            [
                AccessRuleInput(resource=r, action="read", scope_type="all", effect="allow", targets=[])
                for r in ("talent_archive", "analytics", "position_matching", "policy_kb")
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "assistant-test"
    return world, token


async def test_four_tools_scoped_and_audited_without_model(tools_world):
    world, _ = tools_world
    for tool, query in [
        ("search_talent", "研发"),
        ("search_job", "AI"),
        ("search_policy", "制度"),
        ("query_metrics", '{"metric":"structure"}'),
    ]:
        response = await world.request("POST", "/mcp/call", json={"tool": tool, "query": query, "limit": 2})
        assert response.status_code == 200, response.text
        data = response.json()["data"]
        assert data["tool"] == tool and data["call_id"]
        async with world.mysql() as db:
            audit = await db.scalar(select(AuditLog).where(AuditLog.request_id == data["call_id"]))
            assert audit.action == "mcp_read_allowed"
        if tool == "search_talent":
            assert len(data["items"]) == 2
            assert all("phone" not in row and "radar_scores" not in row for row in data["items"])
        if tool == "query_metrics":
            assert data["items"][0]["scope"]["metric"] == "structure"
    bad = await world.request("POST", "/mcp/call", json={"tool": "trace_graph", "query": "x"})
    assert bad.status_code == 400
    bad = await world.request(
        "POST", "/mcp/call", json={"tool": "query_metrics", "query": '{"metric":"structure","user_id":1}'}
    )
    assert bad.status_code == 400
    bad = await world.request(
        "POST", "/mcp/call", json={"tool": "search_talent", "query": '{"scope":"all"}'}
    )
    assert bad.status_code == 400


async def test_disabled_expired_and_cross_role_refused(tools_world):
    world, token = tools_world
    foreign = await world.request(
        "POST", "/mcp/call", role="employee", json={"tool": "search_talent", "query": "研发"}
    )
    assert foreign.status_code == 403
    async with world.mysql() as db:
        skill = await db.scalar(
            select(SkillComponent).where(SkillComponent.skill_code == "skill_semantic_search")
        )
        skill.is_enabled = 0
        await db.commit()
    denied = await world.request("POST", "/mcp/call", json={"tool": "search_talent", "query": "研发"})
    assert denied.status_code == 423 and denied.json()["code"] == 42301, denied.text
    async with world.mysql() as db:
        audits = (await db.scalars(select(AuditLog).where(AuditLog.action == "mcp_read_denied"))).all()
        assert audits
        epoch = await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
        epoch.epoch += 1
        await db.commit()
    expired = await world.client.post(
        "/api/v1/mcp/call",
        headers={"Authorization": "Bearer " + token},
        json={"tool": "search_job", "query": "AI"},
    )
    assert expired.status_code == 403


async def test_briefings_reuse_run_sources_deduplicate_and_never_revive(tools_world):
    world, token = tools_world
    created = await world.client.post(
        "/api/v1/assistant/runs",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": "m8-summary"},
        json={"question": "统计已授权人才", "talent_ids": [1], "modules": ["analytics"]},
    )
    assert created.status_code == 200, created.text
    run = created.json()["data"]
    stream = await world.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert "event: done" in stream.text, stream.text
    first = await world.request("GET", "/assistant/briefings?page=dashboard")
    assert first.status_code == 200, first.text
    items = first.json()["data"]["items"]
    assert len(items) == 1 and items[0]["evidence"] and items[0]["action_path"] == "/analytics"
    second = await world.request("GET", "/assistant/briefings?page=dashboard")
    assert second.json()["data"]["items"][0]["key"] == items[0]["key"]
    foreign = await world.request("GET", "/assistant/briefings?page=dashboard", role="employee")
    assert foreign.status_code == 403
    async with world.pg() as db:
        setting = await db.scalar(select(AssistantState).where(AssistantState.user_id == 2))
        setting.generation += 1
        await db.commit()
    assert (await world.request("GET", "/assistant/briefings")).json()["data"]["items"] == []
    async with world.pg() as db:
        source = await db.get(TalentArchive, 1)
        source.deleted_at = source.created_at
        await db.commit()
    assert (await world.request("GET", "/assistant/briefings")).json()["data"]["items"] == []


async def test_employee_self_grant_cannot_probe_other_talent(tools_world):
    world, _ = tools_world
    identity = decode_access_token(
        create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[0]
    )
    async with world.mysql() as db, world.pg() as pg:
        access = AccessService(db, pg, identity, "assistant-test")
        role = await initialize_role(
            access,
            "m8_self",
            [
                AccessRuleInput(
                    resource="talent_archive", action="read", scope_type="self", effect="allow", targets=[]
                )
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=3, role_id=role.id, scope_type="self"))
        await db.commit()
    own = await world.request(
        "POST", "/mcp/call", role="employee", json={"tool": "search_talent", "query": "人才1"}
    )
    assert own.status_code == 200, own.text
    assert [row["talent_id"] for row in own.json()["data"]["items"]] == [1]
    other = await world.request(
        "POST", "/mcp/call", role="employee", json={"tool": "search_talent", "query": "人才2"}
    )
    assert other.status_code == 200 and other.json()["data"]["items"] == []


async def test_stateless_mcp_protocol_adapter(tools_world):
    from app.schemas.mcp import PROTOCOL

    world, token = tools_world
    headers = {"Authorization": "Bearer " + token,
               "Accept": "application/json, text/event-stream", "MCP-Protocol-Version": PROTOCOL}
    async def send(method, params):
        response = await world.client.post("/api/v1/mcp", headers=headers,
                                           json={"jsonrpc": "2.0", "id": 1,
                                                 "method": method, "params": params})
        assert response.status_code == 200, response.text
        assert "code" not in response.json()  # no business envelope
        return response.json()
    initialized = await send("initialize", {"protocolVersion": PROTOCOL})
    assert initialized["result"]["protocolVersion"] == PROTOCOL
    names = {t["name"] for t in (await send("tools/list", {}))["result"]["tools"]}
    assert names == {"search_talent", "search_job", "search_policy", "query_metrics"}
    assert "result" in await send("tools/call", {"name": "search_talent", "arguments": {"query": "人才"}})
    assert "error" in await send("tools/call", {"name": "trace_graph", "arguments": {"query": "人才"}})


@pytest.mark.parametrize(
    "page", ["matching", "assessments", "graph", "approvals", "skills", "operations", "admin"]
)
async def test_registered_frontend_pages_are_accepted(tools_world, page):
    world, _ = tools_world
    response = await world.request("GET", "/assistant/briefings?page=" + page)
    assert response.status_code == 200, response.text
