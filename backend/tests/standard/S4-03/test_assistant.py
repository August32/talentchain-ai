import pytest_asyncio
from sqlalchemy import select

from app.core.security import create_access_token, decode_access_token
from app.models.governance import UserRoleBinding
from app.models.talent_history import MemoryItem
from app.schemas.access import RESOURCE_ACTIONS, AccessRuleInput
from app.services.access.engine import AccessService
from app.services.access.management import initialize_role


@pytest_asyncio.fixture
async def assistant(world):
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    async with world.mysql() as db, world.pg() as pg:
        service = AccessService(db, pg, decode_access_token(token), "assistant-test")
        role = await initialize_role(
            service,
            "assistant_tester",
            [
                AccessRuleInput(
                    resource=resource, action=action, scope_type="all", effect="allow", targets=[]
                )
                for resource in (
                    "talent_archive",
                    "assessment",
                    "position_matching",
                    "training",
                    "analytics",
                    "skills",
                    "operations",
                )
                for action in RESOURCE_ACTIONS[resource]
                if action in ("read", "edit", "manage")
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "assistant-test"
    return world


async def start(world, modules, key="run", tags=None, session=None):
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    response = await world.client.post(
        "/api/v1/assistant/runs",
        json={
            "question": "合成档案与培养预览",
            "talent_ids": tags or [1],
            "modules": modules,
            "session_id": session,
        },
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key},
    )
    assert response.status_code == 200, response.text
    return response.json()["data"]


async def test_run_graph_checkpoint_owner_and_checks(assistant):
    run = await start(assistant, ["archive"])
    response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert response.status_code == 200
    assert "event: done" in response.text, response.text
    response = await assistant.request("GET", f"/assistant/runs/{run['id']}")
    saved = response.json()["data"]
    assert saved["cursor"] == 1 and saved["status"] == "completed"
    assert saved["results"][0]["model_mode"] == "simulated"
    response = await assistant.request("GET", f"/assistant/runs/{run['id']}/checks")
    assert response.json()["data"]["status"] == "needs_human_review"
    response = await assistant.request("GET", f"/assistant/runs/{run['id']}", role="employee")
    assert response.status_code == 403
    response = await assistant.request("GET", "/assistant/runs/987654321/checks")
    assert response.status_code == 404


async def test_repeat_stops_without_false_done_and_tags_removed(assistant):
    run = await start(assistant, ["archive", "archive"])
    response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert "event: done" not in response.text
    run = (await assistant.request("GET", f"/assistant/runs/{run['id']}")).json()["data"]
    assert run["cursor"] == 1 and run["stop_reason"]
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    response = await assistant.client.post(
        f"/api/v1/assistant/runs/{run['id']}/actions",
        json={"action": "remove_tags", "talent_ids": [1]},
        headers={"Authorization": "Bearer " + token, "If-Match": f'"{run["row_version"]}"'},
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["results"] == []
    response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert response.status_code == 409


async def test_memory_delete_fence_and_disable(assistant):
    run = await start(assistant, ["archive"])
    await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    memory = (await assistant.request("GET", "/assistant/memory")).json()["data"]
    assert {item["layer"] for item in memory["items"]} == {"session", "task"}
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    entry = memory["items"][0]
    response = await assistant.client.delete(
        f"/api/v1/assistant/memory/{entry['id']}",
        headers={"Authorization": "Bearer " + token, "If-Match": f'"{entry["row_version"]}"'},
    )
    assert response.status_code == 200
    assert response.json()["data"]["items"] == []
    async with assistant.pg() as db:
        rows = (await db.scalars(select(MemoryItem))).all()
        assert all(row.content is None and row.deleted_at for row in rows)
    memory = response.json()["data"]
    response = await assistant.client.put(
        "/api/v1/assistant/memory",
        json={"enabled": False, "detail": "brief", "language": "zh"},
        headers={"Authorization": "Bearer " + token, "If-Match": f'"{memory["row_version"]}"'},
    )
    assert response.status_code == 200 and response.json()["data"]["items"] == []
    assert response.json()["data"]["enabled"] is False


async def test_cross_module_training_preview_no_dispatch(assistant):
    run = await start(assistant, ["matching", "training"])
    response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert "event: done" in response.text, response.text
    saved = (await assistant.request("GET", f"/assistant/runs/{run['id']}")).json()["data"]
    assert [r["module"] for r in saved["results"]] == ["matching", "training"]
    assert saved["results"][1]["draft"]["requires_hitl"] is True
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    response = await assistant.client.post(
        f"/api/v1/assistant/runs/{run['id']}/drafts",
        headers={
            "Authorization": "Bearer " + token,
            "If-Match": f'"{saved["row_version"]}"',
            "Idempotency-Key": "draft",
        },
    )
    assert response.status_code == 200, response.text
    approval_id = response.json()["data"]["results"][1]["approval_id"]
    from app.models.mysql_models import HITLApproval

    async with assistant.mysql() as db:
        approval = await db.get(HITLApproval, approval_id)
        assert approval.status == "pending"


async def test_memory_reuse_and_delete_cannot_rehydrate(assistant, monkeypatch):
    from app.services import assistant_service

    observed = []
    original = assistant_service.invoke

    async def inspect(ctx, module, ids, question):
        observed.append(list(getattr(ctx, "assistant_memory", [])))
        return await original(ctx, module, ids, question)

    monkeypatch.setattr(assistant_service, "invoke", inspect)
    first = await start(assistant, ["archive"], "memory-first")
    await assistant.request("POST", f"/assistant/runs/{first['id']}/stream")
    second = await start(assistant, ["archive"], "memory-second", session=first["session_id"])
    await assistant.request("POST", f"/assistant/runs/{second['id']}/stream")
    assert observed[0] == [] and observed[1]
    memory = (await assistant.request("GET", "/assistant/memory")).json()["data"]
    entry = memory["items"][0]
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    await assistant.client.delete(
        f"/api/v1/assistant/memory/{entry['id']}",
        headers={"Authorization": "Bearer " + token, "If-Match": f'"{entry["row_version"]}"'},
    )
    third = await start(assistant, ["archive"], "memory-third", session=first["session_id"])
    response = await assistant.request("POST", f"/assistant/runs/{third['id']}/stream")
    assert "event: done" in response.text
    assert observed[2] == []


async def test_source_authority_binds_full_payload(assistant):
    import pytest

    from app.core.exceptions import AppException
    from app.services.context import Context
    from app.services.model_routes.authority import SourceAuthority, SourceRef

    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    async with assistant.mysql() as mysql, assistant.pg() as pg:
        identity = decode_access_token(token)
        ctx = Context(mysql, pg, identity)
        ctx.access = AccessService(mysql, pg, identity, "assistant-test")
        await ctx.access.refresh()
        payload = {
            "question": "public-looking",
            "history": ["synthetic sensitive"],
            "tools": [],
            "images": [],
            "derived": [],
        }
        talent = await ctx.talent(1)
        authority = SourceAuthority(ctx, payload, [SourceRef("talent_archive", 1, talent.row_version)])
        assert (await authority(payload)).classification() == "sensitive"
        with pytest.raises(AppException):
            await authority({**payload, "history": []})
        with pytest.raises(AppException):
            await SourceAuthority(ctx, payload, [])(payload)


async def test_retrieval_budget_stops_before_next_graph(assistant):
    run = await start(assistant, ["archive", "matching"], "retrieval-limit", tags=[1, 3])
    response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
    assert "event: done" not in response.text
    saved = (await assistant.request("GET", f"/assistant/runs/{run['id']}")).json()["data"]
    assert saved["cursor"] == 1 and saved["stop_reason"]


async def test_failed_attempts_consume_durable_tool_limit(assistant, monkeypatch):
    from app.core.exceptions import AppException, ErrorCode
    from app.services import assistant_service

    calls = []

    async def fail(*args):
        calls.append(True)
        raise AppException(ErrorCode.AI_UPSTREAM_ERROR)

    monkeypatch.setattr(assistant_service, "invoke", fail)
    run = await start(assistant, ["training"], "tool-limit")
    for _ in range(9):
        response = await assistant.request("POST", f"/assistant/runs/{run['id']}/stream")
        assert "event: done" not in response.text
    assert len(calls) == 8


async def test_removed_tag_during_delayed_step_never_writes_old_result(assistant, monkeypatch):
    import asyncio

    from app.services import assistant_service

    entered, release = asyncio.Event(), asyncio.Event()
    model_calls = []

    def embedding(text):
        model_calls.append(text)
        return [0.0] * 1024

    monkeypatch.setattr("app.ai.llm_gateway.deterministic_text_vector", embedding)

    async def delayed(*args):
        entered.set()
        await release.wait()
        await args[0].gateway("skill_resume_parse", "archive_parser").embed(["obsolete"])
        return {"module": "archive", "rows": ["obsolete"]}

    monkeypatch.setattr(assistant_service, "invoke", delayed)
    run = await start(assistant, ["archive"])
    streaming = asyncio.create_task(assistant.request("POST", f"/assistant/runs/{run['id']}/stream"))
    await asyncio.wait_for(entered.wait(), 5)
    latest = (await assistant.request("GET", f"/assistant/runs/{run['id']}")).json()["data"]
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    try:
        response = await assistant.client.post(
            f"/api/v1/assistant/runs/{run['id']}/actions",
            json={"action": "remove_tags", "talent_ids": [1]},
            headers={"Authorization": "Bearer " + token, "If-Match": f'"{latest["row_version"]}"'},
        )
        assert response.status_code == 200, response.text
    finally:
        release.set()
    response = await streaming
    assert "event: done" not in response.text and "obsolete" not in response.text
    latest = (await assistant.request("GET", f"/assistant/runs/{run['id']}")).json()["data"]
    assert latest["results"] == [] and latest["tags"] == []
    assert model_calls == []


async def test_real_browser_assistant_roundtrip(assistant, monkeypatch):
    import asyncio
    import json
    import os
    import socket
    from pathlib import Path

    import uvicorn
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    from app.services import assistant_service

    root = Path(__file__).resolve().parents[4]
    if os.getenv("TC_MODEL_BROWSER") != "1":
        import pytest

        pytest.skip("opt-in real Edge lightweight acceptance")
    original = assistant_service.invoke

    async def slow(ctx, module, ids, question):
        if "slow" in question:
            await asyncio.sleep(1)
        return await original(ctx, module, ids, question)

    monkeypatch.setattr(assistant_service, "invoke", slow)
    app = assistant.app
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/skills", include_in_schema=False)
    async def html():
        return FileResponse(root / "frontend/dist/index.html")

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, lifespan="off", log_level="error"))
    serving = asyncio.create_task(server.serve(sockets=[sock]))
    token = create_access_token(user_id=2, username="hr2", display_name="HR", role_code="hr", auth_epoch=1)[
        0
    ]
    script = r"""
import {chromium,expect} from '@playwright/test';
const browser=await chromium.launch({channel:'msedge'});
try {
const page=await browser.newPage({viewport:{width:1920,height:1080},
 screen:{width:1920,height:1080},deviceScaleFactor:1});
await page.route('**/*',route=>new URL(route.request().url()).hostname==='127.0.0.1'
 ?route.continue():route.abort());
await page.addInitScript(session=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(session)),
 JSON.parse(process.env.M4_SESSION));
await page.goto(process.env.M4_ORIGIN+'/skills');
await page.getByRole('button',{name:'全局助手',exact:true}).click();
await page.getByLabel('人才编号',{exact:true}).fill('1');
await page.getByRole('button',{name:'添加对象',exact:true}).click();
await page.getByLabel('助手任务问题').fill('合成档案预览');
await page.getByRole('button',{name:'开始运行',exact:true}).click();
await expect(page.getByRole('heading',{name:/运行 #.*已完成/})).toBeVisible();
await expect(page.getByText(/模型模拟 · 数据按权限读取/)).toBeVisible();
await page.screenshot({path:process.env.M4_SCREENSHOT.replace('.png','-completed.png')});
await expect(page.getByRole('button',{name:'删除记忆',exact:true}).first()).toBeVisible();
await page.getByRole('button',{name:'删除记忆',exact:true}).first().click();
await expect(page.getByText('暂无可用记忆',{exact:true})).toBeVisible();
await page.getByLabel('表达详略').selectOption('detailed');
await page.getByRole('button',{name:'保存或纠正偏好',exact:true}).click();
await expect(page.getByText(/表达偏好.*detailed/)).toBeVisible();
await page.getByRole('button',{name:'关闭助手记忆',exact:true}).click();
await expect(page.getByRole('button',{name:'开启助手记忆',exact:true})).toBeVisible();
await page.getByLabel('助手任务问题').fill('slow 合成档案预览');
await page.getByRole('button',{name:'开始运行',exact:true}).click();
await page.getByRole('button',{name:'停止生成',exact:true}).click();
await expect(page.getByText(/生成未完成/)).toBeVisible();
await expect(page.getByRole('heading',{name:/运行 #.*已停止/})).toBeVisible();
await page.getByRole('button',{name:'人才 #1 · 移除',exact:true}).click();
await expect(page.getByRole('button',{name:'人才 #1 · 移除',exact:true})).toHaveCount(0);
expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
 .toEqual([1920,1080,1,1]);
await page.screenshot({path:process.env.M4_SCREENSHOT});
} finally {await browser.close();}
"""
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.05)
        assert server.started
        session = dict(
            token=token,
            user=dict(
                id=2,
                username="hr2",
                display_name="HR",
                role_code="hr",
                data_scope="all",
                unread_notification_count=0,
            ),
        )
        process = await asyncio.create_subprocess_exec(
            "node",
            "--input-type=module",
            "-e",
            script,
            cwd=root / "frontend",
            env={
                **os.environ,
                "M4_SESSION": json.dumps(session),
                "M4_ORIGIN": f"http://127.0.0.1:{port}",
                "M4_SCREENSHOT": str(root / ".standard-local/m4-assistant-live.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
    finally:
        server.should_exit = True
        await serving
