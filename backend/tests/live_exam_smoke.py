"""Real assessment→HITL→training smoke using temporary fictional records, cleaned in finally."""

import asyncio
import json
import logging
import uuid
from pathlib import Path

from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, select

from app.ai.rag.vectors import get_vectors
from app.core.database import close_db_and_redis, get_mysql_db, get_pg_db
from app.core.security import hash_password
from app.main import create_app
from app.models.mysql_models import Department, HITLApproval, Notification, Position, User
from app.models.pgsql_models import AssessmentTask, GrowthEvent, JobMatchResult, TalentArchive, TrainingPlan
from app.services import workflow_service


async def main():
    logging.getLogger("httpx").setLevel(logging.WARNING)
    user_id, talent_id = None, None
    threads = []
    evidence = {"status": "running"}
    username = "accept_" + uuid.uuid4().hex[:12]
    password = uuid.uuid4().hex
    try:
        async for mysql in get_mysql_db():
            job = await mysql.scalar(
                select(Position).where(Position.deleted_at.is_(None)).order_by(Position.id)
            )
            dept = await mysql.get(Department, job.dept_id)
            user = User(
                username=username,
                password_hash=hash_password(password),
                display_name="流程验收员工",
                role_code="employee",
                dept_id=dept.id,
                data_scope="self",
            )
            mysql.add(user)
            await mysql.commit()
            user_id = user.id
            job_id, dept_id, dept_name, job_name = job.id, dept.id, dept.dept_name, job.job_name
            radar = {d: 50 for d in job.standard_radar_json}
        async for pg in get_pg_db():
            talent = TalentArchive(
                user_id=user_id,
                person_status="in_service",
                dept_id=dept_id,
                dept_name=dept_name,
                job_id=job_id,
                job_name=job_name,
                full_name="流程验收员工",
                highest_education="本科",
                work_years=10,
                radar_scores=radar,
                profile_tags={"skills": ["Python", "AI"]},
            )
            pg.add(talent)
            await pg.commit()
            talent_id = talent.id
        async with AsyncClient(
            transport=ASGITransport(app=create_app()), base_url="http://test", timeout=180
        ) as client:
            hr = (
                await client.post(
                    "/api/v1/auth/login", json={"username": "hr_demo", "password": "Talent@2026"}
                )
            ).json()["data"]["access_token"]
            employee = (
                await client.post("/api/v1/auth/login", json={"username": username, "password": password})
            ).json()["data"]["access_token"]

            async def request(method, path, body=None, employee_role=False):
                response = await client.request(
                    method,
                    "/api/v1" + path,
                    json=body,
                    headers={"Authorization": "Bearer " + (employee if employee_role else hr)},
                )
                assert response.status_code == 200, (path, response.status_code)
                return response.json()["data"]

            generated = await request(
                "POST",
                "/assessments/generate",
                {"talent_ids": [talent_id], "job_id": job_id, "question_count": 3, "time_limit_minutes": 5},
            )
            paper = generated["preview_papers"][0]
            exam_id = paper["id"]
            await request("POST", f"/approvals/{generated['approval_ids'][0]}/approve", {})
            shown = await request("GET", f"/assessments/{exam_id}", employee_role=True)
            assert all("reference_answer" not in q for q in shown["questions_snapshot"])
            await request("POST", f"/assessments/{exam_id}/tab-switch", employee_role=True)
            result = await request(
                "POST",
                f"/assessments/{exam_id}/submit",
                {
                    "answers_json": [
                        {"question_idx": q["question_idx"], "answer": q["reference_answer"]}
                        for q in paper["questions_snapshot"]
                    ]
                },
                True,
            )
            assert result["status"] == "completed"
            evidence["real_exam_generation_approval_clock_and_grading"] = "passed"
            async for mysql in get_mysql_db():
                pending = (
                    await mysql.scalars(
                        select(HITLApproval).where(
                            HITLApproval.target_talent_id == talent_id, HITLApproval.status == "pending"
                        )
                    )
                ).all()
                assert {"level_change", "task_dispatch"} <= {a.approval_type for a in pending}
                approvals = [(a.id, a.approval_type) for a in pending]
            for id, kind in approvals:
                await request(
                    "POST",
                    f"/approvals/{id}/approve",
                    {"modified_payload": {"new_level": "L3"}} if kind == "level_change" else {},
                )
            evidence["real_automatic_level_and_training_relay"] = "passed"
            plans = await request("GET", "/training/plans", employee_role=True)
            plan = plans["items"][0]
            for course in plan["course_items_json"]:
                await request(
                    "POST",
                    f"/training/plans/{plan['id']}/checkin",
                    {"course_id": course["course_id"]},
                    True,
                )
            quiz = await request("POST", f"/training/plans/{plan['id']}/quiz/generate", employee_role=True)
            assert all("reference_answer" not in q for q in quiz["questions"])
            async for pg in get_pg_db():
                stored = await pg.get(TrainingPlan, plan["id"])
                answers = [
                    {"question_idx": q["question_idx"], "answer": q["reference_answer"]}
                    for q in stored.quiz_questions_json
                ]
            result = await request(
                "POST", f"/training/plans/{plan['id']}/quiz/submit", {"answers": answers}, True
            )
            assert result["quiz_passed"] and result["status"] == "completed"
            timeline = await request("GET", f"/talents/{talent_id}/growth-timeline", employee_role=True)
            assert len(timeline["events"]) >= 3
            evidence["real_training_quiz_and_growth"] = "passed"
        evidence["status"] = "passed"
    except Exception as exc:
        evidence["status"] = "failed"
        evidence["failure_type"] = type(exc).__name__
        print(json.dumps(evidence, ensure_ascii=False), flush=True)
        raise SystemExit(1) from None
    finally:
        if talent_id:
            async for mysql in get_mysql_db():
                threads = (
                    await mysql.scalars(
                        select(HITLApproval.thread_id).where(HITLApproval.target_talent_id == talent_id)
                    )
                ).all()
                await mysql.execute(delete(HITLApproval).where(HITLApproval.target_talent_id == talent_id))
                await mysql.execute(delete(Notification).where(Notification.receiver_user_id == user_id))
                await mysql.execute(delete(Notification).where(Notification.title.contains('流程验收员工')))
                await mysql.commit()
            async for pg in get_pg_db():
                for model in (GrowthEvent, JobMatchResult, TrainingPlan, AssessmentTask):
                    await pg.execute(delete(model).where(model.talent_id == talent_id))
                await pg.execute(delete(TalentArchive).where(TalentArchive.id == talent_id))
                await pg.commit()
            await get_vectors().delete("col_talent_resumes", f"talent_id == {talent_id}")
        if user_id:
            async for mysql in get_mysql_db():
                await mysql.execute(delete(User).where(User.id == user_id))
                await mysql.commit()

        async def cleanup():
            async with workflow_service.checkpointer() as saver:
                for thread in threads:
                    await saver.adelete_thread(thread)

        await workflow_service._run(cleanup)
        await close_db_and_redis()
        path = Path(__file__).parent / "evidence" / "live-exam-smoke.json"
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(evidence, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(evidence, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    asyncio.run(main())
