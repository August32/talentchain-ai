"""Disposable MySQL race drill, never uses the Standard business database."""

import asyncio
import os

import pytest
from sqlalchemy.ext.asyncio import async_sessionmaker
from test_standard_migrations import disposable, migrate, seed

from app.core.exceptions import AppException
from app.models.governance import BudgetBatch
from app.services.model_routes.budget import reserve, settle


@pytest.mark.skipif(os.getenv("TC_MIGRATION_DRILL") != "1", reason="requires disposable MySQL")
async def test_mysql_competing_reservations_and_duplicate_settlement():
    async with disposable("mysql") as conn:
        await conn.run_sync(migrate, "mysql", "0001_mysql_core")
        await conn.run_sync(seed, "mysql")
        await conn.run_sync(migrate, "mysql", "mysql@head")
        await conn.commit()
        sessions = async_sessionmaker(conn.engine, expire_on_commit=False)
        async with sessions() as db:
            batch = BudgetBatch(
                approver_id=1,
                unit_price=1,
                currency="CNY",
                budget=10,
                reserved=0,
                spent=0,
                status="approved",
            )
            db.add(batch)
            await db.commit()
            batch_id = batch.id

        async def attempt(key):
            async with sessions() as db:
                try:
                    row = await reserve(
                        db,
                        batch_id=batch_id,
                        call_key=key,
                        scope_digest="a" * 64,
                        currency="CNY",
                        amount="6",
                    )
                    await db.commit()
                    return row.call_key
                except AppException:
                    await db.rollback()
                    return None

        results = await asyncio.gather(attempt("call-a"), attempt("call-b"))
        assert sum(x is not None for x in results) == 1
        key = next(x for x in results if x)
        assert await asyncio.gather(attempt(key), attempt(key)) == [key, key]

        async def finish():
            async with sessions() as db:
                await settle(db, batch_id=batch_id, call_key=key, actual="4")
                await db.commit()

        await asyncio.gather(finish(), finish())
        async with sessions() as db:
            batch = await db.get(BudgetBatch, batch_id)
            assert (batch.reserved, batch.spent) == (0, 4)
