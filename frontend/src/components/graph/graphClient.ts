import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/errors';
import { BUSINESS_ERROR_CODES, type TaskReceipt } from '@/types';
import type {
  GraphCorrection,
  GraphCorrectionReceipt,
  GraphEdge,
  GraphEvidence,
  GraphNode,
  GraphPathsRequest,
  GraphPathsView,
  GraphQuestion,
  GraphSyncRequest,
  GraphSyncView,
} from '@/types/knowledge';

export type GraphErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedGraphError {
  kind: GraphErrorKind;
  code: number;
  message: string;
}

const FORBIDDEN_LOCATOR_KEYS = new Set([
  'file_path',
  'filepath',
  'object_key',
  'storage_path',
  'storage_key',
  'local_path',
  'path',
  'uri',
  'url',
  'secret',
  'token',
]);

const ENTITY_KIND_LABELS: Record<string, string> = {
  talent: '人才',
  position: '岗位',
  skill: '技能',
  department: '组织部门',
  org: '组织部门',
  project: '项目',
  experience: '工作履历',
  certificate: '资格证书',
  assessment: '能力测评',
  training: '培训课程',
  course: '培训课程',
  policy: '企业制度',
  policy_version: '企业制度',
  policy_chunk: '制度条款',
  level: '职级序列',
  level_history: '职级记录',
};

const SOURCE_TYPE_LABELS: Record<string, string> = {
  talent_archive: '人才档案',
  talent: '人才档案',
  project_experience: '项目履历',
  work_experience: '工作履历',
  position: '岗位建模',
  position_version: '岗位版本',
  assessment: '能力测评记录',
  training_plan: '培养计划记录',
  training_course: '课程目录',
  certificate: '资格证书记录',
  level_history: '职级变动记录',
  policy_version: '企业制度版本',
  policy_chunk: '企业制度条款',
  kb_document: '制度文档',
  hr_record: '人事台账',
};

const RELATION_KIND_LABELS: Record<string, string> = {
  has_skill: '具备技能',
  requires_skill: '岗位要求技能',
  worked_on: '参与项目',
  belongs_to: '所属组织',
  holds_position: '担任岗位',
  governed_by: '适用制度',
  assessed_in: '完成测评',
  trained_in: '参与培养',
  holds_certificate: '持有证书',
  inferred_fit: '推断岗位适配',
  inferred_skill: '推断关联技能',
  inferred_succession: '推断继任线索',
  related_policy: '关联制度条款',
};

export const RELATION_FILTER_OPTIONS = [
  { value: 'has_skill', label: '具备技能' },
  { value: 'requires_skill', label: '岗位要求技能' },
  { value: 'worked_on', label: '参与项目' },
  { value: 'holds_position', label: '担任岗位' },
  { value: 'belongs_to', label: '所属组织' },
  { value: 'governed_by', label: '适用制度' },
] as const;

export const ENTITY_KIND_FILTER_OPTIONS = [
  { value: '', label: '全部实体类型' },
  { value: 'talent', label: '人才' },
  { value: 'position', label: '岗位' },
  { value: 'skill', label: '技能' },
  { value: 'project', label: '项目' },
  { value: 'department', label: '组织部门' },
  { value: 'policy', label: '企业制度' },
] as const;

function unwrapItems<T>(payload: T[] | { items: T[] }): T[] {
  return Array.isArray(payload) ? payload : payload.items;
}

export function createGraphIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'graph';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function formatEntityKindLabel(kind: string): string {
  if (Object.hasOwn(ENTITY_KIND_LABELS, kind)) {
    return ENTITY_KIND_LABELS[kind];
  }
  return '业务实体';
}

export function formatSourceTypeLabel(sourceType: string): string {
  if (Object.hasOwn(SOURCE_TYPE_LABELS, sourceType)) {
    return SOURCE_TYPE_LABELS[sourceType];
  }
  return '业务来源记录';
}

export function formatRelationKindLabel(kind: string): string {
  if (Object.hasOwn(RELATION_KIND_LABELS, kind)) {
    return RELATION_KIND_LABELS[kind];
  }
  return kind;
}

export function formatEvidenceLocator(
  locator: Record<string, unknown> | null | undefined,
): string {
  if (!locator || typeof locator !== 'object') {
    return '';
  }
  const parts: string[] = [];

  const page = locator.page ?? locator.page_no ?? locator.page_number;
  if (typeof page === 'number' || (typeof page === 'string' && page.trim())) {
    parts.push(`第 ${String(page).trim()} 页`);
  }

  const section = locator.section ?? locator.chapter ?? locator.clause;
  if (typeof section === 'string' && section.trim()) {
    parts.push(section.trim());
  }

  const field = locator.field_label ?? locator.record_section;
  if (typeof field === 'string' && field.trim()) {
    parts.push(field.trim());
  }

  const table = locator.table ?? locator.sheet ?? locator.table_name;
  if (typeof table === 'string' && table.trim()) {
    parts.push(`表格「${table.trim()}」`);
  }

  const row = locator.row ?? locator.table_row;
  const col = locator.col ?? locator.column ?? locator.table_col;
  if (row !== undefined && row !== null && String(row).trim()) {
    const colText =
      col !== undefined && col !== null && String(col).trim()
        ? `第 ${String(col).trim()} 列`
        : '';
    parts.push(`第 ${String(row).trim()} 行${colText}`);
  }

  if (parts.length > 0) {
    return parts.join(' · ');
  }

  const safeFallback: string[] = [];
  for (const [k, v] of Object.entries(locator)) {
    const lower = k.toLowerCase();
    if (
      FORBIDDEN_LOCATOR_KEYS.has(lower) ||
      lower.includes('path') ||
      lower.includes('key') ||
      lower.includes('secret') ||
      lower.includes('token')
    ) {
      continue;
    }
    if (typeof v === 'string' && v.trim() && !/[\\/]/.test(v)) {
      safeFallback.push(v.trim());
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      safeFallback.push(String(v));
    }
  }
  return safeFallback.slice(0, 3).join(' · ');
}

export function classifyGraphError(err: unknown): ClassifiedGraphError {
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后再查看图谱关系。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前权限已变更或无权访问相关对象，已清理受限图谱与路径内容。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.VERSION_CONFLICT ||
      code === BUSINESS_ERROR_CODES.APPROVAL_ALREADY_PROCESSED ||
      status === 409
    ) {
      return {
        kind: 'conflict',
        code,
        message: '该关系的来源版本已更新，请核对最新关系依据后再提交纠错。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.NOT_FOUND || status === 404) {
      return {
        kind: 'not_found',
        code,
        message: '未找到指定图谱实体或图谱接口尚待联调，请核对后重试。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.INVALID_PARAMS ||
      status === 400 ||
      status === 422
    ) {
      return {
        kind: 'invalid',
        code,
        message: err.message || '查询参数或纠错说明不符合要求，请检查后重试。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE ||
      code === BUSINESS_ERROR_CODES.AI_UPSTREAM_ERROR ||
      code === BUSINESS_ERROR_CODES.INTERNAL_ERROR ||
      status >= 500
    ) {
      return {
        kind: 'service_unavailable',
        code,
        message: '图谱服务当前不可用，多跳关系结论未验证，请稍后重试。',
      };
    }
    return {
      kind: 'unknown',
      code,
      message: err.message || '图谱请求未能完成，请稍后重试。',
    };
  }
  return {
    kind: 'service_unavailable',
    code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
    message: '图谱服务连接异常，多跳关系结论未验证，请稍后重试。',
  };
}

export function isGraphAuthRevoked(code: number): boolean {
  return (
    code === BUSINESS_ERROR_CODES.FORBIDDEN ||
    code === BUSINESS_ERROR_CODES.UNAUTHORIZED
  );
}

export function hasEdgeEvidence(edge: GraphEdge): boolean {
  return Array.isArray(edge.evidence) && edge.evidence.length > 0;
}

export function formatConfidencePercent(
  confidence: number | null | undefined,
): string | null {
  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) {
    return null;
  }
  const clamped = Math.max(0, Math.min(1, confidence));
  return `${Math.round(clamped * 100)}%`;
}

export function formatSyncStatusLabel(
  status: 'pending' | 'queued' | 'syncing' | 'ready' | 'failed' | 'missing',
): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' | 'accent' } {
  switch (status) {
    case 'ready':
      return { label: '已同步就绪', tone: 'success' };
    case 'syncing':
      return { label: '正在同步', tone: 'accent' };
    case 'queued':
      return { label: '排队等待', tone: 'warning' };
    case 'pending':
      return { label: '待同步', tone: 'neutral' };
    case 'failed':
      return { label: '同步异常', tone: 'danger' };
    case 'missing':
      return { label: '索引缺失', tone: 'danger' };
  }
}

export function buildGraphPathsRequest(input: {
  entityKey: string;
  hops: number;
  relationTypes: string[];
  asOfDate?: string | null;
}): GraphPathsRequest {
  const safeHops = Math.min(3, Math.max(1, Math.round(input.hops)));
  return {
    entity_key: input.entityKey,
    hops: safeHops,
    relation_types: input.relationTypes,
    as_of: input.asOfDate ? `${input.asOfDate}T23:59:59+08:00` : null,
  };
}

export function buildGraphQuestion(input: {
  entityKey: string;
  hops: number;
  relationTypes: string[];
  asOfDate?: string | null;
  question: string;
}): GraphQuestion {
  return {
    ...buildGraphPathsRequest(input),
    question: input.question.trim(),
  };
}

export function normalizeGraphPathsView(raw: GraphPathsView): GraphPathsView {
  const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
  const edges = Array.isArray(raw.edges)
    ? raw.edges.filter((edge) => hasEdgeEvidence(edge))
    : [];
  const paths = Array.isArray(raw.paths) ? raw.paths : [];
  return {
    status: raw.status,
    nodes,
    edges,
    paths,
    limitation: raw.limitation ?? null,
  };
}

export function getEvidenceKey(ev: GraphEvidence, idx: number): string {
  return ev.evidence_id || `${ev.source_type}-${ev.source_id}-${ev.source_version}-${idx}`;
}

export const graphApi = {
  searchEntities: (query?: string, kind?: string) =>
    apiRequest<GraphNode[] | { items: GraphNode[] }>('/graph/entities', {
      query: {
        q: query?.trim() || undefined,
        kind: kind || undefined,
      },
    }).then(unwrapItems),

  queryPaths: (body: GraphPathsRequest) =>
    apiRequest<GraphPathsView>('/graph/paths', {
      method: 'POST',
      body,
    }).then(normalizeGraphPathsView),

  submitCorrection: (body: GraphCorrection, idempotencyKey: string) =>
    apiRequest<GraphCorrectionReceipt>('/graph/corrections', {
      method: 'POST',
      body,
      version: body.expected_version,
      idempotencyKey,
    }),

  getSyncStatus: () => apiRequest<GraphSyncView>('/graph/sync'),

  triggerRebuild: (body: GraphSyncRequest, idempotencyKey: string) =>
    apiRequest<TaskReceipt>('/graph/rebuilds', {
      method: 'POST',
      body,
      idempotencyKey,
    }),
};
