"""Read-only frozen asset adapter and independent async evaluation storage."""

import hashlib
import importlib.util
import json
import sys
from contextlib import asynccontextmanager
from pathlib import Path

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.models.base import EvaluationBase
from app.models.evaluation import DatasetVersion, EvalCase
from app.models.records import utc_now

PATH = Path("D:/TalentChain-Standard/evaluation/interview.db")
ROOT = Path(__file__).resolve().parents[4]
FOLDER = ROOT / "backend/tests/evaluation"
_MODULE = None


def baseline():
    global _MODULE
    if _MODULE is None:
        name = "tc_interview_evaluation_baseline"
        spec = importlib.util.spec_from_file_location(
            name, FOLDER / "baseline.py", submodule_search_locations=[str(FOLDER)]
        )
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        spec.loader.exec_module(module)
        _MODULE = module
    return _MODULE


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, default=str).encode()
    ).hexdigest()


def catalog():
    manifest, splits = baseline().validate()
    raw = (FOLDER / "manifest.json").read_bytes()
    model = [
        json.loads(line)
        for line in (FOLDER / "model_frozen.jsonl").read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    return [
        (
            manifest["version"],
            "offline_non_model_baseline",
            hashlib.sha256(raw).hexdigest(),
            splits["frozen.jsonl"],
        ),
        (manifest["model_version"], "frozen_model", manifest["model_sha256"], model),
    ]


@asynccontextmanager
async def database():
    PATH.parent.mkdir(parents=True, exist_ok=True)
    engine = create_async_engine("sqlite+aiosqlite:///" + PATH.as_posix(), connect_args={"timeout": 30})
    try:
        async with engine.begin() as connection:
            await connection.run_sync(EvaluationBase.metadata.create_all)
        async with AsyncSession(engine, expire_on_commit=False) as db:
            # ORM UPDATE acquires SQLite's writer lock even on first initialization.
            # Request keys and results then commit atomically in this same database.
            await db.execute(update(DatasetVersion).values(strata=DatasetVersion.strata))
            for key, kind, checksum, rows in catalog():
                dataset = await db.scalar(
                    select(DatasetVersion).where(
                        DatasetVersion.dataset_key == key, DatasetVersion.version_no == 1
                    )
                )
                if dataset is None:
                    dataset = DatasetVersion(
                        dataset_key=key,
                        version_no=1,
                        manifest_hash=checksum,
                        strata={"kind": kind, "count": len(rows), "requests": {}},
                        frozen_at=utc_now(),
                    )
                    db.add(dataset)
                    await db.flush()
                    for row in rows:
                        db.add(
                            EvalCase(
                                dataset_version_id=dataset.id,
                                sample_key=row["case_id"],
                                stratum=row.get("group", row.get("kind", "offline")),
                                input_data={},
                                reference_answer="",
                                evidence={},
                                rubric={},
                                source_hash=digest(row),
                            )
                        )
                    await db.flush()
                elif dataset.manifest_hash != checksum or dataset.strata["count"] != len(rows):
                    raise ValueError("Evaluation manifest version mismatch")
                registered = (
                    await db.scalars(select(EvalCase).where(EvalCase.dataset_version_id == dataset.id))
                ).all()
                if {c.sample_key: c.source_hash for c in registered} != {
                    r["case_id"]: digest(r) for r in rows
                }:
                    raise ValueError("Evaluation case registry mismatch")
            try:
                yield db
            except BaseException:
                await db.rollback()
                raise
    finally:
        await engine.dispose()
