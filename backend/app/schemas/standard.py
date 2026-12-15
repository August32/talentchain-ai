"""Standard contracts. Register capabilities only when a real handler is available."""

from enum import StrEnum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.core.exceptions import AppException, ErrorCode
from app.models.enums import ApprovalType
from app.schemas.common import StrictSnakeModel

MAX_ID = 2**53 - 1


def check_ids(data, key=""):
    if isinstance(data, dict):
        for field, value in data.items():
            check_ids(value, field)
    elif isinstance(data, (list, tuple)):
        for value in data:
            check_ids(value, key)
    elif (
        isinstance(key, str)
        and (key == "id" or key.endswith(("_id", "_ids")))
        and isinstance(data, (int, float))
    ):
        if type(data) is not int or abs(data) > MAX_ID:
            raise AppException(ErrorCode.INVALID_PARAMS, "标识超出安全整数范围")


class Scope(StrEnum):
    SELF = "self"
    DEPT = "dept"
    DEPT_TREE = "dept_tree"
    SELECTED_DEPTS = "selected_depts"
    PROJECT = "project"
    ALL = "all"


class TaskStatus(StrEnum):
    QUEUED = "queued"
    RUNNING = "running"
    WAITING_APPROVAL = "waiting_approval"
    PAUSED = "paused"
    RETRYING = "retrying"
    SUCCEEDED = "succeeded"
    FAILED = "failed"
    CANCELLED = "cancelled"


class Capabilities(StrictSnakeModel):
    features: list[str]
    actions: list[str]


class PermissionContext(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")
    user_id: int = Field(gt=0, le=MAX_ID)
    role_code: str
    scope: Scope
    dept_id: int | None
    auth_epoch: int = Field(ge=1)
    features: frozenset[str] = frozenset()
    actions: frozenset[str] = frozenset()


class TaskReceipt(StrictSnakeModel):
    task_id: int = Field(strict=True, gt=0, le=MAX_ID)
    status: TaskStatus
    progress: int = Field(strict=True, ge=0, le=100)


class TaskDetails(TaskReceipt):
    row_version: int = Field(ge=1)
    stage: str
    actions: list[Literal["cancel", "retry", "resume"]]
    succeeded: int = Field(ge=0)
    failed: int = Field(ge=0)
    unexecuted: int = Field(ge=0)
    result_refs: list[str]
    error_code: int | None

    @model_validator(mode="after")
    def check_resume(self):
        if self.status == TaskStatus.WAITING_APPROVAL and "resume" in self.actions:
            raise ValueError("等待审批的任务不能直接恢复")
        return self


class TaskAction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["cancel", "retry", "resume"]


class ReviewDecision(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    action: Literal["approve", "reject", "return", "withdraw"]
    review_comment: str | None = Field(default=None, max_length=512)
    modified_payload: dict | None = None

    @model_validator(mode="after")
    def validate_action(self):
        if self.action in {"reject", "return"} and not self.review_comment:
            raise ValueError("驳回或退回必须填写理由")
        if self.modified_payload is not None:
            if self.action != "approve" or set(self.modified_payload) - {
                "after",
                "new_level",
                "recommended_course_ids",
                "reason",
            }:
                raise ValueError("不允许修改这些审批字段")
            check_ids(self.modified_payload)
        return self


class ReviewStep(StrictSnakeModel):
    step_no: int
    status: str
    approver_id: int | None


class ReviewDetails(StrictSnakeModel):
    id: int
    approval_type: ApprovalType
    status: Literal["pending", "approved", "rejected", "superseded", "returned", "withdrawn"]
    row_version: int
    draft_version: int
    before_snapshot: dict | None
    after_snapshot: dict | None
    steps: list[ReviewStep]
    actions: list[Literal["approve", "reject", "return", "withdraw"]]
    task_id: int | None
    execution_status: str | None = None
    edit_fields: dict = Field(default_factory=dict)
    course_choices: list[dict] = Field(default_factory=list)
