import pytest
from sqlalchemy import func, select

from app.core.security import create_access_token, decode_access_token
from app.models.governance import ControlEvent
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import AnalyticsEvent, ExecutionReceipt
from app.services.context import Context
from app.services.storage_service import get_storage_provider
from app.services.talents.imports import create_import
from app.workers.talents import run_once


async def test_worker_recovers_import_and_index_without_duplicate_effects(world):
    path = get_storage_provider().save_bytes(
        "resumes", "worker.txt", "姓名：独立恢复人才\n本科 7年".encode(),
    )
    identity = decode_access_token(create_access_token(
        user_id=2, username="hr2", display_name="hr", role_code="hr",
        dept_id=1, data_scope="all", auth_epoch=1,
    )[0])
    async with world.mysql() as mysql, world.pg() as pg:
        await create_import(
            Context(mysql, pg, identity), "tsk_worker", [("worker.txt", path)], {"dept_id": 1}, None,
        )

    async def crash(stage):
        raise RuntimeError(stage)

    with pytest.raises(RuntimeError, match="after_import"):
        await run_once(world.mysql, world.pg, fault=crash)
    await run_once(world.mysql, world.pg)
    with pytest.raises(RuntimeError, match="after_index"):
        await run_once(world.mysql, world.pg, fault=crash)
    await run_once(world.mysql, world.pg)
    assert await run_once(world.mysql, world.pg) is False
    async with world.pg() as pg:
        assert await pg.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
        assert await pg.scalar(select(func.count()).select_from(TalentArchive)) == 4
        event = await pg.scalar(select(AnalyticsEvent))
        assert event.status == "applied"
        assert len(await world.vectors.query("col_talent_resumes", f"talent_id == {event.object_id}")) == 1
    async with world.mysql() as mysql:
        assert (await mysql.scalar(select(ControlEvent))).status == "applied"
