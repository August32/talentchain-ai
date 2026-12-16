"""Server-side deadline polling; the business adapter rechecks identity and CAS."""

import argparse
import asyncio

from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.readiness import migration_status
from app.core.standard import check


async def run(*, once=False):
    from app.services.assessments.timeout import process_due

    cfg = get_settings()
    await check(cfg)
    if not all(item["ready"] for item in (await migration_status(cfg)).values()):
        raise RuntimeError("migration required")
    engines = [create_async_engine(dsn, pool_pre_ping=True) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    mysql, pgsql = [async_sessionmaker(engine, expire_on_commit=False) for engine in engines]
    try:
        while True:
            await process_due(mysql, pgsql, limit=16)
            if once:
                break
            await asyncio.sleep(2)
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--once", action="store_true")
    asyncio.run(run(once=parser.parse_args().once))
