import re
from typing import TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.models.enums import EducationLevel, PotentialGrade, TalentLevel
from app.models.pgsql_models import TalentArchive
from app.schemas.talent import ProfileTagsData, ProjectExperienceItem, WorkExperienceItem


class BasicInfo(BaseModel):
    full_name: str = Field(min_length=1, max_length=64)
    phone: str | None = None
    email: str | None = None
    birth_year: int | None = None
    highest_education: EducationLevel = EducationLevel.OTHER
    work_years: float = Field(default=0, ge=0, le=99)


class ResumeExtraction(BaseModel):
    basic_info: BasicInfo
    work_experiences: list[WorkExperienceItem] = Field(default_factory=list)
    project_experiences: list[ProjectExperienceItem] = Field(default_factory=list)
    profile_tags: ProfileTagsData = Field(default_factory=ProfileTagsData)
    ai_summary: str = ""


class ArchiveState(TypedDict, total=False):
    raw_text: str
    extracted: dict
    embedding: list[float]
    duplicate_id: int | None


def offline_resume(text):
    name = re.search(r"姓名[:：]\s*([^\s，,]+)", text)
    phone = re.search(r"1[3-9]\d{9}", text)
    years = re.search(r"(\d+(?:\.\d+)?)\s*年", text)
    education = next((e for e in ("博士", "硕士", "本科", "大专") if e in text), "其他")
    skills = [
        s
        for s in ("Python", "Java", "SQL", "AI", "RAG", "LangGraph", "数据治理")
        if s.lower() in text.lower()
    ]
    return {
        "basic_info": {
            "full_name": name[1] if name else "待核实姓名",
            "phone": phone[0] if phone else None,
            "highest_education": education,
            "work_years": float(years[1]) if years else 0,
        },
        "profile_tags": {
            "skills": skills,
            "suggested_level": TalentLevel.L2,
            "potential_grade": PotentialGrade.B,
        },
        "ai_summary": text[:150],
    }


async def parse_archive(ctx, text, preference):
    gateway = ctx.gateway("skill_resume_parse", "archive_parser")

    async def extract(state):
        result = await gateway.structured(
            "resume_parse",
            {"raw_resume_text": state["raw_text"]},
            ResumeExtraction,
            mock_data=offline_resume(state["raw_text"]),
            preference=preference,
        )
        return {"extracted": result.model_dump(mode="json"), "embedding": (await gateway.embed([text]))[0]}

    async def dedupe(state):
        basic = state["extracted"]["basic_info"]
        duplicate = None
        if basic.get("phone"):
            duplicate = await ctx.pg.scalar(
                ctx.scope(
                    select(TalentArchive.id).where(
                        TalentArchive.full_name == basic["full_name"],
                        TalentArchive.phone == basic["phone"],
                        TalentArchive.deleted_at.is_(None),
                    )
                )
            )
        if not duplicate:
            filter = f"dept_id in [{ctx.user.dept_id}]" if ctx.user.data_scope == "dept" else ""
            hits = await ctx.vectors.search(
                "col_talent_resumes", state["embedding"], filter=filter, limit=5
            )
            for hit in hits:
                if hit["score"] >= 0.92:
                    row = await ctx.pg.get(TalentArchive, hit["talent_id"])
                    if row and not row.deleted_at:
                        await ctx.talent(row.id)
                        duplicate = row.id
                        break
        return {"duplicate_id": duplicate}

    graph = StateGraph(ArchiveState)
    graph.add_node("extract", extract)
    graph.add_node("dedupe", dedupe)
    graph.add_edge(START, "extract")
    graph.add_edge("extract", "dedupe")
    graph.add_edge("dedupe", END)
    return await graph.compile().ainvoke({"raw_text": text})
