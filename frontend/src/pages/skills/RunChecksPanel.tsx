import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileSearch,
  RefreshCw,
  Search,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  CHECK_KIND_LABELS,
  CHECK_STATUS_META,
  evaluateRunChecks,
  isAbortError,
  modelsApi,
} from '@/services/models';
import { ApiBusinessError } from '@/services/mockServer';
import type { ModelCheckItem, RunChecksView } from '@/types/modelRoutes';

export interface RunChecksPanelProps {
  /** Whether models:v1 capability is enabled by the server. */
  enabled: boolean;
  /** Bound assistant run ID (optional; S4-03/S4-04 will pass real run_id). */
  runId?: number | null;
  /** Preloaded check view when rendered by an external caller (e.g. S4-04). */
  initialView?: RunChecksView | null;
  /** Changes whenever the active user/session changes to cancel and wipe state. */
  sessionKey?: string;
}

function CheckStatusIcon({ status }: { status: ModelCheckItem['status'] }) {
  if (status === 'passed') {
    return (
      <CheckCircle2
        className="h-4 w-4 shrink-0 text-status-success"
        aria-hidden="true"
      />
    );
  }
  if (status === 'failed') {
    return (
      <XCircle
        className="h-4 w-4 shrink-0 text-status-danger"
        aria-hidden="true"
      />
    );
  }
  if (status === 'pending') {
    return (
      <Clock className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
    );
  }
  return (
    <AlertTriangle
      className="h-4 w-4 shrink-0 text-status-warning"
      aria-hidden="true"
    />
  );
}

export function RunChecksPanel({
  enabled,
  runId = null,
  initialView = null,
  sessionKey = '',
}: RunChecksPanelProps) {
  const [lookupInput, setLookupInput] = useState(
    runId != null ? String(runId) : '',
  );
  const [activeRunId, setActiveRunId] = useState<number | null>(runId);
  const [view, setView] = useState<RunChecksView | null>(initialView);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);

  const cancelInFlight = useCallback(() => {
    reqSeqRef.current += 1;
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, []);

  // Wipe all state & cancel in-flight requests whenever account/session changes
  useEffect(() => {
    cancelInFlight();
    setView(initialView);
    setActiveRunId(runId);
    setLookupInput(runId != null ? String(runId) : '');
    setLoading(false);
    setErrorMsg(null);
    setValidationError(null);
  }, [sessionKey, runId, initialView, cancelInFlight]);

  useEffect(() => cancelInFlight, [cancelInFlight]);

  const fetchChecks = useCallback(
    async (targetRunId: number) => {
      if (!enabled) return;
      cancelInFlight();
      const seq = reqSeqRef.current;
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setErrorMsg(null);
      setValidationError(null);
      setActiveRunId(targetRunId);

      try {
        const result = await modelsApi.getRunChecks(
          targetRunId,
          controller.signal,
        );
        if (controller.signal.aborted || seq !== reqSeqRef.current) return;
        setView(result);
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err) || seq !== reqSeqRef.current) {
          return;
        }
        setView(null);
        if (err instanceof ApiBusinessError && (err.status === 404 || err.code === 40401)) {
          setErrorMsg(
            `未找到助手运行 #${targetRunId} 的核验记录（该运行尚未建立或当前账号无权查看）。`,
          );
        } else {
          setErrorMsg(
            err instanceof Error ? err.message : '加载运行复核结果失败',
          );
        }
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [enabled, cancelInFlight],
  );

  // Only auto-fetch when an explicit valid runId prop is provided (never fabricate a run_id)
  useEffect(() => {
    if (enabled && runId != null && !initialView) {
      void fetchChecks(runId);
    }
  }, [enabled, runId, initialView, fetchChecks]);

  const handleManualLookup = () => {
    const trimmed = lookupInput.trim();
    if (!trimmed) {
      setValidationError('请输入已建立的助手运行编号（正整数），系统不会自动伪造运行编号。');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed) || parsed < 1) {
      setValidationError('运行编号须为有效的正整数。');
      return;
    }
    setValidationError(null);
    void fetchChecks(parsed);
  };

  const evaluation = view ? evaluateRunChecks(view) : null;

  return (
    <section
      aria-label="运行结果核验与复核差异"
      className="min-w-0 space-y-4 rounded-xl border border-border bg-surface p-5 shadow-island"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <h2 className="text-base font-semibold text-primary">
              模型输出核验与复核差异
            </h2>
            {!view && !loading && (
              <Badge tone="neutral">助手运行未接入（待 S4-03/S4-04 接线）</Badge>
            )}
            {evaluation && (
              <Badge tone={evaluation.overallTone}>
                {evaluation.overallLabel}
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-secondary">
            统一核查结构模板、数字口径、证据出处与独立模型复核结论；缺少独立复核模型或存在结论分歧时，强制标示为「待人工复核」。
          </p>
        </div>

        {enabled && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="run-checks-id-input" className="sr-only">
              输入已有助手运行编号
            </label>
            <Input
              id="run-checks-id-input"
              inputMode="numeric"
              value={lookupInput}
              onChange={(e) => {
                setLookupInput(e.target.value);
                if (validationError) setValidationError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleManualLookup();
                }
              }}
              placeholder="输入已有运行编号查询"
              className="w-48 font-mono text-xs tabular-nums"
            />
            <Button
              variant="secondary"
              size="sm"
              loading={loading}
              onClick={handleManualLookup}
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              查询核验记录
            </Button>
            {activeRunId != null && (
              <Button
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() => void fetchChecks(activeRunId)}
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                刷新
              </Button>
            )}
          </div>
        )}
      </div>

      {validationError && (
        <div
          role="alert"
          className="rounded-lg border border-border bg-status-warning-bg px-3.5 py-2 text-xs text-status-warning"
        >
          {validationError}
        </div>
      )}

      {!enabled ? (
        <EmptyState
          title="复核能力尚未启用"
          description="当前会话未开放模型治理能力（models:v1），暂不发起核验查询请求。"
          icon={<FileSearch className="h-5 w-5" aria-hidden="true" />}
        />
      ) : loading ? (
        <div
          aria-label="正在加载运行复核结果"
          className="grid grid-cols-1 gap-3 md:grid-cols-2"
        >
          <SkeletonBlock className="h-28 w-full rounded-lg" />
          <SkeletonBlock className="h-28 w-full rounded-lg" />
          <SkeletonBlock className="h-28 w-full rounded-lg" />
          <SkeletonBlock className="h-28 w-full rounded-lg" />
        </div>
      ) : errorMsg ? (
        <ErrorState
          title="无法获取运行复核结果"
          message={errorMsg}
          onRetry={
            activeRunId != null ? () => void fetchChecks(activeRunId) : undefined
          }
        />
      ) : !view || !evaluation ? (
        <EmptyState
          title="尚未绑定助手运行记录（未接入态）"
          description="主控与助手运行链路将在 S4-03 / S4-04 完成后由主会话接线。本组件不伪造运行编号，亦不写入模拟通过结果；如服务端已有真实运行编号，可在右上方手动输入查询。"
          icon={<FileSearch className="h-5 w-5" aria-hidden="true" />}
        />
      ) : (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-mono font-semibold text-primary tabular-nums">
                运行编号 #{view.run_id}
              </span>
              <Badge tone={evaluation.overallTone}>
                综合结论：{evaluation.overallLabel}
              </Badge>
              <span className="text-muted tabular-nums">
                已返回 {view.items.length} / 4 项核验维度
              </span>
            </div>
            <span className="text-secondary">
              服务端原始状态：{CHECK_STATUS_META[view.status].label}
            </span>
          </div>

          {evaluation.requiresHumanReview && (
            <div
              role="alert"
              className="flex items-start gap-3 rounded-lg border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
            >
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <div className="min-w-0 space-y-1">
                <div className="font-semibold">
                  待人工复核：本次运行结果不可直接自动采信
                </div>
                <ul className="list-disc space-y-0.5 pl-4 text-secondary">
                  {evaluation.reasons.map((reason) => (
                    <li key={reason}>{reason}</li>
                  ))}
                </ul>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {evaluation.orderedItems.map(({ kind, item }) => {
              const effectiveStatus: ModelCheckItem['status'] = item
                ? item.status
                : 'not_available';
              const meta = CHECK_STATUS_META[effectiveStatus];
              const hasDiffValues =
                item != null &&
                (item.expected != null || item.actual != null);
              const isMismatch =
                item != null &&
                item.expected != null &&
                item.actual != null &&
                item.expected !== item.actual;

              return (
                <div
                  key={kind}
                  className={cn(
                    'flex min-w-0 flex-col justify-between rounded-lg border p-4',
                    effectiveStatus === 'failed'
                      ? 'border-border-strong bg-status-danger-bg/40'
                      : effectiveStatus === 'needs_human_review' ||
                          effectiveStatus === 'not_available'
                        ? 'border-border-strong bg-status-warning-bg/35'
                        : 'border-border bg-elevated',
                  )}
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <CheckStatusIcon status={effectiveStatus} />
                        <h3 className="truncate text-sm font-semibold text-primary">
                          {CHECK_KIND_LABELS[kind]}
                        </h3>
                      </div>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                    </div>

                    <p className="text-xs leading-relaxed text-secondary">
                      {item
                        ? item.summary
                        : kind === 'independent_review'
                          ? '服务端未返回独立模型复核结论（缺少独立复核模型或未执行），需人工复核确认。'
                          : '服务端未返回该维度核验结果。'}
                    </p>
                  </div>

                  {hasDiffValues && item && (
                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-md border border-border bg-surface p-2.5 text-xs">
                      <div className="min-w-0">
                        <div className="text-muted">预期基准值</div>
                        <div className="mt-0.5 break-words font-mono text-primary tabular-nums">
                          {item.expected ?? '—'}
                        </div>
                      </div>
                      <div className="min-w-0 border-l border-border pl-2.5">
                        <div className="flex items-center gap-1 text-muted">
                          <span>实际核验值</span>
                          {isMismatch && (
                            <Badge tone="warning" className="px-1.5 py-0">
                              存在差异
                            </Badge>
                          )}
                        </div>
                        <div className="mt-0.5 break-words font-mono text-primary tabular-nums">
                          {item.actual ?? '—'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
