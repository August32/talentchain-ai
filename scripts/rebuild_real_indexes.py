"""Explicit paid synthetic index rebuild. No startup indexing or automatic budget activation.

Run only AFTER an administrator approved a current shared budget:
  TC_STANDARD=m0 TC_AI_MODE=real python scripts/rebuild_real_indexes.py --confirm-paid
Completed steps can resume from --progress; a started/uncertain step requires manual
receipt reconciliation and is NEVER blindly repeated. Only full success writes index_model.
"""

import argparse
import asyncio
import hashlib
import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_PROGRESS = ROOT / ".standard-local/real-index-rebuild.json"


def save(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_text(
        json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    os.replace(temporary, path)


async def rebuild(progress_path):
    import httpx
    from app.ai.milvus_init import STANDARD_SPACE
    from app.ai.rag.index import rebuild_policy_index
    from app.ai.vanna_engine.engine import seed_training
    from app.core.database import close_db_and_redis, get_mysql_db, get_pg_db
    from app.core.model_runtime_config import MODELS, PATH, mode, policy
    from app.core.security import decode_access_token
    from app.models.governance import PolicyVersion
    from app.models.model_execution import ModelDispatch, ModelExecutionApproval
    from app.models.mysql_models import Position, User
    from app.models.pgsql_models import ExamQuestion, TalentArchive
    from app.services.access.engine import AccessService, ObjectRef
    from app.services.context import Context
    from app.services.model_routes.indexes import initialize
    from app.services.model_routes.runtime import active, configured
    from app.services.talent_service import model_digest
    from sqlalchemy import func, select

    if mode() != "real" or not configured():
        raise RuntimeError(
            "Real runtime/source policy is not configured; zero provider calls"
        )
    original = policy()
    accounts = json.loads(
        Path("D:/TalentChain-Standard/private/interview-demo.json").read_text()
    )["accounts"]
    expected = {
        "admin_demo",
        "exec_demo",
        "hr_demo",
        "emp_zhangwei",
        "synthetic.demo.hr_reviewer",
    }
    state = (
        json.loads(progress_path.read_text())
        if progress_path.exists()
        else {"run_id": str(uuid4()), "model": MODELS["embedding"], "steps": {}}
    )
    if state["model"] != MODELS["embedding"]:
        raise RuntimeError("Progress belongs to another embedding model")
    save(progress_path, state)

    @asynccontextmanager
    async def actor(role):
        async with httpx.AsyncClient(trust_env=False, timeout=15) as client:
            response = await client.post(
                "http://127.0.0.1:8000/api/v1/auth/login", json=accounts[role]
            )
            if response.status_code != 200:
                raise RuntimeError("Normal local login failed")
            identity = decode_access_token(response.json()["data"]["access_token"])
        async with (
            asynccontextmanager(get_mysql_db)() as mysql,
            asynccontextmanager(get_pg_db)() as pg,
        ):
            if (
                set(
                    (
                        await mysql.scalars(
                            select(User.username).where(User.deleted_at.is_(None))
                        )
                    ).all()
                )
                != expected
            ):
                raise RuntimeError(
                    "Not the approved five-account synthetic Standard installation"
                )
            ctx = Context(mysql, pg, identity)
            ctx.access = AccessService(mysql, pg, identity, "m0")
            await ctx.access.refresh()
            ctx.policy_projection_namespace = STANDARD_SPACE
            old_gateway = ctx.gateway

            def gateway(*args, **kwargs):
                value = old_gateway(*args, **kwargs)
                value.policy_embedding_pin = MODELS["embedding"]
                if value.mock or value.execution is None:
                    raise RuntimeError(
                        "Controlled real executor is not bound; zero provider calls"
                    )
                return value

            ctx.gateway = gateway
            try:
                yield ctx
            finally:
                await mysql.rollback()
                await pg.rollback()
                await ctx.flush_ai_audit()

    async def budget(ctx):
        pointer, batch, limits = await active(ctx.mysql)
        from datetime import UTC, datetime

        if (
            not pointer
            or pointer.status != "approved"
            or not batch
            or batch.status != "approved"
            or batch.spent + batch.reserved >= batch.budget
            or datetime.fromisoformat(limits["expires_at"]) <= datetime.now(UTC)
        ):
            raise RuntimeError("No approved active budget; zero new provider calls")
        if "batch_id" in state and state["batch_id"] != batch.id:
            raise RuntimeError("Progress budget changed; no implicit new batch")
        claimed = await ctx.mysql.scalar(
            select(func.count())
            .select_from(ModelDispatch)
            .join(
                ModelExecutionApproval,
                ModelExecutionApproval.id == ModelDispatch.approval_id,
            )
            .where(ModelExecutionApproval.batch_id == batch.id)
        )
        if claimed >= limits["call_limit"]:
            raise RuntimeError(
                "Active budget call slots exhausted; zero new provider calls"
            )
        state["batch_id"] = batch.id
        save(progress_path, state)

    async def step(ctx, key, sources, work):
        fingerprint = hashlib.sha256(
            json.dumps(
                sources, ensure_ascii=False, default=str, sort_keys=True
            ).encode()
        ).hexdigest()
        old = state["steps"].get(key)
        if old:
            if old["source_digest"] != fingerprint:
                raise RuntimeError(
                    "Source changed since previous attempt; manual review required"
                )
            if old["status"] == "completed":
                return
            raise RuntimeError(
                "Started/unknown step must be reconciled; no blind resend"
            )
        await budget(ctx)
        await ctx.recheck_access()
        ctx.model_task_key = f"real-rebuild:{state['run_id']}:{key}"
        state["steps"][key] = {"status": "started", "source_digest": fingerprint}
        save(progress_path, state)
        await work()
        state["steps"][key]["status"] = "completed"
        save(progress_path, state)
        await ctx.mysql.rollback()
        await ctx.pg.rollback()
        # Rollback expires ORM authorization bindings; reload before the next source.
        await ctx.access.refresh()

    async def vectors(ctx, name, rows, text_key, skill):
        for offset in range(0, len(rows), 10):
            items = rows[offset : offset + 10]

            async def write(items=items):
                gateway = ctx.gateway(skill, "real_index_rebuild")
                values = await gateway.embed([r[text_key] for r in items])
                await ctx.recheck_access()
                published = []
                for row, value in zip(items, values, strict=True):
                    item = {**row, "embedding": value}
                    if name == "col_exam_questions":
                        item.pop("stem")
                    if name == "col_job_models":
                        item["jd_digest"] = hashlib.sha256(
                            row["jd_digest"].encode()
                        ).hexdigest()
                    published.append(item)
                await ctx.vectors.upsert(name, published)

            await step(ctx, name + ":" + str(offset), items, write)

    try:
        async with actor("hr") as ctx:
            await budget(
                ctx
            )  # Before collection creation, source reads or model requests.
            # Clear a previous ready marker before any partial rebuild can be visible.
            original.pop("index_model", None)
            save(PATH, original)
            await initialize()
            ids = await ctx.access.authorized_talent_ids("talent_archive", "read")
            talents = (
                await ctx.pg.scalars(
                    select(TalentArchive)
                    .where(
                        TalentArchive.id.in_(ids), TalentArchive.deleted_at.is_(None)
                    )
                    .order_by(TalentArchive.id)
                )
            ).all()
            rows = []
            for talent in talents:
                rows.append(
                    {
                        "talent_id": talent.id,
                        "dept_id": talent.dept_id or 0,
                        "person_status": talent.person_status,
                        "highest_education": talent.highest_education,
                        "work_years": float(talent.work_years),
                        "talent_level": talent.talent_level,
                        "resume_digest": await model_digest(ctx, talent),
                    }
                )
            await vectors(
                ctx, "col_talent_resumes", rows, "resume_digest", "skill_resume_parse"
            )
            jobs = []
            for job in (
                await ctx.mysql.scalars(
                    select(Position)
                    .where(Position.deleted_at.is_(None))
                    .order_by(Position.id)
                )
            ).all():
                try:
                    await ctx.access.authorize(
                        "position_matching", "read", ObjectRef(dept_id=job.dept_id)
                    )
                except Exception as exc:
                    from app.core.exceptions import AppException, ErrorCode

                    if (
                        isinstance(exc, AppException)
                        and exc.code == ErrorCode.FORBIDDEN
                    ):
                        continue
                    raise
                jobs.append(job)
            job_rows = [
                {
                    "job_id": j.id,
                    "dept_id": j.dept_id,
                    "min_education": j.min_education,
                    "min_work_years": float(j.min_work_years),
                    "jd_digest": j.jd_raw_text,
                }
                for j in jobs
            ]
            categories = {j.job_category for j in jobs}
            await vectors(
                ctx, "col_job_models", job_rows, "jd_digest", "skill_job_match"
            )
            questions = (
                await ctx.pg.scalars(
                    select(ExamQuestion)
                    .where(ExamQuestion.job_category.in_(categories))
                    .order_by(ExamQuestion.id)
                )
            ).all()
            question_rows = []
            for q in questions:
                await ctx.access.authorize("assessment", "read")
                # These are authorized question-bank source stems, not answers or
                # assessment-result narratives. They have their own edit gate.
                await ctx.access.authorize("assessment", "edit")
                question_rows.append(
                    {
                        "question_id": q.id,
                        "job_category": q.job_category,
                        "capability_dim": q.capability_dim,
                        "difficulty_level": q.difficulty_level,
                        "question_type": q.question_type,
                        "stem": q.stem,
                    }
                )
            await vectors(
                ctx, "col_exam_questions", question_rows, "stem", "skill_adaptive_exam"
            )

            async def vanna():
                await seed_training(
                    ctx.vectors, ctx.gateway("skill_vanna_ask", "real_index_rebuild")
                )

            await step(
                ctx,
                "vanna_training",
                {
                    "model": MODELS["embedding"],
                    "source": hashlib.sha256(
                        (ROOT / "backend/app/ai/vanna_engine/engine.py").read_bytes()
                    ).hexdigest(),
                },
                vanna,
            )
        async with actor("admin") as ctx:
            await budget(ctx)
            from datetime import UTC, datetime

            now = datetime.now(UTC)
            versions = (
                await ctx.mysql.scalars(
                    select(PolicyVersion)
                    .where(
                        PolicyVersion.status == "active",
                        PolicyVersion.valid_from <= now,
                        (
                            PolicyVersion.valid_to.is_(None)
                            | (PolicyVersion.valid_to > now)
                        ),
                    )
                    .order_by(PolicyVersion.id)
                )
            ).all()
            snapshots = [{"id": v.id, "hash": v.content_hash} for v in versions]
            for snapshot in snapshots:

                async def policy_index(snapshot=snapshot):
                    await rebuild_policy_index(ctx, snapshot["id"])

                await step(ctx, "policy:" + str(snapshot["id"]), snapshot, policy_index)
        if policy() != original:
            raise RuntimeError("Private runtime policy changed; refusing ready marker")
        original["index_model"] = MODELS["embedding"]
        save(PATH, original)
        state["status"] = "completed"
        save(progress_path, state)
        print(
            "Real indexes rebuilt; ready marker updated. See private progress for run/batch IDs."
        )
    finally:
        await close_db_and_redis()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-paid", action="store_true")
    parser.add_argument("--progress", type=Path, default=DEFAULT_PROGRESS)
    args = parser.parse_args()
    if not args.confirm_paid:
        parser.error(
            "Requires --confirm-paid and an already approved active budget; no provider request sent"
        )
    os.environ["TC_STANDARD"] = "m0"
    os.environ["TC_AI_MODE"] = "real"
    os.environ["ACCESS_POLICY_ENABLED"] = "true"
    sys.path.insert(0, str(ROOT / "backend"))
    asyncio.run(rebuild(args.progress))


if __name__ == "__main__":
    main()
