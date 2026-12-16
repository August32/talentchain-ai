"""Real Edge/FastAPI/SQLite; synthetic model transport, no route interception."""

import asyncio
import json
import os
import socket
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


@pytest.mark.skipif(os.getenv("TC_TALENT_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_talent_browser_real_tags_history_and_upload(world):
    from app.core.security import create_access_token
    from app.models.governance import MaskRule, Role, RoleRule, UserRoleBinding
    from app.models.pgsql_models import AssessmentTask, TalentArchive
    from app.services.talents.profile_versions import capture_profile

    async with world.mysql() as db:
        role = Role(code="talent_browser", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        for resource, action in (
            ("talent_archive", "read"),
            ("talent_archive", "edit"),
            ("assessment", "read"),
            ("skills", "read"),
        ):
            db.add(
                RoleRule(
                    role_id=role.id, resource=resource, action=action, effect="allow", scope_type="all"
                )
            )
        db.add(
            MaskRule(
                role_id=role.id,
                entity="assessment",
                field_name="dimension_scores",
                scenario="page",
                method="reveal",
            )
        )
        await db.commit()
    from types import SimpleNamespace

    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        source = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="合成浏览器测评证据",
            status="completed",
            dimension_scores={"技术能力": 0},
        )
        db.add(source)
        await capture_profile(SimpleNamespace(pg=db, user=SimpleNamespace(user_id=2)), talent, source)
        await db.commit()
    app = world.app
    app.state.access_policy_ready = True
    app.state.access_space_key = "m6-browser"
    root = Path(__file__).resolve().parents[2]
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/talents", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve(sockets=[listener]))
    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="合成HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    session = {
        "token": token,
        "user": {
            "id": 2,
            "username": "hr2",
            "display_name": "合成HR",
            "role_code": "hr",
            "data_scope": "all",
            "unread_notification_count": 0,
        },
    }
    script = r"""
import {chromium,expect} from '@playwright/test';
const browser=await chromium.launch({channel:'msedge'});
try {
 const page=await browser.newPage({viewport:{width:1920,height:1080},
  screen:{width:1920,height:1080},deviceScaleFactor:1});
 await page.route('**/*', r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(s=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(s)),
  JSON.parse(process.env.TALENT_SESSION));
 await page.goto(process.env.TALENT_ORIGIN+'/talents');
 await expect(page.getByRole('button',{name:'标签治理',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'标签治理',exact:true}).click();
 await page.getByLabel('标签标准名称').fill('浏览器合成技能');
 await page.getByLabel('同义词列表').fill('浏览器别名');
 await page.getByRole('button',{name:'新增标准标签'}).click();
 await expect(page.getByText('已新增标准标签「浏览器合成技能」')).toBeVisible();
 await page.getByRole('button',{name:'关闭',exact:true}).click();
 await page.getByRole('button',{name:'全景画像'}).first().click();
 await page.getByRole('tab',{name:'画像历史',exact:true}).click();
 await expect(page.getByText('合成浏览器测评证据')).toBeVisible();
 const bounds=await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]);
 expect(bounds).toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.TALENT_SCREENSHOT});
 const headers={Authorization:'Bearer '+JSON.parse(process.env.TALENT_SESSION).token};
 const upload=await page.request.post(process.env.TALENT_ORIGIN+'/api/v1/talents/upload',{
  headers,multipart:{files:{name:'browser.txt',mimeType:'text/plain',
   buffer:Buffer.from('姓名：浏览器合成人才\n本科 Python 7年')}}});
 expect(upload.status()).toBe(200);
 const id=(await upload.json()).data.task_id;
 await expect.poll(async()=>{
  const progress=await page.request.get(process.env.TALENT_ORIGIN+'/api/v1/talents/tasks/'+id,{headers});
  expect(progress.status()).toBe(200);
  return (await progress.json()).data.done;
 },{timeout:20000}).toBe(1);
 const list=await page.request.get(process.env.TALENT_ORIGIN+'/api/v1/talents/tasks',{headers});
 expect((await list.json()).data.items.some(x=>x.task_id===id)).toBe(true);
} finally {await browser.close();}
"""
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.05)
        process = await asyncio.create_subprocess_exec(
            "node",
            "--input-type=module",
            "-e",
            script,
            cwd=root / "frontend",
            env={
                **os.environ,
                "TALENT_SESSION": json.dumps(session),
                "TALENT_ORIGIN": origin,
                "TALENT_SCREENSHOT": str(root / ".standard-local/m6-talent-live.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
    finally:
        server.should_exit = True
        await task
