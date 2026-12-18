import type { TaskDetails, TaskReceipt } from '@/types';
import { apiRequest } from './apiClient';
import { checkIds } from './contracts';
import { ApiBusinessError } from './errors';

export type QualityCategory =
  | 'completeness'
  | 'duplicate'
  | 'time_conflict'
  | 'expired_certificate'
  | 'orphan_record'
  | 'index_drift';

export type QualityIssueStatus =
  | 'open'
  | 'draft_created'
  | 'reviewed'
  | 'resolved'
  | 'ignored';

export type QualitySeverity = 'high' | 'medium' | 'low';

export type QualityDataMode = 'live' | 'mock';

export interface QualityEvidenceItem {
  source_type: string;
  source_ref: string;
  field?: string;
  detail: string;
  observed_at?: string | null;
  watermark?: string | null;
}

export interface QualityDiffField {
  field_key: string;
  field_label: string;
  before_value: string;
  after_value: string;
  changed: boolean;
}

export interface QualityRepairDraft {
  draft_id: number | null;
  approval_id: number | null;
  summary: string;
  strategy: string;
  created_at: string | null;
  before_snapshot: Record<string, unknown>;
  after_snapshot: Record<string, unknown>;
  diff_fields: QualityDiffField[];
  source_modified: false;
}

export interface QualityIssueItem {
  id: number;
  row_version: number;
  space: string;
  category: QualityCategory;
  rule_code: string;
  rule_name: string;
  severity: QualitySeverity;
  object_type: string;
  object_id: number;
  object_label: string;
  source_version: number;
  issue: string;
  status: QualityIssueStatus;
  evidence: QualityEvidenceItem[];
  repair_draft: QualityRepairDraft | null;
  draft_id: number | null;
  approval_id: number | null;
  updated_at: string;
}

export interface QualitySummary {
  space: string;
  initialized?: boolean;
  total: number;
  open_count: number;
  draft_count: number;
  high_severity_count: number;
  by_category: Record<QualityCategory, number>;
  last_scan_at: string | null;
  active_scan_task: TaskDetails | null;
}

export interface QualityIssuesQuery {
  space: string;
  category?: QualityCategory | '';
  status?: QualityIssueStatus | '';
  severity?: QualitySeverity | '';
  keyword?: string;
  page?: number;
  page_size?: number;
}

export interface QualityIssuesPage {
  items: QualityIssueItem[];
  total: number;
  page: number;
  page_size: number;
  summary: QualitySummary;
}

export interface QualityScanInput {
  space: string;
  categories?: QualityCategory[];
}

export interface QualityScanResponse {
  space: string;
  task: TaskDetails;
  receipt: TaskReceipt;
  unavailable?: string[];
}

export interface CreateDraftInput {
  space: string;
  reason?: string;
}

export interface CreateDraftResponse {
  issue: QualityIssueItem;
  draft_id: number;
  approval_id: number | null;
  source_modified: false;
}

export const QUALITY_CATEGORIES: ReadonlyArray<{
  key: QualityCategory;
  label: string;
  shortLabel: string;
  description: string;
  barTone: string;
}> = [
  {
    key: 'completeness',
    label: '完整性缺失',
    shortLabel: '完整性',
    description: '必填档案字段、学历或组织归属缺失',
    barTone: 'bg-accent',
  },
  {
    key: 'duplicate',
    label: '重复记录',
    shortLabel: '重复',
    description: '高相似度疑似重复档案或重复岗位编码',
    barTone: 'bg-accent-cyan',
  },
  {
    key: 'time_conflict',
    label: '时间冲突',
    shortLabel: '时间冲突',
    description: '任职起止重叠或履历时间线自相矛盾',
    barTone: 'bg-status-warning',
  },
  {
    key: 'expired_certificate',
    label: '证书过期',
    shortLabel: '证书过期',
    description: '关键岗位资质或专业证书已过有效期',
    barTone: 'bg-status-danger',
  },
  {
    key: 'orphan_record',
    label: '孤立记录',
    shortLabel: '孤立记录',
    description: '无所属部门岗位或引用已删除主记录',
    barTone: 'bg-inverse',
  },
  {
    key: 'index_drift',
    label: '索引一致性偏差',
    shortLabel: '索引偏差',
    description: '关系库源版本与向量/图谱索引水位不一致',
    barTone: 'bg-status-success',
  },
];

export const DEFAULT_QUALITY_SPACES = [
  { value: 'sim-anomaly-01', label: '异常专项空间 · sim-anomaly-01' },
  { value: 'sim-demo-01', label: '标准演示空间 · sim-demo-01' },
  { value: 'sim-frozen-eval', label: '冻结评测空间 · sim-frozen-eval（受限）' },
] as const;

const CATEGORY_SET = new Set<string>(QUALITY_CATEGORIES.map((c) => c.key));
const MOCK_STORE_KEY = 'tc_admin_quality_isolated_mock_v1';

const FIELD_LABELS: Record<string, string> = {
  dept_name: '所属部门',
  dept_id: '部门编号',
  position_name: '任职岗位',
  highest_education: '最高学历',
  contact_phone: '联系电话',
  tenure_start: '任职开始日期',
  tenure_end: '任职结束日期',
  certificate_status: '证书状态',
  certificate_valid_until: '证书有效期至',
  merge_target_id: '建议合并主档',
  archive_status: '档案状态',
  index_version: '索引同步版本',
  source_version: '权威源版本',
  sync_status: '同步状态',
  headcount_owner: '编制归属部门',
};

const OBJECT_TYPE_LABELS: Record<string, string> = {
  talent_archive: '人才档案',
  position: '岗位模型',
  certificate: '资质证书',
  career_event: '任职履历',
  policy_version: '制度版本',
  sync_state: '派生索引',
};

export function formatObjectType(objectType: string): string {
  return OBJECT_TYPE_LABELS[objectType] ?? objectType;
}

export function isQualityPayloadScopedToSpace(
  payloadSpace: string | null | undefined,
  activeSpace: string,
): boolean {
  if (!activeSpace) return true;
  if (!payloadSpace) return true;
  return payloadSpace === activeSpace;
}

export function emptyCategoryCounts(): Record<QualityCategory, number> {
  return {
    completeness: 0,
    duplicate: 0,
    time_conflict: 0,
    expired_certificate: 0,
    orphan_record: 0,
    index_drift: 0,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNumber(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function formatDiffValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '（空值）';
  if (typeof val === 'boolean') return val ? '是' : '否';
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export function buildDiffFields(
  beforeSnapshot: Record<string, unknown>,
  afterSnapshot: Record<string, unknown>,
): QualityDiffField[] {
  const keys = Array.from(new Set([...Object.keys(beforeSnapshot), ...Object.keys(afterSnapshot)]));
  return keys.map((key) => {
    const beforeValue = formatDiffValue(beforeSnapshot[key]);
    const afterValue = formatDiffValue(afterSnapshot[key]);
    return {
      field_key: key,
      field_label: FIELD_LABELS[key] ?? key,
      before_value: beforeValue,
      after_value: afterValue,
      changed: beforeValue !== afterValue,
    };
  });
}

function inferCategory(ruleCode: string, explicitCategory?: unknown): QualityCategory {
  if (typeof explicitCategory === 'string' && CATEGORY_SET.has(explicitCategory)) {
    return explicitCategory as QualityCategory;
  }
  const code = ruleCode.toLowerCase();
  if (code.includes('dup') || code.includes('merge')) return 'duplicate';
  if (code.includes('time') || code.includes('overlap') || code.includes('conflict')) {
    return 'time_conflict';
  }
  if (code.includes('cert') || code.includes('expir')) return 'expired_certificate';
  if (code.includes('orphan') || code.includes('dangle')) return 'orphan_record';
  if (code.includes('index') || code.includes('sync') || code.includes('drift')) {
    return 'index_drift';
  }
  return 'completeness';
}

function normalizeTask(raw: unknown): TaskDetails | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const taskId = asNumber(obj.task_id ?? obj.id, 0);
  if (taskId <= 0) return null;
  return {
    task_id: taskId,
    status: asString(obj.status, 'queued') as TaskDetails['status'],
    progress: asNumber(obj.progress, 0),
    row_version: asNumber(obj.row_version, 1),
    stage: asString(obj.stage, 'quality_scan'),
    actions: Array.isArray(obj.actions)
      ? obj.actions.filter((a): a is TaskDetails['actions'][number] => typeof a === 'string')
      : [],
    succeeded: asNumber(obj.succeeded, 0),
    failed: asNumber(obj.failed, 0),
    unexecuted: asNumber(obj.unexecuted, 0),
    result_refs: Array.isArray(obj.result_refs)
      ? obj.result_refs.filter((r): r is string => typeof r === 'string')
      : [],
    error_code: typeof obj.error_code === 'number' ? obj.error_code : null,
  };
}

function normalizeDraft(raw: unknown): QualityRepairDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const before = asRecord(obj.before_snapshot ?? obj.before);
  const after = asRecord(obj.after_snapshot ?? obj.after);
  const explicitDiffs = Array.isArray(obj.diff_fields)
    ? obj.diff_fields
        .map((item) => {
          const d = asRecord(item);
          const beforeVal = formatDiffValue(d.before_value ?? d.before);
          const afterVal = formatDiffValue(d.after_value ?? d.after);
          const fieldKey = asString(d.field_key ?? d.field, 'field');
          return {
            field_key: fieldKey,
            field_label: asString(d.field_label, FIELD_LABELS[fieldKey] ?? fieldKey),
            before_value: beforeVal,
            after_value: afterVal,
            changed: typeof d.changed === 'boolean' ? d.changed : beforeVal !== afterVal,
          };
        })
    : buildDiffFields(before, after);

  return {
    draft_id: obj.draft_id == null ? null : asNumber(obj.draft_id, 0) || null,
    approval_id: obj.approval_id == null ? null : asNumber(obj.approval_id, 0) || null,
    summary: asString(obj.summary, '已生成非破坏性修复草稿，待人工核对审批后方可生效'),
    strategy: asString(obj.strategy, 'draft_only'),
    created_at: typeof obj.created_at === 'string' ? obj.created_at : null,
    before_snapshot: before,
    after_snapshot: after,
    diff_fields: explicitDiffs,
    source_modified: false,
  };
}

export function normalizeQualityIssue(raw: unknown, fallbackSpace: string): QualityIssueItem {
  const obj = asRecord(raw);
  const id = asNumber(obj.id, 0);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ApiBusinessError(50302, '质量异常响应缺少有效记录编号', 503);
  }
  const ruleCode = asString(obj.rule_code, 'RULE_COMPLETENESS');
  const category = inferCategory(ruleCode, obj.category);
  const categoryMeta = QUALITY_CATEGORIES.find((c) => c.key === category);
  const severityRaw = asString(obj.severity, 'medium');
  const severity: QualitySeverity = ['high', 'medium', 'low'].includes(severityRaw)
    ? (severityRaw as QualitySeverity)
    : 'medium';
  const statusRaw = asString(obj.status, 'open');
  const status: QualityIssueStatus = [
    'open',
    'draft_created',
    'reviewed',
    'resolved',
    'ignored',
  ].includes(statusRaw)
    ? (statusRaw as QualityIssueStatus)
    : 'open';

  const rawEvidence = Array.isArray(obj.evidence) ? obj.evidence : [];
  const evidence: QualityEvidenceItem[] = rawEvidence.map((item) => {
    const e = asRecord(item);
    return {
      source_type: asString(e.source_type, 'record'),
      source_ref: asString(e.source_ref, `${asString(obj.object_type, 'object')}#${asNumber(obj.object_id, 0)}`),
      field: typeof e.field === 'string' ? e.field : undefined,
      detail: asString(e.detail, asString(obj.issue, '命中规则异常')),
      observed_at: typeof e.observed_at === 'string' ? e.observed_at : null,
      watermark: typeof e.watermark === 'string' ? e.watermark : null,
    };
  });

  const repairDraft = normalizeDraft(obj.repair_draft);
  const draftId =
    obj.draft_id != null
      ? asNumber(obj.draft_id, 0) || null
      : repairDraft?.draft_id ?? null;
  const approvalId =
    obj.approval_id != null
      ? asNumber(obj.approval_id, 0) || null
      : repairDraft?.approval_id ?? null;

  const objectType = asString(obj.object_type, 'talent_archive');
  const objectId = asNumber(obj.object_id, 0);

  return {
    id,
    row_version: asNumber(obj.row_version, 1),
    space: asString(obj.space, fallbackSpace),
    category,
    rule_code: ruleCode,
    rule_name: asString(obj.rule_name, categoryMeta?.label ?? ruleCode),
    severity,
    object_type: objectType,
    object_id: objectId,
    object_label: asString(obj.object_label, `${formatObjectType(objectType)} #${objectId}`),
    source_version: asNumber(obj.source_version, 1),
    issue: asString(obj.issue, '检测到数据质量异常'),
    status,
    evidence,
    repair_draft: repairDraft,
    draft_id: draftId,
    approval_id: approvalId,
    updated_at: asString(obj.updated_at, new Date().toISOString()),
  };
}

export function normalizeQualityIssuesPage(
  raw: unknown,
  fallbackSpace: string,
): QualityIssuesPage {
  const obj = asRecord(raw);
  const rawItems = Array.isArray(obj.items) ? obj.items : [];
  const items = rawItems.map((item) => normalizeQualityIssue(item, fallbackSpace));
  const summaryRaw = asRecord(obj.summary);
  const byCategory = emptyCategoryCounts();
  const rawByCat = asRecord(summaryRaw.by_category);

  let hasExplicitCat = false;
  for (const cat of QUALITY_CATEGORIES) {
    if (rawByCat[cat.key] !== undefined) {
      byCategory[cat.key] = asNumber(rawByCat[cat.key], 0);
      hasExplicitCat = true;
    }
  }
  if (!hasExplicitCat) {
    for (const item of items) {
      byCategory[item.category] += 1;
    }
  }

  const total = asNumber(obj.total, items.length);
  const summary: QualitySummary = {
    space: asString(summaryRaw.space, fallbackSpace),
    initialized: summaryRaw.initialized === false ? false : undefined,
    total: asNumber(summaryRaw.total, total),
    open_count: asNumber(
      summaryRaw.open_count,
      items.filter((i) => i.status === 'open').length,
    ),
    draft_count: asNumber(
      summaryRaw.draft_count,
      items.filter((i) => i.status === 'draft_created').length,
    ),
    high_severity_count: asNumber(
      summaryRaw.high_severity_count,
      items.filter((i) => i.severity === 'high').length,
    ),
    by_category: byCategory,
    last_scan_at:
      typeof summaryRaw.last_scan_at === 'string'
        ? summaryRaw.last_scan_at
        : items[0]?.updated_at ?? null,
    active_scan_task: normalizeTask(summaryRaw.active_scan_task),
  };

  return {
    items,
    total,
    page: asNumber(obj.page, 1),
    page_size: asNumber(obj.page_size, 20),
    summary,
  };
}

// ============================================================================
// Isolated Test Mock Sandbox (Opt-in only; never silently triggered on errors)
// ============================================================================

interface IsolatedQualityMockState {
  nextDraftId: number;
  nextApprovalId: number;
  nextTaskId: number;
  spaces: Record<
    string,
    {
      last_scan_at: string | null;
      issues: QualityIssueItem[];
      active_task: TaskDetails | null;
    }
  >;
  tasks: Record<number, { space: string; task: TaskDetails }>;
}

function buildAnomalySpaceIssues(): QualityIssueItem[] {
  const space = 'sim-anomaly-01';
  const now = '2026-12-14T10:15:00Z';

  const specs: Array<{
    id: number;
    category: QualityCategory;
    rule_code: string;
    rule_name: string;
    severity: QualitySeverity;
    object_type: string;
    object_id: number;
    object_label: string;
    source_version: number;
    issue: string;
    evidence: QualityEvidenceItem[];
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    draftSummary: string;
    strategy: string;
  }> = [
    {
      id: 401,
      category: 'time_conflict',
      rule_code: 'Q_TIME_OVERLAP_TENURE',
      rule_name: '重叠任职时间冲突',
      severity: 'high',
      object_type: 'career_event',
      object_id: 9012,
      object_label: '林致远 · 任职履历（编号 9012）',
      source_version: 3,
      issue: '同一员工在「数据中台部」与「人工智能研究院」存在 2025-07-01 至 2025-11-30 的全职任职区间重叠。',
      evidence: [
        {
          source_type: 'career_event',
          source_ref: 'career_events#9011',
          field: 'tenure_end',
          detail: '原部门「数据中台部」任职区间：2024-03-01 ～ 2025-11-30（未同步调动截止日）',
          observed_at: '2026-12-14T10:12:00Z',
        },
        {
          source_type: 'career_event',
          source_ref: 'career_events#9012',
          field: 'tenure_start',
          detail: '新部门「人工智能研究院」任职区间：2025-07-01 ～ 至今（已核对调动发文）',
          observed_at: '2026-12-14T10:12:00Z',
        },
      ],
      before: {
        dept_name: '数据中台部',
        tenure_start: '2024-03-01',
        tenure_end: '2025-11-30',
        source_version: 3,
      },
      after: {
        dept_name: '数据中台部',
        tenure_start: '2024-03-01',
        tenure_end: '2025-06-30',
        source_version: 4,
      },
      draftSummary: '建议将原部门任职截止日调整为 2025-06-30，消除与新岗位任职区间重叠（仅生成修复草稿）。',
      strategy: 'adjust_tenure_boundary_draft',
    },
    {
      id: 402,
      category: 'orphan_record',
      rule_code: 'Q_ORPHAN_POSITION',
      rule_name: '孤立岗位无有效部门归属',
      severity: 'high',
      object_type: 'position',
      object_id: 3045,
      object_label: '首席算法架构师 · 岗位（编号 3045）',
      source_version: 2,
      issue: '岗位引用的部门编号 99 已软删除，导致编制核算与人才匹配出现孤立记录。',
      evidence: [
        {
          source_type: 'position',
          source_ref: 'positions#3045',
          field: 'dept_id',
          detail: '当前 dept_id=99 在 departments 表中已标记 deleted_at=2026-08-01',
          observed_at: '2026-12-14T10:12:04Z',
        },
        {
          source_type: 'department',
          source_ref: 'departments#12',
          field: 'headcount_owner',
          detail: '历史合并记录指向承接部门「人工智能研究院（dept_id=12）」',
          observed_at: '2026-12-14T10:12:04Z',
        },
      ],
      before: {
        dept_id: 99,
        dept_name: '（已撤销）创新实验室',
        headcount_owner: '缺失',
      },
      after: {
        dept_id: 12,
        dept_name: '人工智能研究院',
        headcount_owner: '人工智能研究院',
      },
      draftSummary: '建议将该孤立岗位挂载至承接部门「人工智能研究院（#12）」，待授权复核后生效。',
      strategy: 'rebind_orphan_position_draft',
    },
    {
      id: 403,
      category: 'duplicate',
      rule_code: 'Q_DUP_TALENT_ARCHIVE',
      rule_name: '疑似重复人才档案',
      severity: 'high',
      object_type: 'talent_archive',
      object_id: 5108,
      object_label: '周明轩 · 人才档案（编号 5108）',
      source_version: 1,
      issue: '档案 5108 与在库主档 5021 姓名、院校与项目经历向量相似度 0.96，疑似重复导入。',
      evidence: [
        {
          source_type: 'talent_archive',
          source_ref: 'talent_archives#5021',
          field: 'archive_status',
          detail: '在库主档：在职员工（云平台研发部 · 高级后端工程师），含 2 次测评记录',
          observed_at: '2026-12-14T10:12:08Z',
        },
        {
          source_type: 'talent_archive',
          source_ref: 'talent_archives#5108',
          field: 'merge_target_id',
          detail: '新导入储备档：手机号后四位与硕士院校完全一致，未关联在职账号',
          observed_at: '2026-12-14T10:12:08Z',
        },
      ],
      before: {
        archive_status: '两份独立档案（5021、5108）',
        merge_target_id: '未合并',
      },
      after: {
        archive_status: '待 HR 审批合并至主档 5021',
        merge_target_id: '主档 5021（保留历史测训台账）',
      },
      draftSummary: '生成重复档案合并审批草稿，提交 HR 人工确认后再合并档案并刷新向量。',
      strategy: 'hitl_archive_merge_draft',
    },
    {
      id: 404,
      category: 'completeness',
      rule_code: 'Q_MISSING_EDU_CONTACT',
      rule_name: '核心档案字段完整性缺失',
      severity: 'medium',
      object_type: 'talent_archive',
      object_id: 5219,
      object_label: '苏婉清 · 人才档案（编号 5219）',
      source_version: 2,
      issue: '在职骨干档案缺少最高学历与脱敏联系电话字段，影响岗位硬门槛匹配准确率。',
      evidence: [
        {
          source_type: 'talent_archive',
          source_ref: 'talent_archives#5219',
          field: 'highest_education',
          detail: 'highest_education 当前为空；原始入职扫描件附件标明「硕士研究生」',
          observed_at: '2026-12-14T10:12:12Z',
        },
      ],
      before: {
        highest_education: '',
        contact_phone: '',
        dept_name: '数字政企事业部',
      },
      after: {
        highest_education: '硕士',
        contact_phone: '待人事核验补录',
        dept_name: '数字政企事业部',
      },
      draftSummary: '依据原始扫描件证据生成学历补全草稿，不直接写回主档。',
      strategy: 'complete_profile_fields_draft',
    },
    {
      id: 405,
      category: 'expired_certificate',
      rule_code: 'Q_CERT_EXPIRED',
      rule_name: '关键资质证书已过期',
      severity: 'medium',
      object_type: 'certificate',
      object_id: 7740,
      object_label: '信息系统项目管理师 · 证书（编号 7740）',
      source_version: 1,
      issue: '持证人「陆景行」所关联的项目管理资质证书已于 2026-10-31 到期，状态仍为有效。',
      evidence: [
        {
          source_type: 'certificate',
          source_ref: 'certificates#7740',
          field: 'certificate_valid_until',
          detail: '证书到期日 2026-10-31 早于当前基准检查日 2026-12-14',
          observed_at: '2026-12-14T10:12:16Z',
        },
      ],
      before: {
        certificate_status: '有效',
        certificate_valid_until: '2026-10-31',
      },
      after: {
        certificate_status: '已过期（待复审提醒）',
        certificate_valid_until: '2026-10-31',
      },
      draftSummary: '建议将证书状态标记为已过期并生成续期提醒草稿，原记录暂不变更。',
      strategy: 'mark_expired_certificate_draft',
    },
    {
      id: 406,
      category: 'index_drift',
      rule_code: 'Q_INDEX_VERSION_DRIFT',
      rule_name: '关系库与派生索引版本偏差',
      severity: 'low',
      object_type: 'sync_state',
      object_id: 6603,
      object_label: '人才向量与图谱投影 · 同步项（编号 6603）',
      source_version: 5,
      issue: '人才档案 5021 权威源已升级至 v5，但向量与图谱派生索引仍停留在 v3（水位滞后 2 版）。',
      evidence: [
        {
          source_type: 'sync_state',
          source_ref: 'sync_states#6603',
          field: 'index_version',
          detail: '目标投影 milvus/neo4j 当前版本 v3，权威源版本 v5，最近同步失败次数 1',
          observed_at: '2026-12-14T10:12:20Z',
          watermark: 'wm:sim-anomaly-01:v3->v5',
        },
      ],
      before: {
        source_version: 5,
        index_version: 3,
        sync_status: 'stale（滞后）',
      },
      after: {
        source_version: 5,
        index_version: 5,
        sync_status: 'queued_rebuild（待补偿重建草稿）',
      },
      draftSummary: '生成增量补偿同步草稿，待运维确认后执行派生索引追平。',
      strategy: 'index_compensation_draft',
    },
  ];

  return specs.map((spec) => ({
    id: spec.id,
    row_version: 1,
    space,
    category: spec.category,
    rule_code: spec.rule_code,
    rule_name: spec.rule_name,
    severity: spec.severity,
    object_type: spec.object_type,
    object_id: spec.object_id,
    object_label: spec.object_label,
    source_version: spec.source_version,
    issue: spec.issue,
    status: 'open',
    evidence: spec.evidence,
    repair_draft: {
      draft_id: null,
      approval_id: null,
      summary: spec.draftSummary,
      strategy: spec.strategy,
      created_at: null,
      before_snapshot: spec.before,
      after_snapshot: spec.after,
      diff_fields: buildDiffFields(spec.before, spec.after),
      source_modified: false,
    },
    draft_id: null,
    approval_id: null,
    updated_at: now,
  }));
}

function createInitialMockState(): IsolatedQualityMockState {
  return {
    nextDraftId: 8801,
    nextApprovalId: 6101,
    nextTaskId: 9201,
    spaces: {
      'sim-anomaly-01': {
        last_scan_at: '2026-12-14T10:15:00Z',
        issues: buildAnomalySpaceIssues(),
        active_task: null,
      },
      'sim-demo-01': {
        last_scan_at: '2026-12-14T09:00:00Z',
        issues: [],
        active_task: null,
      },
    },
    tasks: {},
  };
}

function readMockState(): IsolatedQualityMockState {
  if (typeof window === 'undefined') return createInitialMockState();
  try {
    const raw = window.sessionStorage.getItem(MOCK_STORE_KEY);
    if (!raw) {
      const init = createInitialMockState();
      window.sessionStorage.setItem(MOCK_STORE_KEY, JSON.stringify(init));
      return init;
    }
    return JSON.parse(raw) as IsolatedQualityMockState;
  } catch {
    return createInitialMockState();
  }
}

function writeMockState(state: IsolatedQualityMockState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(MOCK_STORE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

const isolatedQualityMock = {
  listIssues(query: QualityIssuesQuery): QualityIssuesPage {
    if (query.space === 'sim-frozen-eval') {
      throw new ApiBusinessError(
        40301,
        '跨空间访问被拒绝：当前会话无权读取冻结评测空间 sim-frozen-eval 的质量异常',
        403,
      );
    }
    const state = readMockState();
    const spaceBucket = state.spaces[query.space] ?? {
      last_scan_at: null,
      issues: [],
      active_task: null,
    };
    const all = spaceBucket.issues;
    const byCategory = emptyCategoryCounts();
    for (const item of all) {
      byCategory[item.category] += 1;
    }

    const kw = (query.keyword ?? '').trim().toLowerCase();
    const filtered = all.filter((item) => {
      if (query.category && item.category !== query.category) return false;
      if (query.status && item.status !== query.status) return false;
      if (query.severity && item.severity !== query.severity) return false;
      if (
        kw &&
        ![item.object_label, item.rule_name, item.rule_code, item.issue]
          .join(' ')
          .toLowerCase()
          .includes(kw)
      ) {
        return false;
      }
      return true;
    });

    const page = Math.max(1, query.page ?? 1);
    const pageSize = Math.max(1, Math.min(100, query.page_size ?? 20));
    const slice = filtered.slice((page - 1) * pageSize, page * pageSize);

    return structuredClone({
      items: slice,
      total: filtered.length,
      page,
      page_size: pageSize,
      summary: {
        space: query.space,
        total: all.length,
        open_count: all.filter((i) => i.status === 'open').length,
        draft_count: all.filter((i) => i.status === 'draft_created').length,
        high_severity_count: all.filter((i) => i.severity === 'high').length,
        by_category: byCategory,
        last_scan_at: spaceBucket.last_scan_at,
        active_scan_task: spaceBucket.active_task,
      },
    });
  },

  triggerScan(input: QualityScanInput): QualityScanResponse {
    if (input.space === 'sim-frozen-eval') {
      throw new ApiBusinessError(
        40301,
        '跨空间访问被拒绝：禁止在冻结评测空间发起质量扫描',
        403,
      );
    }
    const state = readMockState();
    const taskId = state.nextTaskId++;
    const task: TaskDetails = {
      task_id: taskId,
      status: 'succeeded',
      progress: 100,
      row_version: 1,
      stage: 'quality_scan',
      actions: [],
      succeeded: 6,
      failed: 0,
      unexecuted: 0,
      result_refs: [`quality_scan:${taskId}:space:${input.space}`],
      error_code: null,
    };
    const now = new Date().toISOString();
    const bucket = state.spaces[input.space] ?? {
      last_scan_at: now,
      issues: [],
      active_task: null,
    };
    bucket.last_scan_at = now;
    bucket.active_task = task;
    state.spaces[input.space] = bucket;
    state.tasks[taskId] = { space: input.space, task };
    writeMockState(state);
    return structuredClone({
      space: input.space,
      task,
      receipt: { task_id: task.task_id, status: task.status, progress: task.progress },
    });
  },

  createDraft(issueId: number, version: number, input: CreateDraftInput): CreateDraftResponse {
    const state = readMockState();
    const bucket = state.spaces[input.space];
    if (!bucket) {
      throw new ApiBusinessError(
        40301,
        `跨空间访问被拒绝：空间 ${input.space} 中不存在异常记录 #${issueId}`,
        403,
      );
    }
    const found = bucket.issues.find((item) => item.id === issueId);
    if (!found) {
      throw new ApiBusinessError(
        40301,
        `跨空间访问被拒绝：异常记录 #${issueId} 不属于当前空间 ${input.space}`,
        403,
      );
    }
    if (found.row_version !== version) {
      throw new ApiBusinessError(40902, '异常记录版本已变化，请刷新后核对差异', 409);
    }
    const draftId = found.draft_id ?? state.nextDraftId++;
    const approvalId =
      found.approval_id ??
      (found.category === 'duplicate' || found.category === 'time_conflict'
        ? state.nextApprovalId++
        : null);
    const now = new Date().toISOString();
    found.row_version += 1;
    found.status = 'draft_created';
    found.draft_id = draftId;
    found.approval_id = approvalId;
    found.updated_at = now;
    if (found.repair_draft) {
      found.repair_draft = {
        ...found.repair_draft,
        draft_id: draftId,
        approval_id: approvalId,
        created_at: now,
        source_modified: false,
      };
    }
    writeMockState(state);
    return structuredClone({
      issue: found,
      draft_id: draftId,
      approval_id: approvalId,
      source_modified: false,
    });
  },

  getTask(taskId: number): TaskDetails {
    const state = readMockState();
    const record = state.tasks[taskId];
    if (!record) {
      throw new ApiBusinessError(40401, `未找到扫描任务 #${taskId}`, 404);
    }
    return structuredClone(record.task);
  },
};

export const qualityApi = {
  async listIssues(
    query: QualityIssuesQuery,
    options: { signal?: AbortSignal; mode?: QualityDataMode } = {},
  ): Promise<QualityIssuesPage> {
    checkIds(query);
    if (options.mode === 'mock') {
      return isolatedQualityMock.listIssues(query);
    }
    const raw = await apiRequest<unknown>('/quality/issues', {
      query: {
        space: query.space || undefined,
        category: query.category || undefined,
        status: query.status || undefined,
        severity: query.severity || undefined,
        keyword: query.keyword?.trim() || undefined,
        page: query.page ?? 1,
        page_size: query.page_size ?? 20,
      },
      signal: options.signal,
    });
    return normalizeQualityIssuesPage(raw, query.space || '');
  },

  async triggerScan(
    input: QualityScanInput,
    idempotencyKey: string,
    mode: QualityDataMode = 'live',
  ): Promise<QualityScanResponse> {
    checkIds(input);
    if (mode === 'mock') {
      return isolatedQualityMock.triggerScan(input);
    }
    const raw = await apiRequest<unknown>('/quality/scans', {
      method: 'POST',
      idempotencyKey,
      body: {
        space: input.space, as_of: new Date().toISOString().slice(0,10),
        rules: (input.categories ?? QUALITY_CATEGORIES.map(c => c.key)).map(c => ({
          completeness:'missing', duplicate:'duplicate', time_conflict:'time_conflict',
          expired_certificate:'expired', orphan_record:'orphan', index_drift:'index'
        }[c]))
      },
    });
    const root = asRecord(raw);
    const task = normalizeTask(root.task ?? root) ?? {
      task_id: asNumber(root.task_id, 0),
      status: asString(root.status, 'queued') as TaskDetails['status'],
      progress: asNumber(root.progress, 0),
      row_version: 1,
      stage: 'quality_scan',
      actions: [],
      succeeded: 0,
      failed: 0,
      unexecuted: 6,
      result_refs: [`quality_scan:space:${input.space}`],
      error_code: null,
    };
    return {
      space: asString(root.space, input.space),
      unavailable: Array.isArray(root.unavailable) ? root.unavailable.map(String) : [],
      task,
      receipt: { task_id: task.task_id, status: task.status, progress: task.progress },
    };
  },

  async createDraft(
    issueId: number,
    version: number,
    input: CreateDraftInput,
    idempotencyKey: string,
    mode: QualityDataMode = 'live',
  ): Promise<CreateDraftResponse> {
    checkIds({ id: issueId, ...input });
    if (mode === 'mock') {
      return isolatedQualityMock.createDraft(issueId, version, input);
    }
    const raw = await apiRequest<unknown>(`/quality/issues/${issueId}/drafts`, {
      method: 'POST',
      version,
      idempotencyKey,
      body: {space: input.space},
    });
    const root = asRecord(raw);
    const issueRaw = root.issue ?? root;
    const issue = normalizeQualityIssue(issueRaw, input.space);
    const draftId = asNumber(root.draft_id ?? issue.draft_id, issue.id);
    const approvalId =
      root.approval_id != null
        ? asNumber(root.approval_id, 0) || null
        : issue.approval_id;
    return {
      issue: {
        ...issue,
        status: issue.status === 'open' ? 'draft_created' : issue.status,
        draft_id: draftId,
        approval_id: approvalId,
      },
      draft_id: draftId,
      approval_id: approvalId,
      source_modified: false,
    };
  },

  async getTask(
    taskId: number,
    options: { signal?: AbortSignal; mode?: QualityDataMode } = {},
  ): Promise<TaskDetails> {
    checkIds({ task_id: taskId });
    if (options.mode === 'mock') {
      return isolatedQualityMock.getTask(taskId);
    }
    return apiRequest<TaskDetails>(`/tasks/${taskId}`, {
      signal: options.signal,
    });
  },
};
