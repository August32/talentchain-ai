/**
 * S3-02 权限治理、动态字段脱敏与限时访问授权任务内契约与受控适配层。
 * 严格对齐本轮契约变更提案（P1～P4）及 backend/app/models/governance.py。
 * - 默认始终走真实接口路径（apiRequest），服务异常/403 绝不静默伪造成功或权限；
 * - 仅在用户显式开启隔离 Mock 沙箱（?access_mock=1 或点击「启用隔离测试 Mock」）时启用合成响应。
 */

import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import type { StandardScope, UserRole } from '@/types';

export type AccessDataMode = 'live' | 'mock';

export type RuleEffect = 'allow' | 'deny';

export interface RuleTargetItem {
  object_type: 'department' | 'project';
  object_id: number;
  object_label?: string;
}

export interface AccessRoleRule {
  id: number;
  resource: string;
  action: string;
  effect: RuleEffect;
  scope_type: StandardScope;
  targets: RuleTargetItem[];
}

export interface AccessRoleItem {
  id: number;
  code: string;
  display_name: string;
  is_preset: boolean;
  status: 'active' | 'disabled';
  row_version: number;
  rules: AccessRoleRule[];
}

export interface RoleCreateInput {
  code: string;
  display_name: string;
  rules: Array<{
    resource: string;
    action: string;
    effect: RuleEffect;
    scope_type: StandardScope;
    targets: RuleTargetItem[];
  }>;
}

export interface RoleUpdateInput {
  display_name?: string;
  status?: 'active' | 'disabled';
  rules: Array<{
    resource: string;
    action: string;
    effect: RuleEffect;
    scope_type: StandardScope;
    targets: RuleTargetItem[];
  }>;
}

export interface UserRoleAssignmentItem {
  user_id: number;
  username: string;
  display_name: string;
  primary_role_code: UserRole;
  dept_name: string;
  auth_epoch: number;
  row_version: number;
  bindings: Array<{
    role_id: number;
    role_code: string;
    role_label: string;
    scope_type: StandardScope;
  }>;
}

export type MaskEntity = 'talent_archive' | 'assessment' | 'approval';

export type MaskScenario =
  | 'page_detail'
  | 'page_list'
  | 'llm_input'
  | 'export'
  | 'approval_snapshot'
  | 'audit_log';

export type MaskMethod = 'hide' | 'mask_middle' | 'mask_tail' | 'hash' | 'plain';

export interface MaskRuleItem {
  id: number;
  role_id: number;
  role_code: string;
  entity: MaskEntity;
  field_name: string;
  scenario: MaskScenario;
  method: MaskMethod;
  row_version: number;
  updated_at?: string;
}

export interface MaskRuleUpdateInput {
  role_id: number;
  entity: MaskEntity;
  field_name: string;
  scenario: MaskScenario;
  method: MaskMethod;
}

export type AccessGrantStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'revoked'
  | 'expired';

export type AccessGrantAction = 'approve' | 'reject' | 'revoke';

export interface AccessGrantScopeSnapshot {
  scope_type: StandardScope;
  resource: string;
  target_ids: number[];
  target_labels: string[];
  actions: string[];
}

export interface AccessGrantItem {
  id: number;
  applicant_id: number;
  applicant_name: string;
  approver_id: number | null;
  approver_name: string | null;
  purpose: string;
  scope_snapshot: AccessGrantScopeSnapshot;
  starts_at: string;
  expires_at: string;
  status: AccessGrantStatus;
  revoked_at: string | null;
  row_version: number;
  is_currently_active: boolean;
  available_actions: AccessGrantAction[];
  review_comment?: string | null;
}

export interface AccessGrantCreateInput {
  purpose: string;
  scope_snapshot: AccessGrantScopeSnapshot;
  starts_at: string;
  expires_at: string;
}

export interface SensitiveDetailPreview {
  talent_id: number;
  full_name: string;
  dept_name: string;
  phone: string;
  email: string;
  id_card_masked: string;
  grant_id: number;
  expires_at: string;
  watermark: string;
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
    hint: '按授权部门清单精确放行，未列入部门默认拒绝',
    requiresTargets: 'department',
  },
  {
    value: 'project',
    label: '指定项目',
    hint: '按重点项目成员归属动态鉴权，移除项目即失权',
    requiresTargets: 'project',
  },
  { value: 'all', label: '全单位', hint: '全单位组织范围（敏感字段仍受脱敏与限时授权约束）' },
];

export const RESOURCE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'talent_archive', label: '人才档案与画像' },
  { value: 'position_matching', label: '岗位与人岗匹配' },
  { value: 'assessment', label: '能力测评与研判' },
  { value: 'training', label: '培养计划与成长' },
  { value: 'analytics', label: '智能分析与导出' },
  { value: 'policy_kb', label: '制度知识库' },
  { value: 'approval', label: '待办审批中心' },
  { value: 'access_governance', label: '角色权限与审计' },
];

export const ACTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'read', label: '查看列表与概要' },
  { value: 'read_sensitive_detail', label: '查看敏感详情' },
  { value: 'edit', label: '编辑与维护' },
  { value: 'export', label: '导出统计与报告' },
  { value: 'approve', label: '审批与复核' },
  { value: 'manage', label: '配置与管理' },
];

export const MASK_ENTITY_OPTIONS: Array<{
  value: MaskEntity;
  label: string;
  fields: Array<{ value: string; label: string; sample: string }>;
}> = [
  {
    value: 'talent_archive',
    label: '人才档案',
    fields: [
      { value: 'phone', label: '联系电话', sample: '138****6021' },
      { value: 'email', label: '电子邮箱', sample: 'l***@qimai-demo.cn' },
      { value: 'id_card', label: '证件号码', sample: '1101**********3812' },
      { value: 'salary_comment', label: '薪酬与定级评语', sample: '已按规则遮盖' },
      { value: 'resume_attachment', label: '简历原件下载', sample: '仅限授权预览' },
    ],
  },
  {
    value: 'assessment',
    label: '测评记录',
    fields: [
      { value: 'evaluator_note', label: '阅卷复核备注', sample: '已按规则遮盖' },
      { value: 'dimension_detail', label: '分项得分明细', sample: '仅展示等级区间' },
    ],
  },
  {
    value: 'approval',
    label: '审批快照',
    fields: [
      { value: 'before_snapshot', label: '变更前敏感快照', sample: '关键字段脱敏' },
      { value: 'after_snapshot', label: '变更后敏感快照', sample: '关键字段脱敏' },
    ],
  },
];

export const MASK_SCENARIO_OPTIONS: Array<{ value: MaskScenario; label: string }> = [
  { value: 'page_detail', label: '页面详情' },
  { value: 'page_list', label: '台账列表' },
  { value: 'llm_input', label: '智能分析输入' },
  { value: 'export', label: '报告导出' },
  { value: 'approval_snapshot', label: '审批快照' },
  { value: 'audit_log', label: '审计日志' },
];

export const MASK_METHOD_OPTIONS: Array<{
  value: MaskMethod;
  label: string;
  preview: (field: string) => string;
}> = [
  { value: 'hide', label: '完全隐藏', preview: () => '无权限查看（已隐藏）' },
  {
    value: 'mask_middle',
    label: '中间掩码',
    preview: (field) =>
      field === 'phone'
        ? '138****6021'
        : field === 'email'
          ? 'l***@qimai-demo.cn'
          : '已局部掩码',
  },
  {
    value: 'mask_tail',
    label: '仅留末位',
    preview: (field) => (field === 'phone' ? '*******6021' : '****3812'),
  },
  { value: 'hash', label: '摘要脱敏', preview: () => '不可逆摘要（仅核验一致）' },
  { value: 'plain', label: '明文可见', preview: () => '完整明文（需专项授权）' },
];

export const SYNTHETIC_DEPARTMENTS: Array<{ id: number; name: string }> = [
  { id: 1, name: '数字研发一部' },
  { id: 2, name: '数据治理与智能部' },
  { id: 3, name: '政企解决方案部' },
  { id: 4, name: '人力资源部' },
  { id: 5, name: '安全合规与审计部' },
];

export const SYNTHETIC_PROJECTS: Array<{ id: number; name: string }> = [
  { id: 201, name: '政务大模型底座专项（2026）' },
  { id: 202, name: '核心人才梯队继任计划' },
  { id: 203, name: '数据资产合规治理项目' },
];

export const SYNTHETIC_SENSITIVE_TARGETS: Array<{
  id: number;
  label: string;
  dept_name: string;
}> = [
  { id: 501, label: '林致远（数字研发一部 · 首席架构师）', dept_name: '数字研发一部' },
  { id: 502, label: '苏婉清（数据治理与智能部 · 资深专家）', dept_name: '数据治理与智能部' },
  { id: 503, label: '周明轩（政企解决方案部 · 项目总监）', dept_name: '政企解决方案部' },
];

export function formatScopeLabel(scope: StandardScope): string {
  return SIX_SCOPE_OPTIONS.find((item) => item.value === scope)?.label ?? scope;
}

export function formatResourceLabel(resource: string): string {
  return RESOURCE_OPTIONS.find((item) => item.value === resource)?.label ?? resource;
}

export function formatActionLabel(action: string): string {
  return ACTION_OPTIONS.find((item) => item.value === action)?.label ?? action;
}

export function formatMaskMethodLabel(method: MaskMethod): string {
  return MASK_METHOD_OPTIONS.find((item) => item.value === method)?.label ?? method;
}

export function formatMaskScenarioLabel(scenario: MaskScenario): string {
  return MASK_SCENARIO_OPTIONS.find((item) => item.value === scenario)?.label ?? scenario;
}

export function formatMaskFieldLabel(entity: MaskEntity, fieldName: string): string {
  const group = MASK_ENTITY_OPTIONS.find((item) => item.value === entity);
  return group?.fields.find((f) => f.value === fieldName)?.label ?? fieldName;
}

export function isUnavailableAccessError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 404 || err.status === 503 || err.code === 50302;
  }
  return false;
}

export function isForbiddenAccessError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 403 || err.code === 40301;
  }
  return false;
}

// ============================================================================
// Explicit Opt-in Isolated Synthetic Mock Store (sessionStorage only)
// ============================================================================

export const ACCESS_MOCK_STORAGE_KEY = 'tc_admin_access_isolated_mock_v1';

interface IsolatedAccessMockState {
  nextId: number;
  roles: AccessRoleItem[];
  userBindings: UserRoleAssignmentItem[];
  maskRules: MaskRuleItem[];
  grants: AccessGrantItem[];
}

function createInitialMockState(): IsolatedAccessMockState {
  return {
    nextId: 900,
    roles: [
      {
        id: 1,
        code: 'employee',
        display_name: '普通员工（预设）',
        is_preset: true,
        status: 'active',
        row_version: 1,
        rules: [
          {
            id: 101,
            resource: 'assessment',
            action: 'read',
            effect: 'allow',
            scope_type: 'self',
            targets: [],
          },
          {
            id: 102,
            resource: 'training',
            action: 'read',
            effect: 'allow',
            scope_type: 'self',
            targets: [],
          },
          {
            id: 103,
            resource: 'talent_archive',
            action: 'read_sensitive_detail',
            effect: 'deny',
            scope_type: 'all',
            targets: [],
          },
        ],
      },
      {
        id: 2,
        code: 'hr',
        display_name: 'HR 专员（预设）',
        is_preset: true,
        status: 'active',
        row_version: 2,
        rules: [
          {
            id: 201,
            resource: 'talent_archive',
            action: 'read',
            effect: 'allow',
            scope_type: 'dept_tree',
            targets: [],
          },
          {
            id: 202,
            resource: 'position_matching',
            action: 'edit',
            effect: 'allow',
            scope_type: 'dept_tree',
            targets: [],
          },
          {
            id: 203,
            resource: 'approval',
            action: 'approve',
            effect: 'allow',
            scope_type: 'all',
            targets: [],
          },
        ],
      },
      {
        id: 3,
        code: 'executive',
        display_name: '管理决策层（预设）',
        is_preset: true,
        status: 'active',
        row_version: 1,
        rules: [
          {
            id: 301,
            resource: 'analytics',
            action: 'read',
            effect: 'allow',
            scope_type: 'all',
            targets: [],
          },
          {
            id: 302,
            resource: 'analytics',
            action: 'export',
            effect: 'allow',
            scope_type: 'dept_tree',
            targets: [],
          },
          {
            id: 303,
            resource: 'approval',
            action: 'approve',
            effect: 'allow',
            scope_type: 'all',
            targets: [],
          },
        ],
      },
      {
        id: 4,
        code: 'admin',
        display_name: '系统管理员（预设）',
        is_preset: true,
        status: 'active',
        row_version: 2,
        rules: [
          {
            id: 401,
            resource: 'access_governance',
            action: 'manage',
            effect: 'allow',
            scope_type: 'all',
            targets: [],
          },
          {
            id: 402,
            resource: 'talent_archive',
            action: 'read_sensitive_detail',
            effect: 'deny',
            scope_type: 'all',
            targets: [],
          },
        ],
      },
      {
        id: 5,
        code: 'dept_auditor',
        display_name: '部门专项核查员（自定义）',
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
              { object_type: 'department', object_id: 1, object_label: '数字研发一部' },
              { object_type: 'department', object_id: 2, object_label: '数据治理与智能部' },
            ],
          },
          {
            id: 502,
            resource: 'analytics',
            action: 'read',
            effect: 'allow',
            scope_type: 'project',
            targets: [
              {
                object_type: 'project',
                object_id: 201,
                object_label: '政务大模型底座专项（2026）',
              },
            ],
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
        dept_name: '安全合规与审计部',
        auth_epoch: 3,
        row_version: 2,
        bindings: [
          {
            role_id: 4,
            role_code: 'admin',
            role_label: '系统管理员（预设）',
            scope_type: 'all',
          },
        ],
      },
      {
        user_id: 2,
        username: 'hr_demo',
        display_name: '林岚',
        primary_role_code: 'hr',
        dept_name: '人力资源部',
        auth_epoch: 2,
        row_version: 1,
        bindings: [
          {
            role_id: 2,
            role_code: 'hr',
            role_label: 'HR 专员（预设）',
            scope_type: 'dept_tree',
          },
        ],
      },
      {
        user_id: 3,
        username: 'exec_demo',
        display_name: '顾明远',
        primary_role_code: 'executive',
        dept_name: '政企解决方案部',
        auth_epoch: 1,
        row_version: 1,
        bindings: [
          {
            role_id: 3,
            role_code: 'executive',
            role_label: '管理决策层（预设）',
            scope_type: 'all',
          },
        ],
      },
      {
        user_id: 4,
        username: 'emp_zhangwei',
        display_name: '张伟',
        primary_role_code: 'employee',
        dept_name: '数字研发一部',
        auth_epoch: 4,
        row_version: 2,
        bindings: [
          {
            role_id: 1,
            role_code: 'employee',
            role_label: '普通员工（预设）',
            scope_type: 'self',
          },
          {
            role_id: 5,
            role_code: 'dept_auditor',
            role_label: '部门专项核查员（自定义）',
            scope_type: 'selected_depts',
          },
        ],
      },
    ],
    maskRules: [
      {
        id: 701,
        role_id: 4,
        role_code: 'admin',
        entity: 'talent_archive',
        field_name: 'phone',
        scenario: 'page_detail',
        method: 'hide',
        row_version: 1,
      },
      {
        id: 702,
        role_id: 4,
        role_code: 'admin',
        entity: 'talent_archive',
        field_name: 'email',
        scenario: 'page_detail',
        method: 'hide',
        row_version: 1,
      },
      {
        id: 703,
        role_id: 4,
        role_code: 'admin',
        entity: 'talent_archive',
        field_name: 'id_card',
        scenario: 'export',
        method: 'hide',
        row_version: 1,
      },
      {
        id: 704,
        role_id: 2,
        role_code: 'hr',
        entity: 'talent_archive',
        field_name: 'phone',
        scenario: 'page_detail',
        method: 'mask_middle',
        row_version: 1,
      },
      {
        id: 705,
        role_id: 2,
        role_code: 'hr',
        entity: 'talent_archive',
        field_name: 'phone',
        scenario: 'llm_input',
        method: 'hide',
        row_version: 1,
      },
      {
        id: 706,
        role_id: 3,
        role_code: 'executive',
        entity: 'talent_archive',
        field_name: 'phone',
        scenario: 'export',
        method: 'mask_tail',
        row_version: 1,
      },
      {
        id: 707,
        role_id: 5,
        role_code: 'dept_auditor',
        entity: 'talent_archive',
        field_name: 'phone',
        scenario: 'page_detail',
        method: 'mask_middle',
        row_version: 1,
      },
      {
        id: 708,
        role_id: 5,
        role_code: 'dept_auditor',
        entity: 'talent_archive',
        field_name: 'salary_comment',
        scenario: 'approval_snapshot',
        method: 'hide',
        row_version: 1,
      },
    ],
    grants: [
      {
        id: 801,
        applicant_id: 1,
        applicant_name: '陈安（系统管理员）',
        approver_id: null,
        approver_name: null,
        purpose: '核查林致远档案同步异常时的脱敏联系方式一致性（限时只读）',
        scope_snapshot: {
          scope_type: 'project',
          resource: 'talent_archive',
          target_ids: [501],
          target_labels: ['林致远（数字研发一部 · 首席架构师）'],
          actions: ['read_sensitive_detail'],
        },
        starts_at: '2026-12-14T12:00:00Z',
        expires_at: '2026-12-14T18:00:00Z',
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
      },
      {
        id: 802,
        applicant_id: 1,
        applicant_name: '陈安（系统管理员）',
        approver_id: 2,
        approver_name: '林岚（HR 负责人）',
        purpose: '历史季度安全演练档案字段抽查（已到期自动回收）',
        scope_snapshot: {
          scope_type: 'selected_depts',
          resource: 'talent_archive',
          target_ids: [502],
          target_labels: ['苏婉清（数据治理与智能部 · 资深专家）'],
          actions: ['read_sensitive_detail'],
        },
        starts_at: '2026-12-10T08:00:00Z',
        expires_at: '2026-12-10T12:00:00Z',
        status: 'expired',
        revoked_at: null,
        row_version: 2,
        is_currently_active: false,
        available_actions: [],
        review_comment: '仅限单日演练只读核查',
      },
    ],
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

function unwrapItems<T>(payload: T[] | { items?: T[] }): T[] {
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload?.items) ? payload.items : [];
}

export const accessGovernanceApi = {
  async listRoles(
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<{ roles: AccessRoleItem[]; userBindings: UserRoleAssignmentItem[] }> {
    if (options.mode === 'mock') {
      const state = readMockState();
      return {
        roles: state.roles,
        userBindings: state.userBindings,
      };
    }
    const raw = await apiRequest<
      | AccessRoleItem[]
      | { items?: AccessRoleItem[]; user_bindings?: UserRoleAssignmentItem[] }
    >('/admin/roles', { signal: options.signal });
    const roles = unwrapItems(raw);
    const userBindings =
      !Array.isArray(raw) && Array.isArray(raw?.user_bindings)
        ? raw.user_bindings
        : [];
    return { roles, userBindings };
  },

  async createRole(
    body: RoleCreateInput,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessRoleItem> {
    if (mode === 'mock') {
      const state = readMockState();
      if (state.roles.some((r) => r.code === body.code.trim())) {
        throw new ApiBusinessError(40001, '角色编码已存在，请更换唯一编码', 400);
      }
      const nextId = state.nextId + 1;
      const created: AccessRoleItem = {
        id: nextId,
        code: body.code.trim(),
        display_name: body.display_name.trim(),
        is_preset: false,
        status: 'active',
        row_version: 1,
        rules: body.rules.map((r, idx) => ({
          ...r,
          id: nextId * 100 + idx + 1,
        })),
      };
      state.nextId = nextId;
      state.roles = [...state.roles, created];
      writeMockState(state);
      return created;
    }
    return apiRequest<AccessRoleItem>('/admin/roles', {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },

  async updateRole(
    roleId: number,
    version: number,
    body: RoleUpdateInput,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessRoleItem> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.roles.findIndex((r) => r.id === roleId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到目标角色', 404);
      const current = state.roles[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '角色规则版本已变化，请刷新后再提交', 409);
      }
      const updated: AccessRoleItem = {
        ...current,
        display_name: body.display_name ?? current.display_name,
        status: body.status ?? current.status,
        row_version: current.row_version + 1,
        rules: body.rules.map((r, i) => ({
          ...r,
          id: roleId * 100 + i + 1,
        })),
      };
      state.roles[idx] = updated;
      writeMockState(state);
      return updated;
    }
    return apiRequest<AccessRoleItem>(`/admin/roles/${roleId}`, {
      method: 'PUT',
      body,
      version,
      idempotencyKey,
    });
  },

  async updateUserRoles(
    userId: number,
    version: number,
    bindings: Array<{ role_id: number; scope_type: StandardScope }>,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<UserRoleAssignmentItem> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.userBindings.findIndex((u) => u.user_id === userId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到目标账号', 404);
      const current = state.userBindings[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '账号角色配置版本冲突，请刷新核对', 409);
      }
      const nextBindings = bindings.map((b) => {
        const foundRole = state.roles.find((r) => r.id === b.role_id);
        return {
          role_id: b.role_id,
          role_code: foundRole?.code ?? `role_${b.role_id}`,
          role_label: foundRole?.display_name ?? `角色 #${b.role_id}`,
          scope_type: b.scope_type,
        };
      });
      const updated: UserRoleAssignmentItem = {
        ...current,
        auth_epoch: current.auth_epoch + 1,
        row_version: current.row_version + 1,
        bindings: nextBindings,
      };
      state.userBindings[idx] = updated;
      writeMockState(state);
      return updated;
    }
    return apiRequest<UserRoleAssignmentItem>(`/admin/users/${userId}/roles`, {
      method: 'PUT',
      body: { bindings },
      version,
      idempotencyKey,
    });
  },

  async listMaskRules(
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<MaskRuleItem[]> {
    if (options.mode === 'mock') {
      return readMockState().maskRules;
    }
    const raw = await apiRequest<MaskRuleItem[] | { items?: MaskRuleItem[] }>(
      '/admin/mask-rules',
      { signal: options.signal },
    );
    return unwrapItems(raw);
  },

  async upsertMaskRule(
    body: MaskRuleUpdateInput,
    version: number | undefined,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<MaskRuleItem> {
    if (mode === 'mock') {
      const state = readMockState();
      const role = state.roles.find((r) => r.id === body.role_id);
      const idx = state.maskRules.findIndex(
        (m) =>
          m.role_id === body.role_id &&
          m.entity === body.entity &&
          m.field_name === body.field_name &&
          m.scenario === body.scenario,
      );
      if (idx >= 0) {
        const current = state.maskRules[idx];
        if (version !== undefined && current.row_version !== version) {
          throw new ApiBusinessError(40902, '脱敏规则版本冲突，请刷新后重试', 409);
        }
        const updated: MaskRuleItem = {
          ...current,
          method: body.method,
          row_version: current.row_version + 1,
          updated_at: new Date().toISOString(),
        };
        state.maskRules[idx] = updated;
        writeMockState(state);
        return updated;
      }
      const nextId = state.nextId + 1;
      const created: MaskRuleItem = {
        id: nextId,
        role_id: body.role_id,
        role_code: role?.code ?? `role_${body.role_id}`,
        entity: body.entity,
        field_name: body.field_name,
        scenario: body.scenario,
        method: body.method,
        row_version: 1,
        updated_at: new Date().toISOString(),
      };
      state.nextId = nextId;
      state.maskRules = [...state.maskRules, created];
      writeMockState(state);
      return created;
    }
    return apiRequest<MaskRuleItem>('/admin/mask-rules', {
      method: 'PUT',
      body,
      version,
      idempotencyKey,
    });
  },

  async listGrants(
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<AccessGrantItem[]> {
    if (options.mode === 'mock') {
      return readMockState().grants;
    }
    const raw = await apiRequest<
      AccessGrantItem[] | { items?: AccessGrantItem[] }
    >('/access-grants', { signal: options.signal });
    return unwrapItems(raw);
  },

  async createGrant(
    body: AccessGrantCreateInput,
    applicant: { id: number; name: string },
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessGrantItem> {
    if (Date.parse(body.starts_at) >= Date.parse(body.expires_at)) {
      throw new ApiBusinessError(40001, '失效时间必须晚于生效开始时间', 400);
    }
    if (mode === 'mock') {
      const state = readMockState();
      const nextId = state.nextId + 1;
      const created: AccessGrantItem = {
        id: nextId,
        applicant_id: applicant.id,
        applicant_name: applicant.name,
        approver_id: null,
        approver_name: null,
        purpose: body.purpose.trim(),
        scope_snapshot: body.scope_snapshot,
        starts_at: body.starts_at,
        expires_at: body.expires_at,
        status: 'pending',
        revoked_at: null,
        row_version: 1,
        is_currently_active: false,
        available_actions: ['approve', 'reject'],
      };
      state.nextId = nextId;
      state.grants = [created, ...state.grants];
      writeMockState(state);
      return created;
    }
    return apiRequest<AccessGrantItem>('/access-grants', {
      method: 'POST',
      body,
      idempotencyKey,
    });
  },

  async actOnGrant(
    grantId: number,
    version: number,
    action: AccessGrantAction,
    actor: { id: number; name: string },
    comment: string | undefined,
    idempotencyKey: string,
    mode: AccessDataMode = 'live',
  ): Promise<AccessGrantItem> {
    if (mode === 'mock') {
      const state = readMockState();
      const idx = state.grants.findIndex((g) => g.id === grantId);
      if (idx < 0) throw new ApiBusinessError(40401, '未找到对应限时授权记录', 404);
      const current = state.grants[idx];
      if (current.row_version !== version) {
        throw new ApiBusinessError(40902, '授权记录已被他人处理，请刷新最新状态', 409);
      }
      if ((action === 'approve' || action === 'reject') && current.applicant_id === actor.id) {
        throw new ApiBusinessError(
          40301,
          '禁止自审：申请人不可审批本人发起的限时访问申请',
          403,
        );
      }
      if (action === 'reject' && !comment?.trim()) {
        throw new ApiBusinessError(40001, '驳回申请时必须填写审批说明', 400);
      }
      const nowIso = new Date().toISOString();
      const nextStatus: AccessGrantStatus =
        action === 'approve'
          ? 'approved'
          : action === 'reject'
            ? 'rejected'
            : 'revoked';
      const updated: AccessGrantItem = {
        ...current,
        status: nextStatus,
        approver_id:
          action === 'approve' || action === 'reject'
            ? actor.id
            : current.approver_id,
        approver_name:
          action === 'approve' || action === 'reject'
            ? actor.name
            : current.approver_name,
        revoked_at: action === 'revoke' ? nowIso : current.revoked_at,
        row_version: current.row_version + 1,
        is_currently_active: action === 'approve',
        available_actions: action === 'approve' ? ['revoke'] : [],
        review_comment: comment?.trim() || current.review_comment || null,
      };
      state.grants[idx] = updated;
      writeMockState(state);
      return updated;
    }
    return apiRequest<AccessGrantItem>(`/access-grants/${grantId}/actions`, {
      method: 'POST',
      body: { action, comment: comment?.trim() || undefined },
      version,
      idempotencyKey,
    });
  },

  async fetchScopedSensitiveDetail(
    grantId: number,
    talentId: number,
    options: { signal?: AbortSignal; mode?: AccessDataMode } = {},
  ): Promise<SensitiveDetailPreview> {
    if (options.mode === 'mock') {
      const state = readMockState();
      const grant = state.grants.find((g) => g.id === grantId);
      if (!grant || grant.status !== 'approved' || !grant.is_currently_active) {
        throw new ApiBusinessError(
          40301,
          '限时授权未生效、已到期或已撤销，禁止读取敏感档案详情',
          403,
        );
      }
      if (!grant.scope_snapshot.target_ids.includes(talentId)) {
        throw new ApiBusinessError(
          40301,
          '越界访问已拦截：目标人员不在本次限时授权范围快照内',
          403,
        );
      }
      const target = SYNTHETIC_SENSITIVE_TARGETS.find((t) => t.id === talentId);
      return {
        talent_id: talentId,
        full_name: target?.label.split('（')[0] ?? `合成档案 #${talentId}`,
        dept_name: target?.dept_name ?? '数字研发一部',
        phone: '138****6021（授权核查视图）',
        email: 'l***@qimai-demo.cn',
        id_card_masked: '1101**********3812',
        grant_id: grant.id,
        expires_at: grant.expires_at,
        watermark: `限时只读授权 #${grant.id} · 严禁下载或外发`,
      };
    }
    return apiRequest<SensitiveDetailPreview>(`/talents/${talentId}`, {
      query: { grant_id: grantId },
      signal: options.signal,
    });
  },
};
