from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from app.core.exceptions import AppException
from app.models.enums import EducationLevel
from app.services.talent_service import model_digest


class JobModel(BaseModel):
    min_education: EducationLevel
    min_work_years: float = Field(ge=0, le=99)
    standard_radar_json: dict[str, float]
    required_skills_json: list[str]
    required_qualifications_json: list[str] = Field(default_factory=list)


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


async def explain_match(ctx, job, talent, preference, vector_score=None, *, candidate_archive=None):
    candidate_archive = (
        candidate_archive if candidate_archive is not None else await model_digest(ctx, talent)
    )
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
            other = (await gateway.embed([candidate_archive]))[0]
            value = sum(a * b for a, b in zip(vector, other, strict=True))
        return {"vector_score": round(max(0, min(1, value)) * 100, 2)}

    async def explain(state):
        required = set(job.required_skills_json)
        owned = set(talent.profile_tags.get("skills", []))
        matched_skills = sorted(required & owned)
        missing_skills = sorted(required - owned)
        skill_fit = round(
            len(matched_skills) / len(required) * 100 if required else state["vector_score"], 2
        )
        experience_fit = round(
            min(100.0, float(talent.work_years) / max(1.0, float(job.min_work_years)) * 80.0), 2
        )
        assessment_fit = round(
            sum(float(talent.radar_scores.get(d, 0)) for d in job.standard_radar_json)
            / max(1, len(job.standard_radar_json)),
            2,
        )
        from app.services.versions import DEFAULT_WEIGHTS

        weights = getattr(job, "_match_weights", DEFAULT_WEIGHTS)
        factors = {
            "skill_fit": skill_fit,
            "experience_fit": experience_fit,
            "assessment_fit": assessment_fit,
            "vector_score": state["vector_score"],
        }
        total = round(sum(factors[k] * weights[k] for k in factors), 2)
        fallback_data = {
            "total_score": total,
            "dimension_scores": {
                "skill_fit": skill_fit,
                "experience_fit": experience_fit,
                "assessment_fit": assessment_fit,
            },
            "advantages": [
                f"掌握岗位核心技能：{'、'.join(matched_skills[:4])}"
                if matched_skills
                else "符合岗位硬性学历与年限门槛",
                f"{talent.highest_education}学历，累计 {talent.work_years} 年数智化实战经验",
            ],
            "shortcomings": [
                f"待补强技能项：{'、'.join(missing_skills[:3])}"
                if missing_skills
                else "建议结合跨团队复杂项目实战持续考察"
            ],
            "recommendation": "强烈推荐" if total >= 82 else "建议培养后调配",
            "explanation": (
                f"{talent.full_name}综合适配度 {total} 分（语义向量基准 {state['vector_score']} 分），"
                f"已通过硬性门槛初筛，综合技能重合度与六维测评表现予以推荐。"
            ),
        }
        try:
            result = await gateway.structured(
                "job_match",
                {
                    "job_model_json": {
                        "job_name": job.job_name,
                        "required_skills_json": job.required_skills_json,
                        "standard_radar_json": job.standard_radar_json,
                        "weights": weights,
                    },
                    "candidate_archive_json": {
                        "digest": candidate_archive,
                        "radar_scores": talent.radar_scores,
                    },
                    "vector_similarity_score": state["vector_score"],
                },
                MatchExplanation,
                preference=preference,
                model=gateway.settings.llm_fast_model,
                max_tokens=600,
                mock_data=fallback_data,
            )
        except AppException:
            if not gateway.mock:
                raise  # A real-mode budget/provider failure is never a simulated success.
            result = MatchExplanation.model_validate(fallback_data)
        return {"report": result.model_dump()}

    graph = StateGraph(MatchState)
    graph.add_node("vector_score", score)
    graph.add_node("explain", explain)
    graph.add_edge(START, "vector_score")
    graph.add_edge("vector_score", "explain")
    graph.add_edge("explain", END)
    return await graph.compile().ainvoke({"vector_score": vector_score} if vector_score is not None else {})
