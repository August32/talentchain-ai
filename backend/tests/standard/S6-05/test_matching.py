import pytest
from sqlalchemy import select

from app.models.mysql_models import Position
from app.models.pgsql_models import TalentArchive
from app.models.talent_history import SuccessionCandidate
from app.services.matching.engine import total


def test_missing_factor_and_failed_hard_gate_never_rank():
    candidate = {
        "hard_filter_status": "passed",
        "factors": [
            {"key": "skill_fit", "score": 0},
            {"key": "experience_fit", "score": 80},
            {"key": "assessment_fit", "score": None},
            {"key": "vector_score", "score": None},
        ],
    }
    weights = {"skill_fit": 1, "experience_fit": 0, "assessment_fit": 0, "vector_score": 0}
    assert total(candidate, weights) == 0
    assert total(candidate, {**weights, "skill_fit": 0.5, "assessment_fit": 0.5}) is None
    candidate["hard_filter_status"] = "failed"
    assert total(candidate, weights) is None


@pytest.mark.asyncio
async def test_new_api_pending_and_simulation_reuses_factors(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.required_skills_json = []
        await db.commit()
    result = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    assert result.status_code == 200, result.text
    candidates = [p["candidate"] for p in result.json()["data"]["items"]]
    assert candidates and all(c["official_score"] is None for c in candidates)
    request = {
        "job_id": 1,
        "weights": {"skill_fit": 1, "experience_fit": 0, "assessment_fit": 0, "vector_score": 0},
    }
    compared = await world.request("POST", "/matching/weight-simulations", json=request)
    assert compared.status_code == 200, compared.text
    data = compared.json()["data"]
    assert next(c for c in data["candidates"] if c["talent_id"] == 1)["simulated_score"] == 100
    assert next(c for c in data["candidates"] if c["talent_id"] == 3)["simulated_score"] is None
    async with world.mysql() as db:
        assert (await db.get(Position, 1)).current_weight_id is None


@pytest.mark.asyncio
async def test_succession_draft_null_months_replay_and_stale_hash(world):
    from app.core.security import create_access_token

    token = create_access_token(
        user_id=2,
        username="hr2",
        display_name="hr",
        role_code="hr",
        dept_id=1,
        data_scope="all",
        auth_epoch=1,
    )[0]
    plan = await world.request("POST", "/positions/1/succession", json={"top_k": 3})
    assert plan.status_code == 200, plan.text
    data = plan.json()["data"]
    assert data["in_service"] == 1 and data["candidate_pool"] == 2 and data["vacant"] == 2
    assert all(c["candidate"]["person_status"] == "in_service" for c in data["candidates"])
    assert all(c["expected_months"] is None for c in data["candidates"])
    headers = {"Authorization": "Bearer " + token, "If-Match": '"1"', "Idempotency-Key": "draft1"}
    body = {"talent_id": 1, "reason": "人工查看培养差距", "snapshot_hash": data["snapshot_hash"]}
    response = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert response.status_code == 200, response.text
    saved = response.json()["data"]
    assert saved["status"] == "draft" and saved["dispatched"] is False
    replay = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert replay.json()["data"] == saved
    async with world.pg() as db:
        assert len((await db.scalars(select(SuccessionCandidate))).all()) == 1
        row = await db.get(TalentArchive, 1)
        row.work_years = 9
        await db.commit()
    assert (await world.request("GET", f"/positions/1/succession-drafts/{saved['id']}")).status_code == 409
