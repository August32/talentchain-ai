import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import {
  BUSINESS_ERROR_CODES,
  type ChatMessageOut,
  type ChatSessionOut,
  type CitationItem,
  type KBDocumentOut,
  type VisibilityLevel,
} from '@/types';
import type {
  PolicyQuestion,
  PolicyIndexStatus,
  PolicyResult,
  PolicyRetire,
  PolicySource,
  PolicyVersionCreate,
  PolicyVersionView,
} from '@/types/knowledge';

export interface KnowledgeDocumentItem extends KBDocumentOut {
  row_version?: number;
  file_id?: number | null;
  current_version_id?: number | null;
}

export interface KnowledgeDocumentUploadResult {
  id: number;
  chunk_count: number;
  index_status: string;
  file_id?: number | null;
  row_version?: number;
}

export type KnowledgeErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedKnowledgeError {
  kind: KnowledgeErrorKind;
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
]);

const REASON_LABELS: Record<string, string> = {
  rewrite_applied: '已结合本次会话补全问题中的指代',
  clarification_required: '请补充制度事项与适用对象',
  not_retrieved: '本轮未选入最终依据',
  rerank_below_threshold: '相关性不足，未采信为依据',
  top_k_limit: '已保留最相关的依据',
  parent_below_threshold: '上级条款相关性不足，保留已核验的当前条款',
  unsupported_sentence: '无法由原文支持的结论已移除',
  source_changed: '来源已变化，需要重新查询',
  supplement_requested: '已按缺失条件补查一次',
  supplement_not_needed: '本次无需额外补查',
  concurrent_conflict: '同期条款存在不同要求，需人工核实',
  selected: '已核对原文依据',
  budget_exhausted: '本次补查已达到次数上限',
  below_threshold: '候选条款相关度未达到采信标准，已自动过滤',
  empty_retrieval: '当前授权范围内未命中与问题相关的制度条款',
  expired_version: '相关条款所属制度版本在所选日期已失效或被替代',
  not_yet_effective: '相关条款所属制度版本在所选日期尚未生效',
  date_mismatch: '所选适用日期下无生效的对应制度版本',
  scope_mismatch: '相关条款不适用于当前查询范围',
  conflict_detected: '同期存在多份口径不同的有效条款，需结合原文核对',
  insufficient_context: '问题缺少必要适用条件（如岗位序列、生效时间或对象范围）',
  service_unavailable: '制度检索服务暂不可用，本次未完成有效依据核验',
  index_unavailable: '制度检索服务暂不可用，请稍后重试',
};

function unwrapItems<T>(payload: T[] | { items: T[] }): T[] {
  return Array.isArray(payload) ? payload : payload.items;
}

function unwrapVersion(
  payload: PolicyVersionView | { version: PolicyVersionView },
): PolicyVersionView {
  if ('version' in payload && payload.version && typeof payload.version === 'object') {
    return payload.version;
  }
  return payload as PolicyVersionView;
}

export function createIdempotencyKey(prefix: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'policy';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safePrefix}-${Date.now()}-${rand}`;
}

export function classifyKnowledgeError(err: unknown): ClassifiedKnowledgeError {
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '当前登录状态已失效，请重新登录后继续操作。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该制度内容，受限正文已隐藏。',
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
        message: '该制度文档已被其他操作更新，请先核对最新状态后再提交。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.NOT_FOUND || status === 404) {
      return {
        kind: 'not_found',
        code,
        message: '未找到对应的制度记录或出处信息，可能已被移除。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.INVALID_PARAMS ||
      code === BUSINESS_ERROR_CODES.FILE_LIMIT_EXCEEDED ||
      code === BUSINESS_ERROR_CODES.UNSUPPORTED_FILE_TYPE ||
      status === 400 ||
      status === 422
    ) {
      return {
        kind: 'invalid',
        code,
        message: err.message || '提交信息不完整或不符合规范，请检查后重试。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE ||
      code === BUSINESS_ERROR_CODES.AI_UPSTREAM_ERROR ||
      code === BUSINESS_ERROR_CODES.INTERNAL_ERROR ||
      (status !== undefined && status >= 500)
    ) {
      return {
        kind: 'service_unavailable',
        code,
        message: '制度检索或存储服务暂不可用，请稍后重试。',
      };
    }
    return {
      kind: 'unknown',
      code,
      message: err.message || '操作未能完成，请稍后重试。',
    };
  }

  return {
    kind: 'service_unavailable',
    code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
    message: '制度服务连接异常，请稍后重试。',
  };
}

export function isServiceUnavailableCode(code: number): boolean {
  return (
    code === BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE ||
    code === BUSINESS_ERROR_CODES.AI_UPSTREAM_ERROR ||
    code === BUSINESS_ERROR_CODES.INTERNAL_ERROR ||
    code === BUSINESS_ERROR_CODES.DIFY_BRIDGE_UNAVAILABLE ||
    code >= 50000
  );
}

export function isAuthRevokedCode(code: number): boolean {
  return (
    code === BUSINESS_ERROR_CODES.FORBIDDEN ||
    code === BUSINESS_ERROR_CODES.UNAUTHORIZED
  );
}

export function sanitizeEliminationReason(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) return '';
  if (Object.hasOwn(REASON_LABELS, trimmed)) {
    return REASON_LABELS[trimmed];
  }
  return trimmed;
}

export function formatPolicyLocator(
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

  const chapter = locator.chapter ?? locator.section ?? locator.heading;
  if (typeof chapter === 'string' && chapter.trim()) {
    parts.push(chapter.trim());
  }

  const paragraph = locator.paragraph ?? locator.para ?? locator.line;
  if (
    typeof paragraph === 'number' ||
    (typeof paragraph === 'string' && paragraph.trim())
  ) {
    parts.push(`第 ${String(paragraph).trim()} 段`);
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
  } else if (col !== undefined && col !== null && String(col).trim()) {
    parts.push(`第 ${String(col).trim()} 列`);
  }

  if (parts.length > 0) {
    return parts.join(' · ');
  }

  // Fallback for other safe scalar coordinates, strictly excluding path-like keys
  const fallback: string[] = [];
  for (const [k, v] of Object.entries(locator)) {
    const lower = k.toLowerCase();
    if (
      FORBIDDEN_LOCATOR_KEYS.has(lower) ||
      lower.includes('path') ||
      lower.includes('key') ||
      lower.includes('secret')
    ) {
      continue;
    }
    if (typeof v === 'string' && v.trim() && !/[\\/]/.test(v)) {
      fallback.push(v.trim());
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      fallback.push(String(v));
    }
  }
  return fallback.slice(0, 3).join(' · ');
}

export function toDisplayCitation(source: PolicySource): CitationItem {
  const loc = formatPolicyLocator(source.locator);
  const clauseParts = [`v${source.version_no}`, source.clause, loc].filter(Boolean);
  return {
    kb_doc_id: source.kb_doc_id,
    doc_title: source.doc_title,
    section_title: clauseParts.join(' · '),
    snippet: source.snippet,
    policy_source: source,
  };
}

export function normalizeMessageSources(raw: unknown): PolicyResult {
  if (!raw || typeof raw !== 'object') {
    return {
      outcome: 'service_unavailable',
      answer: '',
      sources: [],
      elimination_reasons: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawSources = Array.isArray(obj.sources)
    ? (obj.sources as PolicySource[])
    : Array.isArray(obj.items)
      ? (obj.items as PolicySource[])
      : [];

  const validOutcomes = new Set<PolicyResult['outcome']>([
    'answered',
    'no_evidence',
    'clarification',
    'conflict',
    'service_unavailable',
  ]);
  const outcome: PolicyResult['outcome'] =
    typeof obj.outcome === 'string' &&
    validOutcomes.has(obj.outcome as PolicyResult['outcome'])
      ? (obj.outcome as PolicyResult['outcome'])
      : rawSources.length > 0
        ? 'answered'
        : 'no_evidence';

  const eliminationReasons = Array.isArray(obj.elimination_reasons)
    ? obj.elimination_reasons
        .filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
        .map(sanitizeEliminationReason)
        .filter(Boolean)
    : [];

  return {
    outcome,
    answer: typeof obj.answer === 'string' ? obj.answer : '',
    sources: rawSources,
    elimination_reasons: eliminationReasons,
    sentence_support: Array.isArray(obj.sentence_support)
      ? obj.sentence_support as NonNullable<PolicyResult['sentence_support']> : [],
    retrieval_trace: Array.isArray(obj.retrieval_trace)
      ? obj.retrieval_trace as NonNullable<PolicyResult['retrieval_trace']> : [],
  };
}

export function buildPolicyQuestion(input: {
  question: string;
  sessionId?: number | null;
  asOfDate?: string | null;
  bounded?: boolean;
}): PolicyQuestion {
  const payload: PolicyQuestion = {
    question: input.question.trim(),
    session_id: input.sessionId ?? null,
    as_of: input.asOfDate ? `${input.asOfDate}T23:59:59+08:00` : null,
    retrieval_mode: input.bounded ? 'bounded' : 'single',
  };
  return payload;
}

export function formatPolicyDate(iso: string | null | undefined): string {
  if (!iso) return '长期有效';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toISOString().slice(0, 10);
}

export const knowledgeApi = {
  listSessions: () =>
    apiRequest<ChatSessionOut[] | { items: ChatSessionOut[] }>('/chat/sessions', {
      query: { session_type: 'policy_rag' },
    }).then(unwrapItems),

  listMessages: (sessionId: number) =>
    apiRequest<ChatMessageOut[] | { items: ChatMessageOut[] }>(
      `/chat/sessions/${sessionId}/messages`,
    ).then(unwrapItems),

  listDocuments: () =>
    apiRequest<KnowledgeDocumentItem[] | { items: KnowledgeDocumentItem[] }>(
      '/kb/documents',
    ).then(unwrapItems),

  rebuildIndex: (versionId: number, expectedVersion: number) =>
    apiRequest<PolicyIndexStatus>(`/policy-versions/${versionId}/index-rebuild`, {
      method: 'POST', body: { expected_version: expectedVersion },
    }),

  uploadDocument: (
    file: File,
    docTitle: string,
    visibilityLevel: VisibilityLevel,
  ) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_title', docTitle);
    fd.append('visibility_level', visibilityLevel);
    return apiRequest<KnowledgeDocumentUploadResult>('/kb/documents/upload', {
      method: 'POST',
      body: fd,
    });
  },

  deleteDocument: (id: number) =>
    apiRequest<null>(`/kb/documents/${id}`, {
      method: 'DELETE',
    }),

  listVersions: (documentId: number) =>
    apiRequest<PolicyVersionView[] | { items: PolicyVersionView[] }>(
      `/kb/documents/${documentId}/versions`,
    ).then(unwrapItems),

  createVersion: (
    documentId: number,
    body: PolicyVersionCreate,
    idempotencyKey: string,
  ) =>
    apiRequest<PolicyVersionView | { version: PolicyVersionView }>(
      `/kb/documents/${documentId}/versions`,
      {
        method: 'POST',
        body,
        version: body.expected_version,
        idempotencyKey,
      },
    ).then(unwrapVersion),

  retireVersion: (
    versionId: number,
    body: PolicyRetire,
    idempotencyKey: string,
  ) =>
    apiRequest<PolicyVersionView | { version: PolicyVersionView }>(
      `/policy-versions/${versionId}/retire`,
      {
        method: 'POST',
        body,
        version: body.expected_version,
        idempotencyKey,
      },
    ).then(unwrapVersion),

  getMessageSources: (messageId: number) =>
    apiRequest<unknown>(`/chat/messages/${messageId}/sources`).then(
      normalizeMessageSources,
    ),
};
