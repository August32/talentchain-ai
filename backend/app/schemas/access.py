"""S3-01 shared access contracts; schemas do not enable or authorize endpoints."""

from datetime import UTC, datetime
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import AwareDatetime, ConfigDict, Field, JsonValue, field_validator, model_validator

from app.models.enums import UserRole
from app.schemas.common import StrictSnakeModel
from app.schemas.standard import MAX_ID, Scope

AccessId = Annotated[int, Field(strict=True, gt=0, le=MAX_ID)]
AccessVersion = Annotated[int, Field(strict=True, ge=1, le=MAX_ID)]
RoleCode = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_]{1,63}$")]
BindingScope = Literal["self", "dept", "dept_tree", "all"]


class AccessResource(StrEnum):
    TALENT = "talent_archive"
    MATCHING = "position_matching"
    ASSESSMENT = "assessment"
    TRAINING = "training"
    ANALYTICS = "analytics"
    POLICY = "policy_kb"
    APPROVAL = "approval"
    GOVERNANCE = "access_governance"
    GRANT = "access_grant"
    OPERATIONS = "operations"
    SKILLS = "skills"


class AccessAction(StrEnum):
    READ = "read"
    SENSITIVE = "read_sensitive_detail"
    EDIT = "edit"
    EXPORT = "export"
    APPROVE = "approve"
    MANAGE = "manage"
    APPLY = "apply"
    REVOKE = "revoke"


class MaskScenario(StrEnum):
    PAGE = "page"
    MODEL = "model"
    EXPORT = "export"
    APPROVAL = "approval"
    LOG = "log"


class MaskMethod(StrEnum):
    REVEAL = "reveal"
    PARTIAL = "partial"
    HIDE = "hide"


class GrantStatus(StrEnum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    REVOKED = "revoked"
    EXPIRED = "expired"


RESOURCE_ACTIONS = {
    "talent_archive": ("read", "read_sensitive_detail", "edit", "export"),
    "position_matching": ("read", "edit", "export"),
    "assessment": ("read", "edit", "approve"),
    "training": ("read", "edit", "approve"),
    "analytics": ("read", "export"),
    "policy_kb": ("read", "edit"),
    "approval": ("read", "approve"),
    "access_governance": ("read", "manage"),
    "access_grant": ("read", "apply", "approve", "revoke"),
    "operations": ("read", "manage"),
    "skills": ("read", "manage"),
}
MASK_FIELDS = {
    "talent_archive": (
        "phone", "email", "birth_year", "work_experiences", "project_experiences",
        "ai_summary", "resume_file_path",
    ),
    "assessment": ("answers_json", "dimension_scores", "ai_evaluation_report"),
    "approval": ("before_snapshot", "after_snapshot", "ai_reason", "review_comment"),
}
PARTIAL_FIELDS = {"talent_archive": ("phone", "email")}
# Raw attachment paths are never granted as an implicit download capability.
GRANT_FIELDS = tuple(field for field in MASK_FIELDS["talent_archive"] if field != "resume_file_path")
MASK_STRENGTH = {"reveal": 0, "partial": 1, "hide": 2}


class AccessModel(StrictSnakeModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, from_attributes=True)


def unique(values):
    if len(values) != len(set(values)):
        raise ValueError("重复项不允许")


class AccessTarget(AccessModel):
    object_type: Literal["department", "project"]
    object_id: AccessId


class AccessRuleInput(AccessModel):
    resource: AccessResource
    action: AccessAction
    effect: Literal["allow", "deny"]
    scope_type: Scope
    targets: list[AccessTarget] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def consistent_rule(self):
        if self.action not in RESOURCE_ACTIONS[self.resource]:
            raise ValueError("资源不支持该动作")
        expected = {Scope.SELECTED_DEPTS: "department", Scope.PROJECT: "project"}.get(self.scope_type)
        if expected:
            if not self.targets or any(target.object_type != expected for target in self.targets):
                raise ValueError("指定范围须包含对应部门或项目目标")
        elif self.targets:
            raise ValueError("此范围不得附加目标")
        unique([(target.object_type, target.object_id) for target in self.targets])
        return self


class AccessRuleOut(AccessRuleInput):
    id: AccessId


class AccessRoleCreate(AccessModel):
    code: RoleCode
    rules: list[AccessRuleInput] = Field(max_length=200)

    @field_validator("code")
    @classmethod
    def no_preset_creation(cls, value):
        if value in set(UserRole):
            raise ValueError("不能创建或覆盖预设角色")
        return value


class AccessRoleUpdate(AccessModel):
    status: Literal["active", "disabled"]
    rules: list[AccessRuleInput] = Field(max_length=200)


class AccessRoleOut(AccessModel):
    id: AccessId
    code: RoleCode
    is_preset: bool
    status: Literal["active", "disabled"]
    row_version: AccessVersion
    rules: list[AccessRuleOut]


class AccessBindingInput(AccessModel):
    role_id: AccessId
    # Targeted scopes live on the rule, not on an untyped role binding.
    scope_type: BindingScope


class AccessBindingsUpdate(AccessModel):
    bindings: list[AccessBindingInput] = Field(max_length=100)

    @model_validator(mode="after")
    def no_duplicate_roles(self):
        unique([binding.role_id for binding in self.bindings])
        return self


class AccessUserBindings(AccessBindingsUpdate):
    user_id: AccessId
    username: str
    display_name: str
    primary_role_code: UserRole
    dept_id: AccessId | None
    row_version: AccessVersion
    auth_epoch: AccessVersion


class MaskRuleInput(AccessModel):
    entity: Literal["talent_archive", "assessment", "approval"]
    field_name: str
    scenario: MaskScenario
    method: MaskMethod

    @model_validator(mode="after")
    def known_field(self):
        if self.field_name not in MASK_FIELDS[self.entity]:
            raise ValueError("不允许配置此字段")
        if self.method == MaskMethod.PARTIAL and self.field_name not in PARTIAL_FIELDS.get(self.entity, ()):
            raise ValueError("该字段不能部分遮盖")
        if self.field_name == "resume_file_path" and self.method != MaskMethod.HIDE:
            raise ValueError("原始存储路径始终隐藏，附件访问另行授权")
        return self


class MaskRulesUpdate(AccessModel):
    rules: list[MaskRuleInput] = Field(max_length=500)

    @model_validator(mode="after")
    def no_duplicate_fields(self):
        unique([(rule.entity, rule.field_name, rule.scenario) for rule in self.rules])
        return self


class MaskRuleOut(MaskRuleInput):
    id: AccessId
    role_id: AccessId
    row_version: AccessVersion


class MaskRulesView(AccessModel):
    role_id: AccessId
    role_version: AccessVersion
    rules: list[MaskRuleOut]


class AccessGrantScope(AccessModel):
    resource: Literal["talent_archive"]
    object_ids: list[AccessId] = Field(min_length=1, max_length=100)
    # First implementation grants explicit page reads only. Export/model/file
    # access never follows from a page grant, nor from read_sensitive_detail.
    actions: list[Literal["read"]] = Field(min_length=1, max_length=1)
    scenarios: list[Literal["page"]] = Field(min_length=1, max_length=1)
    fields: list[str] = Field(min_length=1, max_length=len(GRANT_FIELDS))

    @model_validator(mode="after")
    def narrow_scope(self):
        unique(self.object_ids)
        unique(self.fields)
        if set(self.fields) - set(GRANT_FIELDS):
            raise ValueError("授权字段超出支持范围")
        return self


class AccessGrantCreate(AccessModel):
    purpose: str = Field(min_length=1, max_length=512)
    scope_snapshot: AccessGrantScope
    starts_at: AwareDatetime
    expires_at: AwareDatetime

    @field_validator("starts_at", "expires_at", mode="before")
    @classmethod
    def timestamp_not_numeric(cls, value):
        if not isinstance(value, (str, datetime)):
            raise ValueError("时间必须为带时区的 ISO 8601")
        return value

    @field_validator("starts_at", "expires_at")
    @classmethod
    def utc_time(cls, value):
        return value.astimezone(UTC)

    @model_validator(mode="after")
    def forward_window(self):
        if self.starts_at >= self.expires_at:
            raise ValueError("失效时间须晚于生效时间")
        return self


class AccessGrantDecision(AccessModel):
    action: Literal["approve", "reject", "revoke"]
    review_comment: str | None = Field(default=None, max_length=512)

    @model_validator(mode="after")
    def rejection_reason(self):
        if self.action == "reject" and not self.review_comment:
            raise ValueError("驳回须说明原因")
        return self


class AccessGrantOut(AccessGrantCreate):
    id: AccessId
    applicant_id: AccessId
    approver_id: AccessId | None
    status: GrantStatus
    revoked_at: AwareDatetime | None
    row_version: AccessVersion
    is_currently_active: bool
    available_actions: list[Literal["approve", "reject", "revoke"]]
    server_time: AwareDatetime

    @model_validator(mode="after")
    def coherent_state(self):
        if self.applicant_id == self.approver_id:
            raise ValueError("申请人与批准人不得相同")
        if self.status == GrantStatus.APPROVED and self.approver_id is None:
            raise ValueError("批准状态须有批准人")
        active = (
            self.status == GrantStatus.APPROVED
            and self.revoked_at is None
            and self.starts_at <= self.server_time < self.expires_at
        )
        if self.is_currently_active != active:
            raise ValueError("授权有效标志须与服务端时间及状态一致")
        unique(self.available_actions)
        return self


class SensitiveAccessRequest(AccessModel):
    object_id: AccessId
    purpose: str = Field(min_length=1, max_length=512)


class SensitiveAccessView(AccessModel):
    grant_id: AccessId
    object_id: AccessId
    purpose: str
    expires_at: AwareDatetime
    server_time: AwareDatetime
    values: dict[str, JsonValue]

    @model_validator(mode="after")
    def bounded_view(self):
        if self.server_time >= self.expires_at or set(self.values) - set(GRANT_FIELDS):
            raise ValueError("授权详情已到期或包含未支持字段")
        return self


class AccessChoice(AccessModel):
    object_id: AccessId
    label: str


class AccessChoiceQuery(AccessModel):
    kind: Literal["department", "project", "talent"]
    q: str = Field(default="", max_length=128)
    page: Annotated[int, Field(strict=True, ge=1)] = 1
    page_size: Annotated[int, Field(strict=True, ge=1, le=100)] = 20


class AccessRolePage(AccessModel):
    items: list[AccessRoleOut]
    total: Annotated[int, Field(strict=True, ge=0)]
    page: Annotated[int, Field(strict=True, ge=1)]
    page_size: Annotated[int, Field(strict=True, ge=1, le=100)]


class AccessUserPage(AccessRolePage):
    items: list[AccessUserBindings]


class AccessGrantPage(AccessRolePage):
    items: list[AccessGrantOut]
    server_time: AwareDatetime


class AccessChoicePage(AccessRolePage):
    items: list[AccessChoice]


ACCESS_MODELS = (
    AccessTarget, AccessRuleInput, AccessRuleOut, AccessRoleCreate, AccessRoleUpdate,
    AccessRoleOut, AccessBindingInput, AccessBindingsUpdate, AccessUserBindings,
    MaskRuleInput, MaskRulesUpdate, MaskRuleOut, MaskRulesView, AccessGrantScope,
    AccessGrantCreate, AccessGrantDecision, AccessGrantOut, SensitiveAccessRequest,
    SensitiveAccessView, AccessChoice, AccessChoiceQuery, AccessRolePage, AccessUserPage, AccessGrantPage,
    AccessChoicePage,
)
