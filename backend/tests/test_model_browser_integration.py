"""Real browser -> FastAPI -> isolated SQLite, synthetic data, no model network."""

import asyncio
import json
import os
import socket
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.core.security import create_access_token, decode_access_token
from app.models.governance import UserRoleBinding
from app.schemas.access import AccessRuleInput
from app.services.access.engine import AccessService
from app.services.access.management import initialize_role
from app.services.model_routes.routing import Registry


@pytest.mark.skipif(os.getenv("TC_MODEL_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_browser_configuration_roundtrip(world):
    root = Path(__file__).resolve().parents[2]
    async with world.mysql() as db, world.pg() as pg:
        token = create_access_token(
            user_id=2, username="hr2", display_name="Synthetic HR", role_code="hr", auth_epoch=1
        )[0]
        boot = AccessService(db, pg, decode_access_token(token), "m4-browser")
        role = await initialize_role(
            boot,
            "model_browser_operator",
            [
                AccessRuleInput(
                    resource=resource, action=action, scope_type="all", effect="allow", targets=[]
                )
                for resource, action in (
                    ("operations", "read"),
                    ("operations", "manage"),
                    ("skills", "read"),
                )
            ],
            [],
            is_preset=False,
        )
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        await db.commit()
    app = world.app
    app.state.access_policy_ready = True
    app.state.access_space_key = "m4-browser"
    app.state.model_endpoint_registry = Registry(
        [
            dict(
                endpoint_ref="synthetic_local",
                label="Synthetic local",
                domain="local",
                capabilities=["chat"],
                models=["synthetic-model"],
                available=True,
            )
        ]
    )
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/skills", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve(sockets=[listener]))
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
                display_name="Synthetic HR",
                role_code="hr",
                data_scope="all",
                unread_notification_count=0,
            ),
        )
        script = r"""
import { chromium, expect } from '@playwright/test';
const browser = await chromium.launch({channel:'msedge'});
try {
 const page = await browser.newPage({viewport:{width:1920,height:1080},
   screen:{width:1920,height:1080},deviceScaleFactor:1});
 await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1'
   ? route.continue() : route.abort());
 await page.addInitScript(session => localStorage.setItem('tc_auth_session_v1',JSON.stringify(session)),
   JSON.parse(process.env.M4_SYNTHETIC_SESSION));
 await page.goto(process.env.M4_BROWSER_ORIGIN+'/skills?tab=models');
 await expect(page.getByText('当前条件下暂无模型路由配置')).toBeVisible();
 await page.getByRole('button',{name:'新建模型路由'}).first().click();
 const modal=page.getByRole('dialog',{name:'新建模型路由'});
 await modal.getByLabel('业务场景标识').fill('synthetic_roundtrip');
 await modal.getByLabel('数据等级').selectOption('sensitive');
 await modal.getByLabel('服务端端点引用（endpoint_ref）').selectOption('synthetic_local');
 await modal.getByRole('button',{name:'确认创建路由'}).click();
 await expect(page.getByText(/已新建模型路由「synthetic_roundtrip」/)).toBeVisible();
 await page.reload();
 await expect(page.getByText('synthetic_roundtrip',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'模拟验证',exact:true}).click();
 await expect(page.getByText('模拟配置检查通过，未验证连通性')).toBeVisible();
 await page.getByRole('button',{name:'停用路由',exact:true}).click();
 await expect(page.getByRole('button',{name:'重新启用',exact:true})).toBeVisible();
 const bounds = await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]);
 expect(bounds).toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.M4_BROWSER_SCREENSHOT,fullPage:true});
} finally { await browser.close(); }
"""
        process = await asyncio.create_subprocess_exec(
            "node",
            "--input-type=module",
            "-e",
            script,
            cwd=root / "frontend",
            env={
                **os.environ,
                "M4_SYNTHETIC_SESSION": json.dumps(session),
                "M4_BROWSER_ORIGIN": f"http://127.0.0.1:{port}",
                "M4_BROWSER_SCREENSHOT": str(root / ".standard-local/m4-browser-api.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), timeout=90)
        assert process.returncode == 0, output.decode(errors="replace")
    finally:
        server.should_exit = True
        await task
