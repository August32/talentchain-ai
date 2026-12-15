"""Durable model configuration intents and per-call budget reservations."""

from decimal import Decimal

from sqlalchemy import CHAR, CheckConstraint, Numeric, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import MySQLBase
from app.models.records import Record, reference


class ModelMutationReceipt(Record, MySQLBase):
    __tablename__ = "model_mutation_receipts"
    intent_hash: Mapped[str] = mapped_column(CHAR(64), unique=True)
    request_digest: Mapped[str] = mapped_column(CHAR(64))
    actor_id: Mapped[int] = reference("users")
    route_id: Mapped[int] = reference("model_routes")


class ModelBudgetReservation(Record, MySQLBase):
    __tablename__ = "model_budget_reservations"
    __table_args__ = (
        UniqueConstraint("call_key", name="u_model_reservation_call"),
        CheckConstraint(
            "amount >= 0 AND actual >= 0 AND actual <= amount", name="ck_model_reservation_amount"
        ),
        CheckConstraint("status IN ('reserved','settled','released')", name="ck_model_reservation_status"),
    )
    call_key: Mapped[str] = mapped_column(String(128))
    batch_id: Mapped[int] = reference("budget_batches")
    # Digest of server-owned approval scope; never a client-declared approval.
    scope_digest: Mapped[str] = mapped_column(CHAR(64))
    currency: Mapped[str] = mapped_column(String(3))
    amount: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    actual: Mapped[Decimal] = mapped_column(Numeric(18, 6))
    status: Mapped[str] = mapped_column(String(16))
