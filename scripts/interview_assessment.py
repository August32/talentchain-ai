"""Prepare a real approved, objective-only synthetic exam through normal APIs."""
import asyncio
import json
import os
import sys

import httpx
from interview_api import ACCOUNTS, ROOT, call, login
from sqlalchemy import select

sys.path.insert(0, str(ROOT / "backend"))
os.environ.setdefault("TC_STANDARD", "m0")
from app.core.database import close_db_and_redis, get_mysql_db, get_pg_db
from app.models.mysql_models import Position, User
from app.models.pgsql_models import TalentArchive

STATE = ROOT / ".standard-local/interview/assessment-preparation.json"


async def source():
    async for db in get_mysql_db():
        uid = await db.scalar(select(User.id).where(User.username == ACCOUNTS["employee"]["username"]))
    async for pg in get_pg_db():
        talent = await pg.scalar(select(TalentArchive).where(TalentArchive.user_id == uid))
        talent_id, job_id = talent.id, talent.job_id
    async for db in get_mysql_db():
        job = await db.get(Position, job_id)
        result = talent_id, job_id, job.job_category, list(job.standard_radar_json)
    await close_db_and_redis()
    return result


def main():
    talent_id, job_id, category, dimensions = asyncio.run(source())
    saved = json.loads(STATE.read_text()) if STATE.exists() else {}
    with httpx.Client(base_url="http://127.0.0.1:8000", timeout=45, trust_env=False) as client:
        admin = login(client, "admin")
        users = call(client, "GET", "/admin/users/role-bindings?page_size=100", admin)["items"]
        if {u["username"] for u in users} != {a["username"] for a in ACCOUNTS.values()}:
            raise RuntimeError("Non-demo account present; refusing field configuration")
        roles = call(client, "GET", "/admin/roles?page_size=100", admin)["items"]
        # Configure only this explicit synthetic installation through normal admin
        # governance. Employee object scope remains self; no answer keys are revealed.
        for role_code in ("employee", "hr"):
            role = next(r for r in roles if r["code"] == role_code)
            masks = call(client, "GET", f'/admin/mask-rules?role_id={role["id"]}', admin)
            changed, rules = False, []
            for old in masks["rules"]:
                rule = {k: old[k] for k in ("entity", "field_name", "scenario", "method")}
                page_answer = (rule["entity"] == "assessment" and rule["scenario"] == "page"
                               and rule["field_name"] in ("answers_json", "ai_evaluation_report"))
                hr_dimension = (role_code == "hr" and rule["entity"] == "assessment"
                                and rule["scenario"] == "model" and rule["field_name"] == "dimension_scores")
                if (page_answer or hr_dimension) and rule["method"] != "reveal":
                    rule["method"], changed = "reveal", True
                rules.append(rule)
            if changed:
                call(client, "PUT", f'/admin/mask-rules?role_id={role["id"]}', admin, {"rules": rules},
                     "interview-assessment-fields-" + role_code, masks["role_version"])
        hr, reviewer, employee = (login(client, role) for role in ("hr", "hr_reviewer", "employee"))
        if "paper_version_id" not in saved:
            ids = []
            for index, dimension in enumerate(dimensions):
                item = call(client, "POST", "/questions", hr, {
                    "job_category": category, "capability_dim": dimension, "difficulty_level": "L3",
                    "question_type": "single", "stem": f"合成演示题{index + 1}：{dimension}实践中应选择哪种方式？",
                    "options_json": ["A. 按规范执行并保留证据", "B. 跳过核对直接修改结果"],
                    "reference_answer": "A", "score_weight": 10, "knowledge_point": dimension,
                    "rubric": {"正确": "选A得满分", "错误": "其它答案0分"},
                    "source": "synthetic_demo", "reason": "纯合成面试演示，客观程序评分，无模型调用",
                }, "interview-objective-question-" + str(index))
                ids.append(item["question_version_id"])
            paper = call(client, "POST", "/papers", hr, {
                "title": "合成演示·数智岗位客观测评", "question_version_ids": ids,
                "required_dimensions": dimensions,
            }, "interview-objective-paper")
            saved["paper_version_id"] = paper["paper_version_id"]
            STATE.write_text(json.dumps(saved))
        if "assessment_id" not in saved:
            created = call(client, "POST", "/assessments/generate", hr, {
                "talent_ids": [talent_id], "job_id": job_id, "difficulty_level": "L3",
                "question_count": len(dimensions), "time_limit_minutes": 30,
                "paper_version_id": saved["paper_version_id"],
            })
            saved.update(assessment_id=created["preview_papers"][0]["id"], approval_id=created["approval_ids"][0])
            STATE.write_text(json.dumps(saved))
        approval_id, assessment_id = saved["approval_id"], saved["assessment_id"]
        if not saved.get("approved"):
            call(client, "POST", f"/approvals/{approval_id}/approve", reviewer,
                 {"review_comment": "独立合成HR复核批准；仅演示试卷派发"})
            saved["approved"] = True
            STATE.write_text(json.dumps(saved))
        if not saved.get("completed"):
            call(client, "GET", f"/assessments/{assessment_id}/session", employee)
            report = call(client, "POST", f"/assessments/{assessment_id}/submit", employee, {
                "answers_json": [{"question_idx": i, "answer": "B" if i >= len(dimensions) - 2 else "A"}
                                 for i in range(len(dimensions))],
            })
            saved["completed"] = report["status"] == "completed"
            saved["total_score"] = report["total_score"]
            STATE.write_text(json.dumps(saved))
        if "practice_assessment_id" not in saved:
            practice = call(client, "POST", "/assessments/generate", hr, {
                "talent_ids": [talent_id], "job_id": job_id, "difficulty_level": "L3",
                "question_count": len(dimensions), "time_limit_minutes": 30,
                "paper_version_id": saved["paper_version_id"],
            })
            saved["practice_assessment_id"] = practice["preview_papers"][0]["id"]
            saved["practice_approval_id"] = practice["approval_ids"][0]
            STATE.write_text(json.dumps(saved))
        if not saved.get("practice_approved"):
            call(client, "POST", f'/approvals/{saved["practice_approval_id"]}/approve', reviewer,
                 {"review_comment": "独立合成HR复核，供本人交互演示；未开始不计时"})
            saved["practice_approved"] = True
            STATE.write_text(json.dumps(saved))
        if "training_plan_id" not in saved:
            plan = call(client, "POST", "/training/plans/generate", hr, {
                "talent_id": talent_id, "baseline_assessment_id": assessment_id,
            }, "interview-training-from-objective-baseline")
            saved["training_plan_id"] = plan["plan"]["id"]
            saved["training_approval_id"] = plan["approval_id"]
            STATE.write_text(json.dumps(saved))
        if not saved.get("training_approved"):
            call(client, "POST", f'/approvals/{saved["training_approval_id"]}/approve', reviewer,
                 {"review_comment": "独立合成HR复核培养草稿，按冻结客观测评短板派发"})
            saved["training_approved"] = True
            STATE.write_text(json.dumps(saved))
    print(json.dumps({"synthetic": True, "real_api_approval_and_submit": True, **saved}))


if __name__ == "__main__":
    main()
