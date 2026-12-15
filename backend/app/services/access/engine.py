"""Current, server-bound access evaluation. No legacy role/scope fallback.

Sessions must already belong to one verified space. The coordinator owns space
selection and cross-database mutation barriers. No model/network calls here.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppException, ErrorCode
from app.core.security import CurrentUser
from app.models.governance import AuthEpoch, MaskRule, Role, RoleRule, RuleTarget, UserRoleBinding
from app.models.mysql_models import AuditLog, Department, User
from app.models.pgsql_models import TalentArchive
from app.models.records import utc_now
from app.models.talent_history import Project, ProjectMember
from app.schemas.access import MASK_FIELDS, MASK_STRENGTH, RESOURCE_ACTIONS, MaskRuleInput
from app.schemas.standard import Scope
from app.services.access.epochs import require_epoch
from app.services.access.policy import scope_matches


def denied():
    raise AppException(ErrorCode.FORBIDDEN)


def aware(value: datetime) -> datetime:
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


@dataclass(frozen=True)
class ObjectRef:
    owner_id: int | None = None
    dept_id: int | None = None
    talent_id: int | None = None


class AccessService:
    def __init__(
        self,
        mysql: AsyncSession,
        pg: AsyncSession,
        identity: CurrentUser,
        space: str,
        request_id: str | None = None,
        clock: Callable[[], datetime] = utc_now,
    ):
        if not space or len(space) > 128:
            raise AppException(ErrorCode.DEPENDENCY_UNAVAILABLE, "授权空间尚未绑定")
        self.mysql, self.pg, self.identity = mysql, pg, identity
        self.space, self.request_id, self.clock = space, request_id, clock
        self.user: User | None = None
        self.bindings: dict[int, UserRoleBinding] = {}
        self.roles: dict[int, Role] = {}

    def now(self):
        value = self.clock()
        if value.tzinfo is None:
            raise ValueError("access clock must be timezone aware")
        return value.astimezone(UTC)

    async def refresh(self, *, write=False):
        statement = select(User).where(User.id == self.identity.user_id).with_for_update(read=not write)
        self.user = await self.mysql.scalar(statement.execution_options(populate_existing=True))
        if not self.user or self.user.deleted_at or not self.user.is_active:
            denied()
        await require_epoch(self.mysql, self.user.id, self.identity.auth_epoch)
        rows = (
            await self.mysql.execute(
                select(Role, UserRoleBinding)
                .join(UserRoleBinding, UserRoleBinding.role_id == Role.id)
                .where(
                    UserRoleBinding.user_id == self.user.id,
                    UserRoleBinding.deleted_at.is_(None),
                    Role.deleted_at.is_(None),
                    Role.status == "active",
                )
                .execution_options(populate_existing=True)
            )
        ).all()
        self.roles = {role.id: role for role, _ in rows}
        self.bindings = {role.id: binding for role, binding in rows}
        if not self.roles:
            denied()
        return self

    def has_identity(self, code):
        # hr_lead is a reserved, controlled custom role, not a fifth preset.
        return any(
            role.code == code and (role.is_preset or code == "hr_lead") for role in self.roles.values()
        )

    @property
    def admin(self):
        return self.user.role_code == "admin" or self.has_identity("admin")

    async def talent(self, object_id):
        row = await self.pg.scalar(
            select(TalentArchive)
            .where(TalentArchive.id == object_id, TalentArchive.deleted_at.is_(None))
            .execution_options(populate_existing=True)
        )
        if row is None:
            # No existence oracle for inaccessible source records.
            denied()
        return row

    @staticmethod
    def ref(row):
        return ObjectRef(row.user_id, row.dept_id, row.id)

    async def _scope(self, scope, obj, targets=()):
        match = await self._scope_matcher(scope == Scope.PROJECT)
        return match(scope, obj, targets)

    async def _scope_matcher(self, with_projects):
        parents = dict(
            (
                await self.mysql.execute(
                    select(Department.id, Department.parent_id).where(Department.deleted_at.is_(None))
                )
            ).all()
        )
        user_projects, projects = set(), {}
        if with_projects:
            today = self.now().date()
            rows = (
                await self.pg.execute(
                    select(ProjectMember.project_id, ProjectMember.talent_id, TalentArchive.user_id)
                    .join(Project, Project.id == ProjectMember.project_id)
                    .join(TalentArchive, TalentArchive.id == ProjectMember.talent_id)
                    .where(
                        Project.deleted_at.is_(None),
                        ProjectMember.deleted_at.is_(None),
                        TalentArchive.deleted_at.is_(None),
                        ProjectMember.start_date <= today,
                        or_(ProjectMember.end_date.is_(None), ProjectMember.end_date > today),
                    )
                )
            ).all()
            user_projects = {p for p, _, uid in rows if uid == self.user.id}
            for project, talent_id, _ in rows:
                projects.setdefault(talent_id, set()).add(project)

        def match(scope, obj, targets=()):
            return scope_matches(
                scope,
                user_id=self.user.id,
                user_dept_id=self.user.dept_id,
                owner_user_id=obj.owner_id,
                object_dept_id=obj.dept_id,
                department_parents=parents,
                selected_department_ids={t.object_id for t in targets if t.object_type == "department"},
                allowed_project_ids={t.object_id for t in targets if t.object_type == "project"},
                user_project_ids=user_projects,
                object_project_ids=projects.get(obj.talent_id, set()),
            )

        return match

    async def effects(self, resource, action, obj=ObjectRef()):
        resolve = await self.effect_resolver(resource, action)
        return resolve(obj)

    async def effect_resolver(self, resource, action):
        """Build once per collection read. Never persist the resolver across requests."""
        if action not in RESOURCE_ACTIONS.get(resource, ()):
            denied()
        rules = (
            await self.mysql.scalars(
                select(RoleRule)
                .where(
                    RoleRule.role_id.in_(self.roles),
                    RoleRule.resource == resource,
                    RoleRule.action == action,
                    RoleRule.deleted_at.is_(None),
                )
                .execution_options(populate_existing=True)
            )
        ).all()
        validated = []
        for rule in rules:
            binding = self.bindings[rule.role_id]
            if binding.scope_type not in {"self", "dept", "dept_tree", "all"}:
                denied()
            targets = (
                await self.mysql.scalars(
                    select(RuleTarget).where(RuleTarget.rule_id == rule.id, RuleTarget.deleted_at.is_(None))
                )
            ).all()
            # Validate persisted rules too. Corrupt/unsupported data never broadens access.
            from app.schemas.access import AccessRuleInput

            AccessRuleInput.model_validate(
                {
                    "resource": rule.resource,
                    "action": rule.action,
                    "effect": rule.effect,
                    "scope_type": rule.scope_type,
                    "targets": targets,
                }
            )
            validated.append((rule, binding.scope_type, targets))
        match = await self._scope_matcher(any(rule.scope_type == Scope.PROJECT for rule in rules))

        def resolve(obj):
            effects, allowed_roles = set(), set()
            for rule, scope, targets in validated:
                if match(scope, obj) and match(rule.scope_type, obj, targets):
                    effects.add(rule.effect)
                    if rule.effect == "allow":
                        allowed_roles.add(rule.role_id)
            return effects, allowed_roles

        return resolve

    async def analytics_detail_ids(self, action="read"):
        mapping = {
            "talent_archives": "talent_archive",
            "assessment_tasks": "assessment",
            "training_plans": "training",
            "job_match_results": "position_matching",
            "growth_events": "talent_archive",
        }
        result = {}
        by_resource = {}
        for table, resource in mapping.items():
            source_action = action if action in RESOURCE_ACTIONS[resource] else "read"
            if resource not in by_resource:
                by_resource[resource] = await self.authorized_talent_ids(resource, source_action)
            result[table] = by_resource[resource]
        return result

    async def analytics_projection(self, scenario, action="read"):
        """Return exact object scope and protected SQL fields unavailable in this scene."""
        resolve = await self.effect_resolver("analytics", action)
        masks = (
            await self.mysql.scalars(
                select(MaskRule).where(
                    MaskRule.role_id.in_(self.roles),
                    MaskRule.scenario == scenario,
                    MaskRule.deleted_at.is_(None),
                )
            )
        ).all()
        policies = {(m.role_id, m.entity, m.field_name): m.method for m in masks}
        ids, blocked = [], set()
        t = TalentArchive
        for tid, uid, dept in await self.pg.execute(
            select(t.id, t.user_id, t.dept_id).where(t.deleted_at.is_(None))
        ):
            effects, roles = resolve(ObjectRef(uid, dept, tid))
            if effects != {"allow"}:
                continue
            ids.append(tid)
            for entity, field in (("talent_archive", "birth_year"), ("assessment", "dimension_scores")):
                methods = [
                    policies[(rid, entity, field)] for rid in roles if (rid, entity, field) in policies
                ]
                if not methods or max(methods, key=lambda m: MASK_STRENGTH[m]) != "reveal":
                    blocked.add(field)
        return ids, blocked

    async def any_authorized(self, resource, action="read"):
        """Navigation hint only; mutation handlers still authorize exact objects."""
        resolve = await self.effect_resolver(resource, action)
        if resolve(ObjectRef(owner_id=self.user.id, dept_id=self.user.dept_id))[0] == {"allow"}:
            return True
        for dept in await self.mysql.scalars(select(Department.id).where(Department.deleted_at.is_(None))):
            if resolve(ObjectRef(dept_id=dept))[0] == {"allow"}:
                return True
        t = TalentArchive
        for tid, uid, dept in await self.pg.execute(
            select(t.id, t.user_id, t.dept_id).where(t.deleted_at.is_(None))
        ):
            if resolve(ObjectRef(uid, dept, tid))[0] == {"allow"}:
                return True
        return False

    async def authorized_talent_ids(self, resource, action="read"):
        """Authoritative current set. Callers must recheck before releasing output."""
        resolve = await self.effect_resolver(resource, action)
        t = TalentArchive
        rows = await self.pg.execute(select(t.id, t.user_id, t.dept_id).where(t.deleted_at.is_(None)))
        return [tid for tid, uid, dept in rows if resolve(ObjectRef(uid, dept, tid))[0] == {"allow"}]

    async def authorize(self, resource, action, obj=ObjectRef()):
        effects, roles = await self.effects(resource, action, obj)
        if effects != {"allow"}:
            denied()
        if self.admin and action == "read_sensitive_detail":
            denied()
        return roles

    async def field_methods(self, entity, scenario, obj, *, action="read", authority_resource=None):
        # Source visibility and output authority may come from different roles,
        # but output fields belong exclusively to roles matching that action.
        resource = authority_resource or entity
        await self.authorize(resource, "read", obj)
        if scenario == "export" and action != "export":
            denied()
        allowed = await self.authorize(resource, action, obj)
        rows = (
            await self.mysql.scalars(
                select(MaskRule).where(
                    MaskRule.role_id.in_(allowed),
                    MaskRule.entity == entity,
                    MaskRule.scenario == scenario,
                    MaskRule.deleted_at.is_(None),
                )
            )
        ).all()
        methods = {}
        for row in rows:
            MaskRuleInput.model_validate(row)
            old = methods.get(row.field_name)
            if old is None or MASK_STRENGTH[row.method] > MASK_STRENGTH[old]:
                methods[row.field_name] = row.method
        return methods

    async def mask_values(self, entity, scenario, obj, values, *, action=None):
        """Whitelist projection only; arbitrary nested/source text is never copied.

        Page/model default to read; export always uses export roles. Approval
        and log callers pass the actual protected source action when different
        from read. Source read is also mandatory. Rebuild derived prose from
        this projection; it does not sanitize an arbitrary existing document.
        """
        await self.refresh()
        action = action or ("export" if scenario == "export" else "read")
        methods = await self.field_methods(entity, scenario, obj, action=action)
        if self.admin:
            # Temporary permits apply solely through read_granted_fields/page.
            methods = {field: "hide" for field in MASK_FIELDS.get(entity, ())}
        elif entity == "talent_archive":
            effects, _ = await self.effects(entity, "read_sensitive_detail", obj)
            if effects != {"allow"}:
                methods = {field: "hide" for field in MASK_FIELDS[entity]}
        return project_values(entity, values, methods)

    def audit(self, action, resource, object_id=None, *, decision="allow", detail=None):
        self.mysql.add(
            AuditLog(
                user_id=self.user.id,
                username=self.user.username,
                role_code=self.user.role_code,
                action=action,
                resource_type=resource,
                resource_id=str(object_id) if object_id else None,
                access_decision=decision,
                purpose="access_control",
                detail_json=detail,
                request_id=self.request_id,
            )
        )


def project_values(entity, values, methods):
    """Conservative projection: do not leak masked scalars through narrative.

    A generic projector cannot prove arbitrary text excludes hidden contact or
    birth information. Until the caller supplies a source-specific safe view,
    withhold talent narrative whenever any such scalar lacks full disclosure.
    Approval/model generated prose and snapshots require a source-aware rebuild;
    this generic projection withholds those opaque fields unconditionally.
    """
    fields = MASK_FIELDS.get(entity, ())
    effective = dict(methods)
    if entity == "talent_archive" and any(
        effective.get(field, "hide") != "reveal" for field in fields if field != "resume_file_path"
    ):
        for field in ("work_experiences", "project_experiences", "ai_summary"):
            effective[field] = "hide"
    if entity == "approval":
        for field in fields:
            effective[field] = "hide"
    if entity == "assessment":
        # May contain names/contact details copied from other sources.
        for field in ("answers_json", "ai_evaluation_report"):
            effective[field] = "hide"
    return {
        field: mask_value(field, value, effective.get(field, "hide"))
        for field, value in values.items()
        if field in fields
    }


def mask_value(field, value, method):
    if field == "resume_file_path":
        method = "hide"
    if value is None:
        return None
    if method == "reveal":
        return value
    if method == "hide":
        return [] if isinstance(value, list) else {} if isinstance(value, dict) else None
    if method != "partial":
        denied()
    if not isinstance(value, str):
        return "***"
    if field == "phone" and len(value) == 11 and value.isascii() and value.isdigit():
        return value[:3] + "****" + value[-4:]
    if field == "email" and value.count("@") == 1 and not any(c.isspace() for c in value):
        local, domain = value.split("@")
        if local and domain:
            return local[0] + "***@" + domain
    return "***"


async def current_login_epoch(db: AsyncSession, user_id: int) -> int:
    row = await db.scalar(
        select(AuthEpoch)
        .where(AuthEpoch.user_id == user_id)
        .with_for_update(read=True)
        .execution_options(populate_existing=True)
    )
    epoch = row.epoch if row is not None and row.blocked_by is None else None
    if epoch is None or epoch < 1:
        denied()
    return epoch
