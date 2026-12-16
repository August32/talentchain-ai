import json
import re
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import select

from app.models.enums import EducationLevel, PotentialGrade, TalentLevel
from app.models.pgsql_models import TalentArchive


def _coerce_str(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, list):
        return "\n".join(str(item).strip() for item in value if item is not None and str(item).strip())
    return str(value).strip()


def _coerce_str_list(value: Any) -> list[str]:
    if not value:
        return []
    if isinstance(value, str):
        return [s.strip() for s in re.split(r"[,，、;；\n]+", value) if s.strip()]
    if isinstance(value, list):
        return [str(item).strip() for item in value if item is not None and str(item).strip()]
    return []


class ExtractedWorkExperience(BaseModel):
    company: str = ""
    title: str = ""
    period: str = ""
    highlights: str = ""

    @field_validator("company", "title", "period", "highlights", mode="before")
    @classmethod
    def normalize_str(cls, v: Any) -> str:
        return _coerce_str(v)


class ExtractedProjectExperience(BaseModel):
    name: str = ""
    role: str = ""
    tech_stack: list[str] = Field(default_factory=list)
    summary: str = ""

    @field_validator("name", "role", "summary", mode="before")
    @classmethod
    def normalize_str(cls, v: Any) -> str:
        return _coerce_str(v)

    @field_validator("tech_stack", mode="before")
    @classmethod
    def normalize_list(cls, v: Any) -> list[str]:
        return _coerce_str_list(v)


class ExtractedProfileTags(BaseModel):
    skills: list[str] = Field(default_factory=list)
    domain_tags: list[str] = Field(default_factory=list)
    suggested_level: TalentLevel | None = None
    fit_positions: list[str] = Field(default_factory=list)
    potential_grade: PotentialGrade | None = None

    @field_validator("skills", "domain_tags", "fit_positions", mode="before")
    @classmethod
    def normalize_lists(cls, v: Any) -> list[str]:
        return _coerce_str_list(v)

    @field_validator("suggested_level", mode="before")
    @classmethod
    def normalize_level(cls, v: Any) -> TalentLevel | None:
        if not v:
            return None
        match = re.search(r"L[1-5]", str(v).upper())
        return TalentLevel(match.group(0)) if match else None

    @field_validator("potential_grade", mode="before")
    @classmethod
    def normalize_grade(cls, v: Any) -> PotentialGrade | None:
        if not v:
            return None
        match = re.search(r"([ABC])", str(v).upper())
        return PotentialGrade(match.group(1)) if match else None


class BasicInfo(BaseModel):
    full_name: str = Field(default="待核实姓名", min_length=1, max_length=64)
    phone: str | None = None
    email: str | None = None
    birth_year: int | None = None
    highest_education: EducationLevel = EducationLevel.OTHER
    work_years: float = Field(default=0, ge=0, le=99)

    @field_validator("full_name", mode="before")
    @classmethod
    def normalize_name(cls, v: Any) -> str:
        text = _coerce_str(v)[:64]
        return text or "待核实姓名"

    @field_validator("highest_education", mode="before")
    @classmethod
    def normalize_education(cls, v: Any) -> EducationLevel:
        raw = _coerce_str(v)
        for level in ("博士", "硕士", "本科", "大专"):
            if level in raw:
                return EducationLevel(level)
        if "研究生" in raw:
            return EducationLevel.MASTER
        if "专科" in raw or "高职" in raw:
            return EducationLevel.COLLEGE
        return EducationLevel.OTHER

    @field_validator("work_years", mode="before")
    @classmethod
    def normalize_work_years(cls, v: Any) -> float:
        if v is None or v == "":
            return 0.0
        if isinstance(v, (int, float)):
            return max(0.0, min(99.0, float(v)))
        match = re.search(r"\d+(?:\.\d+)?", str(v))
        return max(0.0, min(99.0, float(match.group(0)))) if match else 0.0

    @field_validator("birth_year", mode="before")
    @classmethod
    def normalize_birth_year(cls, v: Any) -> int | None:
        if v is None or v == "":
            return None
        match = re.search(r"(19\d{2}|20\d{2})", str(v))
        return int(match.group(1)) if match else None


class ResumeExtraction(BaseModel):
    basic_info: BasicInfo
    work_experiences: list[ExtractedWorkExperience] = Field(default_factory=list)
    project_experiences: list[ExtractedProjectExperience] = Field(default_factory=list)
    profile_tags: ExtractedProfileTags = Field(default_factory=ExtractedProfileTags)
    ai_summary: str = ""

    @field_validator("work_experiences", "project_experiences", mode="before")
    @classmethod
    def normalize_exp_list(cls, v: Any) -> list:
        return v if isinstance(v, list) else []

    @field_validator("ai_summary", mode="before")
    @classmethod
    def normalize_summary(cls, v: Any) -> str:
        return _coerce_str(v)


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
        authorized_ids = None
        if ctx.access is not None:
            authorized_ids = set(await ctx.access.authorized_talent_ids("talent_archive", "edit"))
            authorized_ids &= set(await ctx.access.authorized_talent_ids("talent_archive", "read"))
        if basic.get("phone"):
            candidate_query = select(TalentArchive.id).where(
                TalentArchive.full_name == basic["full_name"],
                TalentArchive.phone == basic["phone"],
                TalentArchive.deleted_at.is_(None),
            )
            if authorized_ids is None:
                candidate_query = ctx.scope(candidate_query)
            else:
                candidate_query = candidate_query.where(TalentArchive.id.in_(authorized_ids))
            duplicate = await ctx.pg.scalar(candidate_query)
        if not duplicate:
            filter = f"dept_id in [{ctx.user.dept_id}]" if ctx.user.data_scope == "dept" else ""
            if authorized_ids is not None:
                filter = "talent_id in " + json.dumps(sorted(authorized_ids))
            hits = await ctx.vectors.search(
                "col_talent_resumes", state["embedding"], filter=filter, limit=5
            )
            for hit in hits:
                if hit["score"] >= 0.92:
                    row = await ctx.pg.get(TalentArchive, hit["talent_id"])
                    if row and not row.deleted_at and (authorized_ids is None or row.id in authorized_ids):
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
