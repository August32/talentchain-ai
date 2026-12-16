import copy

import pytest
from sqlalchemy import select

from app.models.mysql_models import Department, Position
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import OrgReviewCycle, PerformanceRecord, ReviewSnapshot
from app.services.reviews.cycles import position


async def setup(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.target_headcount = 3
        db.add(
            Position(id=2, dept_id=1, job_name="历史岗位二", target_headcount=1, jd_raw_text="synthetic")
        )
        await db.commit()
    async with world.pg() as db:
        for id, job, status in [
            (1, 1, "in_service"),
            (2, 1, "in_service"),
            (3, 2, "in_service"),
            (4, 2, "in_service"),
            (5, 1, "candidate_pool"),
            (6, None, "in_service"),
        ]:
            row = await db.get(TalentArchive, id)
            if row is None:
                row = TalentArchive(id=id, full_name=f"合成人才{id}")
                db.add(row)
            row.dept_id, row.dept_name = 1, "研发部"
            row.job_id, row.job_name, row.person_status = job, f"岗位{job}", status
        for period, version, performance, potential in [
            ("2026Q1", 1, 10, 20),
            ("2026Q1", 2, 70, 40),
            ("2026Q2", 1, 20, 80),
        ]:
            db.add(
                PerformanceRecord(
                    talent_id=1,
                    period=period,
                    version_no=version,
                    performance=performance,
                    potential=potential,
                    evidence={"synthetic": True},
                )
            )
        await db.commit()


async def create(world, key="cycle1", period="2026Q1", role="hr", **extra):
    token = (
        await world.request(
            "POST",
            "/auth/login",
            json={
                "username": {"hr": "hr2", "executive": "executive4", "admin": "admin1"}[role],
                "password": "Talent@2026",
            },
        )
    ).json()["data"]["access_token"]
    return await world.client.post(
        "/api/v1/reviews/cycles",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key},
        json={"period": period, "reason": "合成周期盘点", **extra},
    )


async def calibrate(world, cycle_id, key="cal1", version='"1"', source_id=None, **extra):
    token = (
        await world.request("POST", "/auth/login", json={"username": "hr2", "password": "Talent@2026"})
    ).json()["data"]["access_token"]
    if source_id is None:
        async with world.pg() as db:
            source_id = await db.scalar(
                select(PerformanceRecord.id).where(
                    PerformanceRecord.talent_id == 1,
                    PerformanceRecord.period == "2026Q1",
                    PerformanceRecord.version_no == 2,
                )
            )
    return await world.client.post(
        f"/api/v1/reviews/cycles/{cycle_id}/talents/1/calibrations",
        headers={"Authorization": "Bearer " + token, "Idempotency-Key": key, "If-Match": version},
        json={
            "performance": 80,
            "potential": 90,
            "reason": "核对项目证据后人工校准",
            "evidence": {
                "source_type": "performance",
                "source_id": source_id,
                "source_version": 2,
                "talent_id": 1,
            },
            **extra,
        },
    )


def test_grid_boundaries_and_missing():
    assert position(70, 40) == 6
    assert position(40, 70) == 8
    assert position(0, 0) == 1
    assert position(None, 70) is None
    assert position(40, 70, 30, 80) == 5


@pytest.mark.asyncio
async def test_headcount_latest_period_and_missing_evidence(world):
    await setup(world)
    response = await create(world)
    assert response.status_code == 200, response.text
    result = response.json()["data"]
    positions = result["departments"][0]["positions"]
    assert positions[0]["in_service"] == 2 and positions[0]["vacant"] == 1
    assert positions[0]["candidate_pool"] == 1
    assert positions[1]["in_service"] == 2 and positions[1]["overstaffed"] == 1
    assert result["unassigned_in_service"] == 1
    assert result["talents"][0]["performance"] == 70
    assert result["talents"][0]["position"] == 6
    assert all(t["status"] == "missing_evidence" and t["position"] is None for t in result["talents"][1:])
    replay = await create(world)
    assert replay.json()["data"] == result
    again = (await create(world, "cycle2")).json()["data"]
    assert again["version_no"] == 2 and again["departments"] == result["departments"]


@pytest.mark.asyncio
async def test_calibration_replay_immutable_snapshot_and_period_isolation(world):
    await setup(world)
    cycle = (await create(world)).json()["data"]
    async with world.pg() as db:
        before = copy.deepcopy((await db.get(OrgReviewCycle, cycle["id"])).snapshot)
        old_level = (await db.get(TalentArchive, 1)).talent_level
    result = await calibrate(world, cycle["id"])
    assert result.status_code == 200, result.text
    item = result.json()["data"]["talents"][0]
    assert item["position"] == 9 and item["calibration_version"] == 2
    assert item["calibrations"][0]["before"]["position"] == 6
    assert (await calibrate(world, cycle["id"])).json()["data"] == result.json()["data"]
    assert (await calibrate(world, cycle["id"], key="stale")).status_code == 409
    other = (await create(world, "q2", "2026Q2")).json()["data"]
    assert other["talents"][0]["performance"] == 20 and other["talents"][0]["calibration_version"] == 1
    async with world.pg() as db:
        assert (await db.get(OrgReviewCycle, cycle["id"])).snapshot == before
        assert len((await db.scalars(select(ReviewSnapshot))).all()) == 1
        assert (await db.get(TalentArchive, 1)).talent_level == old_level


@pytest.mark.asyncio
async def test_rename_snapshots_and_deleted_person_do_not_leak_count(world):
    await setup(world)
    cycle = (await create(world)).json()["data"]
    async with world.mysql() as db:
        (await db.get(Department, 1)).dept_name = "当前改名部门"
        (await db.get(Position, 1)).job_name = "当前改名岗位"
        await db.commit()
    result = (await world.request("GET", f"/reviews/cycles/{cycle['id']}")).json()["data"]
    assert result["departments"][0]["dept_name"] == "研发部"
    assert result["departments"][0]["positions"][0]["job_name"] == "AI工程师"
    assert result["talents"][0]["job_name"] == "AI工程师"
    async with world.pg() as db:
        from app.models.records import utc_now

        (await db.get(TalentArchive, 1)).deleted_at = utc_now()
        await db.commit()
    result = (await world.request("GET", f"/reviews/cycles/{cycle['id']}")).json()["data"]
    assert all(t["talent_id"] != 1 for t in result["talents"])
    assert result["departments"][0]["positions"][0]["in_service"] == 1


@pytest.mark.asyncio
async def test_role_boundaries_and_bad_evidence(world):
    await setup(world)
    cycle = (await create(world)).json()["data"]
    assert (await create(world, "exec-create", role="executive")).status_code == 403
    for role in ("admin", "employee"):
        assert (await world.request("GET", f"/reviews/cycles/{cycle['id']}", role=role)).status_code == 403
    assert (
        await world.request("GET", f"/reviews/cycles/{cycle['id']}", role="executive")
    ).status_code == 200
    assert (await calibrate(world, cycle["id"], source_id=999)).status_code == 400
    assert (
        await calibrate(
            world,
            cycle["id"],
            key="bad-shape",
            evidence={
                "source_type": "performance",
                "source_id": {"bad": "shape"},
                "source_version": 2,
                "talent_id": 1,
            },
        )
    ).status_code == 400


async def policy(world):
    from app.models.governance import Role, RoleRule, UserRoleBinding

    async with world.mysql() as db:
        role = Role(code="s603_hr", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        role_id = role.id
        db.add(UserRoleBinding(user_id=2, role_id=role.id, scope_type="all"))
        for resource, actions in [
            ("talent_archive", ["read", "edit", "read_sensitive_detail"]),
            ("position_matching", ["read"]),
        ]:
            for action in actions:
                db.add(
                    RoleRule(
                        role_id=role.id, resource=resource, action=action, scope_type="all", effect="allow"
                    )
                )
        await db.commit()
    world.app.state.access_policy_ready = True
    world.app.state.access_space_key = "s603"
    return role_id


@pytest.mark.asyncio
async def test_custom_deny_hides_counts_blocks_write_and_source_recheck(world):
    from app.models.governance import RoleRule

    await setup(world)
    role_id = await policy(world)
    cycle = await create(world)
    assert cycle.status_code == 200, cycle.text
    cid = cycle.json()["data"]["id"]
    async with world.mysql() as db:
        db.add(
            RoleRule(
                role_id=role_id, resource="talent_archive", action="edit", scope_type="all", effect="deny"
            )
        )
        await db.commit()
    assert (await calibrate(world, cid)).status_code == 403
    async with world.mysql() as db:
        db.add(
            RoleRule(
                role_id=role_id, resource="talent_archive", action="read", scope_type="all", effect="deny"
            )
        )
        await db.commit()
    data = (await world.request("GET", f"/reviews/cycles/{cid}")).json()["data"]
    assert data["talents"] == [] and data["unassigned_in_service"] == 0
    assert all(
        j["in_service"] == 0 and j["candidate_pool"] == 0
        for d in data["departments"]
        for j in d["positions"]
    )


@pytest.mark.asyncio
async def test_source_deletion_and_missing_then_sourced_calibration(world):
    await setup(world)
    cycle = (await create(world)).json()["data"]
    assert (await calibrate(world, cycle["id"])).status_code == 200
    async with world.pg() as db:
        records = (
            await db.scalars(select(PerformanceRecord).where(PerformanceRecord.period == "2026Q1"))
        ).all()
        for source in records:
            await db.delete(source)
        await db.commit()
    result = (await world.request("GET", f"/reviews/cycles/{cycle['id']}")).json()["data"]
    item = result["talents"][0]
    assert item["position"] is None and item["calibrations"] == []
    missing = (await create(world, "empty-period", "2027Q1")).json()["data"]
    assert missing["talents"][0]["position"] is None
    async with world.pg() as db:
        source = PerformanceRecord(
            talent_id=1,
            period="2027Q1",
            version_no=1,
            performance=30,
            potential=50,
            evidence={"synthetic": True},
        )
        db.add(source)
        await db.commit()
        sid = source.id
    response = await calibrate(
        world,
        missing["id"],
        key="sourced-later",
        source_id=sid,
        evidence={"source_type": "performance", "source_id": sid, "source_version": 1, "talent_id": 1},
    )
    assert response.status_code == 200, response.text
    assert response.json()["data"]["talents"][0]["status"] == "calibrated"


@pytest.mark.asyncio
async def test_suggestions_are_bounded_read_only_and_reject_stale_model(world, monkeypatch):
    from app.ai.llm_gateway import LLMGateway
    from app.services.reviews.suggestions import ReviewSignals

    await setup(world)
    cycle = (await create(world)).json()["data"]
    async with world.pg() as db:
        source = await db.scalar(
            select(PerformanceRecord).where(
                PerformanceRecord.period == "2026Q1", PerformanceRecord.version_no == 2
            )
        )
        # A new cycle reads the changed development example, never reuse a frozen source score.
        source.performance, source.potential = 30, 80
        await db.commit()
    cycle = (await create(world, "ai-cycle")).json()["data"]
    calls = []

    async def choose(self, scene, data, schema, **kwargs):
        calls.append(data)
        assert all(s["talent_id"] == 1 for s in data["subjects"])
        return ReviewSignals(items=[{"talent_id": 1, "signal": "development_draft"}])

    monkeypatch.setattr(LLMGateway, "structured", choose)
    path = f"/reviews/cycles/{cycle['id']}/suggestions"
    response = await world.request("POST", path, json={"talent_ids": [1, 2]})
    assert response.status_code == 200, response.text
    data = response.json()["data"]["items"]
    assert next(i for i in data if i["talent_id"] == 2)["signal"] == "supplement_evidence"
    assert next(i for i in data if i["talent_id"] == 1)["evidence"]["talent_id"] == 1
    async with world.pg() as db:
        assert (await db.scalars(select(ReviewSnapshot))).all() == []

    async def invalid(self, scene, data, schema, **kwargs):
        return ReviewSignals(items=[{"talent_id": 1, "signal": "succession_review"}])

    monkeypatch.setattr(LLMGateway, "structured", invalid)
    assert (await world.request("POST", path, json={"talent_ids": [1]})).status_code == 503

    async def stale(self, scene, data, schema, **kwargs):
        async with world.pg() as db:
            row = await db.get(PerformanceRecord, source.id)
            row.evidence = {}
            await db.commit()
        return ReviewSignals(items=[{"talent_id": 1, "signal": "development_draft"}])

    monkeypatch.setattr(LLMGateway, "structured", stale)
    assert (await world.request("POST", path, json={"talent_ids": [1]})).status_code == 409


@pytest.mark.asyncio
async def test_hidden_parent_and_job_moved_to_hidden_department(world):
    await setup(world)
    async with world.mysql() as db:
        (await db.get(Department, 1)).parent_id = 2
        await db.commit()
    cycle = (await create(world)).json()["data"]
    path = f"/reviews/cycles/{cycle['id']}"
    data = (await world.request("GET", path, role="dept_hr")).json()["data"]
    assert len(data["departments"]) == 1 and data["departments"][0]["parent_id"] is None
    async with world.mysql() as db:
        (await db.get(Position, 1)).dept_id = 2
        await db.commit()
    data = (await world.request("GET", path, role="dept_hr")).json()["data"]
    assert all(j["job_id"] != 1 for d in data["departments"] for j in d["positions"])
    assert all(t["job_id"] != 1 for t in data["talents"])


@pytest.mark.asyncio
async def test_concurrent_period_creates_and_calibration_compare_and_swap(world):
    import asyncio

    from app.core.security import create_access_token

    await setup(world)

    def headers(actor, key, version=None):
        token, _ = create_access_token(
            user_id=actor,
            username=f"hr{actor}",
            display_name="HR",
            role_code="hr",
            dept_id=1,
            data_scope="all" if actor == 2 else "dept",
            auth_epoch=1,
        )
        result = {"Authorization": "Bearer " + token, "Idempotency-Key": key}
        if version:
            result["If-Match"] = version
        return result

    results = await asyncio.gather(
        *[
            world.client.post(
                "/api/v1/reviews/cycles",
                headers=headers(actor, f"parallel{actor}"),
                json={"period": "2026Q1", "reason": "并发创建"},
            )
            for actor in (2, 5)
        ]
    )
    assert all(r.status_code in (200, 409) for r in results), [r.text for r in results]
    assert any(r.status_code == 200 for r in results)
    cid = next(r.json()["data"]["id"] for r in results if r.status_code == 200)
    async with world.pg() as db:
        sid = await db.scalar(
            select(PerformanceRecord.id).where(
                PerformanceRecord.period == "2026Q1", PerformanceRecord.version_no == 2
            )
        )
    payload = {
        "performance": 80,
        "potential": 90,
        "reason": "并发校准",
        "evidence": {"source_type": "performance", "source_id": sid, "source_version": 2, "talent_id": 1},
    }
    replies = await asyncio.gather(
        *[
            world.client.post(
                f"/api/v1/reviews/cycles/{cid}/talents/1/calibrations",
                headers=headers(actor, f"cal{actor}", '"1"'),
                json=payload,
            )
            for actor in (2, 5)
        ]
    )
    assert sorted(r.status_code for r in replies) == [200, 409], [r.text for r in replies]
    async with world.pg() as db:
        assert len((await db.scalars(select(ReviewSnapshot))).all()) == 1


@pytest.mark.asyncio
async def test_removed_intermediate_calibration_source_hides_before_score(world):
    await setup(world)
    cycle = (await create(world)).json()["data"]
    async with world.pg() as db:
        source = PerformanceRecord(
            talent_id=1, period="2026Q1", version_no=3, performance=50, potential=50, evidence={"new": True}
        )
        db.add(source)
        await db.commit()
        sid = source.id
    proof = {"source_type": "performance", "source_id": sid, "source_version": 3, "talent_id": 1}
    assert (await calibrate(world, cycle["id"], key="middle", evidence=proof)).status_code == 200
    assert (
        await calibrate(world, cycle["id"], key="last", version='"2"', performance=90)
    ).status_code == 200
    async with world.pg() as db:
        await db.delete(await db.get(PerformanceRecord, sid))
        await db.commit()
    item = (await world.request("GET", f"/reviews/cycles/{cycle['id']}")).json()["data"]["talents"][0]
    assert item["performance"] == 90
    assert len(item["calibrations"]) == 1
    assert item["calibrations"][0]["before"]["performance"] is None
