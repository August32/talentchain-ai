import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ErrorState,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  classifyTrainingError,
  trainingM7Api,
  type TrainingEffectsOut,
} from '@/services/training';
import {
  isTrainingResponseValid,
  summarizeTrainingEffects,
} from './m7Logic';

interface Props {
  planId: number;
  userId: number | null;
  authEpoch: number;
  refreshSignal?: number;
  onRevoked?: (message: string) => void;
}

export function TrainingEffectsSection({
  planId,
  userId,
  authEpoch,
  refreshSignal = 0,
  onRevoked,
}: Props) {
  const [effects, setEffects] = useState<TrainingEffectsOut | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [legacyNotice, setLegacyNotice] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  const seqRef = useRef(0);
  const activePlanIdRef = useRef(planId);
  const activeUserIdRef = useRef(userId);
  const activeEpochRef = useRef(authEpoch);
  const revokedRef = useRef(false);

  useEffect(() => {
    activePlanIdRef.current = planId;
    activeUserIdRef.current = userId;
    activeEpochRef.current = authEpoch;
    revokedRef.current = false;
  }, [authEpoch, planId, userId]);

  const loadEffects = useCallback(async () => {
    const seq = ++seqRef.current;
    const targetPlanId = planId;
    const targetUserId = userId;
    const targetEpoch = authEpoch;
    setLoading(true);
    setErrorMsg(null);
    setLegacyNotice(null);
    setUnavailable(false);
    try {
      const data = await trainingM7Api.getEffects(targetPlanId);
      if (
        !isTrainingResponseValid({
          issuedSeq: seq,
          currentSeq: seqRef.current,
          issuedUserId: targetUserId,
          currentUserId: activeUserIdRef.current,
          issuedTargetId: targetPlanId,
          currentTargetId: activePlanIdRef.current,
          issuedAuthEpoch: targetEpoch,
          currentAuthEpoch: activeEpochRef.current,
          revoked: revokedRef.current,
        })
      ) {
        return;
      }
      setEffects(data);
    } catch (err) {
      if (
        !isTrainingResponseValid({
          issuedSeq: seq,
          currentSeq: seqRef.current,
          issuedUserId: targetUserId,
          currentUserId: activeUserIdRef.current,
          issuedTargetId: targetPlanId,
          currentTargetId: activePlanIdRef.current,
          issuedAuthEpoch: targetEpoch,
          currentAuthEpoch: activeEpochRef.current,
          revoked: revokedRef.current,
        })
      ) {
        return;
      }
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setEffects(null);
        setErrorMsg(classified.message);
        onRevoked?.(classified.message);
      } else if (classified.kind === 'not_found') {
        setEffects(null);
        setUnavailable(true);
      } else if (
        classified.kind === 'conflict' &&
        classified.message.includes('旧培养计划')
      ) {
        setEffects(null);
        setLegacyNotice(
          '历史旧版培养计划未冻结基线报告与复测对照口径，请查看新版培养计划的逐维对照结果。',
        );
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [authEpoch, onRevoked, planId, userId]);

  useEffect(() => {
    void loadEffects();
  }, [loadEffects, refreshSignal]);

  const summary = useMemo(
    () => (effects ? summarizeTrainingEffects(effects) : null),
    [effects],
  );

  return (
    <div className="mt-3 space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <BarChart3 className="h-4 w-4 text-accent" />
          <h4 className="text-xs font-semibold text-primary">
            复测与培养效果逐维对照
          </h4>
          {summary && (
            <>
              <Badge tone="success" className="font-mono tabular-nums">
                可比 {summary.comparableCount} 维
              </Badge>
              {summary.nonComparableCount > 0 && (
                <Badge tone="warning" className="font-mono tabular-nums">
                  不可比 {summary.nonComparableCount} 维
                </Badge>
              )}
            </>
          )}
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={loading}
          onClick={() => void loadEffects()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          刷新对照
        </Button>
      </div>

      {loading ? (
        <SkeletonBlock className="h-16 w-full rounded-lg" />
      ) : legacyNotice ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          {legacyNotice}
        </p>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadEffects()} />
      ) : unavailable ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          培养效果对照接口待服务端联调就绪后展示逐维基线与复测证据。
        </p>
      ) : !summary || summary.items.length === 0 ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          尚未形成前后测对照记录；完成同卷复测并出分后，将按能力维度逐项核对提升差值。
        </p>
      ) : (
        <div className="space-y-2.5">
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="bg-elevated text-secondary">
                <tr>
                  <th className="px-3 py-2 font-semibold">能力维度</th>
                  <th className="px-3 py-2 font-semibold">口径判定</th>
                  <th className="px-3 py-2 font-semibold">基线测评 / 报告 / 卷版</th>
                  <th className="px-3 py-2 font-semibold">复测测评 / 报告 / 卷版</th>
                  <th className="px-3 py-2 text-right font-semibold">基线分</th>
                  <th className="px-3 py-2 text-right font-semibold">复测分</th>
                  <th className="px-3 py-2 text-right font-semibold">同口径差值</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-surface">
                {summary.items.map((item) => (
                  <tr key={item.dimension} className="align-top">
                    <td className="px-3 py-2.5 font-semibold text-primary">
                      <div>{item.dimension}</div>
                      <div className="mt-0.5 font-normal text-[11px] text-muted">
                        {item.reason}
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      {item.comparable ? (
                        <Badge tone="success">
                          <CheckCircle2 className="h-3 w-3" />
                          同卷同量规可比
                        </Badge>
                      ) : (
                        <Badge tone="warning">
                          <AlertTriangle className="h-3 w-3" />
                          不可比
                        </Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-secondary tabular-nums">
                      {item.baselineAssessmentId !== null
                        ? `测评 ${item.baselineAssessmentId} · 报 v${item.baselineReportVersion ?? '-'} · 卷 V${item.baselinePaperVersionId ?? '-'}`
                        : '缺少基线测评'}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[11px] text-secondary tabular-nums">
                      {item.retestAssessmentId !== null
                        ? `测评 ${item.retestAssessmentId} · 报 v${item.retestReportVersion ?? '-'} · 卷 V${item.retestPaperVersionId ?? '-'}`
                        : '待完成复测'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-primary tabular-nums">
                      {item.baselineScore !== null
                        ? item.baselineScore === 0 && !item.comparable
                          ? '待实测'
                          : `${item.baselineScore}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-primary tabular-nums">
                      {item.retestScore !== null ? `${item.retestScore}` : '—'}
                    </td>
                    <td
                      className={cn(
                        'px-3 py-2.5 text-right font-mono font-bold tabular-nums',
                        !item.comparable || item.delta === null
                          ? 'text-muted'
                          : item.delta > 0
                            ? 'text-status-success'
                            : item.delta < 0
                              ? 'text-status-danger'
                              : 'text-secondary',
                      )}
                    >
                      {!item.comparable || item.delta === null
                        ? '—'
                        : item.delta > 0
                          ? `+${item.delta}`
                          : `${item.delta}`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-accent bg-accent-subtle px-3 py-2 text-[11px] text-accent">
            <span className="flex items-center gap-1.5">
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
              仅同卷同量规且报告完整时展示差值，不从均分推断个人提升；历史报告完整保留，正式职级未自动变化（须独立人工审批）。
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
