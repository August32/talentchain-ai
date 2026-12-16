"""E05 Edge/FastAPI/SQLite review and calibration chain; no business API mocks."""

import asyncio
import json
import os
import socket
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


@pytest.mark.skipif(os.getenv("TC_REVIEW_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_e05_real_browser_cycle_calibration_history(world):
    from sqlalchemy import select

    from app.core.security import create_access_token
    from app.models.pgsql_models import TalentArchive
    from app.models.talent_history import OrgReviewCycle, PerformanceRecord, ReviewSnapshot

    async with world.pg() as db:
        db.add(
            PerformanceRecord(
                talent_id=1,
                period="2026Q4",
                version_no=1,
                performance=65,
                potential=80,
                evidence={"synthetic": "合成周期考评"},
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
    cycle = await world.client.post(
        "/api/v1/reviews/cycles",
        json={"period": "2026Q4", "reason": "合成盘点"},
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": "browser-cycle"},
    )
    assert cycle.status_code == 200, cycle.text
    cycle_id = cycle.json()["data"]["id"]
    root = Path(__file__).resolve().parents[2]
    app = world.app
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/talents", include_in_schema=False)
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
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(s=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(s)),
  JSON.parse(process.env.REVIEW_SESSION));
 await page.goto(process.env.REVIEW_ORIGIN+'/talents');
 await page.getByRole('button',{name:'组织编制与盘点',exact:true}).click();
 await page.getByRole('tab',{name:'周期盘点九宫格与校准'}).click();
 await expect(page.getByText('待补充依据区（共 2 人）')).toBeVisible();
 await page.getByRole('button',{name:/人才1/}).click();
 await page.getByRole('button',{name:'AI盘点建议',exact:true}).click();
 await expect(page.getByText(/建议人工评估培养草稿，不派发培训/)).toBeVisible();
 await page.getByLabel('校准绩效分').fill('82');
 await page.getByLabel('校准潜力分').fill('85');
 await page.getByLabel('校准原因说明').fill('合成考评核对');
 await page.getByLabel('校准依据说明').fill('已逐项核实周期考评记录');
 await page.getByRole('button',{name:'提交人工校准',exact:true}).click();
 await expect(page.getByText('校准历史留痕（只追加 · 共 1 条）')).toBeVisible();
 await expect(page.getByText('校准版本 v2')).toBeVisible();
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
  .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.REVIEW_SCREENSHOT});
 await page.reload();
 await page.getByRole('button',{name:'组织编制与盘点',exact:true}).click();
 await page.getByRole('tab',{name:'周期盘点九宫格与校准'}).click();
 await page.getByRole('button',{name:/人才1/}).click();
 await expect(page.getByText('校准历史留痕（只追加 · 共 1 条）')).toBeVisible();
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
                "REVIEW_SCREENSHOT": str(root / ".standard-local/m6-e05-live.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
        async with world.pg() as db:
            snapshots = (
                await db.scalars(select(ReviewSnapshot).where(ReviewSnapshot.period == "2026Q4"))
            ).all()
            assert len(snapshots) == 1 and snapshots[0].before_snapshot["performance"] == 65
            assert snapshots[0].after_snapshot["performance"] == 82
            cycle = await db.get(OrgReviewCycle, cycle_id)
            assert cycle.snapshot["talents"][0]["performance"] == 65
            assert (await db.get(TalentArchive, 1)).talent_level == "L2"
    finally:
        server.should_exit = True
        await task
