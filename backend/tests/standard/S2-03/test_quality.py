from copy import deepcopy
from datetime import date

import pytest
from sqlalchemy import select

from app.api.v1.quality import binding
from app.core.exceptions import AppException
from app.models import TalentArchive
from app.models.governance import QualityIssue
from app.services import quality
from app.services.quality.datasets import generate
from app.services.quality.rules import RULES, detect, fingerprint


def test_independent_datasets_and_six_rules():
    samples = [generate(711, purpose) for purpose in ("normal", "anomaly", "frozen")]
    assert len({s["key"] for s in samples}) == 3
    assert len({s["digest"] for s in samples}) == 3
    for sample in samples:
        assert sample == generate(711, sample["purpose"])
    normal, anomaly, frozen = samples
    for sample in (normal, frozen):
        assert detect(sample["data"], date(2026, 12, 14), projections=sample["index"]) == []
    before = deepcopy(anomaly)
    findings = detect(anomaly["data"], date(2026, 12, 14), projections=anomaly["index"])
    assert set(f.rule for f in findings) == set(RULES)
    assert anomaly == before
    assert all(f.evidence["locator"] and f.evidence["source_hash"] for f in findings)
    assert all("example.invalid" not in str(f.evidence) for f in findings)


def test_index_tombstones_and_same_name():
    sample = generate(1, "normal")
    person = sample["data"]["talent_archives"][0]
    sample["data"]["talent_archives"].append({**person, "id": 2, "email": "other@example.invalid"})
    assert not detect(sample["data"], date(2026, 1, 1), ("duplicate",))
    person["deleted_at"] = "2026-01-01"
    found = detect(sample["data"], date(2026, 1, 1), ("index",), sample["index"])
    assert found[0].evidence["reason"] == "deleted_or_orphan"


async def test_scan_draft_idempotence_and_source_preserved(world):
    async with world.mysql() as db, world.pg() as pg:
        before = fingerprint(await quality.snapshot(db, pg))
        result = await quality.scan(db, pg, "test", date(2026, 12, 14))
        assert result["unavailable"] == ["index"]
        await db.commit()
        second = await quality.scan(db, pg, "test", date(2026, 12, 14))
        assert second == result
        assert result["issue_ids"]
        issue = await db.get(QualityIssue, result["issue_ids"][0])
        draft = await quality.draft(db, pg, issue, "test")
        assert draft["status"] == "draft" and draft["requires_confirmation"]
        await db.commit()
        assert fingerprint(await quality.snapshot(db, pg)) == before
        with pytest.raises(AppException) as wrong:
            await quality.draft(db, pg, issue, "another-space")
        assert wrong.value.code == 40301
        # Change the source without bumping its row version to verify content fingerprint protection.
        original_snapshot = quality.snapshot

        async def changed(*args):
            data = await original_snapshot(*args)
            for rows in data.values():
                for row in rows:
                    if row["id"] == issue.object_id:
                        row["unexpected_change"] = True
            return data

        from unittest.mock import patch

        with patch.object(quality, "snapshot", changed):
            with pytest.raises(AppException) as stale:
                await quality.draft(db, pg, issue, "test")
        assert stale.value.code == 40902


async def test_api_permissions_replay_versions(world):

    from fastapi import Depends

    from app.services.context import get_context

    async def test_binding(ctx=Depends(get_context)):
        if ctx.user.role_code not in ("admin", "hr") or ctx.user.data_scope != "all":
            raise AppException(40301)
        return ctx, {"space": "fixture", "marker": "fixture"}

    world.app.dependency_overrides[binding] = test_binding
    from app.core.security import create_access_token

    async def send(method, path, role="admin", **kwargs):
        uid = {"admin": 1, "employee": 3, "executive": 4, "dept_hr": 5}[role]
        actual_role = "hr" if role == "dept_hr" else role
        token = create_access_token(
            auth_epoch=1,
            user_id=uid,
            username=f"{actual_role}{uid}",
            display_name=role,
            role_code=actual_role,
            dept_id=1,
            data_scope="all" if role in ("admin", "executive") else "dept" if uid == 5 else "self",
        )[0]
        headers = kwargs.pop("headers", {})
        return await world.client.request(
            method, "/api/v1" + path, headers={"Authorization": "Bearer " + token, **headers}, **kwargs
        )

    headers = {"Idempotency-Key": "scan"}
    first = await send("POST", "/quality/scans", "admin", json={"as_of": "2026-12-14"}, headers=headers)
    assert first.status_code == 200, first.text
    again = await send("POST", "/quality/scans", "admin", json={"as_of": "2026-12-14"}, headers=headers)
    assert first.json()["data"] == again.json()["data"]
    mismatch = await send("POST", "/quality/scans", "admin", json={"as_of": "2025-12-14"}, headers=headers)
    assert mismatch.status_code == 409
    listed = await send("GET", "/quality/issues", "admin")
    issue = listed.json()["data"]["items"][0]
    path = f"/quality/issues/{issue['id']}/drafts"
    request_headers = {"Idempotency-Key": "draft", "If-Match": f'"{issue["row_version"]}"'}
    response = await send("POST", path, "admin", json={}, headers=request_headers)
    assert response.status_code == 200, response.text
    repeat = await send("POST", path, "admin", json={}, headers=request_headers)
    assert repeat.status_code == 200
    assert response.json()["data"] == repeat.json()["data"]
    for role in ("employee", "executive", "dept_hr"):
        assert (await send("GET", "/quality/issues", role)).status_code == 403
    async with world.pg() as pg:
        assert (await pg.get(TalentArchive, 1)).full_name == "人才1"


@pytest.mark.parametrize("rule", RULES)
def test_rule_selection(rule):
    sample = generate(12, "anomaly")
    found = detect(sample["data"], date(2026, 12, 14), (rule,), sample["index"])
    assert found and {f.rule for f in found} == {rule}


async def test_worker_marker_rejects_cross_space(world):
    from app.workers.quality import run

    async with world.mysql() as db, world.pg() as pg:
        from app.core import standard as st

        for session in (db, pg):
            conn = await session.connection()
            await conn.run_sync(st.metadata.create_all)
            await session.execute(st.marks.insert().values(key_id="first"))
            await session.commit()
        with pytest.raises(RuntimeError, match="quality worker space"):
            await run("second", "second", db, pg, date(2026, 12, 14), RULES)
        assert (await db.scalars(select(QualityIssue))).all() == []
        result = await run("first", "first", db, pg, date(2026, 12, 14), RULES)
        assert result["issue_ids"]


@pytest.mark.skipif(__import__("os").getenv("TC_QUALITY_DRILL") != "1", reason="disposable dual DB drill")
async def test_real_dual_database_preserves_source():
    from sqlalchemy.ext.asyncio import async_sessionmaker

    from app.models import Department, MySQLBase, PgSQLBase, Position
    from app.models.talent_history import Certificate
    from app.services.tasks.drill import disposable

    async with disposable("mysql") as (_, my), disposable("pgsql") as (_, pg_engine):
        for engine, base in ((my, MySQLBase), (pg_engine, PgSQLBase)):
            async with engine.begin() as conn:
                await conn.run_sync(base.metadata.create_all)
        async with (
            async_sessionmaker(my, expire_on_commit=False)() as db,
            async_sessionmaker(pg_engine, expire_on_commit=False)() as pg,
        ):
            dept = Department(dept_code="isolated", dept_name="研发部")
            db.add(dept)
            await db.flush()
            from app.models.records import utc_now

            dept.deleted_at = utc_now()
            db.add(Position(dept_id=dept.id, job_name="工程师", jd_raw_text=""))
            await db.commit()
            for name in ("甲", "乙"):
                pg.add(
                    TalentArchive(
                        full_name=name,
                        email="same@example.invalid",
                        highest_education="",
                        work_experiences=[
                            {"start_date": "2020-01-01", "end_date": "2024-01-01"},
                            {"start_date": "2023-01-01", "end_date": "2025-01-01"},
                        ],
                    )
                )
            await pg.flush()
            person = (await pg.scalars(select(TalentArchive).limit(1))).one()
            pg.add(
                Certificate(
                    talent_id=person.id,
                    name="专业证书",
                    valid_from=date(2020, 1, 1),
                    expires_on=date(2025, 1, 1),
                )
            )
            await pg.commit()
            before = fingerprint(await quality.snapshot(db, pg))

            async def index(space):
                assert space == "quality-drill"
                return {"talent_archives": {person.id: 0}}

            result = await quality.scan(db, pg, "quality-drill", date(2026, 12, 14), provider=index)
            assert all(result["counts"][rule] for rule in RULES)
            await db.commit()
            for issue in await db.scalars(select(QualityIssue)):
                await quality.draft(db, pg, issue, "quality-drill", index)
            await db.commit()
            assert fingerprint(await quality.snapshot(db, pg)) == before


async def test_partial_index_inventory_is_reported(world):
    async with world.mysql() as db, world.pg() as pg:

        async def partial(space):
            return {"talent_archives": {}}

        result = await quality.scan(db, pg, "test", date(2026, 12, 14), ("index",), partial)
        assert result["counts"]["index"] == 3
        assert set(result["unavailable"]) == {
            "index:positions",
            "index:policy_chunks",
            "index:exam_questions",
        }
        assert result["index_checked_tables"] == ["talent_archives"]


async def test_integrated_binding_rejects_other_spaces(world, tmp_path, monkeypatch):
    import sys
    from pathlib import Path
    from types import SimpleNamespace

    from app.core import standard as st
    from app.models.governance import SimulationRun
    from app.workers import simulation
    from app.workers.simulation import provision

    sys.path.insert(0, str(Path(__file__).parents[1] / "S2-01"))
    from test_simulations import target

    monkeypatch.setenv("TC_STANDARD", "m0")
    monkeypatch.setattr(st, "STORE", tmp_path.resolve())

    async def head(_):
        return SimpleNamespace(object_id=10, payload_ref="")

    monkeypatch.setattr(simulation, "pointer", head)

    async with world.mysql() as db:
        db.add(
            SimulationRun(
                id=10,
                seed=1,
                base_date=date(2026, 12, 14),
                scale={},
                generator_version="test",
                dictionary_version="test",
                virtual_at=__import__("datetime").datetime(2026, 12, 14),
                cursor_no=0,
                status="running",
            )
        )
        await db.commit()

    async with target(tmp_path / "simulations", "demo-10") as space:

        async def resolve(root, name, settings):
            assert name == "demo-10" and root == tmp_path / "simulations" / "demo-10"
            return space

        monkeypatch.setattr(provision, "open_space", resolve)
        assert (await world.request("GET", "/quality/issues?space=demo-10", "admin")).status_code == 200
        assert (await world.request("GET", "/quality/issues?space=demo-11", "admin")).status_code == 403
        assert (await world.request("GET", "/quality/issues?space=demo-10", "employee")).status_code == 403
        assert (
            await world.request(
                "POST",
                "/quality/scans",
                "admin",
                json={"space": "sim-frozen-eval", "as_of": "2026-12-14"},
            )
        ).status_code == 403
