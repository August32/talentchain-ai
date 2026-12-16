import type {
  AnalyticsResult,
  AnalyticsScope,
} from '@/types/analyticsM8';
import type {
  RecommendedChartType,
  SSEChartDataPayload,
  TaskDetails,
  TaskStatus,
} from '@/types';

export const METRIC_OPTIONS: ReadonlyArray<{
  value: AnalyticsScope['metric'];
  label: string;
  hint: string;
}> = [
  { value: 'structure', label: '人才结构', hint: '人员分布与基本构成' },
  { value: 'ladder', label: '职级梯队', hint: 'L1–L5 职级层级分布' },
  { value: 'nine_grid', label: '人才九宫格', hint: '绩效与潜力盘点矩阵' },
  { value: 'gap', label: '岗位缺口', hint: '编制缺口与重点紧缺岗位' },
  { value: 'succession', label: '关键继任', hint: '关键岗位后备梯队准备度' },
  { value: 'training_effect', label: '培养成效', hint: '培训完课与复测提升对比' },
];

export const DIMENSION_OPTIONS: ReadonlyArray<{
  value: NonNullable<AnalyticsScope['dimension']>;
  label: string;
}> = [
  { value: 'department', label: '按部门' },
  { value: 'education', label: '按学历' },
  { value: 'level', label: '按职级' },
  { value: 'month', label: '按月份' },
];

export const POPULATION_OPTIONS: ReadonlyArray<{
  value: NonNullable<AnalyticsScope['population']>;
  label: string;
}> = [
  { value: 'active', label: '内部在职' },
  { value: 'reserve', label: '外部储备' },
  { value: 'all', label: '全量人才' },
];

export const METRIC_LABELS: Record<AnalyticsScope['metric'], string> = {
  structure: '人才结构',
  ladder: '职级梯队',
  nine_grid: '人才九宫格',
  gap: '岗位缺口',
  succession: '关键继任',
  training_effect: '培养成效',
};

export const DIMENSION_LABELS: Record<NonNullable<AnalyticsScope['dimension']>, string> = {
  department: '按部门',
  education: '按学历',
  level: '按职级',
  month: '按月份',
};

export const POPULATION_LABELS: Record<NonNullable<AnalyticsScope['population']>, string> = {
  active: '内部在职',
  reserve: '外部储备',
  all: '全量人才',
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '生成中',
  waiting_approval: '待审批',
  paused: '已暂停',
  retrying: '重试中',
  succeeded: '已就绪',
  failed: '生成失败',
  cancelled: '已取消',
};

export const DEFAULT_DASHBOARD_SCOPE: AnalyticsScope = {
  metric: 'structure',
  department_id: null,
  start_date: null,
  end_date: null,
  dimension: 'department',
  population: 'active',
  denominator: null,
};

const VALID_METRICS = new Set<string>(METRIC_OPTIONS.map((o) => o.value));
const VALID_DIMENSIONS = new Set<string>(DIMENSION_OPTIONS.map((o) => o.value));
const VALID_POPULATIONS = new Set<string>(POPULATION_OPTIONS.map((o) => o.value));
const VALID_RESULT_STATUSES = new Set<string>([
  'ready',
  'empty',
  'unavailable',
  'clarification_required',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateAnalyticsScope(scope: AnalyticsScope): string | null {
  if (!VALID_METRICS.has(scope.metric)) {
    return '请选择有效的统计指标';
  }
  if (
    scope.department_id !== undefined &&
    scope.department_id !== null &&
    (!Number.isSafeInteger(scope.department_id) || scope.department_id < 1)
  ) {
    return '部门筛选参数无效';
  }
  if (scope.start_date && !ISO_DATE_RE.test(scope.start_date)) {
    return '起始日期格式应为 YYYY-MM-DD';
  }
  if (scope.end_date && !ISO_DATE_RE.test(scope.end_date)) {
    return '结束日期格式应为 YYYY-MM-DD';
  }
  if (scope.start_date && scope.end_date && scope.start_date > scope.end_date) {
    return '统计起始日期不得晚于结束日期';
  }
  if (scope.dimension && !VALID_DIMENSIONS.has(scope.dimension)) {
    return '分组维度参数无效';
  }
  if (scope.population && !VALID_POPULATIONS.has(scope.population)) {
    return '统计对象范围参数无效';
  }
  return null;
}

export function normalizeAnalyticsScope(scope: AnalyticsScope): AnalyticsScope {
  const out: AnalyticsScope = {
    metric: scope.metric,
    dimension: scope.dimension ?? 'department',
    population: scope.population ?? 'active',
  };
  if (typeof scope.department_id === 'number' && Number.isSafeInteger(scope.department_id) && scope.department_id > 0) {
    out.department_id = scope.department_id;
  }
  if (scope.start_date && scope.start_date.trim()) {
    out.start_date = scope.start_date.trim();
  }
  if (scope.end_date && scope.end_date.trim()) {
    out.end_date = scope.end_date.trim();
  }
  if (scope.denominator && scope.denominator.trim()) {
    out.denominator = scope.denominator.trim();
  }
  return out;
}

export function buildDashboardQueryParams(
  scope: AnalyticsScope,
): Record<string, string | number | undefined> {
  const normalized = normalizeAnalyticsScope(scope);
  return {
    metric: normalized.metric,
    department_id: normalized.department_id ?? undefined,
    start_date: normalized.start_date ?? undefined,
    end_date: normalized.end_date ?? undefined,
    dimension: normalized.dimension ?? undefined,
    population: normalized.population ?? undefined,
    denominator: normalized.denominator ?? undefined,
  };
}

export function serializeScopeToSearchParams(scope: AnalyticsScope): string {
  const sp = new URLSearchParams();
  const normalized = normalizeAnalyticsScope(scope);
  sp.set('metric', normalized.metric);
  if (normalized.department_id) sp.set('department_id', String(normalized.department_id));
  if (normalized.start_date) sp.set('start_date', normalized.start_date);
  if (normalized.end_date) sp.set('end_date', normalized.end_date);
  if (normalized.dimension) sp.set('dimension', normalized.dimension);
  if (normalized.population) sp.set('population', normalized.population);
  if (normalized.denominator) sp.set('denominator', normalized.denominator);
  return sp.toString();
}

export function parseScopeFromSearchParams(search: string): AnalyticsScope | null {
  const sp = new URLSearchParams(search);
  const metric = sp.get('metric');
  if (!metric || !VALID_METRICS.has(metric)) {
    return null;
  }
  const rawDept = sp.get('department_id');
  const parsedDept = rawDept && /^\d+$/.test(rawDept) ? Number(rawDept) : null;
  const dimension = sp.get('dimension');
  const population = sp.get('population');
  const startDate = sp.get('start_date');
  const endDate = sp.get('end_date');
  const denominator = sp.get('denominator');
  const candidate: AnalyticsScope = {
    metric: metric as AnalyticsScope['metric'],
    department_id: parsedDept && Number.isSafeInteger(parsedDept) && parsedDept > 0 ? parsedDept : null,
    start_date: startDate && ISO_DATE_RE.test(startDate) ? startDate : null,
    end_date: endDate && ISO_DATE_RE.test(endDate) ? endDate : null,
    dimension:
      dimension && VALID_DIMENSIONS.has(dimension)
        ? (dimension as NonNullable<AnalyticsScope['dimension']>)
        : 'department',
    population:
      population && VALID_POPULATIONS.has(population)
        ? (population as NonNullable<AnalyticsScope['population']>)
        : 'active',
    denominator: denominator?.trim() || null,
  };
  return validateAnalyticsScope(candidate) ? null : candidate;
}

export function describeAnalyticsScope(
  scope: AnalyticsScope,
  deptName?: string | null,
): string[] {
  const items: string[] = [
    `指标：${METRIC_LABELS[scope.metric] ?? scope.metric}`,
    `对象：${POPULATION_LABELS[scope.population ?? 'active'] ?? '内部在职'}`,
    `维度：${DIMENSION_LABELS[scope.dimension ?? 'department'] ?? '按部门'}`,
  ];
  if (scope.department_id) {
    items.push(`部门：${deptName || '已选定授权部门'}`);
  } else {
    items.push('部门：全部授权部门');
  }
  if (scope.start_date || scope.end_date) {
    items.push(`时间：${scope.start_date || '不限'} 至 ${scope.end_date || '不限'}`);
  }
  if (scope.denominator) {
    items.push(`分母口径：${scope.denominator}`);
  }
  return items;
}

export function buildScopePrompt(
  scope: AnalyticsScope,
  deptName?: string | null,
): string {
  const metricText = METRIC_LABELS[scope.metric] ?? '人才结构';
  const popText = POPULATION_LABELS[scope.population ?? 'active'] ?? '内部在职';
  const dimText = DIMENSION_LABELS[scope.dimension ?? 'department'] ?? '按部门';
  const deptText = scope.department_id ? `${deptName || '指定授权部门'}的` : '全部授权部门的';
  const dateText =
    scope.start_date || scope.end_date
      ? `（时间范围：${scope.start_date || '起始不限'}至${scope.end_date || '截至最新'}）`
      : '';
  return `请统计${deptText}${popText}${metricText}，${dimText}汇总并给出结构解读${dateText}`;
}

/**
 * 严格区分已知数值与未知值：null / undefined / 空串 / NaN 均视为未知，绝不隐式转成 0。
 */
export function toKnownNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const cleaned = trimmed.endsWith('%') ? trimmed.slice(0, -1).trim() : trimmed;
    if (!cleaned) return null;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function formatMetricCell(
  value: unknown,
  isPercent = false,
): { text: string; isUnknown: boolean; isZero: boolean } {
  if (value === null || value === undefined || value === '') {
    return { text: '未知', isUnknown: true, isZero: false };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return { text: '未知', isUnknown: true, isZero: false };
    }
    const numText = Number.isInteger(value) ? String(value) : value.toFixed(1);
    return {
      text: isPercent ? `${numText}%` : numText,
      isUnknown: false,
      isZero: value === 0,
    };
  }
  const str = String(value).trim();
  if (!str) {
    return { text: '未知', isUnknown: true, isZero: false };
  }
  const num = toKnownNumber(str);
  if (num !== null) {
    const hasPct = str.includes('%');
    return {
      text: isPercent && !hasPct ? `${str}%` : str,
      isUnknown: false,
      isZero: num === 0,
    };
  }
  return { text: str, isUnknown: false, isZero: false };
}

export function formatDataAsOf(iso: string | null | undefined): string {
  if (!iso || typeof iso !== 'string') return '未知';
  const trimmed = iso.trim();
  if (!trimmed) return '未知';
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2}))?/);
  if (match) {
    return match[2] ? `${match[1]} ${match[2]}` : match[1];
  }
  return trimmed;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * 从 chart_data 附加字段中提取并校验 AnalyticsResult（不新增 SSE 事件类型）。
 */
export function extractAnalyticsResult(payload: unknown): AnalyticsResult | null {
  if (!isPlainRecord(payload)) return null;
  const candidate = isPlainRecord(payload.analytics_result)
    ? payload.analytics_result
    : isPlainRecord(payload.result)
      ? payload.result
      : null;
  if (!candidate) return null;
  if (
    typeof candidate.query_id !== 'string' ||
    !candidate.query_id.trim() ||
    typeof candidate.data_as_of !== 'string' ||
    typeof candidate.status !== 'string' ||
    !VALID_RESULT_STATUSES.has(candidate.status) ||
    !isPlainRecord(candidate.scope) ||
    typeof candidate.scope.metric !== 'string' ||
    !VALID_METRICS.has(candidate.scope.metric)
  ) {
    return null;
  }
  const status = candidate.status as AnalyticsResult['status'];
  const columns = Array.isArray(candidate.columns)
    ? candidate.columns.filter((c): c is string => typeof c === 'string')
    : [];
  const rows = Array.isArray(candidate.rows)
    ? (candidate.rows.filter(isPlainRecord) as AnalyticsResult['rows'])
    : [];
  const limitations = Array.isArray(candidate.limitations)
    ? candidate.limitations.filter((item): item is string => typeof item === 'string')
    : [];

  // 严格遵守非 ready 不填充伪数值的契约不变式
  if (status !== 'ready') {
    return {
      query_id: candidate.query_id,
      scope: candidate.scope as AnalyticsScope,
      data_as_of: candidate.data_as_of,
      status,
      clarification: typeof candidate.clarification === 'string' ? candidate.clarification : null,
      columns: [],
      rows: [],
      total: null,
      denominator_value: null,
      limitations,
    };
  }

  return {
    query_id: candidate.query_id,
    scope: candidate.scope as AnalyticsScope,
    data_as_of: candidate.data_as_of,
    status,
    clarification: typeof candidate.clarification === 'string' ? candidate.clarification : null,
    columns,
    rows,
    total: toKnownNumber(candidate.total),
    denominator_value: toKnownNumber(candidate.denominator_value),
    limitations,
  };
}

export function recommendChartForAnalytics(result: AnalyticsResult): RecommendedChartType {
  if (result.scope.metric === 'nine_grid') return 'table';
  if (result.scope.dimension === 'month') return 'line';
  if (result.scope.dimension === 'education') return 'pie';
  return 'bar';
}

export function analyticsResultToChartPayload(result: AnalyticsResult): SSEChartDataPayload {
  const columns = result.columns ?? [];
  const rows = (result.rows ?? []).map((row) => ({ ...row }));
  return {
    generated_sql: '',
    recommended_chart: recommendChartForAnalytics(result),
    columns,
    rows,
  };
}

export const ALLOWED_REPORT_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream',
]);

export type DownloadInspectionResult =
  | { ok: true; mimeType: string }
  | { ok: false; code: number; message: string };

/**
 * 校验导出下载响应：严禁将错误 JSON、HTML 或空响应保存为报告文件。
 */
export function inspectDownloadResponse(meta: {
  ok: boolean;
  status: number;
  contentType: string | null;
  bytes: Uint8Array;
}): DownloadInspectionResult {
  const rawCt = (meta.contentType ?? '').split(';')[0].trim().toLowerCase();
  const decodeUtf8 = () => new TextDecoder('utf-8', { fatal: false }).decode(meta.bytes).trim();

  const tryParseJsonError = (): { code: number; message: string } | null => {
    try {
      const text = decodeUtf8();
      if (!text.startsWith('{') && !text.startsWith('[')) return null;
      const parsed: unknown = JSON.parse(text);
      if (isPlainRecord(parsed)) {
        const code =
          typeof parsed.code === 'number'
            ? parsed.code
            : meta.status === 401
              ? 40101
              : meta.status === 403
                ? 40301
                : 50302;
        const message =
          typeof parsed.message === 'string' && parsed.message.trim()
            ? parsed.message.trim()
            : typeof parsed.detail === 'string' && parsed.detail.trim()
              ? parsed.detail.trim()
              : '报告下载失败，请稍后重试';
        return { code, message };
      }
      return { code: 50302, message: '服务端返回了异常数据，未保存报告文件' };
    } catch {
      return null;
    }
  };

  if (rawCt.includes('json')) {
    const parsedErr = tryParseJsonError();
    return {
      ok: false,
      code: parsedErr?.code ?? (meta.status === 401 ? 40101 : meta.status === 403 ? 40301 : 50302),
      message: parsedErr?.message ?? '报告下载失败，服务端返回了错误响应',
    };
  }

  if (!meta.ok) {
    const parsedErr = tryParseJsonError();
    return {
      ok: false,
      code:
        parsedErr?.code ??
        (meta.status === 401 ? 40101 : meta.status === 403 ? 40301 : 50302),
      message:
        parsedErr?.message ??
        (meta.status === 401
          ? '登录已过期，请重新登录'
          : meta.status === 403
            ? '当前无权下载该报告，权限已重新核验并拦截'
            : `报告下载暂不可用（HTTP ${meta.status}）`),
    };
  }

  if (!rawCt || !ALLOWED_REPORT_MIME_TYPES.has(rawCt)) {
    const parsedErr = tryParseJsonError();
    return {
      ok: false,
      code: parsedErr?.code ?? 50302,
      message: parsedErr?.message ?? '返回的文件格式不受支持，已阻止保存无效报告',
    };
  }

  if (meta.bytes.byteLength === 0) {
    return {
      ok: false,
      code: 50302,
      message: '报告文件内容为空，已阻止保存',
    };
  }

  // 即使 Content-Type 被错误标为 application/octet-stream，也检测内容是否为 JSON 错误体
  const firstNonSpace = meta.bytes.find(
    (b) => b !== 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d,
  );
  if (firstNonSpace === 0x7b || firstNonSpace === 0x5b) {
    const parsedErr = tryParseJsonError();
    if (parsedErr) {
      return {
        ok: false,
        code: parsedErr.code,
        message: parsedErr.message,
      };
    }
  }

  return { ok: true, mimeType: rawCt };
}

export function resolveExportDownloadUrl(task: TaskDetails): string {
  const safeRef = (task.result_refs ?? []).find(
    (ref) =>
      typeof ref === 'string' &&
      (ref.startsWith('/api/v1/ask-data/exports/') || ref.startsWith('/ask-data/exports/')),
  );
  return safeRef ?? `/api/v1/ask-data/exports/${task.task_id}/download`;
}

export function isAuthRevokedCode(code: number | null | undefined): boolean {
  return code === 40101 || code === 40301;
}

export function isTerminalTaskStatus(status: TaskStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled';
}
