"""E02 and M6-only E06: real API/storage, synthetic completed assessments."""

from sqlalchemy import func, select

from app.models.governance import WeightVersion
from app.models.mysql_models import HITLApproval, Position
from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
from app.models.talent_history import SuccessionCandidate
from app.services.versions import capture


async def test_e02_weight_comparison_to_recoverable_succession_draft(world):
    official = dict(skill_fit=0, experience_fit=0.5, assessment_fit=0.5, vector_score=0)
    simulated = dict(skill_fit=0, experience_fit=1, assessment_fit=0, vector_score=0)
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.required_skills_json = []
        job.required_qualifications_json = []
        job.standard_radar_json = {"专业技术": 80}
        await capture(db, "position", job, 2, "合成E02岗位基线")
        version = await capture(db, "weights", job, 2, "合成E02正式权重", weights=official)
        weight_id = version.id
        await db.commit()
    async with world.pg() as db:
        for tid, score in [(1, 60), (2, 90), (3, 100)]:
            db.add(
                AssessmentTask(
                    talent_id=tid,
                    job_id=1,
                    paper_title="合成E02已完成测评",
                    status="completed",
                    dimension_scores={"专业技术": score},
                    total_score=score,
                )
            )
        await db.commit()
    result = await world.request(
        "POST", "/matching/weight-simulations", json={"job_id": 1, "weights": simulated, "top_k": 10}
    )
    assert result.status_code == 200, result.text
    comparison = result.json()["data"]
    assert comparison["official_weights"] == official
    assert comparison["simulated_weights"] == simulated
    candidates = {c["talent_id"]: c for c in comparison["candidates"]}
    assert candidates[2]["official_rank"] == 1
    assert candidates[1]["simulated_rank"] == 1
    assert candidates[3]["hard_filter_status"] == "failed"
    assert candidates[3]["official_rank"] is None and candidates[3]["simulated_rank"] is None
    for candidate in candidates.values():
        if candidate["hard_filter_status"] != "passed":
            continue
        factors = {f["key"]: f["score"] for f in candidate["factors"]}
        assert candidate["official_score"] == sum((factors[k] or 0) * v for k, v in official.items())
        assert candidate["simulated_score"] == sum((factors[k] or 0) * v for k, v in simulated.items())
    forward = await world.request("POST", "/matching/m6/job-to-talents", json={"job_id": 1})
    reverse = await world.request("POST", "/matching/m6/talent-to-jobs", json={"talent_id": 3})
    assert forward.status_code == reverse.status_code == 200
    assert all(p["candidate"]["official_rank"] is None for p in reverse.json()["data"]["items"])
    plan_response = await world.request("POST", "/positions/1/succession", json={"top_k": 3})
    assert plan_response.status_code == 200, plan_response.text
    plan = plan_response.json()["data"]
    assert (plan["target"], plan["in_service"], plan["candidate_pool"], plan["vacant"]) == (3, 1, 2, 2)
    selected = next(c for c in plan["candidates"] if c["candidate"]["talent_id"] == 1)
    assert selected["expected_months"] is None and selected["preparation_basis"]
    token = (
        await world.request("POST", "/auth/login", json={"username": "hr2", "password": "Talent@2026"})
    ).json()["data"]["access_token"]
    headers = {
        "Authorization": "Bearer " + token,
        "If-Match": f'"{plan["job_version"]}"',
        "Idempotency-Key": "e02-succession-draft",
    }
    body = {"talent_id": 1, "reason": "合成E02逐项核验后保存草稿", "snapshot_hash": plan["snapshot_hash"]}
    created = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert created.status_code == 200, created.text
    draft = created.json()["data"]
    replay = await world.client.post("/api/v1/positions/1/succession-drafts", headers=headers, json=body)
    assert replay.status_code == 200 and replay.json()["data"]["id"] == draft["id"]
    restored = await world.request("GET", f"/positions/1/succession-drafts/{draft['id']}")
    assert restored.status_code == 200 and restored.json()["data"]["dispatched"] is False
    assert draft["status"] == "draft" and draft["candidate"]["expected_months"] is None
    async with world.mysql() as db:
        assert (await db.get(Position, 1)).current_weight_id == weight_id
        assert await db.scalar(select(func.count()).select_from(WeightVersion)) == 1
        assert await db.scalar(select(func.count()).select_from(HITLApproval)) == 0
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(SuccessionCandidate)) == 1
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
        assert (await db.get(TalentArchive, 1)).talent_level == "L2"
        assessment = await db.scalar(select(AssessmentTask).where(AssessmentTask.talent_id == 1))
        assessment.dimension_scores = {"专业技术": 59}
        await db.commit()
    stale = await world.request("GET", f"/positions/1/succession-drafts/{draft['id']}")
    assert stale.status_code == 409
