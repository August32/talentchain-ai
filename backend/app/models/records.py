"""Shared mapped columns for versioned entities and append-only records."""

from datetime import UTC, datetime

from sqlalchemy import CHAR, JSON, BigInteger, DateTime, ForeignKey, Identity, Integer, String, Text, func
from sqlalchemy.dialects.mysql import DATETIME
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, declared_attr, mapped_column

KEY = BigInteger().with_variant(Integer(), "sqlite")
STAMP = DateTime(timezone=True).with_variant(DATETIME(fsp=6), "mysql")
PAYLOAD = JSON().with_variant(JSONB(), "postgresql")


def utc_now():
    return datetime.now(UTC)


def reference(table, *, optional=False):
    return mapped_column(KEY, ForeignKey(f"{table}.id"), nullable=optional, index=True)


class Record:
    id: Mapped[int] = mapped_column(KEY, Identity(), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(STAMP, default=utc_now, server_default=func.now())


class Versioned:
    row_version: Mapped[int] = mapped_column(Integer, server_default="1", default=1)

    @declared_attr.directive
    def __mapper_args__(cls):
        return {"version_id_col": cls.row_version}


class Mutable(Versioned, Record):
    updated_at: Mapped[datetime] = mapped_column(
        STAMP, default=utc_now, onupdate=utc_now, server_default=func.now()
    )


class Revocable(Mutable):
    deleted_at: Mapped[datetime | None] = mapped_column(STAMP)


class Snapshot(Record):
    version_no: Mapped[int]
    operator_id: Mapped[int] = mapped_column(KEY)
    reason: Mapped[str] = mapped_column(Text)
    source: Mapped[str] = mapped_column(String(64))
    changes: Mapped[dict] = mapped_column(PAYLOAD)
    snapshot: Mapped[dict] = mapped_column(PAYLOAD)
    content_hash: Mapped[str] = mapped_column(CHAR(64))
    valid_from: Mapped[datetime] = mapped_column(STAMP)
    valid_to: Mapped[datetime | None] = mapped_column(STAMP)


class Outbox(Mutable):
    event_key: Mapped[str] = mapped_column(String(128), unique=True)
    action: Mapped[str] = mapped_column(String(64))
    object_type: Mapped[str] = mapped_column(String(64))
    object_id: Mapped[int] = mapped_column(KEY)
    source_version: Mapped[int]
    payload_ref: Mapped[str] = mapped_column(String(512))
    status: Mapped[str] = mapped_column(String(64), default="pending")
    next_retry_at: Mapped[datetime] = mapped_column(STAMP, default=utc_now)
    attempts: Mapped[int] = mapped_column(default=0)
