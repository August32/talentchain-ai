"""Actual Edge/FastAPI/isolated SQLite E04 training steps & effects browser test; no business API stubs."""

import asyncio
import importlib.util
import json
import os
import socket
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


def _load_chain_helpers():
    path = Path(__file__).resolve().parent / "standard/S7-03/test_training_chain.py"
    spec = importlib.util.spec_from_file_location("_s703_chain_helpers", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


@pytest.mark.skipif(os.getenv("TC_TRAINING_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_training_e04_real_api_browser_effects(world):
    from app.core.security import create_access_token
    from app.models.pgsql_models import TalentArchive

    h = _load_chain_helpers()
    await h._prepare_courses_and_job(world)
    hr1 = await h._hr1_headers(world)
    _, hr2 = await h._add_hr_user(world, "hr2_live_tr", "合成HR二")
    _, hr3 = await h._add_hr_user(world, "hr3_live_tr", "合成HR三")
    emp = await h._emp_headers(world)

    paper_v1 = await h._create_frozen_paper(world, hr1, "live-e04")
    baseline_id, _ = await h._run_approved_assessment(
        world,
        hr1,
        hr2,
        hr3,
        emp,
        paper_v1,
        objective_answer="B",
        subjective_score=60.0,
        review_key="rev-live-base",
    )

    gen = await world.client.post(
        "/api/v1/training/plans/generate",
        headers={**hr1, "Idempotency-Key": "gen-live-e04"},
        json={"talent_id": 1, "baseline_assessment_id": baseline_id},
    )
    assert gen.status_code == 200, gen.text
    plan_id = gen.json()["data"]["plan"]["id"]
    approval_id = gen.json()["data"]["approval_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{approval_id}/approve", headers=hr2, json={"comment": "批准"}
        )
    ).status_code == 200

    steps = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()["data"][
        "items"
    ]
    for step in steps:
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/checkin",
                headers=emp,
                json={"course_id": step["course_id"]},
            )
        ).status_code == 200
    quiz = (await world.client.post(f"/api/v1/training/plans/{plan_id}/quiz/generate", headers=emp)).json()[
        "data"
    ]
    assert (
        await world.client.post(
            f"/api/v1/training/plans/{plan_id}/quiz/submit",
            headers=emp,
            json={"answers": [{"question_idx": i, "answer": "A"} for i in range(len(quiz["questions"]))]},
        )
    ).status_code == 200

    steps_ck = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=emp)).json()[
        "data"
    ]["items"]
    for idx, step in enumerate(steps_ck):
        assert (
            await world.client.post(
                f"/api/v1/training/plans/{plan_id}/steps/{step['id']}/complete",
                headers={**emp, "Idempotency-Key": f"live-step-{idx}"},
                json={
                    "expected_version": step["row_version"],
                    "learning_record_id": step["learning_record_ids"][0],
                },
            )
        ).status_code == 200

    steps_done = (await world.client.get(f"/api/v1/training/plans/{plan_id}/steps", headers=hr1)).json()[
        "data"
    ]["items"]
    retest = await world.client.post(
        f"/api/v1/training/plans/{plan_id}/retests",
        headers={**hr1, "Idempotency-Key": "live-retest-1"},
        json={
            "step_id": steps_done[0]["id"],
            "expected_version": steps_done[0]["row_version"],
            "paper_version_id": paper_v1,
            "time_limit_minutes": 30,
        },
    )
    assert retest.status_code == 200, retest.text
    retest_id = retest.json()["data"]["assessment_id"]
    assert (
        await world.client.post(
            f"/api/v1/approvals/{retest.json()['data']['approval_id']}/approve",
            headers=hr2,
            json={"comment": "批准复测"},
        )
    ).status_code == 200

    assert (
        await world.client.get(f"/api/v1/assessments/{retest_id}/session", headers=emp)
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/submit",
            headers=emp,
            json={
                "answers_json": [
                    {"question_idx": 0, "answer": "A"},
                    {"question_idx": 1, "answer": "完整落实审批隔离、冻结版本与审计留痕。"},
                ]
            },
        )
    ).status_code == 200
    assert (
        await world.client.post(
            f"/api/v1/assessments/{retest_id}/reviews",
            headers={**hr3, "Idempotency-Key": "rev-live-retest"},
            json={
                "expected_report_version": 1,
                "question_idx": 1,
                "new_score": 85.0,
                "basis": "同卷复测要点完整",
                "evidence_quote": "完整落实审批隔离、冻结版本与审计留痕",
            },
        )
    ).status_code == 200

    token = create_access_token(
        user_id=2,
        username="hr1",
        display_name="合成HR一",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    session = {
        "token": token,
        "user": {
            "id": 2,
            "username": "hr1",
            "display_name": "合成HR一",
            "role_code": "hr",
            "data_scope": "all",
            "unread_notification_count": 0,
        },
    }
    root = Path(__file__).resolve().parents[2]
    app = world.app
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/training", include_in_schema=False)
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
  JSON.parse(process.env.TR_SESSION));
 await page.goto(process.env.TR_ORIGIN+'/training');
 await expect(page.getByText('复测与培养效果逐维对照')).toBeVisible({timeout:15000});
 await expect(page.getByText('同卷同量规可比').first()).toBeVisible();
 await expect(page.getByText('+100')).toBeVisible();
 await expect(page.getByText('+25')).toBeVisible();
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
  .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.TR_SCREENSHOT});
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
                "TR_SESSION": json.dumps(session),
                "TR_ORIGIN": origin,
                "TR_SCREENSHOT": str(root / ".standard-local/m7-training-live.png"),
            },
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        output, _ = await asyncio.wait_for(process.communicate(), 90)
        assert process.returncode == 0, output.decode(errors="replace")
        async with world.pg() as db:
            assert (await db.get(TalentArchive, 1)).talent_level == "L2"
    finally:
        server.should_exit = True
        await serving
