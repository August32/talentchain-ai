"""Pure scope primitives, consuming only server-resolved current membership.

These functions do not resolve role bindings, grant snapshots or field methods.
Callers must refresh memberships and epochs before each protected operation.
"""

from collections.abc import Mapping, Set
from datetime import UTC, datetime

from app.models.governance import AccessGrant
from app.schemas.standard import Scope


def scope_matches(
    scope: Scope,
    *,
    user_id: int,
    user_dept_id: int | None,
    owner_user_id: int | None,
    object_dept_id: int | None,
    department_parents: Mapping[int, int | None],
    selected_department_ids: Set[int] = frozenset(),
    allowed_project_ids: Set[int] = frozenset(),
    user_project_ids: Set[int] = frozenset(),
    object_project_ids: Set[int] = frozenset(),
) -> bool:
    """Match one rule's scope; project sets must contain live memberships only.

    Missing departments and cyclic/incomplete ancestor paths fail closed.
    Selected departments and projects belong to this same rule, never another
    action's rule. No role, including admin, implicitly matches any scope.
    """
    if scope == Scope.SELF:
        return owner_user_id is not None and owner_user_id == user_id
    if scope == Scope.ALL:
        return True
    if scope == Scope.PROJECT:
        return bool(allowed_project_ids & user_project_ids & object_project_ids)
    if object_dept_id is None or object_dept_id not in department_parents:
        return False
    if scope == Scope.SELECTED_DEPTS:
        return object_dept_id in selected_department_ids
    if user_dept_id is None or user_dept_id not in department_parents:
        return False
    if scope == Scope.DEPT:
        return user_dept_id == object_dept_id
    if scope != Scope.DEPT_TREE:
        return False
    seen: set[int] = set()
    current = object_dept_id
    matched = False
    while current is not None:
        if current in seen or current not in department_parents:
            return False
        seen.add(current)
        matched |= current == user_dept_id
        current = department_parents[current]
    return matched


def combine_effects(matching_effects: Set[str]) -> bool:
    """Combine already matched effective rules: explicit deny always wins.

    This is not a complete authorizer. The resolver must match action and scope
    on the same live rule, intersect binding scope, and enforce sensitive grants.
    """
    return bool(matching_effects) and matching_effects <= {"allow"}


def grant_window_active(grant: AccessGrant, *, user_id: int, purpose: str, now: datetime) -> bool:
    """Check only identity/purpose/time, never authorize from untyped snapshot.

    MySQL DATETIME is stored as UTC without tzinfo. Request time must be aware;
    a persisted naive timestamp is interpreted as UTC, not the host timezone.
    """
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("now must include a timezone")
    if (
        grant.status != "approved"
        or grant.revoked_at is not None
        or grant.applicant_id != user_id
        or grant.approver_id is None
        or grant.approver_id == grant.applicant_id
        or not purpose.strip()
        or grant.purpose != purpose
    ):
        return False
    start, end = (
        value.replace(tzinfo=UTC) if value.tzinfo is None else value
        for value in (grant.starts_at, grant.expires_at)
    )
    return start <= now < end
