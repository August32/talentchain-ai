"""Opt-in disposable MySQL/PG crash-boundary and replay acceptance."""

import os

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.core.exceptions import AppException
from app.core.security import create_access_token, decode_access_token
from app.models.governance import AccessScopeChange
from app.models.mysql_models import Department, User
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import AnalyticsEvent
from app.services.access.engine import current_login_epoch
from app.services.access.presets import initialize_empty_space
from app.services.access.provision import insert_accounts
from app.services.access.scope_changes import apply, prepare


@pytest.mark.skipif(os.getenv("TC_MIGRATION_DRILL") != "1", reason="disposable MySQL and PostgreSQL")
async def test_scope_recovery_after_real_postgresql_commit():
    from test_standard_migrations import disposable, migrate

    async with disposable("mysql") as my, disposable("pgsql") as pg:
        for conn, branch in ((my, "mysql"), (pg, "pgsql")):
            await conn.run_sync(migrate, branch, branch + "@head")
            await conn.commit()
        mf = async_sessionmaker(my.engine, expire_on_commit=False)
        pf = async_sessionmaker(pg.engine, expire_on_commit=False)
        async with mf() as db:
            await initialize_empty_space(db)
            department = Department(dept_code="drill", dept_name="原部门")
            db.add(department)
            await db.flush()
            actor = User(
                username="scope_admin",
                display_name="演练管理员",
                role_code="admin",
                data_scope="all",
                dept_id=department.id,
                password_hash="disabled",
            )
            await insert_accounts(db, [actor])
            await db.commit()
            actor_id, dept_id = actor.id, department.id
        async with pf() as db:
            person = TalentArchive(
                full_name="演练人才", dept_id=dept_id, dept_name="原部门", job_id=1, job_name="演练岗位"
            )
            db.add(person)
            await db.commit()
            tid = person.id
            previous = person.row_version
        identity = decode_access_token(
            create_access_token(
                user_id=actor_id,
                username="scope_admin",
                display_name="演练管理员",
                role_code="admin",
                data_scope="all",
                dept_id=dept_id,
                auth_epoch=1,
            )[0]
        )
        change_id = await prepare(
            mf,
            pf,
            identity,
            "scope-drill",
            "department",
            dept_id,
            {"dept_name": "新部门"},
            1,
            "durable-intent",
        )
        async with mf() as db:
            with pytest.raises(AppException):
                await current_login_epoch(db, actor_id)

        def fault(stage):
            if stage == "after_pg_commit":
                raise RuntimeError("synthetic interruption")

        with pytest.raises(RuntimeError):
            await apply(mf, pf, change_id, fault=fault)
        async with mf() as db, pf() as analytics:
            assert (await db.get(AccessScopeChange, change_id)).status == "pending"
            assert (await db.get(Department, dept_id)).dept_name == "原部门"
            assert (await analytics.get(TalentArchive, tid)).dept_name == "新部门"
            with pytest.raises(AppException):
                await current_login_epoch(db, actor_id)
        assert (
            await prepare(
                mf,
                pf,
                identity,
                "scope-drill",
                "department",
                dept_id,
                {"dept_name": "新部门"},
                1,
                "durable-intent",
            )
            == change_id
        )
        await apply(mf, pf, change_id)
        await apply(mf, pf, change_id)
        async with mf() as db, pf() as analytics:
            record = await db.get(AccessScopeChange, change_id)
            assert record.status == "applied"
            assert (await db.get(Department, dept_id)).dept_name == "新部门"
            assert await current_login_epoch(db, actor_id) == 3
            person = await analytics.get(TalentArchive, tid)
            assert person.dept_name == "新部门" and person.row_version == previous + 1
            receipts = (
                await analytics.scalars(
                    select(AnalyticsEvent).where(AnalyticsEvent.event_key.like("access-scope:%"))
                )
            ).all()
            assert len(receipts) == 1
            assert receipts[0].status == "recorded"
