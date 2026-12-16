"""Coordinator-owned workflow lifecycle and immutable run-version wire contract."""

from typing import Literal

from pydantic import Field

from app.schemas.analytics_m8 import AnalyticsScope
from app.schemas.model_routes import Id, Wire

WorkflowCode = Literal["talent_monthly", "department_training", "policy_impact"]


class WorkflowCreate(Wire):
    code: WorkflowCode
    skill_code: str = Field(min_length=3, max_length=64)
    workflow_ref: str = Field(min_length=1, max_length=128)
    reason: str = Field(min_length=1, max_length=1000)


class WorkflowView(Wire):
    id: Id
    code: WorkflowCode
    version_no: int = Field(ge=1)
    skill_code: str
    workflow_ref: str
    test_status: str
    publish_status: str


class WorkflowList(Wire):
    items: list[WorkflowView]


class WorkflowAction(Wire):
    action: Literal["test", "publish", "disable", "rollback", "run", "reconcile"]
    expected_version: int = Field(ge=1)
    confirmed: bool = False
    target_version_id: Id | None = None
    task_id: Id | None = None
    scope: AnalyticsScope | None = None
    talent_ids: list[Id] = Field(default_factory=list, max_length=20)
    policy_version_ids: list[Id] = Field(default_factory=list, max_length=20)


class WorkflowActionResult(Wire):
    workflow: WorkflowView
    task_id: Id | None = None
    status: str


class WorkflowRunView(Wire):
    task_id: Id
    workflow_version_id: Id
    version_no: int
    code: WorkflowCode
    status: str
    external_run_id: str | None = None
    output: dict | None = None
    limitations: list[str] = Field(default_factory=list)


WORKFLOW_M8_MODELS = (WorkflowCreate, WorkflowView, WorkflowList, WorkflowAction,
                      WorkflowActionResult, WorkflowRunView)
