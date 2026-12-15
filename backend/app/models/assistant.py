"""Owner-bound assistant checkpoints; no cross-database foreign keys."""

from sqlalchemy import Boolean, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import PgSQLBase
from app.models.records import KEY, PAYLOAD, Mutable


class AssistantState(Mutable, PgSQLBase):
    __tablename__ = "assistant_states"
    user_id: Mapped[int] = mapped_column(KEY, unique=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    generation: Mapped[int] = mapped_column(Integer, default=1)
    preferences: Mapped[dict] = mapped_column(PAYLOAD, default=dict)


class AssistantRun(Mutable, PgSQLBase):
    __tablename__ = "assistant_runs"
    __table_args__ = (UniqueConstraint("user_id", "request_key", name="u_assistant_run_request"),)
    user_id: Mapped[int] = mapped_column(KEY)
    request_key: Mapped[str] = mapped_column(String(128))
    auth_epoch: Mapped[int] = mapped_column(Integer)
    memory_generation: Mapped[int] = mapped_column(Integer)
    session_id: Mapped[int] = mapped_column(KEY)
    task_id: Mapped[int | None] = mapped_column(KEY)
    question: Mapped[str] = mapped_column(Text)
    tags: Mapped[list] = mapped_column(PAYLOAD)
    plan: Mapped[list] = mapped_column(PAYLOAD)
    cursor: Mapped[int] = mapped_column(Integer, default=0)
    status: Mapped[str] = mapped_column(String(32), default="paused")
    results: Mapped[list] = mapped_column(PAYLOAD, default=list)
    checks: Mapped[list] = mapped_column(PAYLOAD, default=list)
    stop_reason: Mapped[str | None] = mapped_column(String(512))
