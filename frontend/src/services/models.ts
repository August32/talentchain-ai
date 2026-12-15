import {
  MODEL_ROUTE_CONTRACT,
  type ModelCheckItem,
  type ModelEndpointChoice,
  type ModelPrice,
  type ModelProbeInput,
  type ModelProbeResult,
  type ModelRouteInput,
  type ModelRouteOut,
  type ModelRouteWrite,
  type ModelRoutesView,
  type RunChecksView,
} from '@/types/modelRoutes';
import { apiRequest } from './apiClient';
import { ApiBusinessError } from './mockServer';

export const MODELS_CAPABILITY_FEATURE = MODEL_ROUTE_CONTRACT.capability_marker;
export const MODELS_MANAGE_ACTION = 'models:manage';

export const DOMAIN_LABELS: Record<ModelEndpointChoice['domain'], string> = {
  local: '本地私有域',
  cloud: '云端扩展域',
};

export const DATA_CLASS_LABELS: Record<ModelRouteInput['data_class'], string> = {
  public: '公开数据',
  internal: '内部数据',
  sensitive: '敏感数据（仅本地）',
};

export const CAPABILITY_LABELS: Record<ModelRouteInput['capability'], string> = {
  chat: '对话推理',
  vision: '视觉识别',
  embedding: '向量表示',
  rerank: '精排重排序',
};

export const ROUTE_STATUS_LABELS: Record<ModelRouteInput['status'], string> = {
  active: '已启用',
  disabled: '已停用',
};

export const CHECK_KIND_LABELS: Record<ModelCheckItem['kind'], string> = {
  schema: '结构模板校验',
  arithmetic: '数字口径复算',
  evidence: '证据出处核验',
  independent_review: '独立模型复核',
};

export const CHECK_KIND_ORDER: ReadonlyArray<ModelCheckItem['kind']> = [
  'schema',
  'arithmetic',
  'evidence',
  'independent_review',
];

export type SemanticTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export const CHECK_STATUS_META: Record<
  ModelCheckItem['status'],
  { label: string; tone: SemanticTone }
> = {
  passed: { label: '通过', tone: 'success' },
  failed: { label: '失败', tone: 'danger' },
  pending: { label: '待处理', tone: 'accent' },
  needs_human_review: { label: '待人工复核', tone: 'warning' },
  not_available: { label: '不可用（待人工复核）', tone: 'warning' },
};

export function createIntentKey(prefix: string): string {
  const safePrefix = prefix.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'req';
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 12);
  return `${safePrefix}-${Date.now().toString(36)}-${rand}`.slice(0, 128);
}

export function routeWriteIntentSignature(
  body: ModelRouteWrite,
  rowVersion?: number,
): string {
  return JSON.stringify({
    id: body.id ?? null,
    row_version: body.id != null ? (rowVersion ?? null) : null,
    scenario: body.route.scenario.trim(),
    data_class: body.route.data_class,
    capability: body.route.capability,
    endpoint_ref: body.route.endpoint_ref,
    model_name: body.route.model_name,
    priority: body.route.priority,
    status: body.route.status,
  });
}

export function probeIntentSignature(
  routeId: number,
  mode: 'simulated' | 'live',
  budgetBatchId?: number | null,
): string {
  return JSON.stringify({
    route_id: routeId,
    mode,
    budget_batch_id: budgetBatchId ?? null,
  });
}

export function isAbortError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  return (err as { name?: unknown }).name === 'AbortError';
}

export function isConflictError(err: unknown): boolean {
  return (
    err instanceof ApiBusinessError &&
    (err.status === 409 || err.code === 40902)
  );
}

export function formatCurrencySymbol(currency: ModelPrice['currency']): string {
  return currency === 'CNY' ? '¥' : '$';
}

export function formatModelPrice(price: ModelPrice | null | undefined): string {
  if (!price) {
    return '价格未知（服务端未配置）';
  }
  const sym = formatCurrencySymbol(price.currency);
  return `${price.currency} · 输入 ${sym}${price.input_per_million} / 输出 ${sym}${price.output_per_million}（每百万用量）`;
}

export interface CurrencyPriceGroup {
  currency: ModelPrice['currency'];
  endpointCount: number;
  minInput: string;
  maxInput: string;
  minOutput: string;
  maxOutput: string;
}

export interface EndpointPricingSummary {
  byCurrency: CurrencyPriceGroup[];
  knownCount: number;
  unknownCount: number;
}

function compareDecimalString(a: string, b: string): number {
  const na = Number(a);
  const nb = Number(b);
  if (Number.isFinite(na) && Number.isFinite(nb)) {
    return na - nb;
  }
  return a.localeCompare(b);
}

/**
 * Summarizes endpoint prices strictly separated by currency.
 * Never adds CNY and USD together, and never treats null prices as 0.
 */
export function summarizeEndpointPricing(
  endpoints: readonly ModelEndpointChoice[],
): EndpointPricingSummary {
  const buckets = new Map<
    ModelPrice['currency'],
    { inputs: string[]; outputs: string[]; count: number }
  >();
  let knownCount = 0;
  let unknownCount = 0;

  for (const ep of endpoints) {
    if (!ep.price) {
      unknownCount += 1;
      continue;
    }
    knownCount += 1;
    const current = buckets.get(ep.price.currency) ?? {
      inputs: [],
      outputs: [],
      count: 0,
    };
    current.inputs.push(ep.price.input_per_million);
    current.outputs.push(ep.price.output_per_million);
    current.count += 1;
    buckets.set(ep.price.currency, current);
  }

  const byCurrency: CurrencyPriceGroup[] = [];
  for (const currency of ['CNY', 'USD'] as const) {
    const bucket = buckets.get(currency);
    if (!bucket || bucket.count === 0) continue;
    const sortedIn = [...bucket.inputs].sort(compareDecimalString);
    const sortedOut = [...bucket.outputs].sort(compareDecimalString);
    byCurrency.push({
      currency,
      endpointCount: bucket.count,
      minInput: sortedIn[0],
      maxInput: sortedIn[sortedIn.length - 1],
      minOutput: sortedOut[0],
      maxOutput: sortedOut[sortedOut.length - 1],
    });
  }

  return { byCurrency, knownCount, unknownCount };
}

export interface ProbeVerdictDisplay {
  badgeLabel: string;
  modeLabel: string;
  tone: SemanticTone;
  detailNote: string;
}

export function formatProbeVerdict(result: ModelProbeResult): ProbeVerdictDisplay {
  const modeLabel = result.mode === 'simulated' ? '模拟验证' : '真实通道探测';

  if (result.status === 'succeeded') {
    if (result.mode === 'simulated') {
      return {
        badgeLabel: '模拟验证通过（非真实供应商连通性）',
        modeLabel,
        tone: 'accent',
        detailNote:
          '本次为固定无敏感内容的模拟校验，不代表外部真实供应商连通性或付费通道已放行。',
      };
    }
    return {
      badgeLabel: '真实通道探测通过',
      modeLabel,
      tone: 'success',
      detailNote: '本次探测已按服务端授权通道完成真实连通性校验。',
    };
  }

  if (result.status === 'blocked') {
    return {
      badgeLabel:
        result.mode === 'live' ? '真实探测已阻断' : '模拟验证已阻断',
      modeLabel,
      tone: 'warning',
      detailNote:
        '服务端已拦截本次探测（可能因未获付费预算批准、数据域隔离策略或路由已停用）。',
    };
  }

  return {
    badgeLabel: result.mode === 'simulated' ? '模拟验证失败' : '真实通道探测失败',
    modeLabel,
    tone: 'danger',
    detailNote: '探测未通过，请结合服务端返回信息排查节点可用性与策略配置。',
  };
}

export interface RunChecksEvaluation {
  requiresHumanReview: boolean;
  missingIndependentReview: boolean;
  hasDivergence: boolean;
  overallLabel: string;
  overallTone: SemanticTone;
  reasons: string[];
  orderedItems: Array<{
    kind: ModelCheckItem['kind'];
    item: ModelCheckItem | null;
  }>;
}

export function evaluateRunChecks(view: RunChecksView): RunChecksEvaluation {
  const byKind = new Map<ModelCheckItem['kind'], ModelCheckItem>();
  for (const item of view.items) {
    byKind.set(item.kind, item);
  }

  const orderedItems = CHECK_KIND_ORDER.map((kind) => ({
    kind,
    item: byKind.get(kind) ?? null,
  }));

  const independentItem = byKind.get('independent_review') ?? null;
  const missingIndependentReview =
    !independentItem || independentItem.status === 'not_available';

  const hasPassed = view.items.some((item) => item.status === 'passed');
  const hasNonPassProblem = view.items.some(
    (item) =>
      item.status === 'failed' ||
      item.status === 'needs_human_review' ||
      item.status === 'not_available',
  );
  const hasExpectedActualDiff = view.items.some(
    (item) =>
      item.expected != null &&
      item.actual != null &&
      item.expected !== item.actual,
  );
  const hasDivergence =
    (hasPassed && hasNonPassProblem) || hasExpectedActualDiff;

  const anyNeedsHuman = view.items.some(
    (item) =>
      item.status === 'needs_human_review' || item.status === 'not_available',
  );
  const anyFailed = view.items.some((item) => item.status === 'failed');

  const requiresHumanReview =
    view.status === 'needs_human_review' ||
    view.status === 'not_available' ||
    missingIndependentReview ||
    hasDivergence ||
    anyNeedsHuman;

  const reasons: string[] = [];
  if (missingIndependentReview) {
    reasons.push('缺少可用独立复核模型结果，按治理规则必须转入待人工复核。');
  }
  if (hasDivergence) {
    reasons.push('核验子项之间存在结论分歧或预期值/实际值差异，须人工复核确认。');
  }
  if (
    !missingIndependentReview &&
    !hasDivergence &&
    (view.status === 'needs_human_review' || anyNeedsHuman)
  ) {
    reasons.push('服务端核验结论标记为待人工复核，请结合差异明细人工确认。');
  }

  let overallLabel: string;
  let overallTone: SemanticTone;
  if (requiresHumanReview) {
    overallLabel = '待人工复核';
    overallTone = 'warning';
  } else if (view.status === 'failed' || anyFailed) {
    overallLabel = '核验失败';
    overallTone = 'danger';
  } else if (view.status === 'pending' || view.items.some((i) => i.status === 'pending')) {
    overallLabel = '核验待处理';
    overallTone = 'accent';
  } else {
    overallLabel = '核验通过';
    overallTone = 'success';
  }

  return {
    requiresHumanReview,
    missingIndependentReview,
    hasDivergence,
    overallLabel,
    overallTone,
    reasons,
    orderedItems,
  };
}

export interface RouteConflictFieldDiff {
  field: string;
  label: string;
  serverValue: string;
  localValue: string;
}

export function diffRouteAgainstServer(
  local: ModelRouteInput,
  server: ModelRouteOut,
): RouteConflictFieldDiff[] {
  const diffs: RouteConflictFieldDiff[] = [];
  const pushIfChanged = (
    field: string,
    label: string,
    serverValue: string,
    localValue: string,
  ) => {
    if (serverValue !== localValue) {
      diffs.push({ field, label, serverValue, localValue });
    }
  };

  pushIfChanged('scenario', '业务场景', server.scenario, local.scenario);
  pushIfChanged(
    'data_class',
    '数据等级',
    DATA_CLASS_LABELS[server.data_class],
    DATA_CLASS_LABELS[local.data_class],
  );
  pushIfChanged(
    'capability',
    '模型能力',
    CAPABILITY_LABELS[server.capability],
    CAPABILITY_LABELS[local.capability],
  );
  pushIfChanged('endpoint_ref', '服务端端点引用', server.endpoint_ref, local.endpoint_ref);
  pushIfChanged('model_name', '模型名称', server.model_name, local.model_name);
  pushIfChanged('priority', '优先级', String(server.priority), String(local.priority));
  pushIfChanged(
    'status',
    '启用状态',
    ROUTE_STATUS_LABELS[server.status],
    ROUTE_STATUS_LABELS[local.status],
  );

  return diffs;
}

export const modelsApi = {
  listRoutes(
    params?: { page?: number; page_size?: number },
    signal?: AbortSignal,
  ): Promise<ModelRoutesView> {
    return apiRequest<ModelRoutesView>('/admin/model-routes', {
      method: 'GET',
      query: {
        page: params?.page ?? 1,
        page_size: params?.page_size ?? 20,
      },
      signal,
    });
  },

  writeRoute(
    body: ModelRouteWrite,
    options: {
      idempotencyKey: string;
      rowVersion?: number;
      signal?: AbortSignal;
    },
  ): Promise<ModelRouteOut> {
    const isUpdate = body.id !== undefined && body.id !== null;
    if (isUpdate) {
      if (
        options.rowVersion === undefined ||
        !Number.isSafeInteger(options.rowVersion) ||
        options.rowVersion < 1
      ) {
        throw new RangeError('更新路由必须携带有效的服务端版本号');
      }
    }
    return apiRequest<ModelRouteOut>('/admin/model-routes', {
      method: 'PUT',
      body,
      version: isUpdate ? options.rowVersion : undefined,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  probeRoute(
    routeId: number,
    body: ModelProbeInput,
    options: {
      idempotencyKey: string;
      signal?: AbortSignal;
    },
  ): Promise<ModelProbeResult> {
    if (!Number.isSafeInteger(routeId) || routeId < 1) {
      throw new RangeError('无效的路由编号');
    }
    const payload: ModelProbeInput = {
      mode: body.mode ?? 'simulated',
      ...(body.budget_batch_id !== undefined
        ? { budget_batch_id: body.budget_batch_id }
        : {}),
    };
    return apiRequest<ModelProbeResult>(`/admin/model-routes/${routeId}/probe`, {
      method: 'POST',
      body: payload,
      idempotencyKey: options.idempotencyKey,
      signal: options.signal,
    });
  },

  getRunChecks(runId: number, signal?: AbortSignal): Promise<RunChecksView> {
    if (!Number.isSafeInteger(runId) || runId < 1) {
      throw new RangeError('无效的运行编号');
    }
    return apiRequest<RunChecksView>(`/assistant/runs/${runId}/checks`, {
      method: 'GET',
      signal,
    });
  },
};
