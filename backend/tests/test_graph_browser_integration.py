"""Real Edge/FastAPI/SQLite graph authorization; only Neo4j transport is synthetic."""

import asyncio
import hashlib
import json
import os
import socket
from datetime import UTC, datetime
from pathlib import Path

import pytest
import uvicorn
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


@pytest.mark.skipif(os.getenv("TC_GRAPH_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_graph_source_delete_clears_paths_and_answer(world, monkeypatch):
    from app.ai.graph import entity_key
    from app.ai.graph.adapter import GraphAdapter
    from app.ai.milvus_init import STANDARD_SPACE
    from app.core.security import create_access_token
    from app.models.governance import Role, RoleRule, UserRoleBinding
    from app.models.talent_history import RelationEvidence, SkillTag
    from app.services.context import Context

    root = Path(__file__).resolve().parents[2]
    async with world.mysql() as db:
        role = Role(code="graph_browser", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        for resource in ("position_matching", "skills"):
            db.add(RoleRule(role_id=role.id, resource=resource, action="read",
                            effect="allow", scope_type="all"))
        await db.commit()
    async with world.pg() as db:
        skill = SkillTag(category="synthetic", canonical_name="合成图谱技能")
        db.add(skill)
        await db.flush()
        skill_id = skill.id
        key = hashlib.sha256(b"synthetic-graph-browser").hexdigest()
        row = RelationEvidence(relation_key=key, version_no=2, start_type="department", start_id=1,
                               end_type="skill", end_id=skill.id, relation_type="has_skill",
                               source_type="skill", source_id=skill.id, source_version=skill.row_version,
                               nature="verified", confidence=1, valid_from=datetime(2020, 1, 1, tzinfo=UTC),
                               review_status="approved", review_record={})
        db.add(row)
        await db.commit()
    start, end = entity_key("department", 1), entity_key("skill", skill_id)

    async def paths(self, entity, hops, kinds):
        return [dict(nodes=[dict(key=start), dict(key=end)], edges=[dict(key=key, version=2)])]

    monkeypatch.setattr(GraphAdapter, "paths", paths)
    monkeypatch.setattr(Context, "policy_projection_namespace", STANDARD_SPACE, raising=False)
    app = world.app
    app.state.access_policy_ready = True
    app.state.access_space_key = "graph-browser"
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/graph", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

    @app.post("/test/delete-graph-source", include_in_schema=False)
    async def delete_synthetic_source():
        async with world.pg() as db:
            (await db.get(SkillTag, skill_id)).deleted_at = datetime.now(UTC)
            await db.commit()
        return {"synthetic_source_deleted": True}

    listener = socket.socket()
    listener.bind(("127.0.0.1", 0))
    port = listener.getsockname()[1]
    server = uvicorn.Server(uvicorn.Config(app, log_level="error", lifespan="off"))
    task = asyncio.create_task(server.serve(sockets=[listener]))
    token = create_access_token(user_id=2, username="hr2", display_name="合成HR",
                                role_code="hr", auth_epoch=1)[0]
    session = dict(token=token, user=dict(id=2, username="hr2", display_name="合成HR",
                                        role_code="hr", data_scope="all", unread_notification_count=0))
    script = r"""
import {chromium, expect} from '@playwright/test';
const browser=await chromium.launch({channel:'msedge'});
try {
 const page=await browser.newPage({viewport:{width:1920,height:1080},
   screen:{width:1920,height:1080},deviceScaleFactor:1});
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.addInitScript(s=>localStorage.setItem('tc_auth_session_v1',JSON.stringify(s)),
   JSON.parse(process.env.GRAPH_SESSION));
 await page.goto(process.env.GRAPH_ORIGIN+'/graph');
 await page.getByRole('button',{name:/研发部/}).click();
 await expect(page.getByText('合成图谱技能',{exact:true}).first()).toBeVisible();
 await page.getByLabel('输入图谱关系问答问题').fill('研发部有哪些技能依据？');
 await page.getByRole('button',{name:'发送追问'}).click();
 await expect(page.locator('p').filter({hasText:'合成图谱技能'})).toBeVisible();
 const deleted=await page.request.post(process.env.GRAPH_ORIGIN+'/test/delete-graph-source');
 expect(deleted.ok()).toBeTruthy();
 await page.getByRole('button',{name:'探索局部图谱'}).click();
 await expect(page.locator('main')).not.toContainText('合成图谱技能');
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
   .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.GRAPH_SCREENSHOT});
} finally {await browser.close();}
"""
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.05)
        process = await asyncio.create_subprocess_exec(
            "node", "--input-type=module", "-e", script, cwd=root / "frontend",
            env={**os.environ, "GRAPH_SESSION": json.dumps(session),
                 "GRAPH_ORIGIN": f"http://127.0.0.1:{port}",
                 "GRAPH_SCREENSHOT": str(root / ".standard-local/m5-graph-live-deleted.png")},
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
        output, _ = await asyncio.wait_for(process.communicate(), timeout=90)
        assert process.returncode == 0, output.decode(errors="replace")
    finally:
        server.should_exit = True
        await task
