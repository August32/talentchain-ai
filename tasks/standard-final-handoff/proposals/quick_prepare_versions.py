"""DRAFT: copy into scripts/; prepare only missing policy versions in pure demo Standard.

Uses the normal file/version service with real current admin authorization. No grants,
no production content, no model call, no rating/assessment/training mutation.
"""
import asyncio
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.core.config import get_settings
from app.core.readiness import migration_status
from app.core.security import CurrentUser
from app.core.standard import check, require
from app.models.governance import AuthEpoch
from app.models.mysql_models import KBDocument, User
from app.schemas.knowledge import PolicyVersionCreate
from app.services.access.engine import AccessService
from app.services.access.presets import verify_initialized_space
from app.services.context import Context
from app.services.kb_service import authorize_policy, create_policy_version
from app.services.policy_files import register_policy_file
from app.services.storage_service import get_storage_provider

MANIFEST = Path("D:/TalentChain-Standard/private/interview-demo.json")
KNOWN = {"admin_demo", "exec_demo", "hr_demo", "emp_zhangwei", "synthetic.demo.hr_reviewer"}


async def main():
    cfg = get_settings()
    await check(cfg)
    require(cfg.is_ai_mock_active, "demo preparation requires model-free mock mode")
    require(all(v["ready"] for v in (await migration_status(cfg)).values()), "migrations not ready")
    require(MANIFEST.is_file(), "explicit interview demo manifest missing")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8-sig"))
    require(manifest.get("namespace") == "synthetic.demo", "wrong demo namespace")
    engines = [create_async_engine(dsn) for dsn in (cfg.mysql_dsn, cfg.pg_dsn)]
    mysql, pgsql = [async_sessionmaker(e, expire_on_commit=False) for e in engines]
    prepared, skipped = [], []
    try:
        async with mysql() as db, pgsql() as pg:
            names = set(await db.scalars(select(User.username)))
            require(names and names <= KNOWN, "non-demo account present; refusing preparation")
            await verify_initialized_space(db)
            actor = await db.scalar(select(User).where(User.username == "admin_demo"))
            require(actor is not None and actor.is_active and actor.deleted_at is None,
                    "active seed admin missing")
            epoch = await db.get(AuthEpoch, actor.id)
            require(epoch is not None and epoch.blocked_by is None, "admin epoch not ready")
            identity = CurrentUser(
                user_id=actor.id, username=actor.username, display_name=actor.display_name,
                role_code=actor.role_code, data_scope=actor.data_scope, dept_id=actor.dept_id,
                auth_epoch=epoch.epoch, jti="internal-synthetic-policy-preparation",
                exp=int(datetime.now(UTC).timestamp()) + 3600,
            )
            ctx = Context(db, pg, identity)
            ctx.access = AccessService(db, pg, identity, "m0")
            await ctx.access.refresh()
            levels = await authorize_policy(ctx, "edit")  # refuses insufficient policy; never repairs it
            ids = list(await db.scalars(select(User.id).where(User.username.in_(KNOWN))))
            sources = (await db.execute(select(
                KBDocument.id, KBDocument.file_path, KBDocument.row_version,
                KBDocument.visibility_level, KBDocument.current_version_id,
            ).where(KBDocument.uploaded_by.in_(ids), KBDocument.deleted_at.is_(None)))).all()
            await db.rollback()  # release auth locks before file/version operations
            for doc_id, key, expected_version, visibility, current_version_id in sources:
                if current_version_id is not None:
                    skipped.append(doc_id)
                    continue
                require(visibility in levels, "seed policy visibility not authorized")
                require(key.startswith("policies/") and Path(key).suffix.lower() in (".txt", ".md"),
                        "only local seed text policies are supported; no OCR/model invocation")
                # Validates path containment and reads the original file, without rewriting it.
                get_storage_provider().read_bytes(key)
                registered = await register_policy_file(ctx, key)
                file_id = registered.id
                await db.commit()  # create_policy_version refuses pending unrelated writes
                created = await create_policy_version(ctx, doc_id, PolicyVersionCreate(
                    file_id=file_id, expected_version=expected_version,
                    valid_from=datetime(2026, 1, 1, tzinfo=UTC), visibility=visibility,
                    scope={"type": "all"},
                ))
                prepared.append({"document_id": doc_id, "version_id": created.id})
            await verify_initialized_space(db)
        print(json.dumps({"synthetic": True, "prepared": prepared, "existing_skipped": skipped,
                          "model_calls": 0, "permissions_changed": False,
                          "assessment_baseline_prepared": False}, ensure_ascii=False))
    finally:
        for engine in engines:
            await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
