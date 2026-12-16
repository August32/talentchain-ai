from sqlalchemy import select

from app.models.mysql_models import HITLApproval
from app.models.pgsql_models import TalentArchive


async def test_login_and_live_profile_and_logout(world):
    response = await world.client.post(
        "/api/v1/auth/login", json={"username": "employee3", "password": "Talent@2026"}
    )
    assert response.status_code == 200
    data = response.json()["data"]
    assert data["expires_in"] == 86400
    assert data["user"]["bound_talent_id"] == 1
    bad = await world.client.post("/api/v1/auth/login", json={"username": "employee3", "password": "wrong"})
    assert bad.json()["code"] == 40101


async def test_talent_summary_scopes_counts_and_core_pagination(world):
    async with world.pg() as db:
        for tid in (1, 2, 3):
            talent = await db.get(TalentArchive, tid)
            talent.talent_level = "L2" if tid == 1 else "L4"
            talent.potential_grade = "B" if tid == 3 else "A"
        await db.commit()
    assert (await world.request("GET", "/talents/summary", role="employee")).status_code == 403
    summary = (await world.request("GET", "/talents/summary")).json()["data"]
    assert (summary["total"], summary["in_service"], summary["candidate_pool"]) == (3, 1, 2)
    assert (summary["core"], summary["core_high_potential"]) == (2, 1)
    scoped = (await world.request("GET", "/talents/summary", role="dept_hr")).json()["data"]
    assert scoped["total"] == 2 and scoped["core_high_potential"] == 0
    assert len(scoped["departments"]) == 1
    page = (await world.request("GET", "/talents?core_only=true&page_size=1&page=2")).json()["data"]
    assert page["total"] == 2 and [item["id"] for item in page["items"]] == [3]
    assert (await world.request("DELETE", "/talents/3")).status_code == 200
    assert (await world.request("GET", "/talents/summary")).json()["data"]["total"] == 2


async def test_department_rename_updates_pg_snapshot(world):
    response = await world.request("PUT", "/departments/1", role="admin", json={"dept_name": "创新研发部"})
    assert response.status_code == 200
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).dept_name == "创新研发部"


async def test_lists_mask_phone_and_scope_and_enforce_hitl_level(world):
    response = await world.request("GET", "/talents", role="dept_hr")
    assert response.status_code == 200
    items = response.json()["data"]["items"]
    assert {i["id"] for i in items} == {1, 3}
    assert items[0]["phone"] == "138****5671"
    assert (await world.request("GET", "/talents/2", role="dept_hr")).status_code == 403
    assert (await world.request("GET", "/talents/1", role="executive")).json()["data"][
        "phone"
    ] == "138****5671"
    response = await world.request("PUT", "/talents/1", json={"talent_level": "L5"})
    assert response.status_code == 200
    async with world.pg() as db:
        assert (await db.get(TalentArchive, 1)).talent_level == "L2"
    async with world.mysql() as db:
        assert (await db.scalar(select(HITLApproval))).approval_type == "level_change"


async def test_resume_same_name_phone_suspends_persisted_graph(world):
    response = await world.request(
        "POST",
        "/talents/upload",
        files=[
            (
                "files",
                (
                    "resume.txt",
                    "姓名：人才1\n手机：13812345671\n本科 Python 5年经验".encode(),
                    "text/plain",
                ),
            )
        ],
        data={"dept_id": "1"},
    )
    assert response.status_code == 200
    task_id = response.json()["data"]["task_id"]
    progress = (await world.request("GET", "/talents/tasks/" + task_id)).json()["data"]
    assert progress["status"] == "completed"
    assert progress["hitl_count"] == 1
    async with world.mysql() as db:
        approval = await db.scalar(select(HITLApproval))
        assert approval.status == "pending"
        state = await world.saver.aget_tuple({"configurable": {"thread_id": approval.thread_id}})
        assert state is not None


async def test_matching_filters_hard_requirements_and_shortage(world):
    await prepare_evidenced_matching(world)
    response = await world.request("POST", "/matching/job-to-talents", json={"job_id": 1})
    assert response.status_code == 200
    items = response.json()["data"]["items"]
    assert {i["talent_id"] for i in items} == {1, 2}
    assert all(0 <= i["total_score"] <= 100 and i["explanation_json"]["explanation"] for i in items)
    response = await world.request("GET", "/positions/shortage-alerts")
    assert response.status_code == 200
    assert response.json()["data"]["items"][0]["shortage_gap"] > 0


async def test_matching_shortlists_before_creating_reports(world):
    from app.models.pgsql_models import JobMatchResult

    await prepare_evidenced_matching(world)
    response = await world.request("POST", "/matching/job-to-talents", json={"job_id": 1, "top_k": 1})
    assert response.status_code == 200
    async with world.pg() as db:
        assert len((await db.scalars(select(JobMatchResult))).all()) == 1


async def test_reverse_matching_uses_job_vector_corpus(world):
    import hashlib
    import json

    from app.ai.milvus_init import deterministic_text_vector

    await prepare_evidenced_matching(world)
    from app.models.mysql_models import Position

    async with world.mysql() as db:
        job = await db.get(Position, 1)
        jd_digest = hashlib.sha256(job.jd_raw_text.encode()).hexdigest()
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        vector = deterministic_text_vector(
            json.dumps(
                {
                    "highest_education": talent.highest_education,
                    "work_years": float(talent.work_years),
                    "approved_skills": [],
                },
                ensure_ascii=False,
            )
        )
    await world.vectors.upsert(
        "col_job_models", [{"job_id": 1, "embedding": vector, "jd_digest": jd_digest}]
    )
    result = await world.request("POST", "/matching/talent-to-jobs", json={"talent_id": 1, "top_k": 1})
    assert result.status_code == 200
    assert result.json()["data"]["items"][0]["vector_score"] >= 99.99


async def prepare_evidenced_matching(world):
    """M6 scores require completed source records and a current vector projection."""
    from app.ai.milvus_init import deterministic_text_vector
    from app.models.mysql_models import Position
    from app.models.pgsql_models import AssessmentTask
    from app.services.talent_service import digest

    async with world.mysql() as db:
        # These tests isolate education/year gates; reviewed skills have separate governance tests.
        (await db.get(Position, 1)).required_skills_json = []
        await db.commit()
    async with world.pg() as db:
        rows = (await db.scalars(select(TalentArchive))).all()
        vectors = []
        for row in rows:
            db.add(
                AssessmentTask(
                    talent_id=row.id,
                    job_id=1,
                    paper_title="合成匹配测评证据",
                    status="completed",
                    dimension_scores={"专业技术": 70, "业务理解": 50},
                    total_score=60,
                )
            )
            vectors.append(
                {
                    "talent_id": row.id,
                    "resume_digest": digest(row),
                    "embedding": deterministic_text_vector(digest(row)),
                }
            )
        await db.commit()
    await world.vectors.upsert("col_talent_resumes", vectors)


async def test_employee_remains_self_only_even_when_account_scope_is_all(world):
    from app.models.mysql_models import User

    async with world.mysql() as db:
        user = await db.get(User, 3)
        user.data_scope = "all"
        await db.commit()
    response = await world.request("GET", "/talents/2", role="employee")
    assert response.status_code == 403


async def test_duplicate_upload_preserves_employee_organization_after_approval(world):
    result = await world.request(
        "POST",
        "/talents/upload",
        files=[
            (
                "files",
                (
                    "resume.txt",
                    "姓名：人才1\n手机：13812345671\n本科 Python 6年经验".encode(),
                    "text/plain",
                ),
            )
        ],
    )
    progress = (await world.request("GET", "/talents/tasks/" + result.json()["data"]["task_id"])).json()[
        "data"
    ]
    id = progress["items"][0]["approval_id"]
    assert (await world.request("POST", f"/approvals/{id}/approve", json={})).status_code == 403
    checked = await world.request("POST", f"/approvals/{id}/approve", role="dept_hr", json={})
    assert checked.status_code == 200
    async with world.pg() as db:
        row = await db.get(TalentArchive, 1)
        assert (
            row.person_status == "in_service" and row.dept_id == 1 and row.job_id == 1 and row.user_id == 3
        )
    detail = await world.request("GET", "/talents/1", role="executive")
    assert "13812345671" not in detail.text
    response = await world.request(
        "POST", "/talents/rag/stream", role="executive", json={"talent_ids": [1], "question": "概括档案"}
    )
    assert "13812345671" not in response.text


async def test_binding_user_also_converts_candidate_identity(world):
    from app.models.mysql_models import User

    async with world.mysql() as db:
        db.add(
            User(
                id=6,
                username="new_employee",
                password_hash="unused",
                display_name="员工",
                role_code="employee",
                dept_id=1,
            )
        )
        await db.commit()
    result = await world.request("PUT", "/talents/3", json={"user_id": 6})
    assert result.status_code == 200
    assert result.json()["data"]["person_status"] == "in_service"


async def test_background_commit_failure_remains_recoverable_without_duplicate_archive(world, monkeypatch):
    from sqlalchemy import func
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models.talent_history import ExecutionReceipt
    from app.workers.talents import run_once

    original = AsyncSession.commit
    pg_committed = False
    interrupted = False

    async def fail_after_pg(session):
        nonlocal pg_committed, interrupted
        if session.bind is world.mysql.kw["bind"] and pg_committed and not interrupted:
            interrupted = True
            raise RuntimeError("synthetic interruption after PG commit")
        await original(session)
        if session.bind is world.pg.kw["bind"]:
            pg_committed = True

    monkeypatch.setattr(AsyncSession, "commit", fail_after_pg)
    result = await world.request(
        "POST",
        "/talents/upload",
        files=[("files", ("new.txt", "姓名：全新人\n本科 Python 3年经验".encode(), "text/plain"))],
    )
    assert result.status_code == 200 and interrupted
    task_id = result.json()["data"]["task_id"]
    monkeypatch.setattr(AsyncSession, "commit", original)
    pending = (await world.request("GET", "/talents/tasks/" + task_id)).json()["data"]
    assert pending["status"] == "processing" and pending["failed"] == 0
    await run_once(world.mysql, world.pg)
    done = (await world.request("GET", "/talents/tasks/" + task_id)).json()["data"]
    assert done["status"] == "completed" and done["done"] == 1 and done["failed"] == 0
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TalentArchive)) == 4
        assert await db.scalar(select(func.count()).select_from(ExecutionReceipt)) == 1
