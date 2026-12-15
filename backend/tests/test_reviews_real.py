"""One disposable real-pair acceptance chain; not a load/concurrency test."""

import os
import secrets

import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.security import create_access_token, decode_access_token, hash_password
from app.models.governance import ApprovalTemplate
from app.models.mysql_models import Department, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import ArchiveVersion, ExecutionReceipt
from app.schemas.standard import ReviewDecision
from app.services.access.engine import AccessService
from app.services.access.presets import initialize_empty_space
from app.services.access.provision import insert_accounts
from app.services.context import Context
from app.services.review_service import decide
from app.services.workflow_service import create_approval
from app.workers.reviews import execute


@pytest.mark.skipif(os.getenv("TC_MIGRATION_DRILL") != "1", reason="disposable real databases required")
async def test_real_pair_approval_execution_and_recovery(world):
    from test_standard_migrations import disposable, migrate

    async with disposable("mysql") as my, disposable("pgsql") as pg:
        for conn, branch in ((my, "mysql"), (pg, "pgsql")):
            await conn.run_sync(migrate, branch, branch + "@head")
            await conn.commit()
        mysql = async_sessionmaker(my.engine, expire_on_commit=False)
        analytics = async_sessionmaker(pg.engine, expire_on_commit=False)
        async with mysql() as db:
            await initialize_empty_space(db)
            db.add(Department(id=1, dept_code="review", dept_name="合成部门"))
            users = [
                User(
                    username=f"real_{i}",
                    display_name=f"合成复核{i}",
                    role_code="hr",
                    data_scope="all",
                    dept_id=1,
                    password_hash=hash_password(secrets.token_hex(12)),
                )
                for i in (1, 2)
            ]
            await insert_accounts(db, users)
            db.add(
                ApprovalTemplate(
                    code="level_change",
                    version_no=1,
                    nodes={"nodes": [{"approver_ids": [users[1].id], "mode": "all"}]},
                )
            )
            await db.commit()
        async with analytics() as db:
            db.add(
                TalentArchive(
                    id=1, full_name="合成实库人才", dept_id=1, dept_name="合成部门", talent_level="L2"
                )
            )
            await db.commit()

        async def context(db, pg, user):
            token = create_access_token(
                user_id=user.id,
                username=user.username,
                display_name=user.display_name,
                role_code=user.role_code,
                dept_id=1,
                data_scope="all",
                auth_epoch=1,
            )[0]
            ctx = Context(db, pg, decode_access_token(token))
            ctx.access = AccessService(db, pg, ctx.user, "real-review")
            await ctx.access.refresh()
            return ctx

        async with mysql() as db, analytics() as pg:
            ctx = await context(db, pg, users[0])
            approval = await create_approval(
                ctx,
                "level_change",
                1,
                {"talent_id": 1, "new_level": "L3"},
                "合成等级调整",
                "合成实库轻量验收",
            )
            await ctx.save()
            aid, version = approval.id, approval.row_version
        async with mysql() as db, analytics() as pg:
            ctx = await context(db, pg, users[1])
            result = await decide(
                ctx,
                aid,
                ReviewDecision(action="approve"),
                f'"{version}"',
                "real-approve",
                f"/api/v1/reviews/approvals/{aid}/decisions",
            )
            tid = result["task_id"]
            assert result["status"] == "approved"

        async def crash(stage):
            raise RuntimeError("synthetic post-PG interruption")

        with pytest.raises(RuntimeError):
            await execute(mysql, analytics, tid, fault=crash)
        await execute(mysql, analytics, tid)
        await execute(mysql, analytics, tid)
        async with analytics() as db:
            assert (await db.get(TalentArchive, 1)).talent_level == "L3"
            assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
            assert await db.scalar(select(func.count()).select_from(ArchiveVersion)) == 2
