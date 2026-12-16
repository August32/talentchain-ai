"""E02 Edge/FastAPI/SQLite weights and succession chain; no business API mocks."""

import asyncio
import json
import os
import socket
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


@pytest.mark.skipif(os.getenv("TC_MATCH_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_e02_real_browser_weights_and_succession_recovery(world):
    from sqlalchemy import func, select

    from app.core.security import create_access_token
    from app.models.mysql_models import Position
    from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
    from app.models.talent_history import SuccessionCandidate
    from app.services.versions import capture

    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.required_skills_json = []
        await capture(db, "position", job, 2, "合成浏览器岗位基线")
        version = await capture(
            db,
            "weights",
            job,
            2,
            "合成浏览器权重",
            weights=dict(skill_fit=0, experience_fit=1, assessment_fit=0, vector_score=0),
        )
        weight_id = version.id
        await db.commit()
    async with world.pg() as db:
        db.add(
            AssessmentTask(
                talent_id=1,
                job_id=1,
                paper_title="合成浏览器测评",
                status="completed",
                dimension_scores={"专业技术": 60, "业务理解": 70},
                total_score=65,
            )
        )
        await db.commit()
    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="合成HR",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    root = Path(__file__).resolve().parents[2]
    app = world.app
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/matching", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve(sockets=[listener]))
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
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(s=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(s)),
  JSON.parse(process.env.REVIEW_SESSION));
 await page.goto(process.env.REVIEW_ORIGIN+'/matching?job=1');
 await expect(page.getByRole('button',{name:/人才1，综合匹配分 100/})).toBeVisible();
 await page.screenshot({path:process.env.REVIEW_SCREENSHOT.replace('.png','-ranking.png')});
 await page.getByRole('tab',{name:'权重试算对照'}).click();
 await page.getByRole('button',{name:'开始权重试算',exact:true}).click();
 await expect(page.getByText(/冻结证据快照/)).toBeVisible();
 await page.screenshot({path:process.env.REVIEW_SCREENSHOT.replace('.png','-weights.png')});
 await page.getByRole('tab',{name:'继任梯队与培养草稿'}).click();
 await expect(page.getByText('准备周期：待核实')).toBeVisible();
 await page.getByRole('button',{name:'起草培养草稿',exact:true}).first().click();
 await page.getByLabel('培养草稿说明').fill('合成继任能力补齐草稿');
 await page.getByRole('button',{name:'保存培养草稿',exact:true}).click();
 await expect(page.getByText(/培养草稿已保存（草稿编号/)).toBeVisible();
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
  .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.REVIEW_SCREENSHOT});
 await page.reload();
 await page.getByRole('tab',{name:'继任梯队与培养草稿'}).click();
 await page.getByRole('button',{name:'找回已保存草稿',exact:true}).click();
 await expect(page.getByText(/培养草稿已保存（草稿编号/)).toBeVisible();
 await expect(page.getByText('状态：草稿')).toBeVisible();
 expect(errors).toEqual([]);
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
                "REVIEW_SESSION": json.dumps(session),
                "REVIEW_ORIGIN": origin,
                "REVIEW_SCREENSHOT": str(root / ".standard-local/m6-e02-live.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
        async with world.pg() as db:
            drafts = (await db.scalars(select(SuccessionCandidate))).all()
            assert len(drafts) == 1 and drafts[0].expected_months is None
            assert drafts[0].evidence["draft"]["status"] == "draft"
            assert drafts[0].evidence["draft"]["dispatched"] is False
            assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
            assert (await db.get(TalentArchive, 1)).talent_level == "L2"
        async with world.mysql() as db:
            assert (await db.get(Position, 1)).current_weight_id == weight_id
    finally:
        server.should_exit = True
        await task
