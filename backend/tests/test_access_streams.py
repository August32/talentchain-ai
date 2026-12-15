from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AuthEpoch, Role, RoleRule, UserRoleBinding
from app.models.pgsql_models import ChatSession
from app.services.access.engine import AccessService
from app.services.chat_service import owned_session, streaming
from app.services.context import Context


async def test_revocation_stops_next_stream_chunk_and_old_history(world):
    async with world.mysql() as db:
        role = Role(code="stream_reader", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        db.add(
            RoleRule(
                role_id=role.id, resource="talent_archive", action="read", effect="allow", scope_type="all"
            )
        )
        await db.commit()
    token, _ = create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr", data_scope="all", auth_epoch=1
    )
    async with world.mysql() as db, world.pg() as pg:
        ctx = Context(db, pg, decode_access_token(token))
        ctx.access = AccessService(db, pg, ctx.user, "stream-test")
        await ctx.access.refresh()
        await db.rollback()

        async def produce(history):
            yield "delta", {"content": "authorized"}
            async with world.mysql() as other:
                row = await other.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
                row.epoch += 1
                await other.commit()
            yield "delta", {"content": "must-be-discarded"}

        response = await streaming(
            ctx,
            SimpleNamespace(state=SimpleNamespace(request_id="revoke")),
            "talent_rag",
            SimpleNamespace(question="核对", session_id=None),
            SimpleNamespace(token_usage={}),
            produce,
            {"talent_ids": [1]},
        )
        output = "".join([chunk async for chunk in response.body_iterator])
        assert "authorized" in output
        assert "must-be-discarded" not in output
        assert "event: error" in output
        assert "event: done" not in output
        row = await pg.scalar(select(ChatSession).where(ChatSession.user_id == 2))
        with pytest.raises(AppException):
            await owned_session(ctx, row.id)


async def test_export_revoked_during_render_is_not_stored_or_returned(world, monkeypatch):
    import asyncio
    import threading

    from app.core.exceptions import ErrorCode
    from app.services import report_service

    async with world.mysql() as db:
        role = Role(code="exporter", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        db.add(
            RoleRule(
                role_id=role.id, resource="analytics", action="export", effect="allow", scope_type="all"
            )
        )
        db.add(
            RoleRule(role_id=role.id, resource="analytics", action="read", effect="allow", scope_type="all")
        )
        await db.commit()
    started, release = threading.Event(), threading.Event()

    def build(*args):
        started.set()
        if not release.wait(10):
            raise RuntimeError("render timeout")
        return b"private report"

    monkeypatch.setattr(report_service, "build_report", build)
    monkeypatch.setattr(report_service, "decode_chart", lambda _: None)

    def forbidden_storage():
        pytest.fail("revoked export reached storage")

    monkeypatch.setattr(report_service, "get_storage_provider", forbidden_storage)
    token, _ = create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr", auth_epoch=1, data_scope="all"
    )
    async with world.mysql() as db, world.pg() as pg:
        ctx = Context(db, pg, decode_access_token(token))
        ctx.access = AccessService(db, pg, ctx.user, "export-test")
        await ctx.access.refresh()
        work = asyncio.create_task(
            report_service.export_report(
                ctx,
                SimpleNamespace(chart_image_base64=None, report_title="test", export_format="docx"),
                SimpleNamespace(
                    content="private",
                    chart_payload={},
                    id=1,
                    generated_sql="SELECT COUNT(*) FROM talent_archives",
                    source_query={
                        "version": 1,
                        "resource": "analytics",
                        "auth_epoch": 1,
                        "sql": "SELECT COUNT(*) FROM talent_archives",
                    },
                ),
                pg,
            )
        )
        try:
            async with asyncio.timeout(10):
                while not started.is_set():
                    if work.done():
                        await work
                    await asyncio.sleep(0.01)
            async with world.mysql() as other:
                row = await other.scalar(select(AuthEpoch).where(AuthEpoch.user_id == 2))
                row.epoch += 1
                await other.commit()
            release.set()
            with pytest.raises(AppException) as error:
                await work
            assert error.value.code == ErrorCode.FORBIDDEN
        finally:
            release.set()
            if not work.done():
                work.cancel()
                await asyncio.gather(work, return_exceptions=True)


async def test_custom_read_permission_supersedes_legacy_primary_scope(world):
    async with world.mysql() as db:
        role = Role(code="custom_archive_reader", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(UserRoleBinding(user_id=3, role_id=role.id, scope_type="all"))
        db.add(
            RoleRule(
                role_id=role.id, resource="talent_archive", action="read", scope_type="all", effect="allow"
            )
        )
        await db.commit()
    token, _ = create_access_token(
        user_id=3,
        username="employee3",
        display_name="employee",
        role_code="employee",
        data_scope="self",
        auth_epoch=1,
    )
    async with world.mysql() as db, world.pg() as pg:
        ctx = Context(db, pg, decode_access_token(token))
        ctx.access = AccessService(db, pg, ctx.user, "custom")
        await ctx.access.refresh()
        assert (await ctx.talent(2)).id == 2
