/**
 * S3-02 权限治理、动态字段脱敏与限时访问授权客户端适配层。
 * 100% 使用主会话生成的共享类型 `@/types` (`frontend/src/types/access.ts`)，
 * 禁止另造线上协议字段，禁止在 live 模式静默回退 Mock 或使用硬编码合成对象。
 */

import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import {
  ACCESS_CONTRACT,
  type AccessAction,
  type AccessBindingInput,
  type AccessBindingsUpdate,
  type AccessChoice,
  type AccessChoicePage,
  type AccessChoiceQuery,
  type AccessGrantCreate,
  type AccessGrantDecision,
  type AccessGrantOut,
  type AccessGrantPage,
  type AccessResource,
  type AccessRoleCreate,
  type AccessRoleOut,
  type AccessRolePage,
  type AccessRoleUpdate,
  type AccessUserBindings,
  type AccessUserPage,
  type GrantStatus,
  type MaskMethod,
  type MaskRuleInput,
  type MaskRuleOut,
  type MaskRulesUpdate,
  type MaskRulesView,
  type MaskScenario,
  type SensitiveAccessRequest,
  type SensitiveAccessView,
  type StandardScope,
} from '@/types';

export type AccessDataMode = 'live' | 'mock';
export type MaskEntity = MaskRuleInput['entity'];
export type BindingScope = AccessBindingInput['scope_type'];
export type ChoiceKind = AccessChoiceQuery['kind'];
export type GrantAction = AccessGrantDecision['action'];

export const ACCESS_GRANT_REVOKED_STORAGE_KEY = 'tc_access_grant_revoked_event_v1';
export const ACCESS_MOCK_STORAGE_KEY = 'tc_admin_access_isolated_mock_v1';

// ============================================================================
// 共享契约白名单与业务中文文案映射（源自 ACCESS_CONTRACT，无自造协议枚举）
// ============================================================================

export const PRESET_ROLE_LABELS: Record<string, string> = {
  employee: '普通员工',
  hr: 'HR 专员',
  hr_lead: 'HR 负责人',
  executive: '管理决策层',
  admin: '系统管理员',
};

export function formatRoleLabel(role: Pick<AccessRoleOut, 'code' | 'is_preset'> | string): string {
  const code = typeof role === 'string' ? role : role.code;
  const preset = PRESET_ROLE_LABELS[code];
  if (preset) {
    return typeof role === 'string' || !role.is_preset ? preset : `${preset}（预设）`;
  }
  return code;
}

export const SIX_SCOPE_OPTIONS: Array<{
  value: StandardScope;
  label: string;
  hint: string;
  requiresTargets?: 'department' | 'project';
}> = [
  { value: 'self', label: '仅本人', hint: '仅可访问本人关联档案、测训与个人记录' },
  { value: 'dept', label: '本部门', hint: '仅限所属单一部门内的人员与岗位记录' },
  {
    value: 'dept_tree',
    label: '本部门及下级',
    hint: '覆盖所属部门及其全部子级分支部门',
  },
  {
    value: 'selected_depts',
    label: '指定部门',
    hint: '按当前空间已选部门精确放行，未列入部门默认拒绝',
    requiresTargets: 'department',
  },
  {
    value: 'project',
    label: '指定项目',
    hint: '按当前空间重点项目成员归属动态鉴权，移除项目即失权',
    requiresTargets: 'project',
  },
  { value: 'all', label: '全单位', hint: '全单位组织范围（敏感字段仍受脱敏与限时授权约束）' },
];

export const BINDING_SCOPE_OPTIONS: Array<{
  value: BindingScope;
  label: string;
}> = [
  { value: 'self', label: '仅本人' },
  { value: 'dept', label: '本部门' },
  { value: 'dept_tree', label: '本部门及下级' },
  { value: 'all', label: '全单位' },
];

export const RESOURCE_LABELS: Record<AccessResource, string> = {
  talent_archive: '人才档案与画像',
  position_matching: '岗位与人岗匹配',
  assessment: '能力测评与研判',
  training: '培养计划与成长',
  analytics: '智能分析与导出',
  policy_kb: '制度知识库',
  approval: '待办审批中心',
  access_governance: '角色权限与脱敏治理',
  access_grant: '限时访问授权',
  operations: '任务与备份运维',
  skills: '智能技能中心',
};

export const ACTION_LABELS: Record<AccessAction, string> = {
  read: '查看列表与概要',
  read_sensitive_detail: '查看敏感详情',
  edit: '编辑与维护',
  export: '导出统计与报告',
  approve: '审批与复核',
  manage: '配置与管理',
  apply: '发起限时申请',
  revoke: '撤销限时授权',
};

export const RESOURCE_OPTIONS: Array<{ value: AccessResource; label: string }> = (
  Object.keys(ACCESS_CONTRACT.resource_actions) as AccessResource[]
).map((value) => ({ value, label: RESOURCE_LABELS[value] }));

export function getAllowedActionsForResource(
  resource: AccessResource,
): Array<{ value: AccessAction; label: string }> {
  const allowed = ACCESS_CONTRACT.resource_actions[resource] as readonly AccessAction[];
  return allowed.map((value) => ({ value, label: ACTION_LABELS[value] }));
}

export const MASK_ENTITY_LABELS: Record<MaskEntity, string> = {
  talent_archive: '人才档案',
  assessment: '能力测评',
  approval: '审批记录',
};

export const MASK_FIELD_LABELS: Record<string, string> = {
  phone: '联系电话',
  email: '电子邮箱',
  birth_year: '出生年份',
  work_experiences: '工作履历明细',
  project_experiences: '项目经历明细',
  ai_summary: '智能画像摘要',
  resume_file_path: '原始简历文件位置',
  answers_json: '作答记录明细',
  dimension_scores: '能力维度得分',
  ai_evaluation_report: '智能研判评语',
  before_snapshot: '变更前业务快照',
  after_snapshot: '变更后业务快照',
  ai_reason: '智能建议依据',
  review_comment: '审批复核意见',
};

export const PARTIAL_ALLOWED_FIELDS = new Set<string>(['phone', 'email']);
export const ALWAYS_HIDE_FIELDS = new Set<string>(['resume_file_path']);

export const MASK_SCENARIO_OPTIONS: Array<{ value: MaskScenario; label: string }> = [
  { value: 'page', label: '页面展示' },
  { value: 'model', label: '智能分析输入' },
  { value: 'export', label: '报表导出' },
  { value: 'approval', label: '审批快照' },
  { value: 'log', label: '审计日志' },
];

export const MASK_METHOD_OPTIONS: Array<{ value: MaskMethod; label: string }> = [
  { value: 'hide', label: '完全隐藏' },
  { value: 'partial', label: '局部遮盖' },
  { value: 'reveal', label: '明文可见' },
];

export function getAllowedMaskMethodsForField(fieldName: string): MaskMethod[] {
  if (ALWAYS_HIDE_FIELDS.has(fieldName)) {
    return ['hide'];
  }
  if (PARTIAL_ALLOWED_FIELDS.has(fieldName)) {
    return ['hide', 'partial', 'reveal'];
  }
  return ['hide', 'reveal'];
}

export const GRANT_FIELD_OPTIONS: Array<{ value: string; label: string }> =
  ACCESS_CONTRACT.grant_fields.map((value) => ({
    value,
    label: MASK_FIELD_LABELS[value] ?? value,
  }));

export function formatScopeLabel(scope: StandardScope | BindingScope): string {
  return SIX_SCOPE_OPTIONS.find((item) => item.value === scope)?.label ?? scope;
}

export function formatResourceLabel(resource: AccessResource): string {
  return RESOURCE_LABELS[resource] ?? resource;
}

export function formatActionLabel(action: AccessAction): string {
  return ACTION_LABELS[action] ?? action;
}

export function formatMaskFieldLabel(fieldName: string): string {
  return MASK_FIELD_LABELS[fieldName] ?? fieldName;
}

export function formatMaskScenarioLabel(scenario: MaskScenario): string {
  return MASK_SCENARIO_OPTIONS.find((item) => item.value === scenario)?.label ?? scenario;
}

export function formatMaskMethodLabel(method: MaskMethod): string {
  return MASK_METHOD_OPTIONS.find((item) => item.value === method)?.label ?? method;
}

export function isUnavailableAccessError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 404 || err.status === 503 || err.code === 50302;
  }
  return false;
}

export function isNotImplementedAccessError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 404 || err.code === 40401;
  }
  return false;
}

export function isForbiddenAccessError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 403 || err.code === 40301;
  }
  return false;
}

export function isVersionConflictError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 409 || err.code === 40902;
  }
  return false;
}

// ============================================================================
// 服务端时间与授权有效性判定（A03：起点包含、终点不包含，不单看 status=approved）
// ============================================================================

export function computeServerClockOffsetMs(serverTimeIso: string | null | undefined): number {
  if (!serverTimeIso) return 0;
  const parsed = Date.parse(serverTimeIso);
  if (Number.isNaN(parsed)) return 0;
  return parsed - Date.now();
}

export function isGrantEffectivelyActive(
  grant: Pick<
    AccessGrantOut,
    'status' | 'is_currently_active' | 'revoked_at' | 'starts_at' | 'expires_at'
  >,
  serverNowMs: number,
): boolean {
  if (grant.status !== 'approved' || !grant.is_currently_active || grant.revoked_at !== null) {
    return false;
  }
  const startsMs = Date.parse(grant.starts_at);
  const expiresMs = Date.parse(grant.expires_at);
  if (Number.isNaN(startsMs) || Number.isNaN(expiresMs)) {
    return false;
  }
  return serverNowMs >= startsMs && serverNowMs < expiresMs;
}

export function deriveDisplayGrantStatus(
  grant: AccessGrantOut,
  serverNowMs: number,
): GrantStatus {
  if (grant.status === 'approved') {
    const expiresMs = Date.parse(grant.expires_at);
    if (!Number.isNaN(expiresMs) && serverNowMs >= expiresMs) {
      return 'expired';
    }
  }
  return grant.status;
}

export function broadcastGrantInvalidation(grantId: number, reason: 'revoked' | 'expired'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      ACCESS_GRANT_REVOKED_STORAGE_KEY,
      JSON.stringify({ grantId, reason, at: Date.now() }),
    );
  } catch {
    // ignore storage errors
  }
}

// ============================================================================
// 显式隔离测试 Mock 沙箱（仅在 mode === 'mock' 使用，live 模式严禁访问）
// ============================================================================

interface IsolatedAccessMockState {
  nextId: number;
  roles: AccessRoleOut[];
  userBindings: AccessUserBindings[];
  maskViews: Record<number, MaskRulesView>;
  grants: AccessGrantOut[];
  choices: Record<ChoiceKind, AccessChoice[]>;
}

function createInitialMockState(): IsolatedAccessMockState {
  const now = Date.now();
  const inTwoHours = new Date(now + 2 * 60 * 60_000).toISOString();
  const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60_000).toISOString();
  const fiveDaysAgo = new Date(now - 5 * 24 * 60 * 60_000).toISOString();
  const nowIso = new Date(now).toISOString();

  return {
    nextId: 900,
    roles: [
      {
        id: 1,
        code: 'employee',
        is_preset: true,
        status: 'active',
        row_version: 1,
        rules: [
          { id: 101, resource: 'assessment', action: 'read', effect: 'allow', scope_type: 'self', targets: [] },
          { id: 102, resource: 'training', action: 'read', effect: 'allow', scope_type: 'self', targets: [] },
        ],
      },
      {
        id: 2,
        code: 'hr',
        is_preset: true,
        status: 'active',
        row_version: 2,
        rules: [
          { id: 201, resource: 'talent_archive', action: 'read', effect: 'allow', scope_type: 'dept_tree', targets: [] },
          { id: 202, resource: 'position_matching', action: 'edit', effect: 'allow', scope_type: 'dept_tree', targets: [] },
          { id: 203, resource: 'approval', action: 'approve', effect: 'allow', scope_type: 'all', targets: [] },
        ],
      },
      {
        id: 3,
        code: 'executive',
        is_preset: true,
        status: 'active',
        row_version: 1,
        rules: [
          { id: 301, resource: 'analytics', action: 'read', effect: 'allow', scope_type: 'all', targets: [] },
          { id: 302, resource: 'analytics', action: 'export', effect: 'allow', scope_type: 'dept_tree', targets: [] },
          { id: 303, resource: 'access_grant', action: 'approve', effect: 'allow', scope_type: 'all', targets: [] },
        ],
      },
      {
        id: 4,
        code: 'admin',
        is_preset: true,
        status: 'active',
        row_version: 2,
        rules: [
          { id: 401, resource: 'access_governance', action: 'manage', effect: 'allow', scope_type: 'all', targets: [] },
          { id: 402, resource: 'access_grant', action: 'apply', effect: 'allow', scope_type: 'all', targets: [] },
        ],
      },
      {
        id: 5,
        code: 'dept_auditor',
        is_preset: false,
        status: 'active',
        row_version: 1,
        rules: [
          {
            id: 501,
            resource: 'talent_archive',
            action: 'read',
            effect: 'allow',
            scope_type: 'selected_depts',
            targets: [
              { object_type: 'department', object_id: 1 },
              { object_type: 'department', object_id: 2 },
            ],
          },
          {
            id: 502,
            resource: 'analytics',
            action: 'read',
            effect: 'allow',
            scope_type: 'project',
            targets: [{ object_type: 'project', object_id: 201 }],
          },
          {
            id: 503,
            resource: 'talent_archive',
            action: 'export',
            effect: 'deny',
            scope_type: 'all',
            targets: [],
          },
        ],
      },
    ],
    userBindings: [
      {
        user_id: 1,
        username: 'admin_demo',
        display_name: '陈安',
        primary_role_code: 'admin',
        dept_id: 5,
        auth_epoch: 3,
        row_version: 2,
        bindings: [{ role_id: 4, scope_type: 'all' }],
      },
      {
        user_id: 2,
        username: 'hr_demo',
        display_name: '林岚',
        primary_role_code: 'hr',
        dept_id: 4,
        auth_epoch: 2,
        row_version: 1,
        bindings: [{ role_id: 2, scope_type: 'dept_tree' }],
      },
      {
        user_id: 4,
        username: 'emp_zhangwei',
        display_name: '张伟',
        primary_role_code: 'employee',
        dept_id: 1,
        auth_epoch: 4,
        row_version: 2,
        bindings: [
          { role_id: 1, scope_type: 'self' },
          { role_id: 5, scope_type: 'dept' },
        ],
      },
    ],
    maskViews: {
      4: {
        role_id: 4,
        role_version: 2,
        rules: [
          { id: 701, role_id: 4, entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'hide', row_version: 1 },
          { id: 702, role_id: 4, entity: 'talent_archive', field_name: 'email', scenario: 'page', method: 'hide', row_version: 1 },
          { id: 703, role_id: 4, entity: 'talent_archive', field_name: 'resume_file_path', scenario: 'page', method: 'hide', row_version: 1 },
        ],
      },
      2: {
        role_id: 2,
        role_version: 2,
        rules: [
          { id: 704, role_id: 2, entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'partial', row_version: 1 },
          { id: 705, role_id: 2, entity: 'talent_archive', field_name: 'phone', scenario: 'model', method: 'hide', row_version: 1 },
        ],
      },
      5: {
        role_id: 5,
        role_version: 1,
        rules: [
          { id: 706, role_id: 5, entity: 'talent_archive', field_name: 'phone', scenario: 'page', method: 'partial', row_version: 1 },
          { id: 707, role_id: 5, entity: 'approval', field_name: 'before_snapshot', scenario: 'approval', method: 'hide', row_version: 1 },
        ],
      },
    },
    grants: [
      {
        id: 801,
        applicant_id: 1,
        approver_id: null,
        purpose: '核查隔离测试档案联系电话脱敏一致性（仅只读核对）',
        scope_snapshot: {
          resource: 'talent_archive',
          object_ids: [501],
          actions: ['read'],
          scenarios: ['page'],
          fields: ['phone', 'email'],
        },
        starts_at: nowIso,
        expires_at: inTwoHours,
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
        server_time: nowIso,
      },
      {
        id: 802,
        applicant_id: 1,
        approver_id: 2,
        purpose: '历史演练只读核查（已到期自动回收）',
        scope_snapshot: {
          resource: 'talent_archive',
          object_ids: [502],
          actions: ['read'],
          scenarios: ['page'],
          fields: ['phone'],
        },
        starts_at: sixDaysAgo,
        expires_at: fiveDaysAgo,
        status: 'expired',
        revoked_at: null,
        row_version: 2,
        is_currently_active: false,
        available_actions: [],
        server_time: nowIso,
      },
    ],
    choices: {
      department: [
        { object_id: 1, label: '数字研发一部（隔离Mock）' },
        { object_id: 2, label: '数据治理与智能部（隔离Mock）' },
        { object_id: 3, label: '政企解决方案部（隔离Mock）' },
        { object_id: 4, label: '人力资源部（隔离Mock）' },
        { object_id: 5, label: '安全合规与审计部（隔离Mock）' },
      ],
      project: [
        { object_id: 201, label: '政务大模型底座专项（隔离Mock）' },
        { object_id: 202, label: '核心人才梯队继任计划（隔离Mock）' },
        { object_id: 203, label: '数据资产合规治理项目（隔离Mock）' },
      ],
      talent: [
        { object_id: 501, label: '林致远 · 数字研发一部（隔离Mock）' },
        { object_id: 502, label: '苏婉清 · 数据治理与智能部（隔离Mock）' },
        { object_id: 503, label: '周明轩 · 政企解决方案部（隔离Mock）' },
      ],
    },
  };
}

function readMockState(): IsolatedAccessMockState {
  if (typeof window === 'undefined') return createInitialMockState();
  try {
    const raw = window.sessionStorage.getItem(ACCESS_MOCK_STORAGE_KEY);
    if (!raw) {
      const init = createInitialMockState();
      window.sessionStorage.setItem(ACCESS_MOCK_STORAGE_KEY, JSON.stringify(init));
      return init;
    }
    return JSON.parse(raw) as IsolatedAccessMockState;
  } catch {
    return createInitialMockState();
  }
}

function writeMockState(state: IsolatedAccessMockState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(ACCESS_MOCK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore
  }
}

export function resetIsolatedAccessMockStore(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(ACCESS_MOCK_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function paginateArray<T>(items: T[], page = 1, pageSize = 20) {
  const safePage = Math.max(1, page);
  const safeSize = Math.max(1, pageSize);
  const start = (safePage - 1) * safeSize;
  return {
    items: items.slice(start, start + safeSize),
    total: items.length,
    page: safePage,
    page_size: safeSize,
  };
}

// ============================================================================
// 共享契约 API 适配层（100% 对齐 ACCESS_CONTRACT.endpoints）
// ============================================================================

export const accessGovernanceApi = {
  async listRoles(
    params: { page?: number; page_size?: number } = {},
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessRolePage> {
    const page = params.page ?? 1;
    const pageSize = params.page_size ?? 20;
    if (options.mode === 'mock') {
      return paginateArray(readMockState().roles, page, pageSize);
    }
    return apiRequest<AccessRolePage>('/admin/roles', {
      query: { page, page_size: pageSize },
      signal: options.signal,
    });
  },

  async createRole(
    body: AccessRoleCreate,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessRoleOut> {
    if (mode === 'mock') {
      const state = readMockState();
      const code = body.code.trim();
      if (PRESET_ROLE_LABELS[code]) {
        throw new ApiBusinessError(40001, '不可使用系统保留或预设角色编码', 400);
      }
      if (state.roles.some((r) => r.code === code)) {
        throw new ApiBusinessError(40001, '角色编码已存在，请更换唯一编码', 400);
      }
      const nextId = state.nextId + 1;
      const created: AccessRoleOut = {
        id: nextId,
        code,
        is_preset: false,
        status: 'active',
        row_version: 1,
        rules: body.rules.map((r, idx) => ({
          ...r,
          targets: r.targets ?? [],
          id: nextId * 100 + idx + 1,
        })),
      };
      state.nextId = nextId;
      state.roles = [...state.roles, created];
      state.maskViews[created.id] = {
        role_id: created.id,
        role_version: 1,
        rules: [],
      };
      writeMockState(state);
      return created;
    }
    return apiRequest<AccessRoleOut>('/admin/roles', {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },

  async updateRole(
    roleId: number,
    version: number,
    body: AccessRoleUpdate,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessRoleOut> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.roles.findIndex((r) => r.id === roleId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到目标角色', 404);
      const current = state.roles[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '角色规则版本已变化，请核对最新配置后再保存', 409);
      }
      const updated: AccessRoleOut = {
        ...current,
        status: current.is_preset ? 'active' : body.status,
        row_version: current.row_version + 1,
        rules: body.rules.map((r, i) => ({
          ...r,
          targets: r.targets ?? [],
          id: roleId * 100 + i + 1,
        })),
      };
      state.roles[idx] = updated;
      if (state.maskViews[roleId]) {
        state.maskViews[roleId] = {
          ...state.maskViews[roleId],
          role_version: updated.row_version,
        };
      }
      writeMockState(state);
      return updated;
    }
    return apiRequest<AccessRoleOut>(`/admin/roles/${roleId}`, {
      method: 'PUT',
      body,
      version,
      idempotencyKey,
    });
  },

  async listUserBindings(
    params: { page?: number; page_size?: number } = {},
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessUserPage> {
    const page = params.page ?? 1;
    const pageSize = params.page_size ?? 20;
    if (options.mode === 'mock') {
      return paginateArray(readMockState().userBindings, page, pageSize);
    }
    return apiRequest<AccessUserPage>('/admin/users/role-bindings', {
      query: { page, page_size: pageSize },
      signal: options.signal,
    });
  },

  async updateUserBindings(
    userId: number,
    version: number,
    body: AccessBindingsUpdate,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessUserBindings> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.userBindings.findIndex((u) => u.user_id === userId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到目标账号', 404);
      const current = state.userBindings[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '账号角色配置版本冲突，请刷新核对最新记录', 409);
      }
      const updated: AccessUserBindings = {
        ...current,
        auth_epoch: current.auth_epoch + 1,
        row_version: current.row_version + 1,
        bindings: body.bindings,
      };
      state.userBindings[idx] = updated;
      writeMockState(state);
      return updated;
    }
    return apiRequest<AccessUserBindings>(`/admin/users/${userId}/roles`, {
      method: 'PUT',
      body,
      version,
      idempotencyKey,
    });
  },

  async getMaskRules(
    roleId: number,
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<MaskRulesView> {
    if (options.mode === 'mock') {
      const state = readMockState();
      const role = state.roles.find((r) => r.id === roleId);
      return (
        state.maskViews[roleId] ?? {
          role_id: roleId,
          role_version: role?.row_version ?? 1,
          rules: [],
        }
      );
    }
    return apiRequest<MaskRulesView>('/admin/mask-rules', {
      query: { role_id: roleId },
      signal: options.signal,
    });
  },

  async replaceMaskRules(
    roleId: number,
    roleVersion: number,
    body: MaskRulesUpdate,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<MaskRulesView> {
    if (mode === 'mock') {
      const state = readMockState();
      const roleIdx = state.roles.findIndex((r) => r.id === roleId);
      const existingView = state.maskViews[roleId] ?? {
        role_id: roleId,
        role_version: roleIdx >= 0 ? state.roles[roleIdx].row_version : 1,
        rules: [],
      };
      if (existingView.role_version !== roleVersion) {
        throw new ApiBusinessError(40902, '脱敏规则集版本冲突，请先核对服务端最新配置', 409);
      }
      const nextVersion = existingView.role_version + 1;
      const nextRules: MaskRuleOut[] = body.rules.map((r, idx) => ({
        ...r,
        id: state.nextId + idx + 1,
        role_id: roleId,
        row_version: nextVersion,
      }));
      state.nextId += nextRules.length + 1;
      const nextView: MaskRulesView = {
        role_id: roleId,
        role_version: nextVersion,
        rules: nextRules,
      };
      state.maskViews[roleId] = nextView;
      if (roleIdx >= 0) {
        state.roles[roleIdx] = {
          ...state.roles[roleIdx],
          row_version: nextVersion,
        };
      }
      writeMockState(state);
      return nextView;
    }
    return apiRequest<MaskRulesView>('/admin/mask-rules', {
      method: 'PUT',
      query: { role_id: roleId },
      body,
      version: roleVersion,
      idempotencyKey,
    });
  },

  async listChoices(
    query: AccessChoiceQuery,
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessChoicePage> {
    const page = query.page ?? 1;
    const pageSize = query.page_size ?? 10;
    const keyword = query.q?.trim() ?? '';
    if (options.mode === 'mock') {
      const all = readMockState().choices[query.kind] ?? [];
      const filtered = keyword
        ? all.filter((item) => item.label.toLowerCase().includes(keyword.toLowerCase()))
        : all;
      return paginateArray(filtered, page, pageSize);
    }
    return apiRequest<AccessChoicePage>('/admin/access-choices', {
      query: {
        kind: query.kind,
        q: keyword || undefined,
        page,
        page_size: pageSize,
      },
      signal: options.signal,
    });
  },

  async listGrants(
    params: { page?: number; page_size?: number } = {},
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessGrantPage> {
    const page = params.page ?? 1;
    const pageSize = params.page_size ?? 20;
    if (options.mode === 'mock') {
      const nowIso = new Date().toISOString();
      const nowMs = Date.parse(nowIso);
      const refreshed = readMockState().grants.map((g) => {
        const active = isGrantEffectivelyActive(g, nowMs);
        const status = deriveDisplayGrantStatus(g, nowMs);
        return {
          ...g,
          status,
          is_currently_active: active,
          available_actions:
            status === 'approved' && active
              ? (['revoke'] as GrantAction[])
              : status === 'pending'
                ? (['approve', 'reject'] as GrantAction[])
                : ([] as GrantAction[]),
          server_time: nowIso,
        };
      });
      return {
        ...paginateArray(refreshed, page, pageSize),
        server_time: nowIso,
      };
    }
    return apiRequest<AccessGrantPage>('/access-grants', {
      query: { page, page_size: pageSize },
      signal: options.signal,
    });
  },

  async getGrant(
    grantId: number,
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessGrantOut> {
    if (options.mode === 'mock') {
      const nowIso = new Date().toISOString();
      const nowMs = Date.parse(nowIso);
      const found = readMockState().grants.find((g) => g.id === grantId);
      if (!found) {
        throw new ApiBusinessError(40401, '未找到对应限时授权记录', 404);
      }
      const active = isGrantEffectivelyActive(found, nowMs);
      const status = deriveDisplayGrantStatus(found, nowMs);
      return {
        ...found,
        status,
        is_currently_active: active,
        available_actions:
          status === 'approved' && active
            ? ['revoke']
            : status === 'pending'
              ? ['approve', 'reject']
              : [],
        server_time: nowIso,
      };
    }
    return apiRequest<AccessGrantOut>(`/access-grants/${grantId}`, {
      signal: options.signal,
    });
  },

  async createGrant(
    body: AccessGrantCreate,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
    mockApplicantId?: number,
  ): Promise<AccessGrantOut> {
    if (Date.parse(body.starts_at) >= Date.parse(body.expires_at)) {
      throw new ApiBusinessError(40001, '失效时间必须晚于生效开始时间', 400);
    }
    if (mode === 'mock') {
      const state = readMockState();
      const nowIso = new Date().toISOString();
      const nextId = state.nextId + 1;
      const created: AccessGrantOut = {
        id: nextId,
        applicant_id: mockApplicantId ?? 1,
        approver_id: null,
        purpose: body.purpose.trim(),
        scope_snapshot: body.scope_snapshot,
        starts_at: body.starts_at,
        expires_at: body.expires_at,
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
        server_time: nowIso,
      };
      state.nextId = nextId;
      state.grants = [created, ...state.grants];
      writeMockState(state);
      return created;
    }
    return apiRequest<AccessGrantOut>('/access-grants', {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },

  async actOnGrant(
    grantId: number,
    version: number,
    body: AccessGrantDecision,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
    mockActorId?: number,
  ): Promise<AccessGrantOut> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.grants.findIndex((g) => g.id === grantId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到对应限时授权记录', 404);
      const current = state.grants[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '授权记录已被他人处理，请刷新最新状态', 409);
      }
      const actorId = mockActorId ?? 2;
      if ((body.action === 'approve' || body.action === 'reject') && current.applicant_id === actorId) {
        throw new ApiBusinessError(40301, '禁止自审：申请人不可审批本人发起的限时访问申请', 403);
      }
      if (body.action === 'reject' && !body.review_comment?.trim()) {
        throw new ApiBusinessError(40001, '驳回申请时必须填写审批说明', 400);
      }
      const nowIso = new Date().toISOString();
      const nowMs = Date.parse(nowIso);
      const nextStatus: GrantStatus =
        body.action === 'approve'
          ? 'approved'
          : body.action === 'reject'
            ? 'rejected'
            : 'revoked';
      const active =
        nextStatus === 'approved' &&
        nowMs >= Date.parse(current.starts_at) &&
        nowMs < Date.parse(current.expires_at);
      const updated: AccessGrantOut = {
        ...current,
        status: nextStatus,
        approver_id:
          body.action === 'approve' || body.action === 'reject'
            ? actorId
            : current.approver_id,
        revoked_at: body.action === 'revoke' ? nowIso : current.revoked_at,
        row_version: current.row_version + 1,
        is_currently_active: active,
        available_actions: nextStatus === 'approved' && active ? ['revoke'] : [],
        server_time: nowIso,
      };
      state.grants[idx] = updated;
      writeMockState(state);
      return updated;
    }
    return apiRequest<AccessGrantOut>(`/access-grants/${grantId}/actions`, {
      method: 'POST',
      body,
      version,
      idempotencyKey,
    });
  },

  async readSensitiveGrant(
    grantId: number,
    body: SensitiveAccessRequest,
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<SensitiveAccessView> {
    if (options.mode === 'mock') {
      const nowIso = new Date().toISOString();
      const nowMs = Date.parse(nowIso);
      const state = readMockState();
      const grant = state.grants.find((g) => g.id === grantId);
      if (!grant || !isGrantEffectivelyActive(grant, nowMs)) {
        throw new ApiBusinessError(
          40301,
          '限时授权未生效、已到期或已撤销，禁止读取敏感档案详情',
          403,
        );
      }
      if (!grant.scope_snapshot.object_ids.includes(body.object_id)) {
        throw new ApiBusinessError(
          40301,
          '越界访问已拦截：目标对象不在本次限时授权范围快照内',
          403,
        );
      }
      if (grant.purpose.trim() !== body.purpose.trim()) {
        throw new ApiBusinessError(40301, '访问用途与批准申请不一致，拒绝读取', 403);
      }
      const values: Record<string, unknown> = {};
      for (const field of grant.scope_snapshot.fields) {
        if (field === 'phone') values.phone = '138****6021';
        else if (field === 'email') values.email = 'l***@qimai-demo.cn';
        else if (field === 'birth_year') values.birth_year = 1990;
        else if (field === 'ai_summary') values.ai_summary = '隔离测试合成档案摘要（仅限核查演示）';
        else if (field === 'work_experiences') values.work_experiences = [{ company: '启脉数科（合成）', title: '架构师' }];
        else if (field === 'project_experiences') values.project_experiences = [{ name: '政务大模型底座专项（合成）', role: '负责人' }];
      }
      return {
        grant_id: grant.id,
        object_id: body.object_id,
        purpose: grant.purpose,
        expires_at: grant.expires_at,
        server_time: nowIso,
        values,
      };
    }
    return apiRequest<SensitiveAccessView>(`/access-grants/${grantId}/read`, {
      method: 'POST',
      body,
      signal: options.signal,
    });
  },
};
