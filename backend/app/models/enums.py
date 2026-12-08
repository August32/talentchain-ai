"""全局统一业务枚举定义（严格对齐 04 §5.1 与 05 契约）."""

from enum import StrEnum


class UserRole(StrEnum):
    EMPLOYEE = "employee"
    HR = "hr"
    EXECUTIVE = "executive"
    ADMIN = "admin"


class DataScope(StrEnum):
    ALL = "all"
    DEPT = "dept"
    SELF = "self"


class PersonStatus(StrEnum):
    IN_SERVICE = "in_service"
    CANDIDATE_POOL = "candidate_pool"


class EducationLevel(StrEnum):
    DOCTOR = "博士"
    MASTER = "硕士"
    BACHELOR = "本科"
    COLLEGE = "大专"
    OTHER = "其他"


class TalentLevel(StrEnum):
    L1 = "L1"
    L2 = "L2"
    L3 = "L3"
    L4 = "L4"
    L5 = "L5"


class PotentialGrade(StrEnum):
    A = "A"
    B = "B"
    C = "C"


class VisibilityLevel(StrEnum):
    PUBLIC = "public"
    HR = "hr"
    EXECUTIVE = "executive"


class ApprovalType(StrEnum):
    ARCHIVE_MERGE = "archive_merge"
    LEVEL_CHANGE = "level_change"
    TASK_DISPATCH = "task_dispatch"


class ApprovalStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"


class SessionType(StrEnum):
    POLICY_RAG = "policy_rag"
    TALENT_RAG = "talent_rag"
    ASK_DATA = "ask_data"


class AssessmentStatus(StrEnum):
    DRAFT = "draft"
    ASSIGNED = "assigned"
    GRADING = "grading"
    COMPLETED = "completed"
    EXPIRED = "expired"


class TrainingStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    COMPLETED = "completed"
    OVERDUE = "overdue"


class SkillProviderType(StrEnum):
    BUILTIN = "builtin"
    DIFY = "dify"


class NotifyType(StrEnum):
    EXAM_ASSIGNED = "exam_assigned"
    TRAINING_ASSIGNED = "training_assigned"
    HITL_PENDING = "hitl_pending"
    OVERDUE_ALERT = "overdue_alert"
