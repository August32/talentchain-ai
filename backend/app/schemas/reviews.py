"""Coordinator-owned immutable approval-template contract."""

from typing import Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel


class TemplateNode(StrictSnakeModel):
    approver_ids: list[int] = Field(min_length=1, max_length=20)
    mode: Literal["all", "any"] = "all"

    @model_validator(mode="after")
    def identifiers(self):
        if len(set(self.approver_ids)) != len(self.approver_ids) or any(
            type(i) is not int or not 0 < i < 2**53 for i in self.approver_ids
        ):
            raise ValueError("审批人编号无效或重复")
        return self


class TemplateCreate(StrictSnakeModel):
    code: Literal["archive_merge", "level_change", "task_dispatch"]
    nodes: list[TemplateNode] = Field(min_length=1, max_length=8)
