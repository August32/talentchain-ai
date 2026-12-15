"""Edge -> real FastAPI -> isolated ORM sources; no intercepted API responses."""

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

from app.core.security import create_access_token
from app.models.governance import FileObject, PolicyChunk, PolicyVersion
from app.models.mysql_models import KBDocument
from app.models.pgsql_models import ChatMessage, ChatSession


@pytest.mark.skipif(os.getenv("TC_POLICY_BROWSER") != "1", reason="requires built frontend and Edge")
async def test_policy_browser_sources_and_revocation(world, monkeypatch):
    from app.ai.milvus_init import STANDARD_SPACE
    from app.models.governance import Role, RoleRule, UserRoleBinding
    from app.services.context import Context

    # Only the vector transport is substituted; all browser API responses are real.
    class LocalIndex:
        rows = {}

        async def publish(self, collection, version_id, rows):
            self.rows.update({r["id"]: r for r in rows})

        async def verify(self, collection, version_id, ids, model):
            assert all(i in self.rows and self.rows[i]["model_version"] == model for i in ids)

        async def search(self, collection, vector, ids):
            return [i for i in ids if i in self.rows]

    monkeypatch.setattr("app.ai.rag.index.PolicyVectorIndex", LocalIndex)
    monkeypatch.setattr(Context, "policy_projection_namespace", STANDARD_SPACE, raising=False)
    root = Path(__file__).resolve().parents[2]
    async with world.mysql() as db:
        role = Role(code="policy_browser", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        for action in ("read", "edit"):
            db.add(RoleRule(role_id=role.id, resource="policy_kb", action=action,
                            effect="allow", scope_type="all"))
        file = FileObject(backend="local", object_key="policies/browser.txt", size_bytes=1,
                          checksum="a" * 64, status="ready")
        doc = KBDocument(doc_title="合成培训制度", file_path="policies/browser.txt", file_ext="txt",
                         visibility_level="public", uploaded_by=2, index_status="ready")
        db.add_all([file, doc])
        await db.flush()
        version = PolicyVersion(document_id=doc.id, version_no=1, file_id=file.id,
                                scope={"type": "all"}, visibility="public", status="active",
                                valid_from=datetime(2020, 1, 1, tzinfo=UTC), operator_id=2,
                                reason="synthetic", source="browser", changes={}, snapshot={},
                                content_hash="b" * 64)
        db.add(version)
        await db.flush()
        chunk = PolicyChunk(policy_version_id=version.id, depth=1, ordinal=0, title_path="培训",
                            clause="第一条", locator={"page": 1}, body="合成员工每年培训十小时。",
                            content_hash="c" * 64, rule_version=1)
        db.add(chunk)
        await db.flush()
        doc.current_version_id = version.id
        await db.commit()
        doc_id = doc.id
        version_id, document_revision = version.id, doc.row_version
        source = dict(evidence_id=f"policy:{version.id}:{chunk.id}:{chunk.content_hash}",
                      kb_doc_id=doc.id, policy_version_id=version.id, chunk_id=chunk.id,
                      doc_title=doc.doc_title, version_no=1, clause=chunk.clause,
                      locator=chunk.locator, snippet=chunk.body, retrieval_round=1, score=0.9)
    async with world.pg() as db:
        db.add(ChatSession(id=701, user_id=2, session_type="policy_rag", title="合成培训查询",
                           context_meta={"auth_epoch": 1}))
        await db.flush()
        db.add(ChatMessage(id=801, session_id=701, sender_role="assistant",
                           content=source["snippet"] + " [来源1]", generation_status="completed",
                           citations=[dict(kb_doc_id=doc_id, doc_title="合成培训制度",
                                           section_title="第一条", snippet=source["snippet"],
                                           policy_source=source)]))
        await db.commit()
    app = world.app
    app.state.access_policy_ready = True
    app.state.access_space_key = "m5-browser"
    app.mount("/assets", StaticFiles(directory=root / "frontend/dist/assets"))

    @app.get("/knowledge", include_in_schema=False)
    async def page():
        return FileResponse(root / "frontend/dist/index.html")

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
   JSON.parse(process.env.POLICY_SESSION));
 await page.goto(process.env.POLICY_ORIGIN+'/knowledge');
 const headers={Authorization:'Bearer '+JSON.parse(process.env.POLICY_SESSION).token};
 const rebuild=await page.request.post(process.env.POLICY_ORIGIN+'/api/v1/policy-versions/'+
   process.env.POLICY_VERSION+'/index-rebuild',{headers,data:{expected_version:Number(process.env.POLICY_REV)}});
 expect(rebuild.ok()).toBeTruthy();
 await page.getByPlaceholder(/输入制度政策咨询问题/).fill('合成员工每年培训十小时');
 await page.getByRole('button',{name:'发送提问'}).click();
 await expect(page.locator('p').filter({hasText:'合成员工每年培训十小时。'})).toBeVisible();
 await page.getByText('合成培训查询',{exact:true}).click();
 await expect(page.locator('p').filter({hasText:'合成员工每年培训十小时。'})).toBeVisible();
 await expect(page.getByRole('button',{name:/出处 1.*第一条/})).toBeVisible();
 const response=await page.request.delete(process.env.POLICY_ORIGIN+'/api/v1/kb/documents/'+
   process.env.POLICY_DOC,{headers});
 expect(response.ok()).toBeTruthy();
 await page.getByRole('button',{name:'重新核验出处'}).click();
 await expect(page.getByText('原引用条款正文已隐藏')).toBeVisible();
 await expect(page.locator('main')).not.toContainText('合成员工每年培训十小时。');
 expect(await page.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio,visualViewport.scale]))
   .toEqual([1920,1080,1,1]);
 await page.screenshot({path:process.env.POLICY_SCREENSHOT});
} finally {await browser.close();}
"""
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.05)
        process = await asyncio.create_subprocess_exec(
            "node", "--input-type=module", "-e", script, cwd=root / "frontend",
            env={**os.environ, "POLICY_SESSION": json.dumps(session),
                 "POLICY_ORIGIN": f"http://127.0.0.1:{port}", "POLICY_DOC": str(doc_id),
                 "POLICY_VERSION": str(version_id), "POLICY_REV": str(document_revision),
                 "POLICY_SCREENSHOT": str(root / ".standard-local/m5-policy-live-revoked.png")},
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
        output, _ = await asyncio.wait_for(process.communicate(), timeout=90)
        assert process.returncode == 0, output.decode(errors="replace")
    finally:
        server.should_exit = True
        await task
