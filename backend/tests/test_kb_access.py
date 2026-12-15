"""Synthetic SQLite KB authorization, with file/model/vector calls replaced locally."""

from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest
import pytest_asyncio
from sqlalchemy import select

from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AuthEpoch, Role, RoleRule, UserRoleBinding
from app.models.mysql_models import KBDocument, User
from app.models.records import utc_now
from app.schemas.modules import KBChatStreamRequest
from app.services import kb_service as kb
from app.services.access.engine import AccessService
from app.services.context import Context


@pytest_asyncio.fixture
async def kw(world, monkeypatch):
    from app.services import versions

    async def policy_bytes(path):
        return b"synthetic policy bytes"

    monkeypatch.setattr(versions, "read_policy_file", policy_bytes)
    async with world.mysql() as db:
        roles, rules = {}, {}
        for uid in range(1, 6):
            role = Role(code=f"kb_custom_{uid}", is_preset=False, status="active")
            db.add(role)
            await db.flush()
            roles[uid] = role.id
            db.add(UserRoleBinding(user_id=uid, role_id=role.id, scope_type="all"))
            for action in ("read", "edit"):
                row = RoleRule(
                    role_id=role.id, resource="policy_kb", action=action, effect="allow", scope_type="all"
                )
                db.add(row)
                await db.flush()
                rules[uid, action] = row.id
        for did, level in enumerate(("public", "hr", "executive"), 1):
            db.add(
                KBDocument(
                    id=did,
                    doc_title="制度-" + level,
                    file_path=f"/synthetic/{did}.txt",
                    file_ext="txt",
                    visibility_level=level,
                    uploaded_by=1,
                    index_status="ready",
                )
            )
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "kb-test-space"
    calls, hooks = [], {}

    class LocalGateway:
        token_usage = {}

        async def embed(self, texts):
            calls.append("embed")
            if hooks.get("embed"):
                await hooks["embed"]()
            return [[0.1] * 4 for _ in texts]

        async def rerank(self, question, chunks):
            calls.append("rerank")
            if hooks.get("rerank"):
                await hooks["rerank"]()
            return [(i, 1.0) for i in range(len(chunks))]

        async def stream(self, *args, **kwargs):
            calls.append("model")
            yield "已核验的公开制度内容 [来源1]"

    async def save(file, kind):
        calls.append("save")
        if hooks.get("save"):
            await hooks["save"]()
        return "/synthetic/new-policy.txt"

    async def extract(path, gateway):
        calls.append("extract")
        if hooks.get("extract"):
            await hooks["extract"]()
        return "培训管理办法：员工每年须完成培训课程并通过考核。"

    upsert, delete = world.vectors.upsert, world.vectors.delete

    async def publish(*args, **kwargs):
        calls.append("upsert")
        return await upsert(*args, **kwargs)

    async def remove(*args, **kwargs):
        calls.append("delete")
        return await delete(*args, **kwargs)

    monkeypatch.setattr(kb, "save_upload", save)
    monkeypatch.setattr(kb, "extract_text", extract)
    # This suite isolates authorization from file I/O; real located parsing is
    # exercised separately by S5-01 format tests.
    from app.ai.rag import located

    async def parse(path, gateway):
        import hashlib

        text = await extract(path, gateway)
        return [(text, {"format": "txt", "line": 1})], hashlib.sha256(
            await policy_bytes(path)
        ).hexdigest()

    monkeypatch.setattr(located, "parse_policy", parse)
    monkeypatch.setattr(Context, "gateway", lambda *args, **kwargs: LocalGateway())
    monkeypatch.setattr(world.vectors, "upsert", publish)
    monkeypatch.setattr(world.vectors, "delete", remove)

    @asynccontextmanager
    async def context(uid=3, *, modern=True, epoch=1):
        async with world.mysql() as db, world.pg() as pg:
            user = await db.get(User, uid)
            token = create_access_token(
                user_id=uid,
                username=user.username,
                display_name=user.display_name,
                role_code=user.role_code,
                dept_id=user.dept_id,
                data_scope=user.data_scope,
                auth_epoch=epoch,
            )[0]
            ctx = Context(db, pg, decode_access_token(token))
            if modern:
                ctx.access = AccessService(db, pg, ctx.user, "kb-test-space")
            yield ctx

    async def revoke(uid, action):
        async with world.mysql() as db:
            (await db.get(RoleRule, rules[uid, action])).deleted_at = utc_now()
            await db.commit()

    yield SimpleNamespace(
        world=world, context=context, calls=calls, hooks=hooks, roles=roles, rules=rules, revoke=revoke
    )


async def upload(kw, role="employee", level="public"):
    return await kw.world.request(
        "POST",
        "/kb/documents/upload",
        role=role,
        data={"doc_title": "测试制度", "visibility_level": level},
        files={"file": ("policy.txt", b"synthetic", "text/plain")},
    )


@pytest.mark.parametrize("mode", ["missing", "deny", "binding_scope", "rule_scope", "scoped_deny"])
async def test_read_requires_supported_current_global_rule_before_model(kw, mode):
    if mode == "missing":
        await kw.revoke(3, "read")
    else:
        async with kw.world.mysql() as db:
            if mode == "binding_scope":
                row = await db.scalar(select(UserRoleBinding).where(UserRoleBinding.role_id == kw.roles[3]))
                row.scope_type = "self"
            elif mode == "rule_scope":
                (await db.get(RoleRule, kw.rules[3, "read"])).scope_type = "dept"
            else:
                db.add(
                    RoleRule(
                        role_id=kw.roles[3],
                        resource="policy_kb",
                        action="read",
                        effect="deny",
                        scope_type="dept" if mode == "scoped_deny" else "all",
                    )
                )
            await db.commit()
    response = await kw.world.request("GET", "/kb/documents", role="employee")
    assert response.status_code == 403
    response = await kw.world.request(
        "POST", "/kb/chat/stream", role="employee", json={"question": "培训制度"}
    )
    assert response.status_code == 403
    async with kw.context() as ctx:
        with pytest.raises(AppException) as rejected:
            await kb.policy_stream(
                ctx,
                SimpleNamespace(state=SimpleNamespace(request_id="kb")),
                KBChatStreamRequest(question="培训制度"),
            )
        assert rejected.value.code == 40301
    assert kw.calls == []


@pytest.mark.parametrize("uid,role", [(1, "admin"), (2, "hr"), (3, "employee")])
async def test_legacy_identity_does_not_replace_current_edit(kw, uid, role):
    await kw.revoke(uid, "edit")
    assert (await upload(kw, role)).status_code == 403
    assert (await kw.world.request("DELETE", "/kb/documents/1", role=role)).status_code == 403
    async with kw.context(uid) as ctx:
        with pytest.raises(AppException):
            await kb.upload_document(ctx, None, "测试制度", "public")
        with pytest.raises(AppException):
            await kb.delete_document(ctx, 1)
    assert kw.calls == []


async def test_custom_employee_and_executive_can_edit_with_explicit_global_grant(kw):
    for role in ("employee", "executive"):
        result = await upload(kw, role)
        assert result.status_code == 200, result.text
        did = result.json()["data"]["id"]
        assert (await kw.world.request("DELETE", f"/kb/documents/{did}", role=role)).status_code == 200
    assert kw.calls.count("save") == 2 and kw.calls.count("upsert") == 2 and kw.calls.count("delete") == 2


async def test_visibility_ceiling_cannot_be_elevated_by_custom_global_edit(kw):
    assert (await upload(kw, "employee", "hr")).status_code == 403
    assert (await upload(kw, "hr", "executive")).status_code == 403
    assert (await kw.world.request("DELETE", "/kb/documents/3", role="hr")).status_code == 403
    for role, expected in [
        ("employee", {"public"}),
        ("hr", {"public", "hr"}),
        ("executive", {"public", "hr", "executive"}),
    ]:
        response = await kw.world.request("GET", "/kb/documents", role=role)
        assert response.status_code == 200
        assert {row["visibility_level"] for row in response.json()["data"]["items"]} == expected
    assert kw.calls == []


async def test_global_custom_read_can_stream_public_policy_without_external_model(kw):
    did = (await upload(kw)).json()["data"]["id"]
    result = await kw.world.request(
        "POST", "/kb/chat/stream", role="employee", json={"question": "培训管理办法"}
    )
    assert result.status_code == 200 and "event: citations" in result.text and "event: done" in result.text
    assert "已核验的公开制度内容" in result.text
    assert "model" in kw.calls
    assert (await kw.world.request("DELETE", f"/kb/documents/{did}", role="employee")).status_code == 200


@pytest.mark.parametrize(
    "stage,expected",
    [("save", ["save"]), ("extract", ["save", "extract"]), ("embed", ["save", "extract", "embed"])],
)
async def test_revocation_between_upload_stages_stops_next_side_effect(kw, stage, expected):
    kw.hooks[stage] = lambda: kw.revoke(3, "edit")
    result = await upload(kw)
    assert result.status_code == 403
    assert kw.calls == expected  # No model/vector publication after the revocation.
    async with kw.world.mysql() as db:
        assert await db.scalar(select(KBDocument.id).where(KBDocument.doc_title == "测试制度")) is None


async def test_stale_epoch_rejects_direct_service_without_file_or_vector_work(kw):
    async with kw.world.mysql() as db:
        (await db.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 3))).epoch = 2
        await db.commit()
    async with kw.context(epoch=1) as ctx:
        with pytest.raises(AppException):
            await kb.upload_document(ctx, None, "测试制度", "public")
        with pytest.raises(AppException):
            await kb.delete_document(ctx, 1)
    assert kw.calls == []


async def test_legacy_mode_preserves_existing_role_behavior(kw):
    kw.world.app.state.access_policy_ready = False
    assert (await upload(kw, "hr")).status_code == 200
    assert (await upload(kw, "employee")).status_code == 403
    async with kw.context(modern=False) as ctx:
        with pytest.raises(AppException):
            await kb.upload_document(ctx, None, "测试制度", "public")
    response = await kw.world.request("GET", "/kb/documents", role="hr")
    assert response.status_code == 200
    assert {r["visibility_level"] for r in response.json()["data"]["items"]} == {
        "public",
        "hr",
        "executive",
    }


async def test_explicit_admin_edit_deny_stops_vector_delete_and_upload(kw):
    async with kw.world.mysql() as db:
        db.add(
            RoleRule(
                role_id=kw.roles[1], resource="policy_kb", action="edit", effect="deny", scope_type="all"
            )
        )
        await db.commit()
    assert (await upload(kw, "admin")).status_code == 403
    assert (await kw.world.request("DELETE", "/kb/documents/1", role="admin")).status_code == 403
    assert kw.calls == []


async def test_stream_revoked_after_rerank_never_sends_policy_to_answer_model(kw):
    assert (await upload(kw)).status_code == 200
    kw.calls.clear()
    kw.hooks["rerank"] = lambda: kw.revoke(3, "read")
    result = await kw.world.request(
        "POST", "/kb/chat/stream", role="employee", json={"question": "培训制度"}
    )
    assert result.status_code == 200 and "event: error" in result.text and "40301" in result.text
    assert "event: citations" not in result.text and "model" not in kw.calls


async def test_service_entry_never_commits_or_discards_a_callers_pending_write(kw):
    async with kw.context() as ctx:
        row = KBDocument(
            doc_title="caller-pending",
            file_path="/synthetic/pending.txt",
            file_ext="txt",
            visibility_level="public",
            uploaded_by=3,
        )
        ctx.mysql.add(row)
        with pytest.raises(AppException) as conflict:
            await kb.upload_document(ctx, None, "新制度", "public")
        assert conflict.value.code == 40902
        assert row in ctx.mysql.new
    assert kw.calls == []


async def test_citation_yield_pause_rechecks_read_before_answer_model(kw):
    assert (await upload(kw)).status_code == 200
    kw.calls.clear()
    packets = []
    async with kw.context() as ctx:
        response = await kb.policy_stream(
            ctx,
            SimpleNamespace(state=SimpleNamespace(request_id="yield-pause")),
            KBChatStreamRequest(question="培训制度"),
        )
        async for packet in response.body_iterator:
            text = packet.decode() if isinstance(packet, bytes) else packet
            packets.append(text)
            if "event: citations" in text:
                await kw.revoke(3, "read")
    assert any("event: citations" in packet for packet in packets)
    assert any("event: error" in packet and "40301" in packet for packet in packets)
    assert "model" not in kw.calls
