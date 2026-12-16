"""Actual Edge/FastAPI/isolated SQLite answer recovery; no business API stubs."""

import asyncio
import json
import os
import socket
from datetime import UTC, datetime
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


@pytest.mark.skipif(os.getenv("TC_ASSESSMENT_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_assessment_server_answer_recovery(world):
    from sqlalchemy import select

    from app.core.security import create_access_token
    from app.models.pgsql_models import AssessmentTask, TalentArchive
    from app.models.talent_history import AssessmentReport, Paper, PaperVersion
    from app.services.assessments.bank import digest

    questions = [{"question_idx": 0, "question_type": "single", "capability_dim": "专业技术",
                  "stem": "合成题：请选择幂等方案", "options_json": ["A. 唯一业务键", "B. 重复写入"],
                  "reference_answer": "A", "score_weight": 100, "rubric": {"正确选项": "选择A"}}]
    async with world.pg() as db:
        paper = Paper(code="browser-recovery", title="合成续答试卷")
        db.add(paper)
        await db.flush()
        snapshot = {"questions": questions}
        version = PaperVersion(paper_id=paper.id, version_no=1, operator_id=2, source="fixture",
                               reason="仅合成材料", changes={}, snapshot=snapshot,
                               content_hash=digest(snapshot), valid_from=datetime.now(UTC))
        db.add(version)
        await db.flush()
        row = AssessmentTask(talent_id=1, job_id=1, paper_title=paper.title,
                             paper_version_id=version.id, questions_snapshot=questions,
                             status="assigned", assigned_at=datetime.now(UTC))
        db.add(row)
        await db.commit()
        task_id = row.id
    token = create_access_token(user_id=3, username="employee3", display_name="合成员工",
                                role_code="employee", dept_id=1, data_scope="self", auth_epoch=1)[0]
    session = {"token": token, "user": {"id": 3, "username": "employee3", "display_name": "合成员工",
               "role_code": "employee", "data_scope": "self", "unread_notification_count": 0}}
    root = Path(__file__).resolve().parents[2]
    app = world.app
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/assessments", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    origin = f"http://127.0.0.1:{listener.getsockname()[1]}"
    server = uvicorn.Server(uvicorn.Config(app, lifespan="off", log_level="error"))
    serving = asyncio.create_task(server.serve(sockets=[listener]))
    script = r"""
import {chromium,expect} from '@playwright/test';
const browser=await chromium.launch({channel:'msedge'});
try {
 const page=await browser.newPage({viewport:{width:1920,height:1080},
  screen:{width:1920,height:1080},deviceScaleFactor:1});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(s=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(s)),
  JSON.parse(process.env.EXAM_SESSION));
 await page.goto(process.env.EXAM_ORIGIN+'/assessments');
 await page.getByRole('button',{name:'开始作答',exact:true}).click();
 await page.getByRole('button',{name:'确认开始计时',exact:true}).click();
 await expect(page.getByText('限时在线测评中')).toBeVisible();
 await page.getByRole('button',{name:/唯一业务键/}).click();
 await page.getByRole('button',{name:'保存进度',exact:true}).click();
 await expect(page.getByText(/已同步服务端（版本 v/)).toBeVisible();
 await page.reload();
 await expect(page.getByText('限时在线测评中')).toBeVisible();
 await expect(page.getByRole('button',{name:/唯一业务键/})).toHaveAttribute('aria-pressed','true');
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
  .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.EXAM_SCREENSHOT});
 await page.getByRole('button',{name:'提交试卷',exact:true}).click();
 const confirm=page.getByRole('button',{name:'确认交卷',exact:true});
 if(await confirm.isVisible()) await confirm.click();
 await expect(page.getByText('限时在线测评中')).toHaveCount(0,{timeout:15000});
 await expect(page.getByRole('button',{name:'查看报告',exact:true})).toBeVisible();
 expect(errors).toEqual([]);
} finally {await browser.close();}
"""
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.05)
        process = await asyncio.create_subprocess_exec(
            "node", "--input-type=module", "-e", script, cwd=root / "frontend",
            env={**os.environ, "EXAM_SESSION": json.dumps(session), "EXAM_ORIGIN": origin,
                 "EXAM_SCREENSHOT": str(root / ".standard-local/m7-assessment-live.png")},
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
        async with world.pg() as db:
            row = await db.get(AssessmentTask, task_id)
            assert row.status == "completed" and float(row.total_score) == 100
            reports = (await db.scalars(select(AssessmentReport))).all()
            assert len(reports) == 1 and reports[0].report_version == 1
            assert (await db.get(TalentArchive, 1)).talent_level == "L2"
    finally:
        server.should_exit = True
        await serving
