import math

from sqlalchemy import func, select

from app.models.mysql_models import HITLApproval, Position, TrainingCourse
from app.models.pgsql_models import TalentArchive, TrainingPlan
from app.services.training.gaps import capability_gaps, finite_score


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
        talent.radar_scores = {"专业技术": 0}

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

    # 本人查询：真实 0 分保留为缺口 80，缺失的“业务理解”绝不补 0
    emp_res = await world.request("GET", "/training/diagnosis/1", role="employee")
    assert emp_res.status_code == 200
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

    # 即使存在更高职级课程，仅有未知分项且无已知短板时也必须拒绝假进阶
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
    assert res.status_code == 400
    assert "测评" in res.json()["message"]

    async with world.pg() as db:
        assert await db.scalar(select(func.count()).select_from(TrainingPlan)) == 0
    async with world.mysql() as db:
        assert await db.scalar(select(func.count()).select_from(HITLApproval)) == 0


async def test_generate_plan_mixed_known_and_unknown_filters_only_evidenced_weakness(world):
    async with world.pg() as db:
        talent = await db.get(TalentArchive, 1)
        talent.talent_level = "L2"
        # “专业技术”有据短板（60 < 80），“业务理解”缺失（未知）
        talent.radar_scores = {"专业技术": 60}
        await db.commit()

    async with world.mysql() as db:
        job = await db.get(Position, 1)
        job.standard_radar_json = {"专业技术": 80, "业务理解": 80}
        known_course = await db.get(TrainingCourse, 1)
        known_course.target_dimension = "专业技术"
        known_course.target_level = "L2"
        unknown_dim_course = TrainingCourse(
            course_title="业务理解专项进阶",
            target_dimension="业务理解",
            target_level="L2",
            content_type="doc",
            resource_url="https://learn.talentchain.local/biz",
            duration_hours=2.0,
            course_summary="用于验证未知维度不会当作 0 分被配课。",
        )
        db.add(unknown_dim_course)
        await db.commit()
        known_course_id = known_course.id
        unknown_course_id = unknown_dim_course.id

    res = await world.request(
        "POST", "/training/plans/generate", role="hr", json={"talent_id": 1}
    )
    assert res.status_code == 200
    payload = res.json()["data"]
    plan = payload["plan"]
    assert plan["status"] == "draft"
    assert plan["weakness_diagnosis"] == [
        {
            "dimension": "专业技术",
            "standard_score": 80.0,
            "actual_score": 60.0,
            "gap": 20.0,
        }
    ]
    selected_ids = [item["course_id"] for item in plan["course_items_json"]]
    assert selected_ids == [known_course_id]
    assert unknown_course_id not in selected_ids

    async with world.mysql() as db:
        approval = await db.get(HITLApproval, payload["approval_id"])
        assert approval is not None
        assert approval.status == "pending"
        assert approval.draft_payload["recommended_course_ids"] == [known_course_id]
