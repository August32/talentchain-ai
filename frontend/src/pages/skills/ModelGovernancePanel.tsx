import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Coins,
  Cpu,
  Edit3,
  HardDrive,
  Lock,
  Plus,
  Power,
  Radio,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  CAPABILITY_LABELS,
  DATA_CLASS_LABELS,
  DOMAIN_LABELS,
  MODELS_CAPABILITY_FEATURE,
  MODELS_MANAGE_ACTION,
  ROUTE_STATUS_LABELS,
  createIntentKey,
  diffRouteAgainstServer,
  formatCurrencySymbol,
  formatModelPrice,
  formatProbeVerdict,
  isAbortError,
  isConflictError,
  modelsApi,
  probeIntentSignature,
  routeWriteIntentSignature,
  summarizeEndpointPricing,
  type RouteConflictFieldDiff,
} from '@/services/models';
import {
  hasCapabilityAction,
  hasCapabilityFeature,
  useAuthStore,
} from '@/stores/authStore';
import type {
  ModelEndpointChoice,
  ModelProbeResult,
  ModelRouteInput,
  ModelRouteOut,
  ModelRouteWrite,
  ModelRoutesView,
} from '@/types/modelRoutes';
import { RunChecksPanel } from './RunChecksPanel';

type RouteFilter = 'all' | 'active' | 'disabled' | 'local' | 'cloud';

const ROUTE_FILTER_TABS: ReadonlyArray<{ value: RouteFilter; label: string }> = [
  { value: 'all', label: '全部路由' },
  { value: 'active', label: '已启用' },
  { value: 'disabled', label: '已停用' },
  { value: 'local', label: '本地私有域' },
  { value: 'cloud', label: '云端扩展域' },
];

const DATA_CLASS_OPTIONS: ReadonlyArray<ModelRouteInput['data_class']> = [
  'public',
  'internal',
  'sensitive',
];

const CAPABILITY_OPTIONS: ReadonlyArray<ModelRouteInput['capability']> = [
  'chat',
  'vision',
  'embedding',
  'rerank',
];

const ROUTE_STATUS_OPTIONS: ReadonlyArray<ModelRouteInput['status']> = [
  'active',
  'disabled',
];

interface ConflictNotice {
  routeId: number;
  serverRoute: ModelRouteOut | null;
  diffs: RouteConflictFieldDiff[];
  message: string;
  source: 'modal' | 'inline';
}

interface ProbeErrorState {
  message: string;
  mode: 'simulated' | 'live';
  budgetBatchId: number | null;
}

function buildEmptyDraft(endpoints: readonly ModelEndpointChoice[]): ModelRouteInput {
  const preferred = endpoints.find((e) => e.available) ?? endpoints[0];
  return {
    scenario: '',
    data_class: preferred?.domain === 'local' ? 'sensitive' : 'internal',
    capability: preferred?.capabilities[0] ?? 'chat',
    endpoint_ref: preferred?.endpoint_ref ?? '',
    model_name: preferred?.models[0] ?? '',
    priority: 10,
    status: 'active',
  };
}

export function ModelGovernancePanel() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const capabilitiesStatus = useAuthStore((s) => s.capabilitiesStatus);
  const backendMode = useAuthStore((s) => s.backendMode);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);

  const sessionKey = `${sessionNonce}:${user?.id ?? 'anon'}:${token ?? ''}`;
  const handshakePending =
    backendMode === 'checking' ||
    capabilitiesStatus === 'idle' ||
    capabilitiesStatus === 'loading';
  const handshakeError = capabilitiesStatus === 'error';
  const modelsEnabled =
    !handshakePending &&
    !handshakeError &&
    hasCapabilityFeature(capabilities, MODELS_CAPABILITY_FEATURE);
  const hasManageCapability = hasCapabilityAction(
    capabilities,
    MODELS_MANAGE_ACTION,
  );

  const [view, setView] = useState<ModelRoutesView | null>(null);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState<RouteFilter>('all');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Route editor modal state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingRoute, setEditingRoute] = useState<ModelRouteOut | null>(null);
  const [draft, setDraft] = useState<ModelRouteInput>(() => buildEmptyDraft([]));
  const [editorError, setEditorError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingRouteId, setTogglingRouteId] = useState<number | null>(null);

  // 409 conflict notice state
  const [conflict, setConflict] = useState<ConflictNotice | null>(null);

  // Probe state per route
  const [probingRouteId, setProbingRouteId] = useState<number | null>(null);
  const [probeResults, setProbeResults] = useState<Record<number, ModelProbeResult>>({});
  const [probeErrors, setProbeErrors] = useState<Record<number, ProbeErrorState>>({});
  const [liveConfirmRouteId, setLiveConfirmRouteId] = useState<number | null>(null);
  const [budgetBatchInput, setBudgetBatchInput] = useState('');
  const [budgetInputError, setBudgetInputError] = useState<string | null>(null);

  // Abort controllers & stable intent idempotency key store
  const listAbortRef = useRef<AbortController | null>(null);
  const mutationAbortRef = useRef<AbortController | null>(null);
  const probeAbortRef = useRef<AbortController | null>(null);
  const sessionEpochRef = useRef(0);
  const intentKeysRef = useRef<Map<string, string>>(new Map());

  const getOrCreateIntentKey = useCallback((prefix: string, signature: string) => {
    const existing = intentKeysRef.current.get(signature);
    if (existing) return existing;
    const created = createIntentKey(prefix);
    intentKeysRef.current.set(signature, created);
    return created;
  }, []);

  const clearIntentKey = useCallback((signature: string) => {
    intentKeysRef.current.delete(signature);
  }, []);

  const abortAllRequests = useCallback(() => {
    listAbortRef.current?.abort();
    listAbortRef.current = null;
    mutationAbortRef.current?.abort();
    mutationAbortRef.current = null;
    probeAbortRef.current?.abort();
    probeAbortRef.current = null;
  }, []);

  // Cancel all in-flight requests and wipe state immediately on account/session switch
  useEffect(() => {
    sessionEpochRef.current += 1;
    abortAllRequests();
    intentKeysRef.current.clear();
    setView(null);
    setPage(1);
    setFilter('all');
    setLoading(false);
    setErrorMsg(null);
    setToastMsg(null);
    setEditorOpen(false);
    setEditingRoute(null);
    setEditorError(null);
    setSaving(false);
    setTogglingRouteId(null);
    setConflict(null);
    setProbingRouteId(null);
    setProbeResults({});
    setProbeErrors({});
    setLiveConfirmRouteId(null);
    setBudgetBatchInput('');
    setBudgetInputError(null);
  }, [sessionKey, abortAllRequests]);

  useEffect(() => abortAllRequests, [abortAllRequests]);

  const loadRoutes = useCallback(
    async (targetPage = page): Promise<ModelRoutesView | null> => {
      if (!modelsEnabled) return null;
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const epoch = sessionEpochRef.current;

      setLoading(true);
      setErrorMsg(null);

      try {
        const data = await modelsApi.listRoutes(
          { page: targetPage, page_size: 20 },
          controller.signal,
        );
        if (controller.signal.aborted || epoch !== sessionEpochRef.current) {
          return null;
        }
        setView(data);
        setPage(data.page);
        return data;
      } catch (err) {
        if (
          controller.signal.aborted ||
          isAbortError(err) ||
          epoch !== sessionEpochRef.current
        ) {
          return null;
        }
        setErrorMsg(
          err instanceof Error ? err.message : '加载模型路由配置失败',
        );
        return null;
      } finally {
        if (epoch === sessionEpochRef.current && listAbortRef.current === controller) {
          setLoading(false);
        }
      }
    },
    [modelsEnabled, page],
  );

  useEffect(() => {
    if (!modelsEnabled) return;
    void loadRoutes(1);
    // Only trigger on capability/session readiness, not page changes handled explicitly
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsEnabled, sessionKey]);

  const canManage = hasManageCapability && Boolean(view?.can_manage);

  const endpointMap = useMemo(() => {
    const map = new Map<string, ModelEndpointChoice>();
    for (const ep of view?.endpoints ?? []) {
      map.set(ep.endpoint_ref, ep);
    }
    return map;
  }, [view?.endpoints]);

  const pricingSummary = useMemo(
    () => summarizeEndpointPricing(view?.endpoints ?? []),
    [view?.endpoints],
  );

  const stats = useMemo(() => {
    const items = view?.items ?? [];
    const endpoints = view?.endpoints ?? [];
    const activeCount = items.filter((r) => r.status === 'active').length;
    const disabledCount = items.length - activeCount;
    const localRoutes = items.filter(
      (r) => endpointMap.get(r.endpoint_ref)?.domain === 'local',
    ).length;
    const cloudRoutes = items.filter(
      (r) => endpointMap.get(r.endpoint_ref)?.domain === 'cloud',
    ).length;
    const availableEndpoints = endpoints.filter((e) => e.available).length;
    const probedCount = Object.keys(probeResults).length;
    return {
      total: view?.total ?? 0,
      activeCount,
      disabledCount,
      localRoutes,
      cloudRoutes,
      endpointTotal: endpoints.length,
      availableEndpoints,
      probedCount,
    };
  }, [view, endpointMap, probeResults]);

  const visibleRoutes = useMemo(() => {
    const items = view?.items ?? [];
    if (filter === 'active') return items.filter((r) => r.status === 'active');
    if (filter === 'disabled') return items.filter((r) => r.status === 'disabled');
    if (filter === 'local') {
      return items.filter(
        (r) => endpointMap.get(r.endpoint_ref)?.domain === 'local',
      );
    }
    if (filter === 'cloud') {
      return items.filter(
        (r) => endpointMap.get(r.endpoint_ref)?.domain === 'cloud',
      );
    }
    return items;
  }, [view?.items, filter, endpointMap]);

  const selectedEndpoint = endpointMap.get(draft.endpoint_ref) ?? null;

  const openCreateModal = () => {
    if (!canManage) return;
    setEditingRoute(null);
    setDraft(buildEmptyDraft(view?.endpoints ?? []));
    setEditorError(null);
    setConflict(null);
    setEditorOpen(true);
  };

  const openEditModal = (route: ModelRouteOut) => {
    if (!canManage) return;
    setEditingRoute(route);
    setDraft({
      scenario: route.scenario,
      data_class: route.data_class,
      capability: route.capability,
      endpoint_ref: route.endpoint_ref,
      model_name: route.model_name,
      priority: route.priority,
      status: route.status,
    });
    setEditorError(null);
    setConflict(null);
    setEditorOpen(true);
  };

  const handleEndpointSelectionChange = (nextRef: string) => {
    const ep = endpointMap.get(nextRef);
    setDraft((prev) => {
      const nextCapability =
        ep && !ep.capabilities.includes(prev.capability)
          ? (ep.capabilities[0] ?? prev.capability)
          : prev.capability;
      const nextModel =
        ep && ep.models.length > 0 && !ep.models.includes(prev.model_name)
          ? ep.models[0]
          : prev.model_name;
      return {
        ...prev,
        endpoint_ref: nextRef,
        capability: nextCapability,
        model_name: nextModel,
      };
    });
  };

  const handleSaveRoute = async () => {
    if (!canManage || saving) return;
    const scenario = draft.scenario.trim();
    const endpointRef = draft.endpoint_ref.trim();
    const modelName = draft.model_name.trim();
    if (!scenario || !endpointRef || !modelName) {
      setEditorError('请完整填写业务场景、服务端端点引用与模型名称。');
      return;
    }
    if (!Number.isSafeInteger(draft.priority) || draft.priority < 1) {
      setEditorError('优先级须为不小于 1 的正整数。');
      return;
    }

    const body: ModelRouteWrite = {
      id: editingRoute ? editingRoute.id : null,
      route: {
        scenario,
        data_class: draft.data_class,
        capability: draft.capability,
        endpoint_ref: endpointRef,
        model_name: modelName,
        priority: draft.priority,
        status: draft.status,
      },
    };
    const rowVersion = editingRoute?.row_version;
    const signature = routeWriteIntentSignature(body, rowVersion);
    const idempotencyKey = getOrCreateIntentKey('mroute', signature);

    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    const epoch = sessionEpochRef.current;

    setSaving(true);
    setEditorError(null);
    setConflict(null);
    setToastMsg(null);

    try {
      const saved = await modelsApi.writeRoute(body, {
        idempotencyKey,
        rowVersion,
        signal: controller.signal,
      });
      if (controller.signal.aborted || epoch !== sessionEpochRef.current) return;

      clearIntentKey(signature);
      setEditorOpen(false);
      setEditingRoute(null);
      setToastMsg(
        editingRoute
          ? `已更新模型路由「${saved.scenario}」（当前版本 v${saved.row_version}）。`
          : `已新建模型路由「${saved.scenario}」（路由 #${saved.id}，版本 v${saved.row_version}）。`,
      );
      await loadRoutes(page);
    } catch (err) {
      if (
        controller.signal.aborted ||
        isAbortError(err) ||
        epoch !== sessionEpochRef.current
      ) {
        return;
      }

      if (isConflictError(err) && editingRoute) {
        // Never auto-overwrite: refresh latest server state and surface field diffs
        const refreshed = await loadRoutes(page);
        if (epoch !== sessionEpochRef.current) return;
        const latest =
          refreshed?.items.find((item) => item.id === editingRoute.id) ?? null;
        const diffs = latest ? diffRouteAgainstServer(body.route, latest) : [];
        setConflict({
          routeId: editingRoute.id,
          serverRoute: latest,
          diffs,
          message:
            err instanceof Error
              ? err.message
              : '模型路由已被其他操作更新（409 版本冲突），系统已刷新最新版本且未自动覆盖。',
          source: 'modal',
        });
      } else {
        // Keep the same intent key so clicking save again retries with identical Idempotency-Key
        setEditorError(
          err instanceof Error
            ? `${err.message}（重试将沿用同一幂等键）`
            : '保存模型路由失败（重试将沿用同一幂等键）',
        );
      }
    } finally {
      if (epoch === sessionEpochRef.current && mutationAbortRef.current === controller) {
        setSaving(false);
      }
    }
  };

  const handleLoadServerLatestIntoEditor = () => {
    if (!conflict?.serverRoute) {
      setConflict(null);
      return;
    }
    const latest = conflict.serverRoute;
    setEditingRoute(latest);
    setDraft({
      scenario: latest.scenario,
      data_class: latest.data_class,
      capability: latest.capability,
      endpoint_ref: latest.endpoint_ref,
      model_name: latest.model_name,
      priority: latest.priority,
      status: latest.status,
    });
    setConflict(null);
    setEditorError(null);
  };

  const handleToggleRouteStatus = async (route: ModelRouteOut) => {
    if (!canManage || togglingRouteId !== null) return;
    const nextStatus: ModelRouteInput['status'] =
      route.status === 'active' ? 'disabled' : 'active';
    const body: ModelRouteWrite = {
      id: route.id,
      route: {
        scenario: route.scenario,
        data_class: route.data_class,
        capability: route.capability,
        endpoint_ref: route.endpoint_ref,
        model_name: route.model_name,
        priority: route.priority,
        status: nextStatus,
      },
    };
    const signature = routeWriteIntentSignature(body, route.row_version);
    const idempotencyKey = getOrCreateIntentKey('mroute-toggle', signature);

    mutationAbortRef.current?.abort();
    const controller = new AbortController();
    mutationAbortRef.current = controller;
    const epoch = sessionEpochRef.current;

    setTogglingRouteId(route.id);
    setToastMsg(null);
    setErrorMsg(null);
    setConflict(null);

    try {
      const updated = await modelsApi.writeRoute(body, {
        idempotencyKey,
        rowVersion: route.row_version,
        signal: controller.signal,
      });
      if (controller.signal.aborted || epoch !== sessionEpochRef.current) return;

      clearIntentKey(signature);
      setToastMsg(
        `模型路由「${updated.scenario}」已切换为【${ROUTE_STATUS_LABELS[updated.status]}】（v${updated.row_version}）。`,
      );
      await loadRoutes(page);
    } catch (err) {
      if (
        controller.signal.aborted ||
        isAbortError(err) ||
        epoch !== sessionEpochRef.current
      ) {
        return;
      }

      if (isConflictError(err)) {
        const refreshed = await loadRoutes(page);
        if (epoch !== sessionEpochRef.current) return;
        const latest =
          refreshed?.items.find((item) => item.id === route.id) ?? null;
        const diffs = latest ? diffRouteAgainstServer(body.route, latest) : [];
        setConflict({
          routeId: route.id,
          serverRoute: latest,
          diffs,
          message:
            err instanceof Error
              ? err.message
              : '路由状态已被其他会话修改（409 版本冲突），已刷新最新版本且未自动覆盖。',
          source: 'inline',
        });
      } else {
        setErrorMsg(
          err instanceof Error
            ? `${err.message}（再次点击将沿用同一幂等键重试）`
            : '切换路由停用状态失败',
        );
      }
    } finally {
      if (epoch === sessionEpochRef.current && mutationAbortRef.current === controller) {
        setTogglingRouteId(null);
      }
    }
  };

  const executeProbe = async (
    route: ModelRouteOut,
    mode: 'simulated' | 'live',
    budgetBatchId: number | null = null,
  ) => {
    if (!canManage || probingRouteId !== null) return;

    const signature = probeIntentSignature(route.id, mode, budgetBatchId);
    const idempotencyKey = getOrCreateIntentKey('mprobe', signature);

    probeAbortRef.current?.abort();
    const controller = new AbortController();
    probeAbortRef.current = controller;
    const epoch = sessionEpochRef.current;

    setProbingRouteId(route.id);
    setProbeErrors((prev) => {
      const next = { ...prev };
      delete next[route.id];
      return next;
    });

    try {
      const result = await modelsApi.probeRoute(
        route.id,
        {
          mode,
          ...(budgetBatchId != null ? { budget_batch_id: budgetBatchId } : {}),
        },
        {
          idempotencyKey,
          signal: controller.signal,
        },
      );
      if (controller.signal.aborted || epoch !== sessionEpochRef.current) return;

      clearIntentKey(signature);
      setProbeResults((prev) => ({ ...prev, [route.id]: result }));
      setLiveConfirmRouteId(null);
      setBudgetBatchInput('');
      setBudgetInputError(null);
    } catch (err) {
      if (
        controller.signal.aborted ||
        isAbortError(err) ||
        epoch !== sessionEpochRef.current
      ) {
        return;
      }
      // Keep the same intent key so retry sends identical Idempotency-Key
      setProbeErrors((prev) => ({
        ...prev,
        [route.id]: {
          message:
            err instanceof Error
              ? err.message
              : '连通性探测请求失败，请检查网络或服务状态后重试',
          mode,
          budgetBatchId,
        },
      }));
    } finally {
      if (epoch === sessionEpochRef.current && probeAbortRef.current === controller) {
        setProbingRouteId(null);
      }
    }
  };

  const handleConfirmLiveProbe = (route: ModelRouteOut) => {
    const trimmed = budgetBatchInput.trim();
    let parsedBatchId: number | null = null;
    if (trimmed) {
      const n = Number(trimmed);
      if (!Number.isSafeInteger(n) || n < 1) {
        setBudgetInputError('付费预算批次编号须为正整数，或留空交由服务端策略判定。');
        return;
      }
      parsedBatchId = n;
    }
    setBudgetInputError(null);
    void executeProbe(route, 'live', parsedBatchId);
  };

  // 1. Handshake pending: never fire business requests before capabilities handshake completes
  if (handshakePending) {
    return (
      <div
        aria-label="正在核验模型治理能力"
        className="min-w-0 space-y-3.5"
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <SkeletonBlock className="h-24 w-full rounded-xl" />
          <SkeletonBlock className="h-24 w-full rounded-xl" />
          <SkeletonBlock className="h-24 w-full rounded-xl" />
          <SkeletonBlock className="h-24 w-full rounded-xl" />
        </div>
        <SkeletonBlock className="h-44 w-full rounded-xl" />
      </div>
    );
  }

  if (handshakeError) {
    return (
      <ErrorState
        title="能力握手失败，无法加载模型配置"
        message="当前会话未能完成能力清单核验，系统已阻止发出模型路由请求，请刷新页面重试。"
        onRetry={() => window.location.reload()}
      />
    );
  }

  // 2. Capability gate: models:v1 not enabled -> explicit disabled state, zero requests
  if (!modelsEnabled) {
    return (
      <div className="min-w-0 space-y-4">
        <div className="rounded-xl border border-border bg-surface p-8 shadow-island">
          <EmptyState
            title="模型路由与复核能力未启用"
            description="当前环境尚未开放 models:v1 能力标识。为遵守权限与发布边界，前端未发起模型路由或复核接口请求，等待主会话完成联调并开放能力后即可使用。"
            icon={<Lock className="h-5 w-5" aria-hidden="true" />}
          />
        </div>
        <RunChecksPanel enabled={false} sessionKey={sessionKey} />
      </div>
    );
  }

  const totalPages = view
    ? Math.max(1, Math.ceil(view.total / Math.max(1, view.page_size)))
    : 1;

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部 4 栏 KPI 带（沿用技能中心样式） */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3.5 shadow-island">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted">已配置模型路由</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
              <span>{stats.total}</span>
              <span className="font-sans text-xs font-normal text-muted">条</span>
            </div>
            <div className="mt-1 truncate text-xs text-secondary tabular-nums">
              启用 {stats.activeCount} 条 · 停用 {stats.disabledCount} 条
            </div>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
            <Cpu className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>

        <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3.5 shadow-island">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted">服务端注册端点</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
              <span>{stats.endpointTotal}</span>
              <span className="font-sans text-xs font-normal text-muted">个</span>
            </div>
            <div className="mt-1 truncate text-xs text-secondary tabular-nums">
              当前可用 {stats.availableEndpoints} 个 · 零密钥前端暴露
            </div>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-success-bg text-status-success">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>

        <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3.5 shadow-island">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted">多币种定价元数据</div>
            <div className="mt-1 flex flex-wrap items-center gap-1.5 font-mono text-sm font-semibold text-primary tabular-nums">
              {pricingSummary.byCurrency.length > 0 ? (
                pricingSummary.byCurrency.map((group) => (
                  <Badge key={group.currency} tone="accent">
                    {group.currency} {group.endpointCount}项
                  </Badge>
                ))
              ) : (
                <span className="font-sans text-sm text-secondary">暂无已配置单价</span>
              )}
              {pricingSummary.unknownCount > 0 && (
                <Badge tone="warning">
                  未知 {pricingSummary.unknownCount}项
                </Badge>
              )}
            </div>
            <div className="mt-1 truncate text-xs text-secondary">
              多币种分列展示 · 未知单价不计为 0 元
            </div>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-status-warning-bg text-status-warning">
            <Coins className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>

        <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3.5 shadow-island">
          <div className="min-w-0 flex-1">
            <div className="text-xs font-medium text-muted">本会话探测记录</div>
            <div className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
              <span>{stats.probedCount}</span>
              <span className="font-sans text-xs font-normal text-muted">次</span>
            </div>
            <div className="mt-1 truncate text-xs text-secondary">
              默认固定模拟探测 · 真实探测须显式确认
            </div>
          </div>
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-subtle text-secondary">
            <Activity className="h-4 w-4" aria-hidden="true" />
          </span>
        </div>
      </div>

      {/* 2. 控制岛：筛选切换 + 新建路由 / 只读标识 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="flex flex-wrap items-center gap-3">
          <LayoutGroup id="model-route-filter-tabs">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1">
              {ROUTE_FILTER_TABS.map((tab) => {
                const active = filter === tab.value;
                const count =
                  tab.value === 'all'
                    ? view?.items.length ?? 0
                    : tab.value === 'active'
                      ? stats.activeCount
                      : tab.value === 'disabled'
                        ? stats.disabledCount
                        : tab.value === 'local'
                          ? stats.localRoutes
                          : stats.cloudRoutes;
                return (
                  <button
                    key={tab.value}
                    type="button"
                    onClick={() => setFilter(tab.value)}
                    className={cn(
                      'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'text-on-accent'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="model-route-filter-pill"
                        transition={{
                          type: 'spring',
                          stiffness: 320,
                          damping: 23,
                          mass: 0.9,
                        }}
                        aria-hidden="true"
                        className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                      />
                    )}
                    <span className="relative z-10">{tab.label}</span>
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 font-mono text-xs tabular-nums',
                        active
                          ? 'bg-surface/20 text-on-accent'
                          : 'bg-surface/80 text-muted',
                      )}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <p className="hidden text-xs text-muted xl:block">
            仅展示服务端注册的端点引用与元数据，前端不采集或保存任何 API 密钥
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void loadRoutes(page)}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            刷新配置
          </Button>
          {canManage ? (
            <Button variant="primary" size="sm" onClick={openCreateModal}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              新建模型路由
            </Button>
          ) : (
            <Badge tone="neutral">
              <Lock className="h-3 w-3" aria-hidden="true" />
              只读视图（无管理权限）
            </Badge>
          )}
        </div>
      </div>

      {/* 操作反馈与行内 409 冲突提示 */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{toastMsg}</span>
            </div>
            <button
              type="button"
              aria-label="关闭成功提示"
              onClick={() => setToastMsg(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {conflict && conflict.source === 'inline' && (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-border bg-status-warning-bg p-4 text-xs text-status-warning"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                版本冲突（409）：{conflict.message}
              </span>
            </div>
            <button
              type="button"
              aria-label="关闭冲突提示"
              onClick={() => setConflict(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
          {conflict.serverRoute && (
            <p className="text-secondary">
              服务端最新状态为「{ROUTE_STATUS_LABELS[conflict.serverRoute.status]}」（版本 v
              {conflict.serverRoute.row_version}），列表已同步最新数据，请确认后再决定是否重新操作。
            </p>
          )}
        </div>
      )}

      {errorMsg && (
        <ErrorState
          title="模型路由接口响应异常"
          message={errorMsg}
          onRetry={() => void loadRoutes(page)}
        />
      )}

      {/* 3. 服务端端点与分币种成本参考岛 */}
      {!loading && view && (
        <section
          aria-label="服务端注册端点与成本参考"
          className="min-w-0 space-y-3 rounded-xl border border-border bg-surface p-5 shadow-island"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-primary">
                服务端端点目录与分币种成本元数据
              </h2>
              <p className="mt-0.5 text-xs text-secondary">
                端点引用与计费单价由服务端受控注册表下发，不同币种独立展示且不跨币种汇总，未知价格不显示为 0 元。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
              {pricingSummary.byCurrency.map((group) => {
                const sym = formatCurrencySymbol(group.currency);
                return (
                  <Badge key={group.currency} tone="accent">
                    {group.currency} 区间：输入 {sym}
                    {group.minInput}
                    {group.minInput !== group.maxInput ? `～${sym}${group.maxInput}` : ''} / 输出{' '}
                    {sym}
                    {group.minOutput}
                    {group.minOutput !== group.maxOutput ? `～${sym}${group.maxOutput}` : ''}
                  </Badge>
                );
              })}
              {pricingSummary.unknownCount > 0 && (
                <Badge tone="warning">
                  {pricingSummary.unknownCount} 个端点价格未知
                </Badge>
              )}
            </div>
          </div>

          {view.endpoints.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border bg-elevated px-4 py-5 text-center text-xs text-secondary">
              服务端暂未返回可用端点目录。
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
              {view.endpoints.map((ep) => (
                <div
                  key={ep.endpoint_ref}
                  className={cn(
                    'flex min-w-0 flex-col justify-between gap-2.5 rounded-lg border p-3.5',
                    ep.available
                      ? 'border-border bg-elevated'
                      : 'border-border bg-subtle/70 opacity-80',
                  )}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-primary">
                          {ep.label}
                        </div>
                        <div className="truncate font-mono text-xs text-muted">
                          {ep.endpoint_ref}
                        </div>
                      </div>
                      <Badge tone={ep.domain === 'local' ? 'success' : 'accent'}>
                        {ep.domain === 'local' ? (
                          <HardDrive className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Cloud className="h-3 w-3" aria-hidden="true" />
                        )}
                        {DOMAIN_LABELS[ep.domain]}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={ep.available ? 'success' : 'danger'}>
                        {ep.available ? '节点可用' : '节点不可用'}
                      </Badge>
                      {ep.capabilities.map((cap) => (
                        <Badge key={cap} tone="neutral">
                          {CAPABILITY_LABELS[cap]}
                        </Badge>
                      ))}
                    </div>

                    <div className="text-xs text-secondary">
                      <span className="text-muted">可选模型：</span>
                      <span className="font-mono">
                        {ep.models.length > 0 ? ep.models.join('、') : '未声明'}
                      </span>
                    </div>
                  </div>

                  <div className="border-t border-border pt-2 text-xs tabular-nums">
                    {ep.price ? (
                      <span className="font-mono font-medium text-primary">
                        {formatModelPrice(ep.price)}
                      </span>
                    ) : (
                      <span className="font-medium text-status-warning">
                        价格未知（服务端未配置）
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 4. 模型路由列表（Loading / Empty / Data） */}
      {loading && !view ? (
        <div
          aria-label="正在加载模型路由配置"
          className="grid grid-cols-1 gap-4 lg:grid-cols-2"
        >
          <SkeletonBlock className="h-52 w-full rounded-xl" />
          <SkeletonBlock className="h-52 w-full rounded-xl" />
        </div>
      ) : visibleRoutes.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-10 shadow-island">
          <EmptyState
            title="当前条件下暂无模型路由配置"
            description={
              canManage
                ? '可切换上方筛选条件，或点击「新建模型路由」基于服务端已注册端点创建一条路由规则。'
                : '当前筛选条件下暂无已配置的模型路由。'
            }
            actionLabel={canManage ? '新建模型路由' : undefined}
            onAction={canManage ? openCreateModal : undefined}
            icon={<Cpu className="h-5 w-5" aria-hidden="true" />}
          />
        </div>
      ) : (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleRoutes.map((route) => {
              const ep = endpointMap.get(route.endpoint_ref);
              const active = route.status === 'active';
              const isToggling = togglingRouteId === route.id;
              const isProbing = probingRouteId === route.id;
              const probeRes = probeResults[route.id];
              const probeErr = probeErrors[route.id];
              const verdict = probeRes ? formatProbeVerdict(probeRes) : null;
              const liveConfirmOpen = liveConfirmRouteId === route.id;

              return (
                <article
                  key={route.id}
                  aria-label={`模型路由 ${route.scenario}`}
                  className={cn(
                    'flex min-w-0 flex-col justify-between rounded-xl border p-5 shadow-island transition-all duration-200',
                    active
                      ? 'border-border bg-surface hover:border-border-accent'
                      : 'border-border bg-elevated/80 opacity-90',
                  )}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-primary">
                            {route.scenario}
                          </h3>
                          <Badge tone={active ? 'success' : 'neutral'}>
                            {ROUTE_STATUS_LABELS[route.status]}
                          </Badge>
                          <Badge
                            tone={
                              route.data_class === 'sensitive'
                                ? 'warning'
                                : 'accent'
                            }
                          >
                            {DATA_CLASS_LABELS[route.data_class]}
                          </Badge>
                          <Badge tone="neutral">
                            {CAPABILITY_LABELS[route.capability]}
                          </Badge>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
                          <span>优先级 #{route.priority}</span>
                          <span>·</span>
                          <span>版本 v{route.row_version}</span>
                          <span>·</span>
                          <span className="font-mono">路由 #{route.id}</span>
                        </div>
                      </div>

                      {canManage && (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={isToggling}
                          disabled={togglingRouteId !== null && !isToggling}
                          onClick={() => void handleToggleRouteStatus(route)}
                        >
                          <Power className="h-3.5 w-3.5" aria-hidden="true" />
                          {active ? '停用路由' : '重新启用'}
                        </Button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-border bg-elevated p-3 text-xs">
                      <div className="min-w-0">
                        <div className="text-muted">服务端端点与域</div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium text-primary">
                            {ep?.label ?? '未匹配注册端点'}
                          </span>
                          {ep && (
                            <Badge
                              tone={ep.domain === 'local' ? 'success' : 'accent'}
                            >
                              {DOMAIN_LABELS[ep.domain]}
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-muted">
                          {route.endpoint_ref}
                        </div>
                      </div>

                      <div className="min-w-0 border-l border-border pl-2.5">
                        <div className="text-muted">模型与单价元数据</div>
                        <div className="mt-1 truncate font-mono font-medium text-primary">
                          {route.model_name}
                        </div>
                        <div className="mt-0.5 truncate tabular-nums">
                          {ep?.price ? (
                            <span className="font-mono text-secondary">
                              {formatModelPrice(ep.price)}
                            </span>
                          ) : (
                            <span className="text-status-warning">
                              价格未知（服务端未配置）
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* 固定连通性探测结果展示（严格区分模拟验证与真实探测） */}
                    {probeRes && verdict && (
                      <div
                        className={cn(
                          'space-y-1.5 rounded-lg border p-3 text-xs',
                          verdict.tone === 'danger'
                            ? 'border-border-strong bg-status-danger-bg/50'
                            : verdict.tone === 'warning'
                              ? 'border-border-strong bg-status-warning-bg/50'
                              : verdict.tone === 'success'
                                ? 'border-border bg-status-success-bg/50'
                                : 'border-border bg-accent-subtle/60',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={verdict.tone}>
                              {verdict.badgeLabel}
                            </Badge>
                            <Badge tone="neutral">
                              模式：{verdict.modeLabel}
                            </Badge>
                          </div>
                          <span className="font-mono text-muted tabular-nums">
                            耗时：
                            {probeRes.latency_ms != null
                              ? `${probeRes.latency_ms} ms`
                              : '—'}
                          </span>
                        </div>
                        <p className="font-medium text-primary">
                          {probeRes.message}
                        </p>
                        <p className="text-secondary">{verdict.detailNote}</p>
                      </div>
                    )}

                    {/* 探测异常与同幂等键重试 */}
                    {probeErr && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-status-danger-bg px-3 py-2.5 text-xs text-status-danger"
                      >
                        <span className="min-w-0 flex-1">
                          {probeErr.message}（重试将沿用同一幂等键）
                        </span>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={isProbing}
                          onClick={() =>
                            void executeProbe(
                              route,
                              probeErr.mode,
                              probeErr.budgetBatchId,
                            )
                          }
                        >
                          <RefreshCw className="h-3 w-3" aria-hidden="true" />
                          重试探测
                        </Button>
                      </div>
                    )}

                    {/* 内联真实探测确认条（零 window.confirm，禁止自动触发云端真实调用） */}
                    {liveConfirmOpen && canManage && (
                      <div className="space-y-2.5 rounded-lg border border-border-strong bg-status-warning-bg/60 p-3 text-xs">
                        <div className="flex items-start gap-2 text-status-warning">
                          <AlertTriangle
                            className="mt-0.5 h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          <div className="space-y-1">
                            <div className="font-semibold">
                              确认发起真实通道探测（固定无敏感探测内容）
                            </div>
                            <p className="text-secondary">
                              真实探测将请求服务端配置的实际模型通道。若为云端付费端点且未获得有效付费预算批次批准，服务端将自动阻断该请求。
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <label
                            htmlFor={`budget-batch-${route.id}`}
                            className="text-secondary"
                          >
                            付费批准批次号（可选）：
                          </label>
                          <Input
                            id={`budget-batch-${route.id}`}
                            inputMode="numeric"
                            value={budgetBatchInput}
                            onChange={(e) => {
                              setBudgetBatchInput(e.target.value);
                              if (budgetInputError) setBudgetInputError(null);
                            }}
                            placeholder="例如 1001"
                            className="h-8 w-36 font-mono text-xs tabular-nums"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            loading={isProbing}
                            onClick={() => handleConfirmLiveProbe(route)}
                          >
                            确认真实探测
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={isProbing}
                            onClick={() => {
                              setLiveConfirmRouteId(null);
                              setBudgetBatchInput('');
                              setBudgetInputError(null);
                            }}
                          >
                            取消
                          </Button>
                        </div>
                        {budgetInputError && (
                          <p className="text-status-danger">{budgetInputError}</p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* 底部操作栏（无任何业务 Prompt 输入框） */}
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <div className="flex flex-wrap items-center gap-2">
                      {canManage ? (
                        <>
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={isProbing}
                            disabled={probingRouteId !== null && !isProbing}
                            onClick={() =>
                              void executeProbe(route, 'simulated', null)
                            }
                          >
                            <Radio className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                            模拟验证
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            disabled={probingRouteId !== null}
                            onClick={() => {
                              setBudgetBatchInput('');
                              setBudgetInputError(null);
                              setLiveConfirmRouteId(
                                liveConfirmOpen ? null : route.id,
                              );
                            }}
                          >
                            真实探测
                          </Button>
                        </>
                      ) : (
                        <span className="text-xs text-muted">
                          当前账号仅可查看路由配置
                        </span>
                      )}
                    </div>

                    {canManage && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openEditModal(route)}
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        编辑配置
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 text-xs text-secondary tabular-nums">
              <span>
                第 {page} / {totalPages} 页（共 {view?.total ?? 0} 条）
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1 || loading}
                onClick={() => void loadRoutes(page - 1)}
              >
                上一页
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages || loading}
                onClick={() => void loadRoutes(page + 1)}
              >
                下一页
              </Button>
            </div>
          )}
        </div>
      )}

      {/* 5. 独立复核差异展示区（未接入态与手动按 run_id 查询） */}
      <RunChecksPanel enabled={modelsEnabled} sessionKey={sessionKey} />

      {/* 6. 新建 / 编辑模型路由弹窗（严禁任何 API Key 字段） */}
      <ModalDialog
        open={editorOpen}
        onClose={() => {
          if (!saving) {
            setEditorOpen(false);
            setConflict(null);
            setEditorError(null);
          }
        }}
        title={
          editingRoute
            ? `编辑模型路由 #${editingRoute.id}（v${editingRoute.row_version}）`
            : '新建模型路由'
        }
        subtitle="仅选择服务端受控注册的端点引用与模型参数，前端不采集、不保存任何访问密钥。"
        footer={
          <>
            <Button
              variant="secondary"
              disabled={saving}
              onClick={() => {
                setEditorOpen(false);
                setConflict(null);
                setEditorError(null);
              }}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={saving}
              disabled={Boolean(conflict && conflict.source === 'modal')}
              onClick={() => void handleSaveRoute()}
            >
              {editingRoute
                ? `保存修改（v${editingRoute.row_version}）`
                : '确认创建路由'}
            </Button>
          </>
        }
      >
        <div className="space-y-3.5">
          {conflict && conflict.source === 'modal' && (
            <div
              role="alert"
              className="space-y-2.5 rounded-lg border border-border-strong bg-status-warning-bg p-3.5 text-xs"
            >
              <div className="flex items-start gap-2 font-semibold text-status-warning">
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  版本冲突（409）：{conflict.message}
                  {conflict.serverRoute
                    ? `（服务端已更新至 v${conflict.serverRoute.row_version}）`
                    : ''}
                </span>
              </div>

              {conflict.diffs.length > 0 && (
                <div className="space-y-1.5 rounded-md border border-border bg-surface p-2.5">
                  {conflict.diffs.map((d) => (
                    <div
                      key={d.field}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-medium text-primary">{d.label}</span>
                      <span className="text-secondary">
                        服务端「{d.serverValue}」 vs 本地「{d.localValue}」
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-end">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={handleLoadServerLatestIntoEditor}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  加载服务端最新版本
                </Button>
              </div>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="route-scenario-input"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                业务场景标识
              </label>
              <Input
                id="route-scenario-input"
                value={draft.scenario}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, scenario: e.target.value }))
                }
                placeholder="例如 talent_archive_parse"
                className="font-mono text-xs"
              />
            </div>

            <div>
              <label
                htmlFor="route-priority-input"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                路由优先级（数值越小越优先）
              </label>
              <Input
                id="route-priority-input"
                type="number"
                min={1}
                step={1}
                value={draft.priority}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    priority: Number(e.target.value),
                  }))
                }
                className="font-mono text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="route-dataclass-select"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                数据等级
              </label>
              <Select
                id="route-dataclass-select"
                value={draft.data_class}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    data_class: e.target.value as ModelRouteInput['data_class'],
                  }))
                }
                className="w-full text-xs"
              >
                {DATA_CLASS_OPTIONS.map((dc) => (
                  <option key={dc} value={dc}>
                    {DATA_CLASS_LABELS[dc]}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="route-capability-select"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                模型能力
              </label>
              <Select
                id="route-capability-select"
                value={draft.capability}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    capability: e.target.value as ModelRouteInput['capability'],
                  }))
                }
                className="w-full text-xs"
              >
                {CAPABILITY_OPTIONS.map((cap) => (
                  <option key={cap} value={cap}>
                    {CAPABILITY_LABELS[cap]}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label
                htmlFor="route-status-select"
                className="mb-1 block text-xs font-medium text-secondary"
              >
                启用状态
              </label>
              <Select
                id="route-status-select"
                value={draft.status}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    status: e.target.value as ModelRouteInput['status'],
                  }))
                }
                className="w-full text-xs"
              >
                {ROUTE_STATUS_OPTIONS.map((st) => (
                  <option key={st} value={st}>
                    {ROUTE_STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div>
            <label
              htmlFor="route-endpoint-select"
              className="mb-1 block text-xs font-medium text-secondary"
            >
              服务端端点引用（endpoint_ref）
            </label>
            <Select
              id="route-endpoint-select"
              value={draft.endpoint_ref}
              onChange={(e) => handleEndpointSelectionChange(e.target.value)}
              className="w-full text-xs"
            >
              <option value="">请选择服务端已注册端点</option>
              {(view?.endpoints ?? []).map((ep) => (
                <option key={ep.endpoint_ref} value={ep.endpoint_ref}>
                  {ep.label}（{ep.endpoint_ref} · {DOMAIN_LABELS[ep.domain]}
                  {ep.available ? '' : ' · 不可用'}）
                </option>
              ))}
            </Select>
          </div>

          {draft.data_class === 'sensitive' &&
            selectedEndpoint?.domain === 'cloud' && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-xs text-status-warning"
              >
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span>
                  安全提示：敏感数据仅允许在本地私有域处理，服务端将拒绝敏感数据向云端转发。
                </span>
              </div>
            )}

          <div>
            <label
              htmlFor="route-model-input"
              className="mb-1 block text-xs font-medium text-secondary"
            >
              模型名称
            </label>
            {selectedEndpoint && selectedEndpoint.models.length > 0 ? (
              <Select
                id="route-model-input"
                value={draft.model_name}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, model_name: e.target.value }))
                }
                className="w-full font-mono text-xs"
              >
                {selectedEndpoint.models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </Select>
            ) : (
              <Input
                id="route-model-input"
                value={draft.model_name}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, model_name: e.target.value }))
                }
                placeholder="例如 qwen2.5-32b-instruct"
                className="font-mono text-xs"
              />
            )}
          </div>

          {selectedEndpoint && (
            <div className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary tabular-nums">
              所选端点单价：{formatModelPrice(selectedEndpoint.price)}
            </div>
          )}

          {editorError && <ErrorState message={editorError} />}
        </div>
      </ModalDialog>
    </div>
  );
}
