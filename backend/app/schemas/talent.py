"""AI 人才档案、百级画像、异步上传进度与语义检索契约（对齐 05 §3.2）."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.models.enums import EducationLevel, PersonStatus, PotentialGrade, TalentLevel
from app.schemas.common import StrictSnakeModel


class WorkExperienceItem(StrictSnakeModel):
    company: str
    title: str
    period: str
    highlights: str


class ProjectExperienceItem(StrictSnakeModel):
    name: str
    role: str
    tech_stack: list[str] = Field(default_factory=list)
    summary: str


class ProfileTagsData(StrictSnakeModel):
    skills: list[str] = Field(default_factory=list)
    domain_tags: list[str] = Field(default_factory=list)
    suggested_level: TalentLevel | None = None
    fit_positions: list[str] = Field(default_factory=list)
    potential_grade: PotentialGrade | None = None


class UploadTaskFileItem(StrictSnakeModel):
    filename: str
    result_status: Literal["pending", "completed", "awaiting_approval", "failed"]
    talent_id: int | None = None
    approval_id: int | None = None
    error_msg: str | None = None


class UploadTaskInitData(StrictSnakeModel):
    task_id: str
    file_count: int
    status: Literal["pending", "processing", "completed"]


class UploadTaskProgressData(StrictSnakeModel):
    task_id: str
    total: int
    done: int
    failed: int
    hitl_count: int
    status: Literal["pending", "processing", "completed"]
    items: list[UploadTaskFileItem] = Field(default_factory=list)


def mask_phone(phone: str | None) -> str | None:
    if not phone:
        return None
    digits = phone.strip()
    if len(digits) >= 11:
        return f"{digits[:3]}****{digits[-4:]}"
    if len(digits) >= 7:
        return f"{digits[:2]}***{digits[-2:]}"
    return "***"


class TalentListItemOut(StrictSnakeModel):
    id: int
    user_id: int | None = None
    person_status: PersonStatus
    dept_id: int | None = None
    dept_name: str | None = None
    job_id: int | None = None
    job_name: str | None = None
    full_name: str
    gender: str | None = None
    birth_year: int | None = None
    phone: str | None = None
    email: str | None = None
    highest_education: EducationLevel
    school_name: str | None = None
    major: str | None = None
    work_years: float
    talent_level: TalentLevel
    potential_grade: PotentialGrade
    profile_tags: dict[str, Any] = Field(default_factory=dict)
    radar_scores: dict[str, float] = Field(default_factory=dict)
    created_at: datetime


class TalentDetailOut(TalentListItemOut):
    work_experiences: list[dict[str, Any]] = Field(default_factory=list)
    project_experiences: list[dict[str, Any]] = Field(default_factory=list)
    ai_summary: str | None = None
    resume_file_path: str | None = None
    updated_at: datetime


class TalentUpdateRequest(StrictSnakeModel):
    user_id: int | None = None
    person_status: PersonStatus | None = None
    dept_id: int | None = None
    job_id: int | None = None
    full_name: str | None = None
    phone: str | None = None
    email: str | None = None
    highest_education: EducationLevel | None = None
    work_years: float | None = None
    talent_level: TalentLevel | None = None
    potential_grade: PotentialGrade | None = None
    profile_tags: dict[str, Any] | None = None
    ai_summary: str | None = None


class SemanticSearchRequest(StrictSnakeModel):
    query: str = Field(min_length=2, max_length=500)
    top_k: int = Field(default=10, ge=1, le=50)
    person_status: PersonStatus | None = None
    dept_id: int | None = None


class SemanticSearchHitItem(StrictSnakeModel):
    talent: TalentListItemOut
    similarity_score: float
    matched_highlights: list[str] = Field(default_factory=list)


class SemanticSearchData(StrictSnakeModel):
    items: list[SemanticSearchHitItem] = Field(default_factory=list)


class TalentRAGStreamRequest(StrictSnakeModel):
    talent_ids: list[int] = Field(min_length=1, max_length=10)
    question: str = Field(min_length=2, max_length=1000)
    session_id: int | None = None
