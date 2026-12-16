from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.models.enums import TalentLevel
from app.models.mysql_models import TrainingCourse
from app.services.training.gaps import capability_gaps


class CourseSelection(BaseModel):
    recommended_course_ids: list[int] = Field(max_length=20)
    plan_title: str = Field(max_length=255)


class TrainingState(TypedDict, total=False):
    weaknesses: list
    missing_dimensions: list[str]
    course_items: list
    plan_title: str


async def coach(ctx, talent, job, preference):
    async def diagnose(state):
        weaknesses, missing = capability_gaps(talent.radar_scores, job.standard_radar_json)
        return {
            "weaknesses": weaknesses,
            "missing_dimensions": missing,
        }

    async def courses(state):
        dims = [w["dimension"] for w in state["weaknesses"]]
        stmt = select(TrainingCourse).where(TrainingCourse.deleted_at.is_(None))
        if dims:
            stmt = stmt.where(TrainingCourse.target_dimension.in_(dims))
        else:
            if state.get("missing_dimensions"):
                from app.core.exceptions import AppException, ErrorCode

                raise AppException(ErrorCode.INVALID_PARAMS, "缺少有效能力分项，请先补充测评")
            levels = list(TalentLevel)
            higher = levels[levels.index(talent.talent_level) + 1 :]
            stmt = stmt.where(
                TrainingCourse.target_dimension.in_(list(job.standard_radar_json)),
                TrainingCourse.target_level.in_(higher),
            )
        courses = (await ctx.mysql.scalars(stmt)).all()
        if not courses:
            return {"course_items": [], "plan_title": talent.full_name + "岗位能力提升计划"}
        gateway = ctx.gateway("skill_training_plan", "training_coach")
        if not gateway.mock and gateway.execution is None:
            from app.core.exceptions import AppException, ErrorCode

            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "培养建议需要受控模型执行器")
        result = await gateway.structured(
            "training_m7_plan",
            {
                "scene": "training_plan",
                "talent_level": talent.talent_level,
                "weaknesses": state["weaknesses"],
                "courses": [
                    {
                        "course_id": c.id,
                        "course_title": c.course_title,
                        "target_level": c.target_level,
                        "summary": c.course_summary,
                    }
                    for c in courses
                ],
            },
            CourseSelection,
            preference=preference,
            mock_data={
                "recommended_course_ids": [c.id for c in courses],
                "plan_title": talent.full_name + "岗位能力提升计划",
            },
        )
        selected = set(result.recommended_course_ids)
        if selected - {c.id for c in courses}:
            from app.core.exceptions import AppException, ErrorCode

            raise AppException(ErrorCode.AI_UPSTREAM_ERROR, "AI推荐了课程库之外的课程")
        return {
            "plan_title": result.plan_title,
            "course_items": [
                {
                    "course_id": c.id,
                    "course_title": c.course_title,
                    "checked_in": False,
                    "checked_in_at": None,
                    "is_completed": False,
                    "completed_at": None,
                }
                for c in courses
                if c.id in selected
            ],
        }

    graph = StateGraph(TrainingState)
    graph.add_node("diagnose", diagnose)
    graph.add_node("courses", courses)
    graph.add_edge(START, "diagnose")
    graph.add_edge("diagnose", "courses")
    graph.add_edge("courses", END)
    return await graph.compile().ainvoke({})
