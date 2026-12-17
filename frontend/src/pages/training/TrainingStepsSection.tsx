import {
  AlertTriangle,
  ArrowRight,
  BellRing,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  classifyTrainingError,
  createTrainingIdempotencyKey,
  trainingM7Api,
  type TrainingRetestOut,
  type TrainingStepOut,
} from '@/services/training';
import type { TrainingPlanOut } from '@/types';
import {
  canCompleteTrainingStep,
  canPerformLearningAction,
  isTrainingResponseValid,
} from './m7Logic';

interface Props {
  plan: TrainingPlanOut;
  roleCode: string | undefined;
  userId: number | null;
  authEpoch: number;
  onNavigateApprovals: () => void;
  onStepsChanged?: () => void;
  onRevoked?: (message: string) => void;
}

const STEP_STATUS_META: Record<
  TrainingStepOut['status'],
  { label: string; tone: 'neutral' | 'accent' | 'success' | 'danger' }
> = {
  pending: { label: '待启动', tone: 'neutral' },
  active: { label: '进行中', tone: 'accent' },
  completed: { label: '已完成', tone: 'success' },
  overdue: { label: '已逾期', tone: 'danger' },
};

export function TrainingStepsSection({
  plan,
  roleCode,
  userId,
  authEpoch,
  onNavigateApprovals,
  onStepsChanged,
  onRevoked,
}: Props) {
  const [steps, setSteps] = useState<TrainingStepOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [legacyNotice, setLegacyNotice] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);

  // Per-step selected learning_record_id (preserved on 409 conflict!)
  const [selectedRecordByStep, setSelectedRecordByStep] = useState<
    Record<number, string>
  >({});
  const [completingStepId, setCompletingStepId] = useState<number | null>(null);
  const [stepNotice, setStepNotice] = useState<string | null>(null);
  const [stepError, setStepError] = useState<string | null>(null);
  const [stepConflict, setStepConflict] = useState(false);

  // Inline retest draft creation state (preserved on 409 conflict!)
  const [retestStepId, setRetestStepId] = useState<number | null>(null);
  const [retestPaperVersionId, setRetestPaperVersionId] = useState('');
  const [retestMinutes, setRetestMinutes] = useState('30');
  const [submittingRetest, setSubmittingRetest] = useState(false);
  const [retestResult, setRetestResult] = useState<TrainingRetestOut | null>(
    null,
  );
  const [retestError, setRetestError] = useState<string | null>(null);
  const [retestConflict, setRetestConflict] = useState(false);

  const seqRef = useRef(0);
  const activePlanIdRef = useRef(plan.id);
  const activeUserIdRef = useRef(userId);
  const activeEpochRef = useRef(authEpoch);
  const revokedRef = useRef(false);

  useEffect(() => {
    activePlanIdRef.current = plan.id;
    activeUserIdRef.current = userId;
    activeEpochRef.current = authEpoch;
    revokedRef.current = false;
  }, [authEpoch, plan.id, userId]);

  const loadSteps = useCallback(async () => {
    const seq = ++seqRef.current;
    const targetPlanId = plan.id;
    const targetUserId = userId;
    const targetEpoch = authEpoch;
    setLoading(true);
    setErrorMsg(null);
    setLegacyNotice(null);
    setUnavailable(false);
    try {
      const items = await trainingM7Api.listSteps(targetPlanId);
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
      const ordered = [...items].sort((a, b) => a.step_no - b.step_no);
      setSteps(ordered);
      setSelectedRecordByStep((prev) => {
        const next = { ...prev };
        for (const step of ordered) {
          const ids = step.learning_record_ids ?? [];
          if (!next[step.id] && ids.length > 0) {
            next[step.id] = String(ids[0]);
          }
        }
        return next;
      });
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
        setSteps([]);
        setErrorMsg(classified.message);
        onRevoked?.(classified.message);
      } else if (classified.kind === 'not_found') {
        setSteps([]);
        setUnavailable(true);
      } else if (
        classified.kind === 'conflict' &&
        classified.message.includes('旧培养计划')
      ) {
        setSteps([]);
        setLegacyNotice(
          '历史旧版培养计划未冻结新版阶段任务与复测口径，可继续查看上方课程打卡，或查看新版培养计划。',
        );
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
      }
    }
  }, [authEpoch, onRevoked, plan.id, userId]);

  useEffect(() => {
    void loadSteps();
  }, [loadSteps]);

  const handleCompleteStep = async (step: TrainingStepOut) => {
    if (completingStepId !== null || revokedRef.current) return;
    const rawRec = selectedRecordByStep[step.id] ?? '';
    const recordId = /^\d+$/.test(rawRec) ? Number(rawRec) : null;
    if (!canCompleteTrainingStep(plan.status, step, recordId, roleCode)) {
      setStepError('仅已生效计划且具备本人真实学习记录时可确认完成该阶段。');
      return;
    }

    setCompletingStepId(step.id);
    setStepError(null);
    setStepConflict(false);
    setStepNotice(null);
    const targetPlanId = plan.id;
    const targetUserId = userId;
    const targetEpoch = authEpoch;
    try {
      const updated = await trainingM7Api.completeStep(
        targetPlanId,
        step.id,
        {
          expected_version: step.row_version,
          learning_record_id: recordId!,
        },
        createTrainingIdempotencyKey(`step-${step.id}-v${step.row_version}`),
      );
      if (
        targetPlanId !== activePlanIdRef.current ||
        targetUserId !== activeUserIdRef.current ||
        targetEpoch !== activeEpochRef.current ||
        revokedRef.current
      ) {
        return;
      }
      setSteps((prev) =>
        prev.map((item) => (item.id === updated.id ? updated : item)),
      );
      setStepNotice(
        `第 ${updated.step_no} 阶段「${updated.course_title}」已确认完成（不直接增加能力分，需经复测评定提升）。`,
      );
      onStepsChanged?.();
    } catch (err) {
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setSteps([]);
        setStepError(classified.message);
        onRevoked?.(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setStepConflict(true);
      }
      setStepError(classified.message);
    } finally {
      setCompletingStepId(null);
    }
  };

  const handleCreateRetest = async (step: TrainingStepOut) => {
    if (submittingRetest || revokedRef.current) return;
    setRetestError(null);
    setRetestConflict(false);
    setRetestResult(null);

    const limitMinutes = Number(retestMinutes);
    if (!Number.isInteger(limitMinutes) || limitMinutes < 5 || limitMinutes > 120) {
      setRetestError('复测限时须为 5～120 分钟的整数。');
      return;
    }
    const trimmedPaperVer = retestPaperVersionId.trim();
    const parsedPaperVer = trimmedPaperVer ? Number(trimmedPaperVer) : null;
    if (
      trimmedPaperVer &&
      (!Number.isInteger(parsedPaperVer) || (parsedPaperVer ?? 0) < 1)
    ) {
      setRetestError('指定冻结试卷版本须为正整数，留空则沿用服务端同口径校验。');
      return;
    }

    setSubmittingRetest(true);
    const targetPlanId = plan.id;
    const targetUserId = userId;
    const targetEpoch = authEpoch;
    try {
      const created = await trainingM7Api.createRetest(
        targetPlanId,
        {
          step_id: step.id,
          expected_version: step.row_version,
          paper_version_id: parsedPaperVer,
          time_limit_minutes: limitMinutes,
        },
        createTrainingIdempotencyKey(`retest-${step.id}-v${step.row_version}`),
      );
      if (
        targetPlanId !== activePlanIdRef.current ||
        targetUserId !== activeUserIdRef.current ||
        targetEpoch !== activeEpochRef.current ||
        revokedRef.current
      ) {
        return;
      }
      setRetestResult(created);
      setRetestStepId(null);
      await loadSteps();
      onStepsChanged?.();
    } catch (err) {
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        setSteps([]);
        setRetestError(classified.message);
        onRevoked?.(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setRetestConflict(true);
      }
      setRetestError(classified.message);
    } finally {
      setSubmittingRetest(false);
    }
  };

  const learningAllowed = canPerformLearningAction(plan.status, roleCode);
  const canRequestRetest =
    (roleCode === 'hr' || roleCode === 'admin') && plan.status !== 'draft';

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-accent" />
          <h4 className="text-xs font-semibold text-primary">
            阶段任务、服务端提醒与复测派发
          </h4>
          <Badge tone="neutral" className="font-mono tabular-nums">
            {steps.length} 阶段
          </Badge>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={loading}
          onClick={() => void loadSteps()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          同步阶段
        </Button>
      </div>

      <p className="flex items-center gap-1.5 text-[11px] text-secondary">
        <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-accent" />
        打卡与随堂测验仅记录学习过程，不直接增加能力分；能力复测须发起独立审批并经核准后派发。
      </p>

      {stepNotice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-lg bg-status-success-bg px-3 py-2 text-xs text-status-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{stepNotice}</span>
        </div>
      )}

      {retestResult && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2.5 text-xs text-status-success"
        >
          <span className="flex items-center gap-2 font-medium">
            <ClipboardCheck className="h-4 w-4 shrink-0" />
            已生成复测草稿（测评单 {retestResult.assessment_id} · 审批单{' '}
            {retestResult.approval_id}），待独立审批核准后派发。
          </span>
          <Button
            size="sm"
            variant="secondary"
            onClick={onNavigateApprovals}
          >
            前往审批中心
            <ArrowRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}

      {stepError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-status-danger-bg px-3 py-2 text-xs text-status-danger"
        >
          <span>{stepError}</span>
          {stepConflict && (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setStepConflict(false);
                setStepError(null);
                void loadSteps();
              }}
            >
              重载最新步骤
            </Button>
          )}
        </div>
      )}

      {loading ? (
        <SkeletonBlock className="h-16 w-full rounded-lg" />
      ) : legacyNotice ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          {legacyNotice}
        </p>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadSteps()} />
      ) : unavailable ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          阶段任务与复测接口待服务端联调就绪后自动加载。
        </p>
      ) : steps.length === 0 ? (
        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-xs text-secondary">
          当前培养计划暂无细分阶段任务。
        </p>
      ) : (
        <ol className="space-y-2.5">
          {steps.map((step) => {
            const meta = STEP_STATUS_META[step.status];
            const records = step.learning_record_ids ?? [];
            const selectedRecord = selectedRecordByStep[step.id] ?? '';
            const selectedNum = /^\d+$/.test(selectedRecord)
              ? Number(selectedRecord)
              : null;
            const canFinish = canCompleteTrainingStep(
              plan.status,
              step,
              selectedNum,
              roleCode,
            );
            const isRetestOpen = retestStepId === step.id;

            return (
              <li
                key={step.id}
                className={cn(
                  'rounded-lg border p-3 text-xs',
                  step.status === 'overdue'
                    ? 'border-status-danger bg-status-danger-bg/30'
                    : 'border-border bg-elevated',
                )}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-bold text-accent tabular-nums">
                        阶段 {step.step_no}
                      </span>
                      <span className="font-semibold text-primary">
                        {step.course_title}
                      </span>
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        课版 V{step.course_version_id} · 版本 v{step.row_version}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-secondary tabular-nums">
                      {step.due_at && (
                        <span>服务端截止：{step.due_at.slice(0, 10)}</span>
                      )}
                      {step.baseline_id !== null && (
                        <span>基线测评 {step.baseline_id}</span>
                      )}
                      {step.retest_id !== null && (
                        <Badge tone="accent">已关联复测 {step.retest_id}</Badge>
                      )}
                      <span>
                        已核验学习记录：{records.length} 条
                      </span>
                    </div>

                    {step.reminder && (
                      <div className="flex items-center gap-1.5 rounded-md bg-status-warning-bg px-2.5 py-1.5 text-[11px] text-status-warning">
                        <BellRing className="h-3.5 w-3.5 shrink-0" />
                        <span>服务端提醒：{step.reminder}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {learningAllowed && step.status !== 'completed' && (
                      <>
                        {records.length > 0 ? (
                          <Select
                            aria-label={`阶段 ${step.step_no} 学习记录`}
                            value={selectedRecord}
                            onChange={(e) =>
                              setSelectedRecordByStep((prev) => ({
                                ...prev,
                                [step.id]: e.target.value,
                              }))
                            }
                            className="h-8 text-xs tabular-nums"
                          >
                            {records.map((recId) => (
                              <option key={recId} value={recId}>
                                学习记录 {recId}
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <span className="text-[11px] text-muted">
                            先完成课件打卡获取学习记录
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={!canFinish || completingStepId !== null}
                          loading={completingStepId === step.id}
                          onClick={() => void handleCompleteStep(step)}
                        >
                          确认完成阶段
                        </Button>
                      </>
                    )}

                    {canRequestRetest && step.retest_id === null && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setRetestError(null);
                          setRetestConflict(false);
                          setRetestStepId(isRetestOpen ? null : step.id);
                        }}
                      >
                        发起复测草稿
                      </Button>
                    )}
                  </div>
                </div>

                {/* 内联复测草稿发起表单 */}
                {isRetestOpen && (
                  <div className="mt-3 space-y-2.5 rounded-lg border border-border-accent bg-surface p-3">
                    <div className="flex items-center justify-between text-xs font-semibold text-primary">
                      <span>发起同卷复测审批草稿（不直接进入待作答）</span>
                      <span className="font-mono text-[11px] text-muted tabular-nums">
                        基于阶段版本 v{step.row_version}
                      </span>
                    </div>

                    {retestError && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-status-danger-bg px-2.5 py-1.5 text-xs text-status-danger"
                      >
                        <span className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {retestError}
                        </span>
                        {retestConflict && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setRetestConflict(false);
                              setRetestError(null);
                              void loadSteps();
                            }}
                          >
                            重载最新步骤
                          </Button>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2.5">
                      <label className="text-[11px] font-medium text-secondary">
                        冻结试卷版本（可选，留空同口径匹配）
                        <Input
                          className="mt-1 tabular-nums"
                          value={retestPaperVersionId}
                          onChange={(e) =>
                            setRetestPaperVersionId(e.target.value)
                          }
                          placeholder="输入正整数卷版编号"
                        />
                      </label>
                      <label className="text-[11px] font-medium text-secondary">
                        复测限时（5～120 分钟）
                        <Input
                          className="mt-1 tabular-nums"
                          type="number"
                          min={5}
                          max={120}
                          value={retestMinutes}
                          onChange={(e) => setRetestMinutes(e.target.value)}
                        />
                      </label>
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={submittingRetest}
                        onClick={() => setRetestStepId(null)}
                      >
                        取消
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        loading={submittingRetest}
                        onClick={() => void handleCreateRetest(step)}
                      >
                        提交复测草稿至审批
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
