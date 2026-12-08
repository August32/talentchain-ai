from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from app.models.enums import EducationLevel
from app.services.talent_service import digest


class JobModel(BaseModel):
    min_education: EducationLevel
    min_work_years: float = Field(ge=0, le=99)
    standard_radar_json: dict[str, float]
    required_skills_json: list[str]


class MatchExplanation(BaseModel):
    total_score: float = Field(ge=0, le=100)
    dimension_scores: dict[str, float]
    advantages: list[str]
    shortcomings: list[str]
    recommendation: str
    explanation: str


class MatchState(TypedDict, total=False):
    vector_score: float
    report: dict


async def explain_match(ctx, job, talent, preference, vector_score=None):
    gateway = ctx.gateway("skill_job_match", "job_matcher")

    async def score(state):
        if state.get("vector_score") is not None:
            return {}
        vector = (await gateway.embed([job.jd_raw_text]))[0]
        hits = await ctx.vectors.search(
            "col_talent_resumes", vector, filter=f"talent_id in [{talent.id}]", limit=1
        )
        if hits:
            value = hits[0]["score"]
        else:
            other = (await gateway.embed([digest(talent)]))[0]
            value = sum(a * b for a, b in zip(vector, other, strict=True))
        return {"vector_score": round(max(0, min(1, value)) * 100, 2)}

    async def explain(state):
        required = set(job.required_skills_json)
        owned = set(talent.profile_tags.get("skills", []))
        skill_fit = len(required & owned) / len(required) * 100 if required else state["vector_score"]
        experience_fit = min(100, float(talent.work_years) / max(1, float(job.min_work_years)) * 80)
        assessment_fit = sum(float(talent.radar_scores.get(d, 0)) for d in job.standard_radar_json) / max(
            1, len(job.standard_radar_json)
        )
        total = round(
            skill_fit * 0.4 + experience_fit * 0.2 + assessment_fit * 0.2 + state["vector_score"] * 0.2, 2
        )
        result = await gateway.structured(
            "job_match",
            {
                "job_model_json": {
                    "job_name": job.job_name,
                    "required_skills_json": job.required_skills_json,
                    "standard_radar_json": job.standard_radar_json,
                },
                "candidate_archive_json": {"digest": digest(talent), "radar_scores": talent.radar_scores},
                "vector_similarity_score": state["vector_score"],
            },
            MatchExplanation,
            preference=preference,
            mock_data={
                "total_score": total,
                "dimension_scores": {
                    "skill_fit": skill_fit,
                    "experience_fit": experience_fit,
                    "assessment_fit": assessment_fit,
                },
                "advantages": ["符合学历与工作年限要求"],
                "shortcomings": ["需结合岗位标准复核能力缺口"],
                "recommendation": "建议培养后调配",
                "explanation": (
                    f"{talent.full_name}通过硬性门槛，结合已有技能、履历向量与测评维度进行评分。"
                ),
            },
        )
        return {"report": result.model_dump()}

    graph = StateGraph(MatchState)
    graph.add_node("vector_score", score)
    graph.add_node("explain", explain)
    graph.add_edge(START, "vector_score")
    graph.add_edge("vector_score", "explain")
    graph.add_edge("explain", END)
    return await graph.compile().ainvoke({"vector_score": vector_score} if vector_score is not None else {})
