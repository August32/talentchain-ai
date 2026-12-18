import {
  AlertTriangle,
  CheckCircle2,
  Database,
  Eye,
  FileDiff,
  FileSearch,
  Filter,
  FlaskConical,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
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
import { ApiBusinessError } from '@/services/errors';
import {
  DEFAULT_QUALITY_SPACES,
  QUALITY_CATEGORIES,
  emptyCategoryCounts,
  formatObjectType,
  isQualityPayloadScopedToSpace,
  qualityApi,
  type QualityCategory,
  type QualityDataMode,
  type QualityIssueItem,
  type QualityIssueStatus,
  type QualityIssuesPage,
  type QualitySeverity,
} from '@/services/quality';
import { loadSimulationWorkspace } from '@/services/simulations';
import { useAuthStore } from '@/stores/authStore';
import type { TaskDetails, TaskStatus } from '@/types';

const STATUS_META: Record<
  QualityIssueStatus,
  { label: string; tone: 'neutral' | 'accent' | 'success' | 'warning' | 'danger' }
> = {
  open: { label: '待处理', tone: 'warning' },
  draft_created: { label: '已生成草稿', tone: 'accent' },
  reviewed: { label: '已复核', tone: 'success' },
  resolved: { label: '已闭环', tone: 'success' },
  ignored: { label: '已忽略', tone: 'neutral' },
};

const SEVERITY_META: Record<
  QualitySeverity,
  { label: string; tone: 'danger' | 'warning' | 'neutral' }
> = {
  high: { label: '高危', tone: 'danger' },
  medium: { label: '中危', tone: 'warning' },
  low: { label: '低危', tone: 'neutral' },
};

const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '扫描中',
  waiting_approval: '待审批',
  paused: '已暂停',
  retrying: '重试中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};

function formatTime(value: string | null | undefined): string {
  if (!value) return '尚未扫描';
  const ts = Date.parse(value);
  if (Number.isNaN(ts)) return value;
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : '数据质量服务暂不可用，请稍后重试';
}

function isUnavailableError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 404 || err.status === 503 || err.code === 50302;
  }
  return false;
}

function isForbiddenError(err: unknown): boolean {
  if (err instanceof ApiBusinessError) {
    return err.status === 403 || err.code === 40301;
  }
  return false;
}

// Mantine UI StatsSegments (MIT) adapted for FR-711 6-category anomaly breakdown & interactive filtering.
function QualityOverviewSegments({
  pageData,
  selectedCategory,
  onSelectCategory,
}: {
  pageData: QualityIssuesPage | null;
  selectedCategory: QualityCategory | '';
  onSelectCategory: (next: QualityCategory | '') => void;
}) {
  const summary = pageData?.summary;
  const byCategory = summary?.by_category ?? emptyCategoryCounts();
  const totalIssues = summary?.total ?? 0;
  const segmentTotal = Math.max(
    1,
    QUALITY_CATEGORIES.reduce((sum, c) => sum + (byCategory[c.key] ?? 0), 0),
  );

  return (
    <div className="grid grid-cols-12 gap-4">
      {/* Left 4 cols: Summary KPIs */}
      <section className="col-span-12 grid min-w-0 grid-cols-2 gap-3 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-4">
        <div className="rounded-lg border border-border bg-elevated px-3.5 py-3">
          <div className="text-xs font-medium text-muted">异常总数</div>
          <div className="mt-1 font-mono text-2xl font-bold text-primary tabular-nums">
            {summary ? summary.total.toLocaleString() : '-'}
          </div>
          <div className="mt-0.5 text-xs text-secondary">覆盖六大质量规则</div>
        </div>
        <div className="rounded-lg border border-border bg-elevated px-3.5 py-3">
          <div className="text-xs font-medium text-muted">高危待处理</div>
          <div className="mt-1 font-mono text-2xl font-bold text-status-danger tabular-nums">
            {summary ? summary.high_severity_count.toLocaleString() : '-'}
          </div>
          <div className="mt-0.5 text-xs text-secondary">优先核查证据</div>
        </div>
        <div className="rounded-lg border border-border bg-elevated px-3.5 py-3">
          <div className="text-xs font-medium text-muted">待处理异常</div>
          <div className="mt-1 font-mono text-2xl font-bold text-status-warning tabular-nums">
            {summary ? summary.open_count.toLocaleString() : '-'}
          </div>
          <div className="mt-0.5 text-xs text-secondary">尚未生成草稿</div>
        </div>
        <div className="rounded-lg border border-border bg-elevated px-3.5 py-3">
          <div className="text-xs font-medium text-muted">已生成修复草稿</div>
          <div className="mt-1 font-mono text-2xl font-bold text-accent tabular-nums">
            {summary ? summary.draft_count.toLocaleString() : '-'}
          </div>
          <div className="mt-0.5 text-xs text-secondary">源数据零直接修改</div>
        </div>
      </section>

      {/* Right 8 cols: Mantine StatsSegments 6-category interactive filter deck */}
      <section className="col-span-12 min-w-0 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-8">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-primary">
            <Filter className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span>六类质量异常分布与快捷筛选</span>
          </div>
          <div className="flex items-center gap-2">
            {selectedCategory && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSelectCategory('')}
              >
                查看全部分类
              </Button>
            )}
            <Badge tone="neutral" className="font-mono tabular-nums">
              命中 {totalIssues} 项
            </Badge>
          </div>
        </div>

        {/* Multi-segment horizontal breakdown bar */}
        <div
          aria-hidden="true"
          className="mt-3 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-subtle"
        >
          {totalIssues > 0 &&
            QUALITY_CATEGORIES.map((cat) => {
              const count = byCategory[cat.key] ?? 0;
              if (count <= 0) return null;
              return (
                <span
                  key={cat.key}
                  className={cn('h-full first:rounded-l-full last:rounded-r-full', cat.barTone)}
                  style={{ flex: count }}
                />
              );
            })}
        </div>

        {/* 6 clickable category cards */}
        <div className="mt-3.5 grid grid-cols-3 gap-2.5 xl:grid-cols-6" role="group" aria-label="六类异常分类筛选">
          {QUALITY_CATEGORIES.map((cat) => {
            const count = byCategory[cat.key] ?? 0;
            const active = selectedCategory === cat.key;
            const share = totalIssues > 0 ? Math.round((count / segmentTotal) * 100) : 0;
            return (
              <button
                key={cat.key}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectCategory(active ? '' : cat.key)}
                className={cn(
                  'min-w-0 cursor-pointer rounded-lg border px-3 py-2.5 text-left transition-colors',
                  active
                    ? 'border-border-accent bg-accent-subtle/50 shadow-xs'
                    : 'border-border bg-elevated hover:border-border-strong hover:bg-surface',
                )}
              >
                <div className="flex items-center gap-1.5 text-xs font-medium text-secondary">
                  <span className={cn('h-2 w-2 shrink-0 rounded-full', cat.barTone)} aria-hidden="true" />
                  <span className="truncate">{cat.shortLabel}</span>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-1">
                  <span className="font-mono text-lg font-bold text-primary tabular-nums">
                    {count}
                  </span>
                  <span className="font-mono text-xs text-muted tabular-nums">{share}%</span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}

// Module 2: Wide SlideOverDrawer with Evidence Drill-down + Before/After Diff Table + Draft Generation
function IssueEvidenceDrawer({
  issue,
  activeSpace,
  creatingDraft,
  draftError,
  onClose,
  onCreateDraft,
}: {
  issue: QualityIssueItem | null;
  activeSpace: string;
  creatingDraft: boolean;
  draftError: string | null;
  onClose: () => void;
  onCreateDraft: (item: QualityIssueItem, reason: string) => void;
}) {
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    setOnlyChanged(false);
    setReason('');
  }, [issue?.id]);

  const diffFields = useMemo(() => {
    const all = issue?.repair_draft?.diff_fields ?? [];
    return onlyChanged ? all.filter((f) => f.changed) : all;
  }, [issue, onlyChanged]);

  const changedCount = useMemo(
    () => (issue?.repair_draft?.diff_fields ?? []).filter((f) => f.changed).length,
    [issue],
  );

  const categoryMeta = issue
    ? QUALITY_CATEGORIES.find((c) => c.key === issue.category)
    : null;
  const alreadyDrafted = Boolean(issue && (issue.status === 'draft_created' || issue.draft_id));
  const crossSpaceMismatch = Boolean(issue && issue.space !== activeSpace);

  return (
    <SlideOverDrawer
      open={Boolean(issue)}
      onClose={() => {
        if (!creatingDraft) onClose();
      }}
      title={issue ? `异常证据下钻与修复预览 · #${issue.id}` : '异常证据下钻'}
      subtitle={
        issue
          ? `${issue.rule_name} · 空间 ${issue.space} · 源版本 v${issue.source_version}`
          : undefined
      }
      widthClass="max-w-3xl"
      footer={
        issue ? (
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <ShieldCheck className="h-4 w-4 shrink-0 text-status-success" aria-hidden="true" />
              {alreadyDrafted ? (
                <span className="font-medium text-status-success">
                  已生成修复草稿 #{issue.draft_id}
                  {issue.approval_id ? `（待审批单 #${issue.approval_id}）` : ''} · 业务源数据未修改
                </span>
              ) : (
                <span className="text-secondary">
                  安全护栏：本操作仅生成修复草稿，绝不直接改写业务源数据
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <Button variant="secondary" size="sm" disabled={creatingDraft} onClick={onClose}>
                关闭
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={creatingDraft}
                disabled={creatingDraft || alreadyDrafted || crossSpaceMismatch}
                onClick={() => onCreateDraft(issue, reason)}
              >
                {!creatingDraft && <FileDiff className="h-3.5 w-3.5" aria-hidden="true" />}
                {alreadyDrafted ? '已生成修复草稿' : '生成修复草稿'}
              </Button>
            </div>
          </div>
        ) : null
      }
    >
      {issue && (
        <div className="space-y-5 text-xs">
          {/* Status & Provenance Header */}
          <div className="rounded-xl border border-border bg-elevated p-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">{categoryMeta?.label ?? issue.category}</Badge>
              <Badge tone={SEVERITY_META[issue.severity].tone}>
                {SEVERITY_META[issue.severity].label}
              </Badge>
              <Badge tone={STATUS_META[issue.status].tone}>{STATUS_META[issue.status].label}</Badge>
              <Badge tone="neutral" className="font-mono tabular-nums">
                空间 {issue.space}
              </Badge>
              <Badge tone="neutral" className="font-mono tabular-nums">
                规则 {issue.rule_code}
              </Badge>
            </div>
            <h3 className="mt-2.5 text-sm font-semibold text-primary">{issue.object_label}</h3>
            <p className="mt-1 leading-relaxed text-secondary">{issue.issue}</p>
            <div className="mt-2.5 flex flex-wrap gap-4 font-mono text-muted tabular-nums">
              <span>对象类型 {formatObjectType(issue.object_type)}</span>
              <span>对象编号 #{issue.object_id}</span>
              <span>源版本 v{issue.source_version}</span>
              <span>记录版本 v{issue.row_version}</span>
            </div>
          </div>

          {crossSpaceMismatch && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-border bg-status-danger-bg px-4 py-3 text-status-danger"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                跨空间访问被阻断：该异常属于空间 {issue.space}，与当前活跃空间 {activeSpace}{' '}
                不一致，禁止跨空间生成修复草稿。
              </span>
            </div>
          )}

          {draftError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-border bg-status-danger-bg px-4 py-3 text-status-danger"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{draftError}</span>
            </div>
          )}

          {/* Evidence Drill-down Section */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                <FileSearch className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>异常定位证据（共 {issue.evidence.length} 条）</span>
              </h4>
              <span className="text-muted">按权威源记录与索引水位核验</span>
            </div>

            {issue.evidence.length === 0 ? (
              <p className="rounded-lg border border-border bg-elevated p-3 text-muted">
                该异常暂未附带明细证据条目，请以规则摘要与源版本为准。
              </p>
            ) : (
              <div className="space-y-2">
                {issue.evidence.map((ev, idx) => (
                  <div
                    key={`${ev.source_ref}-${idx}`}
                    className="rounded-lg border border-border bg-surface p-3.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="neutral" className="font-mono">
                          证据 #{idx + 1}
                        </Badge>
                        <span className="font-mono font-semibold text-primary">{ev.source_ref}</span>
                        {ev.field && (
                          <span className="rounded-sm bg-elevated px-1.5 py-0.5 font-mono text-secondary">
                            字段 {ev.field}
                          </span>
                        )}
                      </div>
                      {ev.observed_at && (
                        <span className="font-mono text-muted tabular-nums">
                          {formatTime(ev.observed_at)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 leading-relaxed text-secondary">{ev.detail}</p>
                    {ev.watermark && (
                      <div className="mt-1.5 font-mono text-muted">同步水位 {ev.watermark}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Before / After Diff Preview Table */}
          <section className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h4 className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                  <FileDiff className="h-4 w-4 text-accent" aria-hidden="true" />
                  <span>修复前后差异预览</span>
                </h4>
                <Badge tone="accent" className="font-mono tabular-nums">
                  {changedCount} 处字段变更
                </Badge>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-secondary">
                <input
                  type="checkbox"
                  checked={onlyChanged}
                  onChange={(e) => setOnlyChanged(e.target.checked)}
                />
                仅看差异字段
              </label>
            </div>

            {issue.repair_draft?.summary && (
              <p className="rounded-lg border border-border-accent bg-accent-subtle/40 px-3.5 py-2.5 leading-relaxed text-primary">
                <strong>修复建议摘要：</strong>
                {issue.repair_draft.summary}
              </p>
            )}

            {diffFields.length === 0 ? (
              <p className="rounded-lg border border-border bg-elevated p-4 text-center text-muted">
                当前筛选下无字段差异项
              </p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border bg-surface">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated font-semibold text-secondary">
                      <th className="px-3.5 py-2.5">字段名称</th>
                      <th className="px-3.5 py-2.5">修改前（当前源记录）</th>
                      <th className="px-3.5 py-2.5">拟修复草稿值（不直接写回）</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {diffFields.map((field) => (
                      <tr key={field.field_key} className="align-top">
                        <td className="px-3.5 py-2.5 font-medium text-primary">
                          <div>{field.field_label}</div>
                          <div className="font-mono text-muted">{field.field_key}</div>
                        </td>
                        <td
                          className={cn(
                            'px-3.5 py-2.5 font-mono tabular-nums',
                            field.changed
                              ? 'bg-status-danger-bg/60 text-status-danger'
                              : 'text-secondary',
                          )}
                        >
                          {field.before_value}
                        </td>
                        <td
                          className={cn(
                            'px-3.5 py-2.5 font-mono tabular-nums',
                            field.changed
                              ? 'bg-status-success-bg/70 font-semibold text-status-success'
                              : 'text-secondary',
                          )}
                        >
                          {field.after_value}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {!alreadyDrafted && !crossSpaceMismatch && (
              <label className="block pt-1 font-medium text-secondary">
                草稿复核说明（可选）
                <Input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="填写核查依据或交接说明，随修复草稿一并留痕..."
                  className="mt-1 h-8 text-xs"
                />
              </label>
            )}
          </section>
        </div>
      )}
    </SlideOverDrawer>
  );
}

export function DataQualityPanel({
  onNavigateSimulations,
}: {
  onNavigateSimulations?: () => void;
} = {}) {
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const userKey = user ? `${user.id}:${user.username}` : 'anonymous';
  const [searchParams, setSearchParams] = useSearchParams();

  const initialMode: QualityDataMode = searchParams.get('quality_mock') === '1' ? 'mock' : 'live';
  const initialSpace =
    searchParams.get('space') ||
    loadSimulationWorkspace(userKey).activeSpace ||
    (initialMode === 'mock' ? DEFAULT_QUALITY_SPACES[0].value : '');

  const [space, setSpace] = useState(initialSpace);
  const [dataMode, setDataMode] = useState<QualityDataMode>(initialMode);
  const [category, setCategory] = useState<QualityCategory | ''>('');
  const [statusFilter, setStatusFilter] = useState<QualityIssueStatus | ''>('');
  const [severityFilter, setSeverityFilter] = useState<QualitySeverity | ''>('');
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);

  const [pageData, setPageData] = useState<QualityIssuesPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isolationNotice, setIsolationNotice] = useState<string | null>(null);
  const [scanTask, setScanTask] = useState<TaskDetails | null>(null);
  const [scanning, setScanning] = useState(false);

  const [selectedIssue, setSelectedIssue] = useState<QualityIssueItem | null>(null);
  const [creatingDraft, setCreatingDraft] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  // Strict cross-space isolation guards
  const activeSpaceRef = useRef(initialSpace);
  const spaceEpochRef = useRef(1);
  const listAbortRef = useRef<AbortController | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const pollUnchangedRef = useRef<{ version: number; unchanged: number }>({
    version: 0,
    unchanged: 0,
  });

  const stopScanPolling = useCallback(() => {
    if (scanTimerRef.current !== null) {
      window.clearTimeout(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    pollUnchangedRef.current = { version: 0, unchanged: 0 };
  }, []);

  const syncUrl = useCallback(
    (nextSpace: string, nextMode: QualityDataMode) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'quality');
          if (nextSpace) {
            next.set('space', nextSpace);
          } else {
            next.delete('space');
          }
          if (nextMode === 'mock') {
            next.set('quality_mock', '1');
          } else {
            next.delete('quality_mock');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const loadIssues = useCallback(
    async (
      overrides: {
        space?: string;
        category?: QualityCategory | '';
        status?: QualityIssueStatus | '';
        severity?: QualitySeverity | '';
        keyword?: string;
        page?: number;
        mode?: QualityDataMode;
      } = {},
    ) => {
      const targetSpace = overrides.space ?? space;
      const targetMode = overrides.mode ?? dataMode;
      const targetCategory = overrides.category !== undefined ? overrides.category : category;
      const targetStatus = overrides.status !== undefined ? overrides.status : statusFilter;
      const targetSeverity = overrides.severity !== undefined ? overrides.severity : severityFilter;
      const targetKeyword = overrides.keyword !== undefined ? overrides.keyword : keyword;
      const targetPage = overrides.page ?? page;

      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const requestEpoch = spaceEpochRef.current;

      setLoading(true);
      setErrorObj(null);
      try {
        const res = await qualityApi.listIssues(
          {
            space: targetSpace,
            category: targetCategory,
            status: targetStatus,
            severity: targetSeverity,
            keyword: targetKeyword,
            page: targetPage,
            page_size: 10,
          },
          { signal: controller.signal, mode: targetMode },
        );
        if (
          controller.signal.aborted ||
          spaceEpochRef.current !== requestEpoch ||
          activeSpaceRef.current !== targetSpace
        ) {
          return;
        }
        if (!isQualityPayloadScopedToSpace(res.summary.space, targetSpace)) {
          return;
        }
        if (!targetSpace && res.summary.space) {
          activeSpaceRef.current = res.summary.space;
          setSpace(res.summary.space);
        }
        setPageData(res);
        if (res.summary.active_scan_task) {
          const task = res.summary.active_scan_task;
          setScanTask(task);
          setScanning(pollDelay(task.status, 0) !== null);
        }
      } catch (err) {
        if (controller.signal.aborted || spaceEpochRef.current !== requestEpoch) {
          return;
        }
        if (isForbiddenError(err)) {
          setPageData(null);
          setSelectedIssue(null);
          setScanTask(null);
          setScanning(false);
        }
        setErrorObj(err);
      } finally {
        if (spaceEpochRef.current === requestEpoch) {
          setLoading(false);
        }
      }
    },
    [category, dataMode, keyword, page, severityFilter, space, statusFilter],
  );

  const scheduleScanPoll = useCallback(
    (taskId: number, boundSpace: string, boundEpoch: number, mode: QualityDataMode) => {
      stopScanPolling();
      const pollOnce = async () => {
        if (spaceEpochRef.current !== boundEpoch || activeSpaceRef.current !== boundSpace) {
          return;
        }
        const controller = new AbortController();
        scanAbortRef.current = controller;
        try {
          const detail = await qualityApi.getTask(taskId, { signal: controller.signal, mode });
          if (
            controller.signal.aborted ||
            spaceEpochRef.current !== boundEpoch ||
            activeSpaceRef.current !== boundSpace
          ) {
            return;
          }
          const refSpace = detail.result_refs
            .map((r) => /:space:([^:\s]+)$/.exec(r)?.[1])
            .find(Boolean);
          if (!isQualityPayloadScopedToSpace(refSpace, boundSpace)) {
            return;
          }
          setScanTask(detail);
          const prev = pollUnchangedRef.current;
          const unchanged = prev.version === detail.row_version ? prev.unchanged + 1 : 0;
          pollUnchangedRef.current = { version: detail.row_version, unchanged };
          const delay = pollDelay(detail.status, unchanged);
          if (delay !== null) {
            setScanning(true);
            scanTimerRef.current = window.setTimeout(() => {
              void pollOnce();
            }, delay);
          } else {
            setScanning(false);
            if (detail.status === 'succeeded') {
              setNotice(`空间「${boundSpace}」质量扫描已完成（任务 #${detail.task_id}），已刷新异常清单。`);
              void loadIssues({ space: boundSpace, mode });
            }
          }
        } catch {
          if (spaceEpochRef.current === boundEpoch) {
            setScanning(false);
          }
        }
      };
      void pollOnce();
    },
    [loadIssues, stopScanPolling],
  );

  // Trigger list fetch when filters, space, or mode change.
  useEffect(() => {
    void loadIssues();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadIssues]);

  // Cleanup on unmount or auth switch
  useEffect(() => {
    return () => {
      stopScanPolling();
      listAbortRef.current?.abort();
    };
  }, [stopScanPolling, token, userKey]);

  const handleSpaceChange = (nextSpace: string) => {
    if (nextSpace === space) return;
    const prevSpace = space;
    stopScanPolling();
    listAbortRef.current?.abort();
    spaceEpochRef.current += 1;
    activeSpaceRef.current = nextSpace;

    setSpace(nextSpace);
    setCategory('');
    setStatusFilter('');
    setSeverityFilter('');
    setKeyword('');
    setPage(1);
    setPageData(null);
    setSelectedIssue(null);
    setScanTask(null);
    setScanning(false);
    setNotice(null);
    setErrorObj(null);
    setIsolationNotice(
      `已切换至空间「${nextSpace}」，旧空间「${prevSpace}」的扫描任务与异常列表已立即清空隔离。`,
    );
    syncUrl(nextSpace, dataMode);
  };

  const handleStartScan = async () => {
    if (scanning) return;
    const boundSpace = space;
    const boundEpoch = spaceEpochRef.current;
    setScanning(true);
    setErrorObj(null);
    setNotice(null);
    try {
      const res = await qualityApi.triggerScan(
        {
          space: boundSpace,
          categories: category ? [category] : undefined,
        },
        crypto.randomUUID(),
        dataMode,
      );
      if (spaceEpochRef.current !== boundEpoch || activeSpaceRef.current !== boundSpace) {
        return;
      }
      setScanTask(res.task);
      const delay = pollDelay(res.task.status, 0);
      if (delay !== null) {
        setNotice(`已受理空间「${boundSpace}」质量扫描任务 #${res.task.task_id}，正在检测六类规则...`);
        scheduleScanPoll(res.task.task_id, boundSpace, boundEpoch, dataMode);
      } else {
        setScanning(false);
        setNotice(res.unavailable?.length ? "扫描已结束，以下规则未完成检查：" + res.unavailable.join("、") : `空间「${boundSpace}」质量扫描已完成（任务 #${res.task.task_id}）。`);
        void loadIssues({ space: boundSpace, mode: dataMode });
      }
    } catch (err) {
      if (spaceEpochRef.current !== boundEpoch) return;
      setScanning(false);
      setErrorObj(err);
    }
  };

  const handleCreateDraft = async (issue: QualityIssueItem, reason: string) => {
    if (creatingDraft) return;
    const boundSpace = space;
    const boundEpoch = spaceEpochRef.current;
    setCreatingDraft(true);
    setDraftError(null);
    try {
      const res = await qualityApi.createDraft(
        issue.id,
        issue.row_version,
        { space: boundSpace, reason: reason.trim() || undefined },
        crypto.randomUUID(),
        dataMode,
      );
      if (spaceEpochRef.current !== boundEpoch || activeSpaceRef.current !== boundSpace) {
        return;
      }
      setSelectedIssue(res.issue);
      setPageData((prev) => {
        if (!prev) return prev;
        const items = prev.items.map((item) => (item.id === res.issue.id ? res.issue : item));
        return {
          ...prev,
          items,
          summary: {
            ...prev.summary,
            open_count: Math.max(0, prev.summary.open_count - (issue.status === 'open' ? 1 : 0)),
            draft_count: prev.summary.draft_count + (issue.status === 'open' ? 1 : 0),
          },
        };
      });
      setNotice(
        `已为异常 #${res.issue.id} 生成修复草稿 #${res.draft_id}${
          res.approval_id ? `（关联待批单 #${res.approval_id}）` : ''
        }，业务源记录保持未修改。`,
      );
    } catch (err) {
      if (spaceEpochRef.current !== boundEpoch) return;
      setDraftError(errorMessageOf(err));
    } finally {
      if (spaceEpochRef.current === boundEpoch) {
        setCreatingDraft(false);
      }
    }
  };

  const enableIsolatedMock = () => {
    stopScanPolling();
    spaceEpochRef.current += 1;
    const mockSpace = space || DEFAULT_QUALITY_SPACES[0].value;
    if (!space) {
      activeSpaceRef.current = mockSpace;
      setSpace(mockSpace);
    }
    setDataMode('mock');
    setErrorObj(null);
    setNotice('已切换至数据质量隔离测试 Mock 沙箱（仅本地会话生效，不写入真实数据库）。');
    syncUrl(mockSpace, 'mock');
  };

  const exitIsolatedMock = () => {
    stopScanPolling();
    spaceEpochRef.current += 1;
    setDataMode('live');
    setNotice(null);
    setErrorObj(null);
    syncUrl(space, 'live');
  };

  const resetFilters = () => {
    setCategory('');
    setStatusFilter('');
    setSeverityFilter('');
    setKeyword('');
    setPage(1);
  };

  const spaceOptions = useMemo(() => {
    if (!space) {
      return [
        { value: '', label: '自动跟随当前模拟空间' },
        ...DEFAULT_QUALITY_SPACES,
      ];
    }
    const exists = DEFAULT_QUALITY_SPACES.some((s) => s.value === space);
    if (exists) return DEFAULT_QUALITY_SPACES;
    return [
      { value: space, label: `当前指定空间 · ${space}` },
      ...DEFAULT_QUALITY_SPACES,
    ];
  }, [space]);

  const isUninitializedSimSpace =
    dataMode === 'live' &&
    (pageData?.summary.initialized === false ||
      (errorObj instanceof ApiBusinessError &&
        (errorObj.message.includes('初始化模拟运行') || errorObj.message.includes('模拟空间尚未就绪'))));

  const items = pageData?.items ?? [];
  const total = pageData?.total ?? 0;

  return (
    <div className="min-w-0 space-y-4">
      {/* Top Control Island (2-tier clean layout, zero orphan wrapping) */}
      <section className="rounded-xl border border-border bg-surface p-5 shadow-island">
        <div className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">
                  <Database className="h-3 w-3" aria-hidden="true" />
                  数据质量中心
                </Badge>
                <Badge tone="neutral" className="font-mono tabular-nums">
                  当前空间 · {space || '待初始化'}
                </Badge>
                <Badge tone="success">仅生成修复草稿 · 禁止直接修改源数据</Badge>
                {dataMode === 'mock' && (
                  <Badge tone="warning">隔离测试 Mock 沙箱（仅本地验证）</Badge>
                )}
              </div>

              <h2 className="text-base font-semibold text-primary">
                六类数据质量巡检、证据下钻与非破坏性修复草稿
              </h2>
              <p className="text-xs leading-relaxed text-secondary">
                覆盖完整性缺失、重复记录、时间冲突、证书过期、孤立记录及索引一致性偏差；跨空间严格隔离，修复动作仅生成待核对草稿。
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
                loading={scanning}
                disabled={scanning || isUninitializedSimSpace}
                title={isUninitializedSimSpace ? '请先在「模拟数据管理」初始化模拟空间' : undefined}
                onClick={() => void handleStartScan()}
              >
                {!scanning && <Play className="h-3.5 w-3.5" aria-hidden="true" />}
                {scanning ? '质量扫描中...' : '发起质量扫描'}
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-muted tabular-nums">
              <span>最近扫描 {formatTime(pageData?.summary.last_scan_at)}</span>
              <span>空间隔离保护已开启</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="切换质量检查空间"
                value={space}
                onChange={(e) => handleSpaceChange(e.target.value)}
                className="h-8 text-xs"
              >
                {spaceOptions.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>

              <Button
                variant="secondary"
                size="sm"
                loading={loading}
                onClick={() => void loadIssues()}
              >
                {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                刷新列表
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* Scanning In-Progress Status Strip */}
      {scanning && scanTask && (
        <section
          role="status"
          aria-label="质量扫描进行中"
          className="rounded-xl border border-border-accent bg-accent-subtle/50 px-5 py-3.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold text-accent">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>
                正在扫描空间 {space}（任务 #{scanTask.task_id} ·{' '}
                {TASK_STATUS_LABELS[scanTask.status]}）
              </span>
            </div>
            <span className="font-mono font-semibold text-primary tabular-nums">
              {scanTask.progress}%
            </span>
          </div>
          <div
            aria-hidden="true"
            className="mt-2 flex h-1.5 overflow-hidden rounded-full bg-surface"
          >
            <span
              className="bg-accent transition-all duration-300"
              style={{ flex: Math.max(scanTask.progress, 5) }}
            />
            <span style={{ flex: Math.max(0, 100 - Math.max(scanTask.progress, 5)) }} />
          </div>
          <div className="mt-1.5 flex flex-wrap gap-4 font-mono text-secondary tabular-nums">
            <span>已完成规则 {scanTask.succeeded}</span>
            <span>异常规则 {scanTask.failed}</span>
            <span>待执行规则 {scanTask.unexecuted}</span>
          </div>
        </section>
      )}

      {/* Notices */}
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
              aria-label="关闭成功提示"
              onClick={() => setNotice(null)}
              className="cursor-pointer opacity-80 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {isolationNotice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-xl border border-border-accent bg-accent-subtle px-4 py-2.5 text-xs font-medium text-accent"
        >
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{isolationNotice}</span>
          </div>
          <button
            type="button"
            aria-label="关闭空间隔离提示"
            onClick={() => setIsolationNotice(null)}
            className="cursor-pointer opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Error & Cross-Space Rejection State */}
      {isUninitializedSimSpace ? (
        <div className="rounded-xl border border-border bg-surface p-8 shadow-island">
          <EmptyState
            title="当前尚未初始化模拟数据空间"
            description="数据质量巡检需运行在已初始化的隔离模拟空间之上。请先前往「模拟数据管理」创建并完成模拟运行初始化，再返回此处执行六类质量体检。"
            actionLabel={onNavigateSimulations ? '前往模拟数据管理' : '重新检查'}
            onAction={onNavigateSimulations ?? (() => void loadIssues())}
            icon={<Database className="h-5 w-5" aria-hidden="true" />}
          />
        </div>
      ) : Boolean(errorObj) && (
        <div className="space-y-3">
          <ErrorState
            title={
              isForbiddenError(errorObj)
                ? '跨空间访问被拒绝（40301）'
                : '数据质量异常列表加载失败'
            }
            message={errorMessageOf(errorObj)}
            onRetry={
              isForbiddenError(errorObj)
                ? () => handleSpaceChange(DEFAULT_QUALITY_SPACES[0].value)
                : () => void loadIssues()
            }
          />
          {dataMode === 'live' && isUnavailableError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-elevated px-4 py-3 text-xs text-secondary">
              <span>
                当前环境质量巡检接口暂未返回数据，可显式开启隔离测试 Mock
                沙箱演练六类异常下钻、差异预览与草稿生成；真实接口故障不会静默伪造数据。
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
      {isUninitializedSimSpace ? null : loading && !pageData && !errorObj ? (
        <div aria-label="正在加载数据质量中心" className="space-y-4">
          <div className="grid grid-cols-12 gap-4">
            <SkeletonBlock className="col-span-12 h-40 rounded-xl lg:col-span-4" />
            <SkeletonBlock className="col-span-12 h-40 rounded-xl lg:col-span-8" />
          </div>
          <SkeletonBlock className="h-72 rounded-xl" />
        </div>
      ) : !isForbiddenError(errorObj) && pageData ? (
        <>
          {/* Module 1: Overview KPIs + 6-Category Mantine StatsSegments */}
          <QualityOverviewSegments
            pageData={pageData}
            selectedCategory={category}
            onSelectCategory={(next) => {
              setCategory(next);
              setPage(1);
            }}
          />

          {/* Module 1: Issue Table */}
          <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-5 py-3.5">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-muted"
                    aria-hidden="true"
                  />
                  <Input
                    aria-label="按对象或规则检索异常"
                    value={keyword}
                    onChange={(e) => {
                      setKeyword(e.target.value);
                      setPage(1);
                    }}
                    placeholder="搜索对象、规则编码或异常描述..."
                    className="h-8 w-60 pl-8 text-xs"
                  />
                </div>

                <Select
                  aria-label="按处理状态筛选"
                  value={statusFilter}
                  onChange={(e) => {
                    setStatusFilter(e.target.value as QualityIssueStatus | '');
                    setPage(1);
                  }}
                  className="h-8 text-xs"
                >
                  <option value="">全部处理状态</option>
                  <option value="open">待处理</option>
                  <option value="draft_created">已生成草稿</option>
                  <option value="reviewed">已复核</option>
                  <option value="resolved">已闭环</option>
                  <option value="ignored">已忽略</option>
                </Select>

                <Select
                  aria-label="按风险级别筛选"
                  value={severityFilter}
                  onChange={(e) => {
                    setSeverityFilter(e.target.value as QualitySeverity | '');
                    setPage(1);
                  }}
                  className="h-8 text-xs"
                >
                  <option value="">全部风险级别</option>
                  <option value="high">高危</option>
                  <option value="medium">中危</option>
                  <option value="low">低危</option>
                </Select>

                {(category || statusFilter || severityFilter || keyword) && (
                  <Button variant="ghost" size="sm" onClick={resetFilters}>
                    重置筛选
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2 text-xs text-secondary">
                <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>点击任意异常行展开证据下钻与修复前后差异预览</span>
              </div>
            </div>

            {items.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  title="当前空间与筛选条件下暂无质量异常"
                  description={
                    category || statusFilter || severityFilter || keyword
                      ? '可点击「重置筛选」查看当前空间的全部质量异常记录。'
                      : `空间「${space}」暂未检出异常，可点击右上角「发起质量扫描」执行最新六类规则巡检。`
                  }
                  actionLabel={
                    category || statusFilter || severityFilter || keyword
                      ? '重置筛选'
                      : '发起质量扫描'
                  }
                  onAction={
                    category || statusFilter || severityFilter || keyword
                      ? resetFilters
                      : () => void handleStartScan()
                  }
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                      <th className="px-4 py-3 whitespace-nowrap">异常编号 / 规则</th>
                      <th className="px-4 py-3 whitespace-nowrap">六类分类</th>
                      <th className="px-4 py-3 whitespace-nowrap">目标对象 / 源版本</th>
                      <th className="px-4 py-3">异常摘要与依据</th>
                      <th className="px-4 py-3 whitespace-nowrap">风险 / 状态</th>
                      <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {items.map((item) => {
                      const catMeta = QUALITY_CATEGORIES.find((c) => c.key === item.category);
                      const sevMeta = SEVERITY_META[item.severity];
                      const stMeta = STATUS_META[item.status];
                      return (
                        <tr key={item.id} className="transition-colors hover:bg-elevated">
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <div className="font-semibold text-primary">{item.rule_name}</div>
                            <div className="mt-0.5 font-mono text-muted tabular-nums">
                              #{item.id} · {item.rule_code}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 rounded-full bg-elevated px-2.5 py-0.5 font-medium text-secondary">
                              <span
                                className={cn('h-2 w-2 rounded-full', catMeta?.barTone ?? 'bg-accent')}
                                aria-hidden="true"
                              />
                              {catMeta?.label ?? item.category}
                            </span>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <div className="font-medium text-primary">{item.object_label}</div>
                            <div className="mt-0.5 font-mono text-muted tabular-nums">
                              {formatObjectType(item.object_type)} · 源 v{item.source_version}
                            </div>
                          </td>
                          <td className="max-w-md px-4 py-3.5">
                            <p className="line-clamp-2 leading-relaxed text-secondary">
                              {item.issue}
                            </p>
                            <div className="mt-1 flex items-center gap-2 font-mono text-muted tabular-nums">
                              <span>定位证据 {item.evidence.length} 条</span>
                              {item.draft_id && (
                                <span className="text-accent">草稿 #{item.draft_id}</span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3.5 whitespace-nowrap">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <Badge tone={sevMeta.tone}>{sevMeta.label}</Badge>
                              <Badge tone={stMeta.tone}>{stMeta.label}</Badge>
                            </div>
                          </td>
                          <td className="px-4 py-3.5 text-right whitespace-nowrap">
                            <Button
                              variant="secondary"
                              size="sm"
                              aria-label={`查看异常 #${item.id} 证据与修复预览`}
                              onClick={() => {
                                setDraftError(null);
                                setSelectedIssue(item);
                              }}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              证据与预览
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="flex items-center justify-between border-t border-border bg-elevated/40 px-5 py-3 text-xs text-secondary">
              <span className="font-mono tabular-nums">
                空间 {space} · 共 {total} 条异常记录
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  上一页
                </Button>
                <span className="font-mono tabular-nums">第 {page} 页</span>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={page * 10 >= total}
                  onClick={() => setPage((p) => p + 1)}
                >
                  下一页
                </Button>
              </div>
            </div>
          </section>
        </>
      ) : null}

      {/* Module 2: Evidence Drill-down & Before/After Diff Preview Drawer */}
      <IssueEvidenceDrawer
        issue={selectedIssue}
        activeSpace={space}
        creatingDraft={creatingDraft}
        draftError={draftError}
        onClose={() => {
          setSelectedIssue(null);
          setDraftError(null);
        }}
        onCreateDraft={(item, reason) => void handleCreateDraft(item, reason)}
      />

      {/* Non-destructive guarantee footnote */}
      {pageData && (
        <div className="flex items-center gap-2 px-1 text-xs text-muted">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            所有质量扫描与修复预览均遵循非破坏性隔离规范：生成草稿后仍须经授权审批流程确认生效，源业务表记录在审批前保持零改写。
          </span>
        </div>
      )}
    </div>
  );
}
