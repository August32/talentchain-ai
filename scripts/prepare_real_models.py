"""Prepare the approved synthetic Standard namespace, no budget or provider calls."""

import asyncio
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
os.environ["TC_STANDARD"] = "m0"
os.environ["TC_AI_MODE"] = "demo"
from app.core.database import close_db_and_redis, get_mysql_db
from app.core.model_runtime_config import MODELS, PATH, credentials
from app.core.standard import secrets
from app.models.mysql_models import User
from app.services.model_routes.execution import digest
from sqlalchemy import select


async def main():
    expected = {
        "admin_demo",
        "exec_demo",
        "hr_demo",
        "emp_zhangwei",
        "synthetic.demo.hr_reviewer",
    }
    async for db in get_mysql_db():
        users = set(
            (
                await db.scalars(select(User.username).where(User.deleted_at.is_(None)))
            ).all()
        )
        if users != expected:
            raise RuntimeError(
                "Only the explicitly approved synthetic installation is eligible"
            )
    if credentials() is None:
        raise RuntimeError("Official Standard credentials missing; no legacy reuse")
    data = {
        "models": MODELS,
        "price_date": "2026-12-17",
        "source_policy": "synthetic_only",
        "space_digest": digest(secrets()["STD_MARK"]),
        "approved_users": sorted(expected),
    }
    if PATH.exists():
        previous = json.loads(PATH.read_text(encoding="utf-8-sig"))
        if previous.get("space_digest") != data["space_digest"]:
            raise RuntimeError("Existing source policy mismatch")
        if previous.get("index_model"):
            data["index_model"] = previous["index_model"]
    PATH.write_text(json.dumps(data, indent=2), encoding="utf-8")
    await close_db_and_redis()
    print(
        json.dumps(
            {
                "configured": True,
                "budget_opened": False,
                "provider_calls": 0,
                "mode_on_next_start": "real",
            }
        )
    )


if __name__ == "__main__":
    asyncio.run(main())
