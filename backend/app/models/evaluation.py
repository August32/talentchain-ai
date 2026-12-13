from datetime import datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import (
    CHAR,
    CheckConstraint,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import EvaluationBase
from app.models.records import PAYLOAD, STAMP, Mutable, Record, reference


class DatasetVersion(Record, EvaluationBase):
    __tablename__ = "dataset_versions"
    __table_args__ = (UniqueConstraint("dataset_key", "version_no", name="u_dataset_versions_0"),)
    dataset_key: Mapped[str] = mapped_column(String(64))
    version_no: Mapped[int] = mapped_column(Integer)
    manifest_hash: Mapped[str] = mapped_column(CHAR(64))
    strata: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    frozen_at: Mapped[datetime | None] = mapped_column(STAMP)


class EvalCase(Record, EvaluationBase):
    __tablename__ = "eval_cases"
    __table_args__ = (UniqueConstraint("dataset_version_id", "sample_key", name="u_eval_cases_0"),)
    dataset_version_id: Mapped[int] = reference("dataset_versions")
    sample_key: Mapped[str] = mapped_column(String(128))
    stratum: Mapped[str] = mapped_column(String(64))
    input_data: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    reference_answer: Mapped[str] = mapped_column(Text)
    evidence: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    rubric: Mapped[dict[str, Any]] = mapped_column(PAYLOAD)
    source_hash: Mapped[str] = mapped_column(CHAR(64))


class EvalRun(Mutable, EvaluationBase):
    __tablename__ = "eval_runs"
    dataset_version_id: Mapped[int] = reference("dataset_versions")
    model_version: Mapped[str] = mapped_column(String(64))
    prompt_version: Mapped[str] = mapped_column(String(64))
    index_version: Mapped[str] = mapped_column(String(64))
    code_version: Mapped[str] = mapped_column(String(64))
    status: Mapped[str] = mapped_column(String(64))


class EvalResult(Record, EvaluationBase):
    __tablename__ = "eval_results"
    __table_args__ = (
        UniqueConstraint("run_id", "case_id", "attempt_no", name="u_eval_results_0"),
        CheckConstraint("score BETWEEN 0 AND 1", name="ck_eval_results_0"),
        CheckConstraint("cost >= 0", name="ck_eval_results_1"),
    )
    run_id: Mapped[int] = reference("eval_runs")
    case_id: Mapped[int] = reference("eval_cases")
    attempt_no: Mapped[int] = mapped_column(Integer)
    score: Mapped[Decimal | None] = mapped_column(Numeric(6, 3))
    cost: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    currency: Mapped[str] = mapped_column(String(3))
    failure_reason: Mapped[str | None] = mapped_column(Text)
