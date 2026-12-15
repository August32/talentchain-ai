"""Explicit Standard policy initialization/check. Never read Lite credentials."""

import argparse
import asyncio
import getpass
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.core.config import get_settings
from app.core.security import hash_password
from app.core.standard import check, require
from app.models.mysql_models import User
from app.services.access.presets import initialize_empty_space, verify_initialized_space
from app.services.access.provision import insert_accounts
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine


async def run(args, password):
    cfg = get_settings()
    await check(cfg)
    engine = create_async_engine(cfg.mysql_dsn, pool_pre_ping=True)
    factory = async_sessionmaker(engine, expire_on_commit=False)
    try:
        async with factory() as db:
            if args.initialize:
                await initialize_empty_space(db)
            if args.bootstrap_admin:
                require(
                    await db.scalar(select(func.count()).select_from(User)) == 0,
                    "bootstrap requires no existing accounts",
                )
                require(
                    len(password) >= 12,
                    "bootstrap password must contain at least 12 characters",
                )
                account = User(
                    username=args.bootstrap_admin,
                    display_name="初始权限管理员",
                    role_code="admin",
                    data_scope="all",
                    password_hash=hash_password(password),
                )
                await insert_accounts(db, [account])
            await verify_initialized_space(db)
            await db.commit()
            count = await db.scalar(select(func.count()).select_from(User))
            print(
                json.dumps(
                    {
                        "policy_ready": True,
                        "accounts": count,
                        "runtime_switch_changed": False,
                    }
                )
            )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--initialize", action="store_true", help="only an empty four-preset space"
    )
    parser.add_argument(
        "--bootstrap-admin",
        help="only the first account; password is prompted privately",
    )
    args = parser.parse_args()
    password = (
        getpass.getpass("Initial admin password: ") if args.bootstrap_admin else None
    )
    asyncio.run(run(args, password))
