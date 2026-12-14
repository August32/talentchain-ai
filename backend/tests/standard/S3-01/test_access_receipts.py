"""ORM transactional guarantees for the coordinator-owned access receipt table."""

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.contracts import Intent
from app.models.governance import AccessMutationReceipt, Role


def receipt(role_id, *, key="same-intent", actor=1, purpose="first"):
    intent = Intent("synthetic-space", actor, "POST", "/admin/roles", key)
    intent_hash, request_digest = intent.fingerprint({"code": "reader", "purpose": purpose})
    return AccessMutationReceipt(
        intent_hash=intent_hash, request_digest=request_digest,
        space_key=intent.space, actor_id=actor, method="POST", canonical_path=intent.path,
        result_type="role", result_id=role_id, result_version=1, expires_at=None,
    )


async def test_successful_mutation_and_receipt_commit_together_and_survive_session(world):
    async with world.mysql() as db:
        role = Role(code="receipt_reader", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(receipt(role.id))
        await db.commit()
        role_id = role.id
    async with world.mysql() as db:
        proof = await db.scalar(select(AccessMutationReceipt))
        assert proof.result_id == role_id
        assert (await db.get(Role, role_id)).code == "receipt_reader"
        assert proof.expires_at is None
        assert not hasattr(proof, "response_payload")  # Never store a sensitive/stale view.


async def test_rollback_removes_both_authorization_mutation_and_receipt(world):
    async with world.mysql() as db:
        role = Role(code="rolled_back", is_preset=False, status="active")
        db.add(role)
        await db.flush()
        db.add(receipt(role.id))
        await db.flush()
        await db.rollback()
    async with world.mysql() as db:
        assert await db.scalar(select(Role).where(Role.code == "rolled_back")) is None
        assert await db.scalar(select(AccessMutationReceipt)) is None


async def test_unique_intent_blocks_duplicate_write_instead_of_overwriting_digest(world):
    async with world.mysql() as db:
        first = Role(code="first_reader", is_preset=False, status="active")
        db.add(first)
        await db.flush()
        db.add(receipt(first.id))
        await db.commit()
        first_id = first.id
    async with world.mysql() as db:
        duplicate = Role(code="duplicate_reader", is_preset=False, status="active")
        db.add(duplicate)
        await db.flush()
        db.add(receipt(duplicate.id, purpose="changed"))
        with pytest.raises(IntegrityError):
            await db.flush()
        await db.rollback()
    async with world.mysql() as db:
        rows = (await db.scalars(select(AccessMutationReceipt))).all()
        assert len(rows) == 1 and rows[0].result_id == first_id
        assert await db.scalar(select(Role).where(Role.code == "duplicate_reader")) is None


def test_intent_context_keeps_subject_space_path_and_method_isolated():
    base = Intent("space-a", 1, "PUT", "/admin/mask-rules?role_id=2", "opaque-key")
    original = base.fingerprint({"rules": [], "if_match": '"1"'})
    variants = [
        Intent("space-b", 1, "PUT", base.path, base.key),
        Intent(base.space, 2, "PUT", base.path, base.key),
        Intent(base.space, 1, "POST", base.path, base.key),
        Intent(base.space, 1, "PUT", "/admin/mask-rules?role_id=3", base.key),
    ]
    assert all(item.fingerprint({"rules": [], "if_match": '"1"'})[0] != original[0] for item in variants)
    # Conditional version belongs in the normalized payload, not only the path key.
    assert base.fingerprint({"rules": [], "if_match": '"2"'})[1] != original[1]
