import math
from datetime import UTC, datetime
from uuid import uuid4

from sqlalchemy import func, select

from app.models.mysql_models import HITLApproval, Position, TrainingCourse
from app.models.pgsql_models import AssessmentTask, TalentArchive, TrainingPlan
from app.models.talent_history import Paper, PaperVersion
from app.services.assessments.bank import digest
from app.services.training.gaps import capability_gaps, finite_score


async def _complete_single_dim_exam(world, *, answer: str) -> int:
    """Create a real frozen 1-dimension paper and complete it as employee to produce a valid report."""
    questions = [
        {
            "question_idx": 0,
            "capability_dim": "专业技术",
            "question_type": "single",
            "stem": "合成单维测评题：以下哪项符合幂等写入规范？",
            "options_json": ["A. 业务唯一幂等键", "B. 忽略并发冲突"],
            "reference_answer": "A",
            "score_weight": 100,
            "rubric": {"正确": "选 A 得 100 分", "错误": "选其他得 0 分"},
        }
    ]
    async with world.pg() as db:
        row = AssessmentTask(
            talent_id=1,
            job_id=1,
            paper_title="单维能力诊断卷",
            questions_snapshot=questions,
            status="assigned",
            assigned_at=datetime.now(UTC),
        )
        db.add(row)
        paper = Paper(code=uuid4().hex, title=row.paper_title)
        db.add(paper)
        await db.flush()
        snapshot = {"questions": questions, "question_version_ids": []}
        version = PaperVersion(
            paper_id=paper.id,
            version_no=1,
            operator_id=2,
            source="synthetic",
            reason="S7-03 diagnosis fixture",
            changes={},
            snapshot=snapshot,
            content_hash=digest(snapshot),
            valid_from=datetime.now(UTC),
        )
        db.add(version)
        await db.flush()
        paper.current_version_id = version.id
        row.paper_version_id = version.id
        await db.commit()
        assessment_id = row.id

    assert (await world.request("GET", f"/assessments/{assessment_id}", role="employee")).status_code == 200
    sub = await world.request(
        "POST",
        f"/assessments/{assessment_id}/submit",
        role="employee",
        json={"answers_json": [{"question_idx": 0, "answer": answer}]},
    )
    assert sub.status_code == 200, sub.text
    return assessment_id


def test_capability_gaps_boundary_and_real_zero():
    targets = {
        "零分维度": 80,
        "短板维度": 80,
        "达标边界": 80,
        "超标维度": 80,
    }
    actual = {
        "零分维度": 0,
        "短板维度": 60,
        "达标边界": 80,
        "超标维度": 90,
    }

    weaknesses, missing = capability_gaps(actual, targets)

    assert missing == []
    assert weaknesses == [
        {
            "dimension": "零分维度",
            "standard_score": 80.0,
            "actual_score": 0.0,
            "gap": 80.0,
        },
        {
            "dimension": "短板维度",
            "standard_score": 80.0,
            "actual_score": 60.0,
            "gap": 20.0,
        },
    ]


def test_capability_gaps_invalid_actual_values_listed_as_missing():
    invalid_cases = {
        "缺失键": None,  # omitted from actual below
        "空值": None,
        "布尔真": True,
        "布尔假": False,
        "字符串": "60",
        "非数字NaN": float("nan"),
        "正无穷": float("inf"),
        "负无穷": float("-inf"),
        "负分越界": -1,
        "超百分越界": 101,
    }
    targets = {dim: 80 for dim in invalid_cases}
    actual = {dim: val for dim, val in invalid_cases.items() if dim != "缺失键"}

    for dim, val in actual.items():
        assert finite_score(val) is None, f"{dim} should not be treated as finite score"

    weaknesses, missing = capability_gaps(actual, targets)

    assert weaknesses == []
    assert missing == list(invalid_cases.keys())


def test_capability_gaps_invalid_target_values_never_produce_valid_gap():
    invalid_targets = {
        "目标空": None,
        "目标布尔真": True,
        "目标布尔假": False,
        "目标字符串": "80",
        "目标NaN": math.nan,
        "目标正无穷": math.inf,
        "目标负无穷": -math.inf,
        "目标负越界": -1,
        "目标超百越界": 101,
    }
    actual = {dim: 50 for dim in invalid_targets}

    weaknesses, missing = capability_gaps(actual, invalid_targets)

    assert weaknesses == []
    assert missing == list(invalid_targets.keys())


async def test_diagnosis_api_excludes_missing_dimensions_and_enforces_scope(world):
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        await db.commit()
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        other = TalentArchive(
            full_name="同部门同事",
            dept_id=talent.dept_id,
            job_id=talent.job_id,
            talent_level="L2",
            radar_scores={"专业技术": 50, "业务理解": 60},
        )
        db.add(other)
        await db.commit()
        other_id = other.id

    # 通过真实交卷生成仅覆盖“专业技术”且真实 0 分的有效 AssessmentReport
    await _complete_single_dim_exam(world, answer="B")

    # 本人查询：真实 0 分保留为缺口 80，缺失的“业务理解”绝不补 0
    emp_res = await world.request("GET", "/training/diagnosis/1", role="employee")
    assert emp_res.status_code == 200, emp_res.text
    emp_data = emp_res.json()["data"]
    assert emp_data["weaknesses"] == [
        {
            "dimension": "专业技术",
            "standard_score": 80.0,
            "actual_score": 0.0,
            "gap": 80.0,
        }
    ]

    # 员工不可越权查询他人诊断
    forbidden = await world.request("GET", f"/training/diagnosis/{other_id}", role="employee")
    assert forbidden.status_code == 403

    # HR 范围内可查询
    hr_res = await world.request("GET", "/training/diagnosis/1", role="hr")
    assert hr_res.status_code == 200
    assert hr_res.json()["data"]["weaknesses"] == emp_data["weaknesses"]


async def test_generate_plan_rejects_unknown_only_dimensions_without_plan_or_approval(world):
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.talent_level = "L2"
        talent.radar_scores = {"专业技术": None, "业务理解": "60"}
        await db.commit()

    # 即使存在更高职级课程，缺少有效测评报告时也必须 409 拒绝且零副作用
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        course = await db.get(TrainingCourse, 1)
        course.target_dimension = "专业技术"
        course.target_level = "L3"
        await db.commit()

    res = await world.request(
        "POST", "/training/plans/generate", role="hr", json={"talent_id": 1}
    )
    assert res.status_code == 409, res.text
    assert "测评" in res.json()["message"]

    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
    async with world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(HITLApproval)) == 0


async def test_generate_plan_rejects_incomplete_report_while_capability_gaps_separates_missing(world):
    # 1. 保留 capability_gaps 对已知短板与未知维度分离的纯函数断言
    weaknesses, missing = capability_gaps(
        {"专业技术": 60},
        {"专业技术": 80, "业务理解": 80},
    )
    assert weaknesses == [
        {
            "dimension": "专业技术",
            "standard_score": 80.0,
            "actual_score": 60.0,
            "gap": 20.0,
        }
    ]
    assert missing == ["业务理解"]

    # 2. 完整报告基线门禁：报告缺少岗位要求的“业务理解”维度时，API 必须 409 提示补测且零计划/审批副作用
    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        known_course = await db.get(TrainingCourse, 1)
        known_course.target_dimension = "专业技术"
        known_course.target_level = "L2"
        db.add(
            TrainingCourse(
                course_title="业务理解专项进阶",
                target_dimension="业务理解",
                target_level="L2",
                content_type="doc",
                resource_url="https://learn.talentchain.local/biz",
                duration_hours=2.0,
                course_summary="用于验证缺维度报告不会假配课。",
            )
        )
        await db.commit()

    assessment_id = await _complete_single_dim_exam(world, answer="B")

    # 确认单维测评本身不会假生成培养计划或 task_dispatch 审批
    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
    async with world.mysql() as db:
        assert (
            await db.scalar(
                select(func.count())
                .select_from(HITLApproval)
                .where(HITLApproval.approval_type == "task_dispatch")
            )
            == 0
        )

    res = await world.request(
        "POST",
        "/training/plans/generate",
        role="hr",
        json={"talent_id": 1, "baseline_assessment_id": assessment_id},
    )
    assert res.status_code == 409, res.text
    assert "补测" in res.json()["message"]

    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
    async with world.mysql() as db:
        assert (
            await db.scalar(
                select(func.count())
                .select_from(HITLApproval)
                .where(HITLApproval.approval_type == "task_dispatch")
            )
            == 0
        )
