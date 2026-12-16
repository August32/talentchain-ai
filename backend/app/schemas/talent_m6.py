"""Coordinator-owned M6 first-batch contracts; evidence never implies a score."""

from datetime import datetime
from typing import Literal

from pydantic import Field, model_validator

from app.schemas.common import StrictSnakeModel


class TalentEvidence(StrictSnakeModel):
    talent_id: int
    source_type: Literal["archive", "assessment", "training"]
    source_id: int
    source_version: int = Field(ge=1)
    label: str
    excerpt: str
    page: int | None = Field(default=None, ge=1)


class ProfileDimension(StrictSnakeModel):
    dimension: str
    score: float | None = Field(default=None, ge=0, le=100)
    evidence: list[TalentEvidence] = Field(default_factory=list)

    @model_validator(mode="after")
    def supported_score(self):
        if self.score is not None and not self.evidence:
            raise ValueError("评分必须关联证据")
        return self


class TalentProfileSnapshot(StrictSnakeModel):
    id: int
    talent_id: int
    version_no: int = Field(ge=1)
    valid_from: datetime
    valid_to: datetime | None = None
    reason: str
    dimensions: list[ProfileDimension] = Field(default_factory=list)

    @model_validator(mode="after")
    def evidence_owner(self):
        if any(e.talent_id != self.talent_id for d in self.dimensions for e in d.evidence):
            raise ValueError("画像证据必须属于当前人才")
        return self


class TalentProfileHistory(StrictSnakeModel):
    items: list[TalentProfileSnapshot] = Field(default_factory=list)


class SkillTagWrite(StrictSnakeModel):
    category: str = Field(min_length=1, max_length=64)
    canonical_name: str = Field(min_length=1, max_length=128)
    aliases: list[str] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def names(self):
        values = [self.category, self.canonical_name, *self.aliases]
        if any(not v.strip() or v != v.strip() or len(v) > 128 for v in values):
            raise ValueError("标签名称不能为空或包含首尾空格")
        if len(set(self.aliases)) != len(self.aliases) or self.canonical_name in self.aliases:
            raise ValueError("标签别名重复")
        return self


class SkillTagOut(SkillTagWrite):
    id: int
    row_version: int = Field(ge=1)


class SkillTagList(StrictSnakeModel):
    items: list[SkillTagOut] = Field(default_factory=list)


M6_MODELS = (TalentProfileHistory, SkillTagWrite, SkillTagOut, SkillTagList)
