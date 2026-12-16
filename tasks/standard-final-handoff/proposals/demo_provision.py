"""DRAFT: reviewed Standard empty-space interview provision; copy to scripts before use.

Never resets existing accounts. Legacy seed is explicitly opt-in only in this script.
Versioned M7 exam/training and current PolicyVersion evidence still require API preparation.
"""
import asyncio
import json
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.readiness import migration_status
from app.core.security import hash_password
from app.core.standard import check, require
from app.models.governance import RoleRule
from app.models.mysql_models import User
from app.models.pgsql_models import TalentArchive
from app.services.access.presets import initialize_empty_space, verify_initialized_space
from app.services.access.provision import insert_accounts
from app.services.seed_service import DEMO_DEFAULT_PASSWORD, run_seed_if_needed

NAMESPACE = "synthetic.demo"
MANIFEST = Path("D:/TalentChain-Standard/private/interview-demo.json")
SEED_ACCOUNTS = {"admin": "admin_demo", "executive": "exec_demo", "hr": "hr_demo",
                 "employee": "emp_zhangwei"}


def save_manifest(value):
    require(MANIFEST.parent.is_dir(), "Standard private directory missing")
    temporary = MANIFEST.with_suffix(".json.tmp")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")
    temporary.replace(MANIFEST)


async def main():
    cfg = get_settings()
    await check(cfg)
    require(all(v["ready"] for v in (await migration_status(cfg)).values()), "migrations not ready")
    engines = [create_async_engine(dsn) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    mysql, pgsql = [async_sessionmaker(e, expire_on_commit=False) for e in engines]
    try:
        saved = json.loads(MANIFEST.read_text(encoding="utf-8")) if MANIFEST.exists() else {}
        if saved:
            require(saved.get("namespace") == NAMESPACE, "wrong demo manifest namespace")
        async with mysql() as db:
            users = await db.scalar(select(func.count()).select_from(User))
            if not users:
                rules = await db.scalar(select(func.count()).select_from(RoleRule))
                if not rules:
                    await initialize_empty_space(db)
                else:
                    await verify_initialized_space(db)
                await db.commit()
            else:
                await verify_initialized_space(db)
        if not users:
            # Main coordinator must add this explicit keyword to the seed entry point.
            seeded = await run_seed_if_needed(interview=True)
            require(seeded.get("seeded"), "explicit interview seed did not complete")
            saved = {"namespace": NAMESPACE, "synthetic": True, "accounts": {
                role: {"username": name, "password": DEMO_DEFAULT_PASSWORD}
                for role, name in SEED_ACCOUNTS.items()
            }}
            save_manifest(saved)
        else:
            print("Existing accounts preserved; seed and password reset were not performed.")
        async with mysql() as db:
            await verify_initialized_space(db)
            hr = await db.scalar(select(User).where(User.username == SEED_ACCOUNTS["hr"],
                                                   User.deleted_at.is_(None)))
            # Add an independent reviewer only to the explicitly established demo installation.
            if hr is not None and saved.get("namespace") == NAMESPACE:
                reviewer_name = NAMESPACE + ".hr_reviewer"
                reviewer = await db.scalar(select(User).where(User.username == reviewer_name))
                if reviewer is None:
                    account = saved.setdefault("accounts", {}).setdefault("hr_reviewer", {
                        "username": reviewer_name, "password": secrets.token_urlsafe(18),
                    })
                    save_manifest(saved)  # preserve password across interrupted insert/retry
                    reviewer = User(username=reviewer_name, display_name="合成演示·独立HR复核",
                                    role_code="hr", data_scope="all", dept_id=hr.dept_id,
                                    password_hash=hash_password(account["password"]))
                    await insert_accounts(db, [reviewer])
                await db.commit()
            await verify_initialized_space(db)
            user_count = await db.scalar(select(func.count()).select_from(User))
        async with pgsql() as pg:
            talent_count = await pg.scalar(select(func.count()).select_from(TalentArchive))
        print(json.dumps({"synthetic": True, "users": user_count, "talents": talent_count,
                          "credential_manifest": str(MANIFEST) if saved else None,
                          "passwords_printed": False, "production_policy_changed": False}))
        print("M7 frozen paper/report/training and versioned policy examples remain separate API preparation.")
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
