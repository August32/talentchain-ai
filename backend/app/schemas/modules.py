"""AI 智能测评、人岗匹配、个性化培训、问数知识库与 Skills/HITL/审计契约（对齐 05 §3.3 ~ §3.8）."""

from datetime import datetime
from typing import Any, Literal

from pydantic import Field

from app.models.enums import (
    ApprovalStatus,
    ApprovalType,
    AssessmentStatus,
    EducationLevel,
    SessionType,
    SkillProviderType,
    TalentLevel,
    TrainingStatus,
    VisibilityLevel,
)
from app.schemas.common import CitationItem, SSEChartDataPayload, StrictSnakeModel

# ==============================================================================
# 3.3 智能测评与能力研判 (assessment)
# ==============================================================================


class ExamQuestionItem(StrictSnakeModel):
    question_idx: int
    capability_dim: str
    question_type: Literal["single", "multi", "scenario"]
    stem: str
    options_json: list[str] | None = None
    score_weight: int = 10
    # 未交卷员工端输出时强制置为 None
    reference_answer: str | None = None


class AssessmentGenerateRequest(StrictSnakeModel):
    paper_version_id: int | None = Field(default=None, ge=1)
    talent_ids: list[int] = Field(min_length=1, max_length=20)
    job_id: int
    difficulty_level: TalentLevel = TalentLevel.L3
    question_count: int = Field(default=6, ge=3, le=20)
    time_limit_minutes: int = Field(default=30, ge=5, le=120)


class AssessmentOut(StrictSnakeModel):
    paper_version_id: int | None = None
    row_version: int = 1
    deadline_at: datetime | None = None
    id: int
    talent_id: int
    talent_name: str | None = None
    job_id: int
    paper_title: str
    questions_snapshot: list[dict[str, Any]] = Field(default_factory=list)
    answers_json: list[dict[str, Any]] | None = None
    time_limit_minutes: int
    remaining_seconds: int | None = None
    tab_switch_count: int
    total_score: float | None = None
    dimension_scores: dict[str, float] | None = None
    ai_evaluation_report: str | None = None
    suggested_level: TalentLevel | None = None
    status: AssessmentStatus
    started_at: datetime | None = None
    assigned_at: datetime | None = None
    submitted_at: datetime | None = None
    created_at: datetime


class AssessmentGenerateData(StrictSnakeModel):
    approval_ids: list[int]
    preview_papers: list[AssessmentOut]


class TabSwitchData(StrictSnakeModel):
    tab_switch_count: int
    warning: str


class AnswerSubmitItem(StrictSnakeModel):
    question_idx: int
    answer: str


class AssessmentSubmitRequest(StrictSnakeModel):
    answers_json: list[AnswerSubmitItem]
    auto_submitted_by_timeout: bool = False


# ==============================================================================
# 3.4 岗位建模、精准匹配与空缺预警 (job_matching)
# ==============================================================================


class PositionParseJDRequest(StrictSnakeModel):
    dept_id: int
    job_name: str = Field(min_length=2, max_length=128)
    job_category: str = "tech"
    target_headcount: int = Field(default=2, ge=1, le=500)
    jd_raw_text: str = Field(min_length=10, max_length=8000)


class PositionUpdateRequest(StrictSnakeModel):
    dept_id: int | None = None
    job_name: str | None = None
    target_headcount: int | None = Field(default=None, ge=1)
    min_education: EducationLevel | None = None
    min_work_years: float | None = Field(default=None, ge=0.0)
    jd_raw_text: str | None = None
    standard_radar_json: dict[str, float] | None = None
    required_skills_json: list[str] | None = None
    required_qualifications_json: list[str] | None = None


class PositionOut(StrictSnakeModel):
    row_version: int = 1
    id: int
    dept_id: int
    dept_name: str | None = None
    job_name: str
    job_category: str
    target_headcount: int
    current_qualified_count: int = 0
    min_education: EducationLevel
    min_work_years: float
    jd_raw_text: str
    standard_radar_json: dict[str, float] = Field(default_factory=dict)
    required_skills_json: list[str] = Field(default_factory=list)
    required_qualifications_json: list[str] = Field(default_factory=list)
    created_at: datetime


class JobToTalentsMatchRequest(StrictSnakeModel):
    job_id: int
    include_in_service: bool = True
    include_candidates: bool = True
    top_k: int = Field(default=10, ge=1, le=50)


class TalentToJobsMatchRequest(StrictSnakeModel):
    talent_id: int
    top_k: int = Field(default=5, ge=1, le=20)


class JobMatchResultOut(StrictSnakeModel):
    id: int
    job_id: int
    job_name: str
    talent_id: int
    talent_name: str | None = None
    dept_name: str | None = None
    person_status: str | None = None
    talent_level: str | None = None
    highest_education: str | None = None
    work_years: float | None = None
    vector_score: float
    total_score: float
    dimension_scores: dict[str, float] = Field(default_factory=dict)
    explanation_json: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class ShortageCandidateItem(StrictSnakeModel):
    talent_id: int
    full_name: str
    dept_name: str | None = None
    talent_level: str
    person_status: str
    match_score: float
    highlight_reason: str


class PositionShortageAlertOut(StrictSnakeModel):
    job_id: int
    job_name: str
    dept_id: int
    dept_name: str
    target_headcount: int
    current_qualified_count: int
    shortage_gap: int
    risk_level: Literal["high", "medium"]
    recommended_backups: list[ShortageCandidateItem] = Field(default_factory=list)


# ==============================================================================
# 3.5 个性化培训成长 (training)
# ==============================================================================


class TrainingCourseCreate(StrictSnakeModel):
    course_title: str = Field(min_length=2, max_length=255)
    target_dimension: str
    target_level: TalentLevel = TalentLevel.L3
    content_type: Literal["doc", "link"] = "doc"
    resource_url: str
    duration_hours: float = 2.0
    course_summary: str


class TrainingCourseOut(StrictSnakeModel):
    id: int
    course_title: str
    target_dimension: str
    target_level: TalentLevel
    content_type: str
    resource_url: str
    duration_hours: float
    course_summary: str
    created_at: datetime


class WeaknessDiagnosisItem(StrictSnakeModel):
    dimension: str
    standard_score: float
    actual_score: float
    gap: float


class CapabilityDiagnosisData(StrictSnakeModel):
    talent_id: int
    full_name: str
    job_name: str | None = None
    weaknesses: list[WeaknessDiagnosisItem] = Field(default_factory=list)


class TrainingPlanGenerateRequest(StrictSnakeModel):
    talent_id: int
    succession_candidate_id: int | None = Field(default=None, ge=1)
    baseline_assessment_id: int | None = Field(default=None, ge=1)


class TrainingPlanOut(StrictSnakeModel):
    id: int
    talent_id: int
    talent_name: str | None = None
    source_assessment_id: int | None = None
    plan_title: str
    weakness_diagnosis: list[dict[str, Any]] = Field(default_factory=list)
    course_items_json: list[dict[str, Any]] = Field(default_factory=list)
    progress_pct: int
    quiz_questions_json: list[dict[str, Any]] | None = None
    quiz_score: float | None = None
    quiz_passed: bool | None = None
    due_date: datetime | None = None
    status: TrainingStatus
    created_at: datetime
    legacy_unfrozen: bool = False


class CourseCheckinRequest(StrictSnakeModel):
    course_id: int


class QuizSubmitRequest(StrictSnakeModel):
    answers: list[AnswerSubmitItem]


class GrowthEventOut(StrictSnakeModel):
    id: int
    talent_id: int
    event_type: str
    event_title: str
    summary: str | None = None
    snapshot_json: dict[str, Any] | None = None
    occurred_at: datetime


class GrowthTimelineData(StrictSnakeModel):
    talent_id: int
    full_name: str
    current_level: TalentLevel
    events: list[GrowthEventOut] = Field(default_factory=list)


# ==============================================================================
# 3.6 & 3.7 Vanna 自然语言数据决策、知识库与统一历史会话 (ask_data & policy_kb)
# ==============================================================================


class AskDataStreamRequest(StrictSnakeModel):
    question: str = Field(min_length=2, max_length=1000)
    session_id: int | None = None


class AskDataExportRequest(StrictSnakeModel):
    session_id: int
    message_id: int
    report_title: str = "2026数字化人才结构与能力专项研判报告"
    export_format: Literal["docx", "pdf"] = "docx"
    chart_image_base64: str | None = None


class KBDocumentOut(StrictSnakeModel):
    id: int
    row_version: int = 1
    file_id: int | None = None
    current_version_id: int | None = None
    doc_title: str
    file_ext: str
    visibility_level: VisibilityLevel
    chunk_count: int
    index_status: str
    uploaded_by: int
    created_at: datetime


class KBChatStreamRequest(StrictSnakeModel):
    question: str = Field(min_length=2, max_length=1000)
    session_id: int | None = None


class ChatSessionOut(StrictSnakeModel):
    id: int
    user_id: int
    session_type: SessionType
    title: str
    context_meta: dict[str, Any] | None = None
    created_at: datetime
    updated_at: datetime


class ChatMessageOut(StrictSnakeModel):
    generation_status: Literal["streaming", "completed", "interrupted", "failed"] = "completed"
    id: int
    session_id: int
    sender_role: Literal["user", "assistant"]
    content: str
    citations: list[CitationItem] | None = None
    generated_sql: str | None = None
    chart_payload: SSEChartDataPayload | dict[str, Any] | None = None
    created_at: datetime


# ==============================================================================
# 3.8 Skills 技能中心、Dify 扩展、HITL 审批与审计监控 (skills_hitl_audit)
# ==============================================================================


class SkillComponentOut(StrictSnakeModel):
    id: int
    skill_code: str
    skill_name: str
    provider_type: SkillProviderType
    is_enabled: int
    custom_preference_rule: str | None = None
    config_json: dict[str, Any] | None = None
    call_count: int
    updated_at: datetime


class SkillComponentUpdateRequest(StrictSnakeModel):
    is_enabled: int = Field(ge=0, le=1)
    custom_preference_rule: str | None = None
    config_json: dict[str, Any] | None = None


class DifySkillRegisterRequest(StrictSnakeModel):
    skill_code: str = Field(min_length=3, max_length=64)
    skill_name: str = Field(min_length=2, max_length=128)
    dify_base_url: str
    dify_api_key: str
    custom_preference_rule: str | None = None


class SkillExecuteRequest(StrictSnakeModel):
    inputs: dict[str, Any] = Field(default_factory=dict)


class HITLApprovalOut(StrictSnakeModel):
    id: int
    approval_type: ApprovalType
    thread_id: str
    target_talent_id: int
    target_talent_name: str | None = None
    title: str
    ai_reason: str
    draft_payload: dict[str, Any]
    status: ApprovalStatus
    reviewer_id: int | None = None
    review_comment: str | None = None
    reviewed_at: datetime | None = None
    created_at: datetime


class HITLApproveRequest(StrictSnakeModel):
    modified_payload: dict[str, Any] | None = None
    review_comment: str = "确认无误，同意生效"


class HITLRejectRequest(StrictSnakeModel):
    review_comment: str = "经核实不符合条件，予以驳回"


class AuditLogOut(StrictSnakeModel):
    id: int
    user_id: int | None = None
    username: str
    role_code: str
    action: str
    resource_type: str
    resource_id: str | None = None
    detail_json: dict[str, Any] | None = None
    ip_address: str | None = None
    request_id: str | None = None
    created_at: datetime


class AICallLogOut(StrictSnakeModel):
    id: int
    request_id: str | None = None
    user_id: int | None = None
    agent_type: str
    skill_code: str
    model_name: str
    prompt_tokens: int
    completion_tokens: int
    latency_ms: int
    status: str
    error_msg: str | None = None
    created_at: datetime


class AICallMetricsSummary(StrictSnakeModel):
    total_calls: int = 0
    total_tokens: int = 0
    avg_latency_ms: int = 0
    error_rate: float = 0.0


class AICallLogPageData(StrictSnakeModel):
    summary: AICallMetricsSummary
    items: list[AICallLogOut] = Field(default_factory=list)
    total: int = 0
    page: int = 1
    page_size: int = 20
