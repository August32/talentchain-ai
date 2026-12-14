import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  Eye,
  FastForward,
  FlaskConical,
  Layers,
  Pause,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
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
import { pollDelay } from '@/services/contracts';
import { ApiBusinessError } from '@/services/mockServer';
import {
  DEFAULT_MOCK_RUN_ID,
  DEFAULT_SIMULATION_SCALE,
  isPayloadScopedToSpace,
  loadSimulationWorkspace,
  nextResetSpaceName,
  recordSimulationRun,
  saveSimulationWorkspace,
  simulationsApi,
  summarizeSimulationEvents,
  type CreateSimulationInput,
  type PersistedSimulationWorkspace,
  type SimulationDataMode,
  type SimulationEventItem,
  type SimulationRunDetail,
  type SimulationRunStatus,
  type SimulationScale,
} from '@/services/simulations';
import { useAuthStore } from '@/stores/authStore';
import type { TaskDetails, TaskStatus } from '@/types';

const RUN_STATUS_META: Record<
  SimulationRunStatus,
  { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }
> = {
  archived: { label: '已归档', tone: 'neutral' },
  advancing: { label: '推进中', tone: 'accent' },
  initializing: { label: '初始化中', tone: 'accent' },
  ready: { label: '已就绪', tone: 'success' },
  running: { label: '运行中', tone: 'accent' },
  paused: { label: '已暂停', tone: 'warning' },
  resetting: { label: '空间重置中', tone: 'warning' },
  completed: { label: '已完成', tone: 'success' },
  failed: { label: '执行异常', tone: 'danger' },
};

const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '待审批',
  paused: '已暂停',
  retrying: '重试中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

const EVENT_STATUS_META: Record<
  SimulationEventItem['status'],
  { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }
> = {
  completed: { label: '已生效', tone: 'success' },
  waiting_approval: { label: '待人工审批', tone: 'warning' },
  running: { label: '推进中', tone: 'accent' },
  pending: { label: '待触发', tone: 'neutral' },
  paused: { label: '已暂停', tone: 'warning' },
  failed: { label: '执行异常', tone: 'danger' },
  skipped: { label: '已跳过', tone: 'neutral' },
};

type EventFilter = 'all' | 'completed' | 'waiting_approval' | 'pending';

function formatStamp(value: string): string {
  if (!value) return '-';
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) return value;
  return new Date(parsed).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : '模拟数据服务暂不可用，请稍后重试';
}

function isUnavailableError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 404 || err.status === 503 || err.code === 50302;
  }
  return false;
}

function useModalFocusTrap(active: boolean) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!active) return;
    const dialog = root.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const trigger = document.activeElement;
    const getControls = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:enabled,input:enabled,select:enabled,textarea:enabled,a[href]',
        ),
      );
    getControls()[0]?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab') return;
      const controls = getControls();
      const first = controls[0];
      const last = controls.at(-1);
      if (
        (event.shiftKey && document.activeElement === first) ||
        (!event.shiftKey && document.activeElement === last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus();
      }
    };
  }, [active]);
  return root;
}

// Mantine UI StatsSegments (MIT) adapted with project tokens.
function ScaleBreakdownCard({ scale }: { scale: SimulationScale }) {
  const segments = [
    {
      key: 'in_service',
      label: '在职员工',
      value: scale.in_service,
      unit: '人',
      tone: 'bg-accent',
    },
    {
      key: 'candidate_pool',
      label: '外部储备',
      value: scale.candidate_pool,
      unit: '人',
      tone: 'bg-accent-cyan',
    },
    {
      key: 'policies',
      label: '企业制度',
      value: scale.policies,
      unit: '份',
      tone: 'bg-status-success',
    },
    {
      key: 'positions',
      label: '岗位模型',
      value: scale.positions,
      unit: '个',
      tone: 'bg-status-warning',
    },
    {
      key: 'departments',
      label: '组织部门',
      value: scale.departments,
      unit: '个',
      tone: 'bg-inverse',
    },
  ] as const;

  const total = Math.max(
    1,
    segments.reduce((sum, item) => sum + item.value, 0),
  );

  return (
    <section className="col-span-12 min-w-0 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-7">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-medium text-muted">
            <Database className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>合成企业数据规模构成</span>
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
              {total.toLocaleString()}
            </span>
            <span className="text-xs text-secondary">
              条主数据对象（规模可调，默认 15 部门 / 50 岗位 / 500 在职 / 1,000 储备 / 70 制度）
            </span>
          </div>
        </div>
        <Badge tone="neutral">固定种子可复现</Badge>
      </div>

      {/* Multi-segment proportional bar */}
      <div
        aria-hidden="true"
        className="mt-4 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-subtle"
      >
        {segments.map(
          (seg) =>
            seg.value > 0 && (
              <span
                key={seg.key}
                className={cn('h-full first:rounded-l-full last:rounded-r-full', seg.tone)}
                style={{ flex: seg.value }}
              />
            ),
        )}
      </div>

      {/* 5-column metric tiles */}
      <div className="mt-4 grid grid-cols-5 gap-2.5">
        {segments.map((seg) => {
          const share = ((seg.value / total) * 100).toFixed(1);
          return (
            <div
              key={seg.key}
              className="min-w-0 rounded-lg border border-border bg-elevated px-3 py-2.5"
            >
              <div className="flex items-center gap-1.5 text-xs font-medium text-secondary">
                <span className={cn('h-2 w-2 shrink-0 rounded-full', seg.tone)} aria-hidden="true" />
                <span className="truncate">{seg.label}</span>
              </div>
              <div className="mt-1.5 flex items-baseline gap-1 font-mono text-lg font-bold text-primary tabular-nums">
                <span>{seg.value.toLocaleString()}</span>
                <span className="font-sans text-xs font-normal text-muted">{seg.unit}</span>
              </div>
              <div className="mt-0.5 font-mono text-xs text-muted tabular-nums">占比 {share}%</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// Mantine UI StatsRingCard (MIT) adapted with project semantic tokens.
function CursorStatusRingCard({
  run,
  scopedTask,
}: {
  run: SimulationRunDetail;
  scopedTask: TaskDetails | null;
}) {
  const stats = summarizeSimulationEvents(run.events, run.cursor_no, run.total_events);
  const runMeta = RUN_STATUS_META[run.status] ?? RUN_STATUS_META.ready;
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const completedArc = (stats.completed / stats.total) * circumference;
  const waitingArc = (stats.waitingApproval / stats.total) * circumference;

  return (
    <section className="col-span-12 flex min-w-0 items-center justify-between gap-4 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-5">
      <div className="min-w-0 flex-1 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted">运行状态与模拟游标</span>
          <Badge tone={runMeta.tone}>{runMeta.label}</Badge>
        </div>

        <div>
          <div className="text-xs text-muted">当前虚拟时间</div>
          <div className="mt-0.5 font-mono text-xl font-bold tracking-tight text-primary tabular-nums">
            {formatStamp(run.virtual_at)}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-secondary tabular-nums">
          <span>
            当前游标{' '}
            <strong className="font-mono text-primary">
              #{run.cursor_no} / {stats.total}
            </strong>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-status-success" aria-hidden="true" />
            已生效 {stats.completed}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-status-warning" aria-hidden="true" />
            待审批 {stats.waitingApproval}
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-border-strong" aria-hidden="true" />
            待触发 {stats.upcoming}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-muted">
          <span className="rounded-md bg-elevated px-2 py-0.5 font-mono tabular-nums text-secondary">
            版本 v{run.row_version}
          </span>
          {scopedTask ? (
            <span className="rounded-md bg-accent-subtle px-2 py-0.5 font-mono tabular-nums text-accent">
              当前空间任务 #{scopedTask.task_id} · {TASK_STATUS_LABELS[scopedTask.status]}{' '}
              {scopedTask.progress}%
            </span>
          ) : (
            <span>当前空间暂无进行中后台任务</span>
          )}
        </div>
      </div>

      {/* RingProgress SVG using tokens.css variables */}
      <div className="relative flex h-24 w-24 shrink-0 items-center justify-center">
        <svg viewBox="0 0 92 92" className="h-24 w-24 -rotate-90" aria-hidden="true">
          <circle
            cx="46"
            cy="46"
            r={radius}
            fill="none"
            stroke="var(--bg-subtle)"
            strokeWidth="8"
          />
          {completedArc > 0 && (
            <circle
              cx="46"
              cy="46"
              r={radius}
              fill="none"
              stroke="var(--accent-primary)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={`${completedArc} ${circumference}`}
            />
          )}
          {waitingArc > 0 && (
            <circle
              cx="46"
              cy="46"
              r={radius}
              fill="none"
              stroke="var(--status-warning)"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={`${waitingArc} ${circumference}`}
              strokeDashoffset={-completedArc}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-mono text-base font-bold text-primary tabular-nums">
            {stats.percent}%
          </span>
          <span className="text-xs text-muted">游标进度</span>
        </div>
      </div>
    </section>
  );
}

// Mantine Timeline (MIT) adapted with precision grid-cols-[40px_1fr] track.
function EventCursorTimeline({
  run,
  filter,
  onFilterChange,
  onSelectEvent,
}: {
  run: SimulationRunDetail;
  filter: EventFilter;
  onFilterChange: (next: EventFilter) => void;
  onSelectEvent: (evt: SimulationEventItem) => void;
}) {
  const filtered = useMemo(() => {
    if (filter === 'all') return run.events;
    if (filter === 'pending') {
      return run.events.filter((evt) => evt.status === 'pending' || evt.status === 'paused');
    }
    return run.events.filter((evt) => evt.status === filter);
  }, [filter, run.events]);

  return (
    <section className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-5 py-3.5">
        <div className="flex items-center gap-2">
          <CalendarClock className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-primary">模拟业务事件游标轨道</h2>
          <Badge tone="accent" className="font-mono tabular-nums">
            当前游标 #{run.cursor_no}
          </Badge>
        </div>
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="事件状态筛选">
          {(
            [
              ['all', '全部事件'],
              ['completed', '已生效'],
              ['waiting_approval', '待审批'],
              ['pending', '待触发'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => onFilterChange(key)}
              className={cn(
                'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                filter === key
                  ? 'bg-accent text-on-accent'
                  : 'bg-surface text-secondary hover:bg-subtle hover:text-primary',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="p-6">
          <EmptyState
            title="当前筛选下暂无模拟事件"
            description="切换筛选条件或推进模拟时间后，此处将按顺序呈现事件游标与审批挂起记录。"
          />
        </div>
      ) : (
        <ol className="divide-y divide-border/40 px-5 py-4" aria-label="模拟事件时间线">
          {filtered.map((evt, index) => {
            const isCursor = evt.event_no === run.cursor_no;
            const isProgressed = evt.event_no <= run.cursor_no;
            const isFirst = index === 0;
            const isLast = index === filtered.length - 1;
            const meta = EVENT_STATUS_META[evt.status] ?? EVENT_STATUS_META.pending;
            const summaryText =
              (typeof evt.result?.summary === 'string' && evt.result.summary) ||
              (typeof evt.result?.note === 'string' && evt.result.note) ||
              (typeof evt.result?.planned === 'string' && evt.result.planned) ||
              '按固定随机种子编排的可复现业务事件';

            return (
              <li
                key={evt.id}
                data-event-no={evt.event_no}
                data-cursor={isCursor ? 'current' : undefined}
                className="grid grid-cols-[40px_1fr] items-stretch gap-2 py-1.5"
              >
                {/* Centered Mantine Timeline track column */}
                <div className="flex flex-col items-center">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'w-0.5 flex-1',
                      isFirst ? 'bg-transparent' : isProgressed ? 'bg-accent' : 'bg-border-strong',
                    )}
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border',
                      evt.status === 'completed'
                        ? 'border-status-success bg-status-success-bg text-status-success'
                        : evt.status === 'waiting_approval'
                          ? 'border-status-warning bg-status-warning-bg text-status-warning'
                          : evt.status === 'failed'
                            ? 'border-status-danger bg-status-danger-bg text-status-danger'
                            : isCursor
                              ? 'border-border-accent bg-accent-subtle text-accent'
                              : 'border-border-strong bg-elevated text-muted',
                    )}
                  >
                    {evt.status === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : evt.status === 'waiting_approval' ? (
                      <ShieldAlert className="h-3.5 w-3.5" />
                    ) : evt.status === 'failed' ? (
                      <AlertCircle className="h-3.5 w-3.5" />
                    ) : (
                      <Clock className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'w-0.5 flex-1',
                      isLast
                        ? 'bg-transparent'
                        : evt.event_no < run.cursor_no
                          ? 'bg-accent'
                          : 'bg-border-strong',
                    )}
                  />
                </div>

                {/* Event detail card */}
                <div
                  className={cn(
                    'min-w-0 rounded-lg border px-4 py-3 transition-colors',
                    isCursor
                      ? 'border-border-accent bg-accent-subtle/40'
                      : 'border-border bg-surface hover:bg-elevated',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-muted tabular-nums">
                        #{String(evt.event_no).padStart(2, '0')}
                      </span>
                      <span className="truncate text-sm font-semibold text-primary">
                        {evt.action_label}
                      </span>
                      {isCursor && <Badge tone="accent">当前游标</Badge>}
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {evt.approval_id !== null && (
                        <Badge tone="warning" className="font-mono tabular-nums">
                          待批审批单 #{evt.approval_id}
                        </Badge>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`查看事件 #${evt.event_no} 详情`}
                      onClick={() => onSelectEvent(evt)}
                    >
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                      回执详情
                    </Button>
                  </div>

                  <p className="mt-1.5 text-xs leading-relaxed text-secondary">{summaryText}</p>

                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted tabular-nums">
                    <span>虚拟时间 {formatStamp(evt.scheduled_at)}</span>
                    <span className="truncate" title={evt.business_key}>
                      业务键 {evt.business_key}
                    </span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export function SimulationManagementPanel() {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const accountKey = user ? `${user.id}:${user.username}` : 'anonymous';
  const [searchParams, setSearchParams] = useSearchParams();

  const initialMode: SimulationDataMode = searchParams.get('sim_mock') === '1' ? 'mock' : 'live';
  const dataMode = initialMode;
  const userKey = dataMode === 'mock' ? accountKey + ':mock' : accountKey;
  const [workspace, setWorkspace] = useState<PersistedSimulationWorkspace>(() =>
    loadSimulationWorkspace(userKey),
  );

  // Resolve target runId from URL first, then persisted workspace.
  const urlRunParam = Number(searchParams.get('run'));
  const urlSpaceParam = searchParams.get('space') ?? '';
  const initialRunId =
    Number.isSafeInteger(urlRunParam) && urlRunParam > 0
      ? urlRunParam
      : workspace.activeRunId;

  const [selectedRunId, setSelectedRunId] = useState<number | null>(initialRunId);
  const [lookupInput, setLookupInput] = useState(initialRunId ? String(initialRunId) : '');
  const [run, setRun] = useState<SimulationRunDetail | null>(null);
  const [scopedTask, setScopedTask] = useState<TaskDetails | null>(null);
  const [loading, setLoading] = useState(Boolean(initialRunId));
  const [busyAction, setBusyAction] = useState<'advance' | 'pause' | 'reset' | 'create' | null>(
    null,
  );
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isolationBanner, setIsolationBanner] = useState<string | null>(null);
  const [eventFilter, setEventFilter] = useState<EventFilter>('all');
  const [inspectEvent, setInspectEvent] = useState<SimulationEventItem | null>(null);

  // Modals state
  const [createOpen, setCreateOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetTargetInput, setResetTargetInput] = useState('');
  const [createForm, setCreateForm] = useState<CreateSimulationInput>({
    seed: 20261214,
    base_date: '2026-01-01',
    space: 'sim-demo-01',
    scale: { ...DEFAULT_SIMULATION_SCALE },
  });
  const [actionIdempotencyKey, setActionIdempotencyKey] = useState('');

  // Space isolation guards: increment epoch & abort previous requests whenever space or account changes.
  const activeSpaceRef = useRef<string>(urlSpaceParam || workspace.activeSpace);
  const spaceEpochRef = useRef<number>(1);
  const runAbortRef = useRef<AbortController | null>(null);
  const taskAbortRef = useRef<AbortController | null>(null);
  const taskTimerRef = useRef<number | null>(null);
  const taskPollUnchangedRef = useRef<{ version: number; unchanged: number }>({
    version: 0,
    unchanged: 0,
  });

  const createModalTrap = useModalFocusTrap(createOpen);
  const resetModalTrap = useModalFocusTrap(resetOpen);

  const stopSpacePolling = useCallback(() => {
    if (taskTimerRef.current !== null) {
      window.clearTimeout(taskTimerRef.current);
      taskTimerRef.current = null;
    }
    taskAbortRef.current?.abort();
    taskAbortRef.current = null;
    taskPollUnchangedRef.current = { version: 0, unchanged: 0 };
  }, []);

  const syncUrl = useCallback(
    (nextRunId: number | null, nextSpace: string, nextMode: SimulationDataMode) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          params.set('tab', 'simulations');
          if (nextRunId && Number.isSafeInteger(nextRunId)) {
            params.set('run', String(nextRunId));
          } else {
            params.delete('run');
          }
          if (nextSpace) {
            params.set('space', nextSpace);
          } else {
            params.delete('space');
          }
          if (nextMode === 'mock') {
            params.set('sim_mock', '1');
          } else {
            params.delete('sim_mock');
          }
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const prevSessionRef = useRef(`${token ?? ''}:${userKey}`);

  // Reset local workspace state only when user session actually changes.
  useEffect(() => {
    const nextSession = `${token ?? ''}:${userKey}`;
    if (prevSessionRef.current === nextSession) return;
    prevSessionRef.current = nextSession;
    stopSpacePolling();
    runAbortRef.current?.abort();
    spaceEpochRef.current += 1;
    const loaded = loadSimulationWorkspace(userKey);
    setWorkspace(loaded);
    const paramRun = Number(searchParams.get('run'));
    const nextId = Number.isSafeInteger(paramRun) && paramRun > 0 ? paramRun : loaded.activeRunId;
    activeSpaceRef.current = searchParams.get('space') || loaded.activeSpace;
    setSelectedRunId(nextId);
    setLookupInput(nextId ? String(nextId) : '');
    setScopedTask(null);
    if (nextId) {
      void loadRun(nextId, { expectedSpace: activeSpaceRef.current || undefined, mode: dataMode });
    } else {
      setRun(null);
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, userKey]);

  const scheduleTaskPoll = useCallback(
    (boundRun: SimulationRunDetail, boundSpace: string, boundEpoch: number, mode: SimulationDataMode) => {
      stopSpacePolling();
      const pollOnce = async () => {
        if (spaceEpochRef.current !== boundEpoch || activeSpaceRef.current !== boundSpace) {
          return;
        }
        const controller = new AbortController();
        taskAbortRef.current = controller;
        try {
          const fresh = await simulationsApi.get(boundRun.id, { signal: controller.signal, mode });
          const detail = fresh.active_task;
          if (!detail || fresh.id !== boundRun.id || fresh.space !== boundSpace) return;
          if (
            controller.signal.aborted ||
            spaceEpochRef.current !== boundEpoch ||
            activeSpaceRef.current !== boundSpace
          ) {
            return;
          }
          // Enforce space scoping if result_refs contain explicit space tag.
          const refSpaceMatch = detail.result_refs
            .map((ref) => /:space:([^:\s]+)$/.exec(ref)?.[1])
            .find(Boolean);
          if (!isPayloadScopedToSpace(refSpaceMatch, activeSpaceRef.current)) {
            return;
          }
          if (fresh.status === 'running' && detail.status === 'succeeded') {
            setNotice('模拟运行已就绪，游标与任务回执已更新。');
          }
          setRun(fresh);
          setScopedTask(detail);
          setWorkspace((prev) => {
            const updated = recordSimulationRun(prev, fresh);
            saveSimulationWorkspace(userKey, updated);
            return updated;
          });
          const prev = taskPollUnchangedRef.current;
          const nextUnchanged = prev.version === detail.row_version ? prev.unchanged + 1 : 0;
          taskPollUnchangedRef.current = { version: detail.row_version, unchanged: nextUnchanged };
          const delay = pollDelay(detail.status, nextUnchanged);
          if (delay !== null) {
            taskTimerRef.current = window.setTimeout(() => {
              void pollOnce();
            }, delay);
          }
        } catch (err) {
          if (!controller.signal.aborted && spaceEpochRef.current === boundEpoch) setErrorObj(err);
        }
      };
      void pollOnce();
    },
    [stopSpacePolling, userKey],
  );

  const loadRun = useCallback(
    async (
      runId: number,
      options: { expectedSpace?: string; mode?: SimulationDataMode; archivePrevSpace?: string | null } = {},
    ) => {
      const targetMode = options.mode ?? dataMode;
      runAbortRef.current?.abort();
      stopSpacePolling();

      const controller = new AbortController();
      runAbortRef.current = controller;
      const requestEpoch = ++spaceEpochRef.current;
      if (options.expectedSpace) {
        activeSpaceRef.current = options.expectedSpace;
      }

      setLoading(true);
      setErrorObj(null);
      try {
        const fetched = await simulationsApi.get(runId, {
          space: options.expectedSpace || undefined,
          signal: controller.signal,
          mode: targetMode,
        });
        if (controller.signal.aborted || spaceEpochRef.current !== requestEpoch) {
          return;
        }
        if (
          fetched.id !== runId ||
          (options.expectedSpace && !isPayloadScopedToSpace(fetched.space, options.expectedSpace))
        ) {
          throw new ApiBusinessError(40902, '返回的模拟运行与当前空间不匹配', 409);
        }

        activeSpaceRef.current = fetched.space;
        setRun(fetched);
        setSelectedRunId(fetched.id);
        setLookupInput(String(fetched.id));
        setScopedTask(fetched.active_task);

        setWorkspace((prev) => {
          const updated = recordSimulationRun(prev, fetched, options.archivePrevSpace);
          saveSimulationWorkspace(userKey, updated);
          return updated;
        });
        syncUrl(fetched.id, fetched.space, targetMode);

        const taskToPoll = fetched.active_task?.task_id ?? fetched.task_id;
        const shouldPoll =
          taskToPoll !== null &&
          (!fetched.active_task || pollDelay(fetched.active_task.status, 0) !== null);
        if (taskToPoll && shouldPoll) {
          scheduleTaskPoll(fetched, fetched.space, requestEpoch, targetMode);
        }
      } catch (err) {
        if (controller.signal.aborted || spaceEpochRef.current !== requestEpoch) {
          return;
        }
        setErrorObj(err);
      } finally {
        if (spaceEpochRef.current === requestEpoch) {
          setLoading(false);
        }
      }
    },
    [dataMode, scheduleTaskPoll, stopSpacePolling, syncUrl, userKey],
  );

  useEffect(() => {
    if (initialRunId) {
      void loadRun(initialRunId, {
        expectedSpace: urlSpaceParam || (initialRunId === workspace.activeRunId ? workspace.activeSpace : undefined) || undefined,
        mode: initialMode,
      });
    }
    return () => {
      spaceEpochRef.current += 1;
      stopSpacePolling();
      runAbortRef.current?.abort();
    };
    // Initial mount hydration only; explicit actions handle mode/run transitions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyMutationResult = useCallback(
    (
      nextRun: SimulationRunDetail,
      receipt: { task_id: number; status: TaskStatus; progress: number } | null,
      options: { archivePrevSpace?: string | null; successMessage: string; isolationMessage?: string },
    ) => {
      const switchedSpace = Boolean(options.archivePrevSpace && options.archivePrevSpace !== nextRun.space);
      if (switchedSpace) {
        stopSpacePolling();
        runAbortRef.current?.abort();
      }
      const nextEpoch = ++spaceEpochRef.current;
      activeSpaceRef.current = nextRun.space;
      setRun(nextRun);
      setSelectedRunId(nextRun.id);
      setLookupInput(String(nextRun.id));
      setErrorObj(null);
      setNotice(options.successMessage);
      setIsolationBanner(options.isolationMessage ?? null);

      const nextTask: TaskDetails | null =
        nextRun.active_task ??
        (receipt
          ? {
              task_id: receipt.task_id,
              status: receipt.status,
              progress: receipt.progress,
              row_version: 1,
              stage: 'simulation',
              actions: [],
              succeeded: 0,
              failed: 0,
              unexecuted: 0,
              result_refs: [`simulation:${nextRun.id}:space:${nextRun.space}`],
              error_code: null,
            }
          : null);
      setScopedTask(nextTask);

      setWorkspace((prev) => {
        const updated = recordSimulationRun(prev, nextRun, options.archivePrevSpace);
        saveSimulationWorkspace(userKey, updated);
        return updated;
      });
      syncUrl(nextRun.id, nextRun.space, dataMode);

      if (nextTask && pollDelay(nextTask.status, 0) !== null) {
        scheduleTaskPoll(nextRun, nextRun.space, nextEpoch, dataMode);
      }
    },
    [dataMode, scheduleTaskPoll, stopSpacePolling, syncUrl, userKey],
  );

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(lookupInput.trim());
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      setErrorObj(new ApiBusinessError(40001, '请输入有效的正整数运行编号', 400));
      return;
    }
    setNotice(null);
    setIsolationBanner(null);
    setRun(null);
    void loadRun(parsed, { mode: dataMode });
  };

  const handleSwitchSpace = (targetSpace: string) => {
    const record = workspace.spaces[targetSpace];
    if (!record || targetSpace === run?.space) return;
    const prevSpace = run?.space ?? activeSpaceRef.current;
    stopSpacePolling();
    runAbortRef.current?.abort();
    spaceEpochRef.current += 1;
    setRun(null);
    activeSpaceRef.current = targetSpace;
    setScopedTask(null);
    setNotice(null);
    setIsolationBanner(
      `已切换至空间「${targetSpace}」（运行 #${record.runId}），已停止接收旧空间「${prevSpace}」的任务更新。`,
    );
    void loadRun(record.runId, { expectedSpace: targetSpace, mode: dataMode });
  };

  const handleCreateRun = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyAction) return;
    const origin = spaceEpochRef.current;
    setBusyAction('create');
    setErrorObj(null);
    const key = actionIdempotencyKey || crypto.randomUUID();
    setActionIdempotencyKey(key);
    try {
      const res = await simulationsApi.create(createForm, key, dataMode);
      if (origin !== spaceEpochRef.current) return;
      setCreateOpen(false);
      setActionIdempotencyKey('');
      applyMutationResult(res.run, res.task, {
        archivePrevSpace: run?.space ?? null,
        successMessage: `已受理模拟运行 #${res.run.id}（空间 ${res.run.space}，随机种子 ${res.run.seed}）。`,
      });
    } catch (err) {
      if (origin === spaceEpochRef.current) setErrorObj(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handleAdvance = async () => {
    if (!run || busyAction) return;
    const origin = spaceEpochRef.current;
    setBusyAction('advance');
    setErrorObj(null);
    const key = crypto.randomUUID();
    try {
      const res = await simulationsApi.act(
        run.id,
        run.row_version,
        { action: 'advance' },
        key,
        dataMode,
      );
      if (origin !== spaceEpochRef.current) return;
      applyMutationResult(res.run, res.task, {
        successMessage: res.run.status === 'advancing' ? '推进任务已受理。' : `模拟游标已推进至 #${res.run.cursor_no}（虚拟时间 ${formatStamp(res.run.virtual_at)}）。`,
      });
    } catch (err) {
      if (origin === spaceEpochRef.current) setErrorObj(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePause = async () => {
    if (!run || busyAction) return;
    const origin = spaceEpochRef.current;
    setBusyAction('pause');
    setErrorObj(null);
    const key = crypto.randomUUID();
    try {
      const res = await simulationsApi.act(
        run.id,
        run.row_version,
        { action: 'pause' },
        key,
        dataMode,
      );
      if (origin !== spaceEpochRef.current) return;
      applyMutationResult(res.run, res.task, {
        successMessage: `模拟运行 #${res.run.id} 已暂停，新事件投递已停止，已提交动作按回执核对。`,
      });
    } catch (err) {
      if (origin === spaceEpochRef.current) setErrorObj(err);
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetSpace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!run || busyAction) return;
    const origin = spaceEpochRef.current;
    setBusyAction('reset');
    setErrorObj(null);
    const prevSpace = run.space;
    const prevRunId = run.id;
    const targetSpace = resetTargetInput.trim() || run.reset_target_space || nextResetSpaceName(prevSpace);
    const key = actionIdempotencyKey || crypto.randomUUID();
    setActionIdempotencyKey(key);
    try {
      const res = await simulationsApi.act(
        run.id,
        run.row_version,
        { action: 'reset', target_space: targetSpace },
        key,
        dataMode,
      );
      if (origin !== spaceEpochRef.current) return;
      setResetOpen(false);
      setActionIdempotencyKey('');
      applyMutationResult(res.run, res.task, {
        archivePrevSpace: prevSpace,
        successMessage: `已受理重置，新隔离空间「${res.run.space}」（新运行 #${res.run.id}）。`,
        isolationMessage: `空间隔离已生效：旧空间「${prevSpace}」（运行 #${prevRunId}）的审批与审计记录保留归档，旧空间队列与后台任务不再投递至新空间「${res.run.space}」。`,
      });
    } catch (err) {
      if (origin === spaceEpochRef.current) setErrorObj(err);
    } finally {
      setBusyAction(null);
    }
  };

  const enableIsolatedMock = () => syncUrl(DEFAULT_MOCK_RUN_ID, '', 'mock');

  const exitIsolatedMock = () => {
    const live = loadSimulationWorkspace(accountKey);
    syncUrl(live.activeRunId, live.activeSpace || '', 'live');
  };

  const nextScheduledEvent = useMemo(() => {
    if (!run) return null;
    return run.events.find((evt) => evt.event_no > run.cursor_no) ?? null;
  }, [run]);

  const spaceList = useMemo(
    () =>
      Object.values(workspace.spaces).sort((a, b) =>
        a.space === run?.space ? -1 : b.space === run?.space ? 1 : b.runId - a.runId,
      ),
    [run?.space, workspace.spaces],
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* Top Synthetic Source Banner & Run Recovery / Space Switcher */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-island">
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">
                  <FlaskConical className="h-3 w-3" aria-hidden="true" />
                  合成数据来源声明
                </Badge>
                {run && (
                  <Badge tone="neutral" className="font-mono tabular-nums">
                    当前空间 · {run.space}
                  </Badge>
                )}
                <Badge tone="success">普通业务页面保持正常业务文案</Badge>
                {dataMode === 'mock' && (
                  <Badge tone="warning">隔离测试 Mock 沙箱（仅本地验证）</Badge>
                )}
              </div>

              <h2 className="text-base font-semibold text-primary">
                {run
                  ? `${run.enterprise_name} · 运行 #${run.id}`
                  : '合成企业模拟运行与空间隔离控制台'}
              </h2>
              <p className="text-xs leading-relaxed text-secondary">
                {run
                  ? `${run.source_label}。${run.dataset_isolation}。`
                  : '在管理后台统一核验合成企业来源、固定随机种子、数据规模、虚拟时间游标与重置空间目标；支持关闭页面后按原运行编号回查。'}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {dataMode === 'mock' && (
                <Button variant="secondary" size="sm" onClick={exitIsolatedMock}>
                  退出 Mock 返回真实接口
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={Boolean(run && dataMode === "live" && run.status !== "failed")}
                onClick={() => {
                  setActionIdempotencyKey(crypto.randomUUID());
                  setCreateForm((prev) => ({
                    ...prev,
                    space: run ? nextResetSpaceName(run.space) : 'sim-demo-01',
                  }));
                  setCreateOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                新建模拟运行
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            {run ? (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted tabular-nums">
                <span>随机种子 {run.seed}</span>
                <span>基准日期 {run.base_date}</span>
                <span>生成器 {run.generator_version}</span>
                <span>词典 {run.dictionary_version}</span>
                <span>最近同步 {formatStamp(run.updated_at)}</span>
              </div>
            ) : (
              <span className="text-xs text-muted">
                输入历史运行编号可立即回查原运行状态与游标进度
              </span>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {/* Run ID recovery lookup */}
              <form onSubmit={handleLookupSubmit} className="flex items-center gap-1.5">
                <Input
                  aria-label="运行编号回查"
                  value={lookupInput}
                  onChange={(e) => setLookupInput(e.target.value)}
                  placeholder="输入运行编号回查..."
                  className="h-8 w-36 font-mono text-xs tabular-nums"
                />
                <Button type="submit" variant="secondary" size="sm" loading={loading}>
                  {!loading && <Search className="h-3.5 w-3.5" aria-hidden="true" />}
                  查询运行
                </Button>
              </form>

              {/* Space Switcher */}
              {spaceList.length > 0 && (
                <Select
                  aria-label="切换隔离空间"
                  value={run?.space ?? workspace.activeSpace}
                  onChange={(e) => handleSwitchSpace(e.target.value)}
                  className="h-8 text-xs"
                >
                  {spaceList.map((item) => (
                    <option key={item.space} value={item.space}>
                      {item.space} · 运行 #{item.runId}
                      {item.archived ? '（已归档）' : '（当前）'}
                    </option>
                  ))}
                </Select>
              )}

              {run && (
                <Button
                  variant="secondary"
                  size="sm"
                  loading={loading}
                  onClick={() => void loadRun(run.id, { expectedSpace: run.space, mode: dataMode })}
                >
                  {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                  刷新状态
                </Button>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* Notice & Space Isolation Status Banners */}
      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              aria-label="关闭提示"
              onClick={() => setNotice(null)}
              className="cursor-pointer opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {isolationBanner && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-border-accent bg-accent-subtle px-4 py-2.5 text-xs font-medium text-accent"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isolationBanner}</span>
          </div>
          <button
            type="button"
            aria-label="关闭隔离提示"
            onClick={() => setIsolationBanner(null)}
            className="cursor-pointer opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Error State with explicit opt-in Mock when backend S2-01 is unavailable */}
      {Boolean(errorObj) && (
        <div className="space-y-3">
          <ErrorState
            title="模拟运行数据加载或操作失败"
            message={errorMessageOf(errorObj)}
            onRetry={
              selectedRunId
                ? () => void loadRun(selectedRunId, { mode: dataMode })
                : () => setErrorObj(null)
            }
          />
          {dataMode === 'live' && isUnavailableError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-elevated px-4 py-3 text-xs text-secondary">
              <span>
                若后端模拟接口（S2-01）尚未接入当前环境，可显式切换至隔离测试 Mock
                沙箱演练界面交互；正式接口错误不会自动回退模拟数据。
              </span>
              <Button variant="secondary" size="sm" onClick={enableIsolatedMock}>
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                启用隔离测试 Mock
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Loading Skeleton */}
      {loading && !run ? (
        <div aria-label="正在加载模拟运行" className="space-y-4">
          <div className="grid grid-cols-12 gap-4">
            <SkeletonBlock className="col-span-12 h-40 rounded-xl lg:col-span-7" />
            <SkeletonBlock className="col-span-12 h-40 rounded-xl lg:col-span-5" />
          </div>
          <div className="grid grid-cols-12 gap-4">
            <SkeletonBlock className="col-span-12 h-80 rounded-xl lg:col-span-4" />
            <SkeletonBlock className="col-span-12 h-80 rounded-xl lg:col-span-8" />
          </div>
        </div>
      ) : !run ? (
        <div className="rounded-xl border border-border bg-surface p-6 shadow-island">
          <EmptyState
            title="尚未选择或创建合成企业模拟运行"
            description="输入已有运行编号即可恢复查询原运行，或点击新建模拟运行按随机种子生成独立演示空间；后端接口未就绪时也可显式开启隔离测试 Mock。"
            actionLabel="新建模拟运行"
            onAction={() => {
              setActionIdempotencyKey(crypto.randomUUID());
              setCreateOpen(true);
            }}
          />
          {dataMode === 'live' && !isUnavailableError(errorObj) && (
            <div className="mt-4 flex justify-center">
              <Button variant="ghost" size="sm" onClick={enableIsolatedMock}>
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                接口尚未就绪？打开隔离测试 Mock 预览
              </Button>
            </div>
          )}
        </div>
      ) : (
        <>
          {/* Module 1: Mantine UI StatsSegments + StatsRingCard */}
          <div className="grid grid-cols-12 gap-4">
            <ScaleBreakdownCard scale={run.scale} />
            <CursorStatusRingCard run={run} scopedTask={scopedTask} />
          </div>

          {/* Module 2: Left Space/Cursor Control Anchor + Right Mantine Timeline */}
          <div className="grid grid-cols-12 items-start gap-4">
            <div className="col-span-12 min-w-0 space-y-4 lg:col-span-4">
              {/* Control Deck A: Time Advance & Pause */}
              <section className="rounded-xl border border-border bg-surface p-5 shadow-island">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                    <FastForward className="h-4 w-4 text-accent" aria-hidden="true" />
                    <span>虚拟时间推进与暂停控制</span>
                  </div>
                  <Badge tone="neutral" className="font-mono tabular-nums">
                    游标 #{run.cursor_no}
                  </Badge>
                </div>

                <div className="mt-3 rounded-lg border border-border bg-elevated p-3 text-xs">
                  <div className="flex items-center justify-between text-muted">
                    <span>下一预定事件</span>
                    <span className="font-mono tabular-nums">
                      {nextScheduledEvent ? `#${nextScheduledEvent.event_no}` : '已达末尾'}
                    </span>
                  </div>
                  <div className="mt-1 font-medium text-primary">
                    {nextScheduledEvent
                      ? nextScheduledEvent.action_label
                      : '暂无可推进的事件'}
                  </div>
                  {nextScheduledEvent && (
                    <div className="mt-1 font-mono text-muted tabular-nums">
                      计划时间 {formatStamp(nextScheduledEvent.scheduled_at)}
                    </div>
                  )}
                </div>

                <div className="mt-3.5 space-y-2.5">
                  每次推进一个业务事件

                  <div className="grid grid-cols-2 gap-2.5">
                    <Button
                      variant="primary"
                      loading={busyAction === 'advance'}
                      disabled={Boolean(busyAction) || !nextScheduledEvent || !['running', 'paused', 'ready'].includes(run.status)}
                      onClick={() => void handleAdvance()}
                    >
                      <FastForward className="h-3.5 w-3.5" aria-hidden="true" />
                      推进模拟时间
                    </Button>
                    <Button
                      variant="secondary"
                      loading={busyAction === 'pause'}
                      disabled={
                        Boolean(busyAction) ||
                        run.status === 'paused' ||
                        !['running', 'ready', 'advancing'].includes(run.status)
                      }
                      onClick={() => void handlePause()}
                    >
                      <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      暂停模拟
                    </Button>
                  </div>
                </div>

                <p className="mt-3 rounded-lg bg-status-warning-bg px-3 py-2 text-xs leading-relaxed text-status-warning">
                  档案合并、职级调整与测训派发等敏感事件在推进后保留人工审批挂起态，不跳过确认直接生效。
                </p>
              </section>

              {/* Control Deck B: Reset Target & Space Isolation Dark Anchor */}
              <section className="overflow-hidden rounded-xl border border-border-strong bg-surface shadow-island">
                <div className="flex items-center justify-between gap-2 bg-inverse px-5 py-3 text-on-inverse">
                  <div className="flex items-center gap-2 text-xs font-semibold">
                    <Layers className="h-4 w-4" aria-hidden="true" />
                    <span>重置目标与空间隔离</span>
                  </div>
                  <span className="font-mono text-xs opacity-90">隔离保护开启</span>
                </div>

                <div className="space-y-3 p-5 text-xs">
                  <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 rounded-lg border border-border bg-elevated p-3">
                    <div className="min-w-0">
                      <div className="text-muted">当前空间</div>
                      <div className="mt-0.5 truncate font-mono font-semibold text-primary">
                        {run.space}
                      </div>
                      <div className="font-mono text-muted tabular-nums">运行 #{run.id}</div>
                    </div>
                    <ArrowRight className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-muted">重置目标新空间</div>
                      <div className="mt-0.5 truncate font-mono font-semibold text-accent">
                        {run.reset_target_space}
                      </div>
                      <div className="text-muted">新建独立空间</div>
                    </div>
                  </div>

                  <ul className="space-y-1.5 text-secondary">
                    <li className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-success" aria-hidden="true" />
                      <span>重置仅创建并切换新空间，保留旧空间审批与审计轨迹。</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-status-success" aria-hidden="true" />
                      <span>切换空间后立即中止旧轮询，旧任务不会投递到新空间。</span>
                    </li>
                  </ul>

                  <Button
                    variant="destructive"
                    className="w-full"
                    disabled={Boolean(busyAction) || ['archived','initializing','failed'].includes(run.status)}
                    onClick={() => {
                      setActionIdempotencyKey(crypto.randomUUID());
                      setResetTargetInput(run.reset_target_space || nextResetSpaceName(run.space));
                      setResetOpen(true);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    重置至新空间
                  </Button>
                </div>
              </section>

              {/* Control Deck C: Space-Isolated Background Task Receipt */}
              <section className="rounded-xl border border-border bg-surface p-5 shadow-island">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                    <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    <span>当前空间后台任务回执</span>
                  </div>
                  <span className="font-mono text-xs text-muted">{run.space}</span>
                </div>

                {scopedTask ? (
                  <div className="mt-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-primary tabular-nums">
                        任务 #{scopedTask.task_id}
                      </span>
                      <Badge
                        tone={
                          scopedTask.status === 'succeeded'
                            ? 'success'
                            : scopedTask.status === 'failed'
                              ? 'danger'
                              : scopedTask.status === 'waiting_approval' ||
                                  scopedTask.status === 'paused'
                                ? 'warning'
                                : 'accent'
                        }
                      >
                        {TASK_STATUS_LABELS[scopedTask.status]} · {scopedTask.progress}%
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-3 font-mono text-secondary tabular-nums">
                      <span>成功 {scopedTask.succeeded}</span>
                      <span>失败 {scopedTask.failed}</span>
                      <span>未执行 {scopedTask.unexecuted}</span>
                    </div>
                    <div
                      aria-hidden="true"
                      className="flex h-1.5 overflow-hidden rounded-full bg-subtle"
                    >
                      {scopedTask.succeeded > 0 && (
                        <span className="bg-status-success" style={{ flex: scopedTask.succeeded }} />
                      )}
                      {scopedTask.failed > 0 && (
                        <span className="bg-status-danger" style={{ flex: scopedTask.failed }} />
                      )}
                      {scopedTask.unexecuted > 0 && (
                        <span className="bg-border-strong" style={{ flex: scopedTask.unexecuted }} />
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="mt-2.5 text-xs text-muted">
                    当前空间暂无关联任务回执，其他旧空间任务已按空间隔离过滤。
                  </p>
                )}
              </section>
            </div>

            {/* Right 8 columns: Mantine Timeline Event Track */}
            <EventCursorTimeline
              run={run}
              filter={eventFilter}
              onFilterChange={setEventFilter}
              onSelectEvent={setInspectEvent}
            />
          </div>
        </>
      )}

      {/* Modal: Create New Simulation Run */}
      <div ref={createModalTrap}>
        <ModalDialog
          open={createOpen}
          onClose={() => {
            if (!busyAction) setCreateOpen(false);
          }}
          title="新建合成企业模拟运行"
          subtitle="按固定随机种子与可调规模生成独立演示空间（与异常样本集、冻结评测集隔离）"
          maxWidthClass="max-w-lg"
        >
          <form onSubmit={(e) => void handleCreateRun(e)} className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <label className="block font-medium text-secondary">
                随机种子（Seed）
                <Input
                  type="number"
                  min={0} max={Number.MAX_SAFE_INTEGER}
                  required
                  value={createForm.seed}
                  onChange={(e) =>
                    setCreateForm((prev) => ({ ...prev, seed: Number(e.target.value) }))
                  }
                  className="mt-1 font-mono tabular-nums"
                />
              </label>
              <label className="block font-medium text-secondary">
                模拟基准日期
                <Input
                  type="date" min="2000-01-01" max="2099-12-31"
                  required
                  value={createForm.base_date}
                  onChange={(e) =>
                    setCreateForm((prev) => ({ ...prev, base_date: e.target.value }))
                  }
                  className="mt-1 font-mono tabular-nums"
                />
              </label>
            </div>

            {dataMode === 'mock' && (<label className="block font-medium text-secondary">
              目标隔离空间标识
              <Input
                value={createForm.space ?? ''}
                onChange={(e) => setCreateForm((prev) => ({ ...prev, space: e.target.value }))}
                placeholder="如：sim-demo-01"
                className="mt-1 font-mono"
              />
            </label>)}

            <div className="space-y-2 rounded-lg border border-border bg-elevated p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-primary">数据规模配置</span>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setCreateForm((prev) => ({ ...prev, scale: { ...DEFAULT_SIMULATION_SCALE } }))
                    }
                  >
                    标准默认规模
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setCreateForm((prev) => ({
                        ...prev,
                        scale: {
                          departments: 5,
                          positions: 15,
                          in_service: 60,
                          candidate_pool: 120,
                          policies: 20,
                        },
                      }))
                    }
                  >
                    轻量联调规模
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    ['departments', '部门数'],
                    ['positions', '岗位数'],
                    ['in_service', '在职人数'],
                    ['candidate_pool', '储备人数'],
                    ['policies', '制度份数'],
                  ] as const
                ).map(([fieldKey, label]) => (
                  <label key={fieldKey} className="block text-secondary">
                    {label}
                    <Input
                      type="number"
                      min={fieldKey === 'candidate_pool' ? 0 : fieldKey === 'positions' ? createForm.scale.departments : 1}
                      max={{ departments: 30, positions: 150, in_service: 2000, candidate_pool: 4000, policies: 140 }[fieldKey]}
                      required
                      value={createForm.scale[fieldKey]}
                      onChange={(e) =>
                        setCreateForm((prev) => ({
                          ...prev,
                          scale: {
                            ...prev.scale,
                            [fieldKey]: Number(e.target.value),
                          },
                        }))
                      }
                      className="mt-1 h-8 font-mono text-xs tabular-nums"
                    />
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={busyAction === 'create'}
                onClick={() => setCreateOpen(false)}
              >
                取消
              </Button>
              <Button type="submit" variant="primary" loading={busyAction === 'create'}>
                确认生成模拟运行
              </Button>
            </div>
          </form>
        </ModalDialog>
      </div>

      {/* Modal: Reset to New Isolated Space Confirmation */}
      <div ref={resetModalTrap}>
        <ModalDialog
          open={resetOpen && Boolean(run)}
          onClose={() => {
            if (!busyAction) setResetOpen(false);
          }}
          title="确认重置并切换至新隔离空间"
          subtitle="重置将创建新的独立数据空间并立即隔离旧空间后台任务"
          maxWidthClass="max-w-lg"
        >
          {run && (
            <form onSubmit={(e) => void handleResetSpace(e)} className="space-y-4 text-xs">
              <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 rounded-lg border border-border bg-elevated p-3.5">
                <div>
                  <div className="text-muted">当前待归档空间</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-primary">
                    {run.space}
                  </div>
                  <div className="font-mono text-muted tabular-nums">
                    运行 #{run.id} · 游标 #{run.cursor_no}
                  </div>
                </div>
                <ArrowRight className="h-4 w-4 text-accent" aria-hidden="true" />
                <div>
                  <div className="text-muted">新建重置目标空间</div>
                  <div className="mt-0.5 font-mono text-sm font-semibold text-accent">
                    {resetTargetInput || run.reset_target_space}
                  </div>
                  <div className="text-muted">独立重建 · 种子 {run.seed}</div>
                </div>
              </div>

              {dataMode === 'mock' && (<label className="block font-medium text-secondary">
                重置目标空间标识
                <Input
                  required
                  value={resetTargetInput}
                  onChange={(e) => setResetTargetInput(e.target.value)}
                  className="mt-1 font-mono"
                />
              </label>)}

              <p className="rounded-lg bg-status-warning-bg p-3 leading-relaxed text-status-warning">
                确认后将切换到新空间，旧空间「{run.space}」的历史审批和审计记录仍会保留归档，旧队列中的未完成任务不会投递到新空间。
              </p>

              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busyAction === 'reset'}
                  onClick={() => setResetOpen(false)}
                >
                  取消
                </Button>
                <Button type="submit" variant="destructive" loading={busyAction === 'reset'}>
                  确认重置并切换空间
                </Button>
              </div>
            </form>
          )}
        </ModalDialog>
      </div>

      {/* Drawer: Inspect Simulation Event Receipt */}
      <SlideOverDrawer
        open={Boolean(inspectEvent)}
        onClose={() => setInspectEvent(null)}
        title={inspectEvent ? `事件回执详情 · #${inspectEvent.event_no}` : '事件回执详情'}
        subtitle={inspectEvent?.action_label}
        widthClass="max-w-xl"
      >
        {inspectEvent && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-elevated p-4">
              <div>
                <div className="text-muted">事件序号</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-primary tabular-nums">
                  #{inspectEvent.event_no}
                </div>
              </div>
              <div>
                <div className="text-muted">当前状态</div>
                <div className="mt-1">
                  <Badge tone={EVENT_STATUS_META[inspectEvent.status].tone}>
                    {EVENT_STATUS_META[inspectEvent.status].label}
                  </Badge>
                </div>
              </div>
              <div>
                <div className="text-muted">预定虚拟时间</div>
                <div className="mt-0.5 font-mono text-primary tabular-nums">
                  {formatStamp(inspectEvent.scheduled_at)}
                </div>
              </div>
              <div>
                <div className="text-muted">关联人工审批单</div>
                <div className="mt-0.5 font-mono text-primary tabular-nums">
                  {inspectEvent.approval_id !== null
                    ? `审批单 #${inspectEvent.approval_id}（待 HR 确认）`
                    : inspectEvent.status === 'waiting_approval' ? '已提交至当前空间，待 HR 确认'
                    : inspectEvent.requires_approval
                      ? '推进后生成待审批单'
                      : '无需审批'}
                </div>
              </div>
              <div className="col-span-2">
                <div className="text-muted">稳定业务键</div>
                <div className="mt-0.5 break-all font-mono text-primary">
                  {inspectEvent.business_key}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="font-semibold text-primary">结构化回执摘要</div>
              <pre className="sql-terminal overflow-x-auto rounded-lg p-4 font-mono text-xs leading-relaxed">
                {JSON.stringify(inspectEvent.result ?? {}, null, 2)}
              </pre>
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}
