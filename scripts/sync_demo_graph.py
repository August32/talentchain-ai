"""Populate authoritative RelationEvidence rows from existing synthetic demo records and project to Neo4j.

Idempotent, synthetic-demo-only, zero fabricated facts, zero model calls.
"""

import asyncio
import hashlib
import json
import sys
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from app.ai.graph.adapter import GraphAdapter
from app.ai.graph.authority import GraphAuthority
from app.ai.graph.service import edge_view
from app.core.config import get_settings
from app.core.readiness import check_graph, migration_status
from app.core.security import CurrentUser
from app.core.standard import check, require
from app.models.governance import AuthEpoch, SyncState
from app.models.mysql_models import Department, Position, User
from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
from app.models.talent_history import RelationEvidence
from app.services.access.engine import AccessService
from app.services.access.presets import verify_initialized_space
from app.services.context import Context

MANIFEST = Path("D:/TalentChain-Standard/private/interview-demo.json")
KNOWN = {"admin_demo", "exec_demo", "hr_demo", "emp_zhangwei", "synthetic.demo.hr_reviewer"}


def rel_key(kind: str, start_type: str, start_id: int, end_type: str, end_id: int) -> str:
    return hashlib.sha256(f"{kind}:{start_type}:{start_id}:{end_type}:{end_id}".encode()).hexdigest()


async def main() -> None:
    cfg = get_settings()
    await check(cfg)
    require(all(v["ready"] for v in (await migration_status(cfg)).values()), "migrations not ready")
    await check_graph(15)
    require(MANIFEST.is_file(), "explicit interview demo manifest missing")
    manifest = json.loads(MANIFEST.read_text(encoding="utf-8-sig"))
    require(manifest.get("namespace") == "synthetic.demo", "wrong demo namespace")

    e_my, e_pg = create_async_engine(cfg.mysql_dsn), create_async_engine(cfg.pg_dsn)
    mysql, pgsql = async_sessionmaker(e_my, expire_on_commit=False), async_sessionmaker(e_pg, expire_on_commit=False)
    try:
        async with mysql() as my, pgsql() as pg:
            names = set(await my.scalars(select(User.username)))
            require(names and names <= KNOWN, "non-demo account present; refusing graph sync")
            await verify_initialized_space(my)

            # Use HR identity so talent_archive + position_matching + assessment + training are all authorized.
            actor = await my.scalar(select(User).where(User.username == "hr_demo", User.deleted_at.is_(None)))
            require(actor is not None and actor.is_active == 1, "hr_demo missing")
            epoch = await my.get(AuthEpoch, actor.id)
            require(epoch is not None and epoch.blocked_by is None, "hr_demo epoch not ready")

            identity = CurrentUser(
                user_id=actor.id,
                username=actor.username,
                display_name=actor.display_name,
                role_code=actor.role_code,
                data_scope=actor.data_scope,
                dept_id=actor.dept_id,
                auth_epoch=epoch.epoch,
                jti="internal-synthetic-graph-sync",
                exp=int(datetime.now(UTC).timestamp()) + 3600,
            )
            ctx = Context(my, pg, identity)
            ctx.access = AccessService(my, pg, identity, "m0")
            await ctx.access.refresh()

            depts = {
                d.id: d
                for d in (await my.scalars(select(Department).where(Department.deleted_at.is_(None)))).all()
            }
            positions = {
                p.id: p
                for p in (await my.scalars(select(Position).where(Position.deleted_at.is_(None)))).all()
            }
            talents = (
                await pg.scalars(select(TalentArchive).where(TalentArchive.deleted_at.is_(None)))
            ).all()
            assessments = (
                await pg.scalars(select(AssessmentTask).where(AssessmentTask.status == "completed"))
            ).all()
            plans = (
                await pg.scalars(select(TrainingPlan).where(TrainingPlan.status.in_(("active", "completed"))))
            ).all()

            candidates: list[dict] = []
            for p in positions.values():
                if p.dept_id in depts:
                    candidates.append(
                        dict(
                            relation_type="belongs_to",
                            start_type="position",
                            start_id=p.id,
                            end_type="department",
                            end_id=p.dept_id,
                            source_type="position",
                            source_id=p.id,
                            source_version=p.row_version,
                        )
                    )
            for t in talents:
                if t.dept_id in depts:
                    candidates.append(
                        dict(
                            relation_type="belongs_to",
                            start_type="talent",
                            start_id=t.id,
                            end_type="department",
                            end_id=t.dept_id,
                            source_type="talent",
                            source_id=t.id,
                            source_version=t.row_version,
                        )
                    )
                if t.job_id in positions:
                    candidates.append(
                        dict(
                            relation_type="holds_position",
                            start_type="talent",
                            start_id=t.id,
                            end_type="position",
                            end_id=t.job_id,
                            source_type="talent",
                            source_id=t.id,
                            source_version=t.row_version,
                        )
                    )
            talent_ids = {t.id for t in talents}
            for a in assessments:
                if a.talent_id in talent_ids:
                    candidates.append(
                        dict(
                            relation_type="assessed_in",
                            start_type="talent",
                            start_id=a.talent_id,
                            end_type="assessment",
                            end_id=a.id,
                            source_type="assessment",
                            source_id=a.id,
                            source_version=getattr(a, "row_version", 1),
                        )
                    )
            for pl in plans:
                if pl.talent_id in talent_ids:
                    candidates.append(
                        dict(
                            relation_type="trained_in",
                            start_type="talent",
                            start_id=pl.talent_id,
                            end_type="training",
                            end_id=pl.id,
                            source_type="training",
                            source_id=pl.id,
                            source_version=getattr(pl, "row_version", 1),
                        )
                    )

            authority = GraphAuthority(ctx)
            adapter = GraphAdapter()
            created_rows = 0
            published = 0
            skipped = 0
            now = datetime.now(UTC)

            for spec in candidates:
                key = rel_key(
                    spec["relation_type"],
                    spec["start_type"],
                    spec["start_id"],
                    spec["end_type"],
                    spec["end_id"],
                )
                latest = await pg.scalar(
                    select(RelationEvidence)
                    .where(RelationEvidence.relation_key == key)
                    .order_by(RelationEvidence.version_no.desc())
                    .limit(1)
                )
                if latest is None or latest.source_version != spec["source_version"]:
                    latest = RelationEvidence(
                        relation_key=key,
                        version_no=(latest.version_no + 1) if latest else 1,
                        start_type=spec["start_type"],
                        start_id=spec["start_id"],
                        end_type=spec["end_type"],
                        end_id=spec["end_id"],
                        relation_type=spec["relation_type"],
                        source_type=spec["source_type"],
                        source_id=spec["source_id"],
                        source_version=spec["source_version"],
                        nature="verified",
                        confidence=1,
                        valid_from=now,
                        review_status="approved",
                        review_record={"source": "synthetic_demo_graph_sync"},
                    )
                    pg.add(latest)
                    await pg.flush()
                    created_rows += 1

                view = await edge_view(ctx, latest, authority)
                if view is None:
                    skipped += 1
                    continue
                edge, start, end = view
                await adapter.delete(key)
                await adapter.publish(
                    {
                        "key": key,
                        "version": latest.version_no,
                        "start": start["key"],
                        "start_type": latest.start_type,
                        "start_id": latest.start_id,
                        "start_version": start["version"],
                        "end": end["key"],
                        "end_type": latest.end_type,
                        "end_id": latest.end_id,
                        "end_version": end["version"],
                        "kind": edge.kind,
                        "source_type": latest.source_type,
                        "source_id": latest.source_id,
                        "source_version": latest.source_version,
                    }
                )
                state = await my.scalar(
                    select(SyncState).where(
                        SyncState.target == "graph",
                        SyncState.generation == 1,
                        SyncState.object_type == "relation_evidence",
                        SyncState.object_id == latest.id,
                    )
                )
                if state is None:
                    my.add(
                        SyncState(
                            target="graph",
                            generation=1,
                            object_type="relation_evidence",
                            object_id=latest.id,
                            source_version=latest.version_no,
                            status="ready",
                            watermark=f"v{latest.version_no}",
                            failures=0,
                        )
                    )
                else:
                    state.source_version = latest.version_no
                    state.status = "ready"
                    state.watermark = f"v{latest.version_no}"
                    state.failures = 0
                published += 1

            await pg.commit()
            await my.commit()
            print(
                json.dumps(
                    {
                        "synthetic": True,
                        "candidates": len(candidates),
                        "created_rows": created_rows,
                        "published_to_neo4j": published,
                        "skipped": skipped,
                    },
                    ensure_ascii=False,
                )
            )
    finally:
        await e_my.dispose()
        await e_pg.dispose()


if __name__ == "__main__":
    asyncio.run(main())
