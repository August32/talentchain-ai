import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Clock,
  FileEdit,
  GitBranch,
  Info,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
} from '@/components/ui';
import { TalentComparison } from '@/pages/talents/TalentComparison';
import { TalentLocalGraphPanel } from '@/pages/talents/TalentLocalGraphPanel';
import {
  classifyMatchingError,
  createMatchingIdempotencyKey,
  filterCandidateEvidence,
  formatExpectedMonths,
  formatSuccessionTier,
  matchingM6Api,
  type SuccessionCandidateOut,
  type SuccessionDraftOut,
  type SuccessionPlan,
} from '@/services/matching';
import { useAuthStore } from '@/stores/authStore';

const successionPlanCache = new Map<string, SuccessionPlan>();

export function SuccessionPanel({
  jobId,
  jobName,
  canEdit,
}: {
  jobId: number;
  jobName: string;
  canEdit: boolean;
}) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const [plan, setPlan] = useState<SuccessionPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  // Selected candidates for 2-person comparison
  const [compareIds, setCompareIds] = useState<number[]>([]);
  const [compareOpen, setCompareOpen] = useState(false);

  // Local graph drawer target
  const [graphTarget, setGraphTarget] = useState<{
    id: number;
    name: string;
  } | null>(null);

  // Development draft state (draft only, no dispatch/M7)
  const [draftCandidate, setDraftCandidate] =
    useState<SuccessionCandidateOut | null>(null);
  const [draftReason, setDraftReason] = useState('');
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const [draftSubmitting, setDraftSubmitting] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftConflictMsg, setDraftConflictMsg] = useState<string | null>(null);
  const [savedDraft, setSavedDraft] = useState<SuccessionDraftOut | null>(null);
  const [reloadingDraft, setReloadingDraft] = useState(false);
  const [recoveryId, setRecoveryId] = useState<number | null>(null);
  const recoveryKey = `tc_m6_succession_draft:${user?.id ?? 'none'}:${jobId}`;

  const abortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);
  const draftSessionRef = useRef(0);

  const cacheKey = `${user?.id ?? 'anon'}:${jobId}`;

  const clearRestricted = useCallback(
    (message: string) => {
      const prefix = `${user?.id ?? 'anon'}:`;
      for (const k of successionPlanCache.keys()) {
        if (k.startsWith(prefix)) successionPlanCache.delete(k);
      }
      setPlan(null);
      setCompareIds([]);
      setCompareOpen(false);
      setGraphTarget(null);
      setDraftCandidate(null);
      setSavedDraft(null);
      setAuthRevokedMsg(message);
    },
    [user?.id],
  );

  const loadPlan = useCallback(
    async (forceRefresh = false) => {
      const seq = ++seqRef.current;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      setErrorMsg(null);
      setAuthRevokedMsg(null);
      if (!forceRefresh) {
        const cached = successionPlanCache.get(cacheKey);
        if (cached) {
          setPlan(cached);
          setLoading(false);
          return;
        }
      }

      setLoading(true);
      try {
        const res = await matchingM6Api.getSuccessionPlan(
          jobId,
          { top_k: 10 },
          ac.signal,
        );
        if (seq !== seqRef.current || ac.signal.aborted) return;
        successionPlanCache.set(cacheKey, res);
        setPlan(res);
      } catch (err) {
        if (ac.signal.aborted || seq !== seqRef.current) return;
        const classified = classifyMatchingError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          clearRestricted(classified.message);
        } else {
          setPlan(null);
          setErrorMsg(classified.message);
        }
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [cacheKey, clearRestricted, jobId],
  );

  useEffect(() => {
    setCompareIds([]);
    setDraftCandidate(null);
    setDraftReason('');
    setDraftKey(null);
    setDraftError(null);
    setDraftConflictMsg(null);
    setSavedDraft(null);
    const stored = Number(localStorage.getItem(recoveryKey));
    setRecoveryId(Number.isSafeInteger(stored) && stored > 0 ? stored : null);
    const sequence = seqRef;
    void loadPlan();
    return () => {
      ++sequence.current;
      abortRef.current?.abort();
    };
  }, [jobId, loadPlan, recoveryKey, user?.id]);

  const toggleCompareId = (id: number) => {
    setCompareIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (prev.length >= 2) return [prev[1], id];
      return [...prev, id];
    });
  };

  const handleOpenDraft = (cand: SuccessionCandidateOut) => {
    draftSessionRef.current += 1;
    setDraftCandidate(cand);
    setDraftReason('');
    setDraftKey(null);
    setDraftError(null);
    setDraftConflictMsg(null);
    setSavedDraft(null);
  };

  const handleCloseDraft = () => {
    draftSessionRef.current += 1;
    setDraftCandidate(null);
  };

  const handleSubmitDraft = async () => {
    if (!canEdit || !plan || !draftCandidate) return;
    setDraftError(null);
    setDraftConflictMsg(null);

    const reason = draftReason.trim();
    if (!reason) {
      setDraftError('请填写培养草稿说明与重点补齐方向。');
      return;
    }

    const key =
      draftKey ??
      createMatchingIdempotencyKey(
        `succ-${jobId}-${draftCandidate.candidate.talent_id}`,
      );
    if (!draftKey) setDraftKey(key);

    setDraftSubmitting(true);
    const seq = seqRef.current;
    try {
      const created = await matchingM6Api.createSuccessionDraft(
        jobId,
        {
          talent_id: draftCandidate.candidate.talent_id,
          reason,
          snapshot_hash: plan.snapshot_hash,
        },
        plan.job_version,
        key,
      );
      if (seq !== seqRef.current) return;
      setSavedDraft(created);
      setRecoveryId(created.id);
      localStorage.setItem(recoveryKey, String(created.id));
      setDraftKey(null);
    } catch (err) {
      if (seq !== seqRef.current) return;
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestricted(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        // 409 保留用户草稿说明，要求刷新继任证据后重新确认
        setDraftKey(null);
        setDraftConflictMsg(classified.message);
        return;
      }
      setDraftError(classified.message);
    } finally {
      if (seq === seqRef.current) setDraftSubmitting(false);
    }
  };

  const handleRefreshAfterConflict = async () => {
    setDraftConflictMsg(null);
    await loadPlan(true);
  };

  const handleReloadDraft = async (openWhenClosed = false) => {
    const id = savedDraft?.id ?? recoveryId;
    if (!id) return;
    const seq = seqRef.current;
    const draftSession = draftSessionRef.current;
    setReloadingDraft(true);
    setDraftError(null);
    try {
      const latest = await matchingM6Api.getSuccessionDraft(
        jobId,
        id,
      );
      if (seq !== seqRef.current) return;
      if (draftSession !== draftSessionRef.current) return;
      setSavedDraft(latest);
      if (openWhenClosed) {
        setDraftCandidate(latest.candidate);
      } else {
        setDraftCandidate((prev) => (prev ? latest.candidate : null));
      }
      setDraftReason(latest.reason);
    } catch (err) {
      if (seq !== seqRef.current) return;
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        clearRestricted(classified.message);
      } else {
        if (draftSession !== draftSessionRef.current) return;
        setSavedDraft(null);
        setDraftError(classified.message);
      }
    } finally {
      if (seq === seqRef.current) setReloadingDraft(false);
    }
  };

  if (authRevokedMsg) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <div className="font-semibold">权限重验未通过 · 继任内容已隐藏</div>
          <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-3 p-5" aria-label="正在加载继任梯队">
        <SkeletonBlock className="h-16 w-full rounded-xl" />
        <SkeletonBlock className="h-44 w-full rounded-xl" />
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="p-5">
        <ErrorState
          title="加载继任梯队失败"
          message={errorMsg}
          onRetry={() => void loadPlan(true)}
        />
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="p-5">
        <EmptyState
          title="暂无继任梯队数据"
          description="请切换岗位或稍后重试。"
        />
      </div>
    );
  }

  return (
    <div className="space-y-4 p-5 text-xs">
      {/* 1. 授权口径与岗位编制汇总（储备不占编制，qualified_count 单列） */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-accent bg-accent-subtle/40 px-4 py-2.5 text-secondary">
        <div className="flex items-start gap-2">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
          <div className="space-y-0.5">
            <div className="font-medium text-primary">
              面向内部后备梯队培养：核算编制空缺与达标数、识别内部可培养人选，并起草不自动生效的培养建议草稿。
            </div>
            <div className="text-[11px] text-secondary">
              {plan.scope_note || '当前授权可见范围继任分析'}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
          <Badge tone="neutral">岗位版本 v{plan.job_version}</Badge>
          <Badge tone="neutral">
            证据快照 {plan.snapshot_hash.slice(0, 12)}
          </Badge>
          {recoveryId && !savedDraft && (
            <Button variant="secondary" size="sm" disabled={reloadingDraft}
              onClick={() => void handleReloadDraft(true)}>找回已保存草稿</Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadPlan(true)}
          >
            <RefreshCw className="h-3 w-3" />
            刷新继任证据
          </Button>
        </div>
      </div>

      {draftError && !draftCandidate && <ErrorState title="草稿回读失败" message={draftError}
        onRetry={() => void handleReloadDraft(true)} />}

      <div className="grid grid-cols-7 gap-2 tabular-nums">
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">目标编制</div>
          <div className="mt-1 font-mono text-lg font-bold text-primary">
            {plan.target}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">在职占编</div>
          <div className="mt-1 font-mono text-lg font-bold text-accent">
            {plan.in_service}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">外部储备</div>
          <div className="mt-1 font-mono text-lg font-bold text-secondary">
            {plan.candidate_pool}
          </div>
          <div className="text-[10px] text-muted">不占编制</div>
        </div>
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">岗位空缺</div>
          <div
            className={`mt-1 font-mono text-lg font-bold ${
              plan.vacant > 0 ? 'text-status-warning' : 'text-status-success'
            }`}
          >
            {plan.vacant}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">超编人数</div>
          <div
            className={`mt-1 font-mono text-lg font-bold ${
              plan.overstaffed > 0 ? 'text-status-danger' : 'text-primary'
            }`}
          >
            {plan.overstaffed}
          </div>
        </div>
        <div className="rounded-lg border border-border-accent bg-accent-subtle/40 p-2.5">
          <div className="text-[11px] text-accent">达标合格数</div>
          <div className="mt-1 font-mono text-lg font-bold text-accent">
            {plan.qualified_count}
          </div>
          <div className="text-[10px] text-secondary">单独列示</div>
        </div>
        <div className="rounded-lg border border-border bg-elevated p-2.5">
          <div className="text-[11px] text-muted">资质待核实</div>
          <div
            className={`mt-1 font-mono text-lg font-bold ${
              plan.qualification_pending_count > 0
                ? 'text-status-warning'
                : 'text-primary'
            }`}
          >
            {plan.qualification_pending_count}
          </div>
        </div>
      </div>

      {/* 两人能力对比操作条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3.5 py-2">
        <span className="text-secondary">
          勾选 2 位继任候选人可复用能力对比视图；培养草稿仅留存草稿，不自动派发或调整职级。
        </span>
        <Button
          variant="primary"
          size="sm"
          disabled={compareIds.length !== 2}
          onClick={() => setCompareOpen(true)}
        >
          <Users className="h-3.5 w-3.5" />
          对照已选 2 人（{compareIds.length}/2）
        </Button>
      </div>

      {/* 2. 继任候选清单 */}
      {plan.candidates.length === 0 ? (
        <EmptyState
          title="暂无可展示的继任候选人"
          description="当前岗位及授权范围内暂无满足继任分析条件的候选人。"
        />
      ) : (
        <div className="space-y-3">
          {plan.candidates.map((item) => {
            const { candidate } = item;
            const tier = formatSuccessionTier(item.tier);
            const ownEvidence = filterCandidateEvidence(
              candidate.talent_id,
              item.evidence,
            );
            const checked = compareIds.includes(candidate.talent_id);
            return (
              <article
                key={candidate.talent_id}
                className="space-y-2.5 rounded-xl border border-border bg-surface p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex cursor-pointer items-center gap-1.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCompareId(candidate.talent_id)}
                        aria-label={`勾选对比继任人选 ${candidate.talent_name}`}
                      />
                      <span className="text-sm font-semibold text-primary">
                        {candidate.talent_name}
                      </span>
                    </label>
                    <Badge tone={tier.tone}>{tier.label}</Badge>
                    <Badge tone="neutral" className="font-mono tabular-nums">
                      <Clock className="mr-1 inline h-3 w-3" />
                      准备周期：{formatExpectedMonths(item.expected_months)}
                    </Badge>
                    {candidate.official_score !== null &&
                      candidate.official_score !== undefined && (
                        <Badge tone="accent" className="font-mono tabular-nums">
                          正式匹配 {candidate.official_score} 分
                        </Badge>
                      )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() =>
                        setGraphTarget({
                          id: candidate.talent_id,
                          name: candidate.talent_name,
                        })
                      }
                    >
                      <GitBranch className="h-3.5 w-3.5 text-accent" />
                      局部关系图
                    </Button>
                    {canEdit && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={() => handleOpenDraft(item)}
                      >
                        <FileEdit className="h-3.5 w-3.5" />
                        起草培养草稿
                      </Button>
                    )}
                  </div>
                </div>

                {/* 准备周期依据 */}
                <div className="rounded-lg border border-border bg-elevated px-3 py-2 text-secondary">
                  <span className="font-semibold text-primary">
                    准备周期依据：
                  </span>
                  <span>{item.preparation_basis || '待补充实证依据'}</span>
                </div>

                {/* 继任差距与不确定性 */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-elevated/60 p-2.5">
                    <div className="font-semibold text-primary">
                      继任能力与经验差距（{item.gaps.length}）
                    </div>
                    {item.gaps.length > 0 ? (
                      <ul className="mt-1 space-y-1 text-secondary">
                        {item.gaps.map((gap, idx) => (
                          <li key={idx}>• {gap}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">当前无明显短板差距。</p>
                    )}
                  </div>

                  <div className="rounded-lg border border-border bg-elevated/60 p-2.5">
                    <div className="font-semibold text-primary">
                      待核实与不确定项（{item.uncertainty.length}）
                    </div>
                    {item.uncertainty.length > 0 ? (
                      <ul className="mt-1 space-y-1 text-status-warning">
                        {item.uncertainty.map((u, idx) => (
                          <li key={idx}>• {u}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-1 text-muted">暂无额外待核实项。</p>
                    )}
                  </div>
                </div>

                {/* 逐人来源证据 */}
                {ownEvidence.length > 0 && (
                  <div className="space-y-1 rounded-lg border border-border bg-surface p-2.5">
                    <div className="flex items-center gap-1 font-semibold text-secondary">
                      <BookOpen className="h-3 w-3 text-accent" />
                      <span>本人来源证据（{ownEvidence.length} 条）</span>
                    </div>
                    {ownEvidence.map((ev, idx) => (
                      <div key={idx} className="text-[11px] text-secondary">
                        • {ev.field}
                        {ev.source_version ? `（v${ev.source_version}）` : ''}
                        {ev.quote ? `：${ev.quote}` : ''}
                      </div>
                    ))}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* 3. 继任培养草稿抽屉（仅草稿，不派发/不任命/不改职级） */}
      <SlideOverDrawer
        open={Boolean(draftCandidate)}
        onClose={handleCloseDraft}
        title={
          draftCandidate
            ? `起草继任培养草稿 · ${draftCandidate.candidate.talent_name}`
            : '起草继任培养草稿'
        }
        subtitle={`目标岗位：《${jobName}》（v${plan.job_version}） · 仅保存草稿，不自动派发培训计划或调整职级`}
        widthClass="max-w-xl"
        footer={
          <Button
            variant="secondary"
            size="sm"
            onClick={handleCloseDraft}
          >
            关闭
          </Button>
        }
      >
        {draftCandidate && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-border bg-elevated p-3.5">
              <div className="font-semibold text-primary">
                {draftCandidate.candidate.talent_name} · 准备周期：
                {formatExpectedMonths(draftCandidate.expected_months)}
              </div>
              <p className="mt-1 text-secondary">
                依据：{draftCandidate.preparation_basis}
              </p>
              <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                绑定证据快照：{plan.snapshot_hash}
              </div>
            </div>

            <div>
              <label className="mb-1 block font-medium text-secondary">
                培养草稿说明与重点补齐方向
              </label>
              <Input
                aria-label="培养草稿说明"
                value={draftReason}
                onChange={(e) => {
                  setDraftReason(e.target.value);
                  setDraftKey(null);
                }}
                placeholder="例如：优先安排信创容灾实战轮岗与架构评审导师带教"
                className="w-full text-xs"
              />
            </div>

            {draftConflictMsg && (
              <div
                role="alert"
                className="space-y-2 rounded-xl border border-border bg-status-warning-bg p-3 text-status-warning"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{draftConflictMsg}</span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleRefreshAfterConflict()}
                >
                  <RefreshCw className="h-3 w-3" />
                  刷新继任证据并重新确认
                </Button>
              </div>
            )}

            {draftError && <ErrorState message={draftError} />}

            {savedDraft && (
              <div
                role="status"
                className="space-y-2 rounded-xl border border-border bg-status-success-bg p-3.5 text-status-success"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    培养草稿已保存（草稿编号 #{savedDraft.id}）
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone="neutral">状态：草稿</Badge>
                    <Badge tone="warning">未派发</Badge>
                  </div>
                </div>
                <p className="text-secondary">
                  草稿说明：{savedDraft.reason}（仅留存培养草稿，未派发培训计划、未变更职级或任命）
                </p>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={reloadingDraft}
                  onClick={() => void handleReloadDraft()}
                >
                  <RefreshCw className="h-3 w-3" />
                  重新鉴权回读草稿
                </Button>
                <Button variant="secondary" size="sm" onClick={() => navigate(
                  `/training?succession_candidate_id=${savedDraft.id}&talent_id=${savedDraft.talent_id}&job_id=${savedDraft.job_id}`,
                )}>
                  转入个人培养计划
                </Button>
              </div>
            )}

            <div className="flex justify-end">
              <Button
                variant="primary"
                size="sm"
                loading={draftSubmitting}
                onClick={() => void handleSubmitDraft()}
              >
                保存培养草稿
              </Button>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* 4. 两人能力对照抽屉（复用 TalentComparison） */}
      <SlideOverDrawer
        open={compareOpen && compareIds.length === 2}
        onClose={() => setCompareOpen(false)}
        title={`继任候选人能力对照 · 《${jobName}》`}
        widthClass="max-w-6xl"
        footer={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setCompareOpen(false)}
          >
            关闭
          </Button>
        }
      >
        {compareOpen && compareIds.length === 2 && (
          <TalentComparison ids={compareIds}>
            <p className="text-xs text-secondary">
              已在「画像对比」与「局部关系图」页签中展示两位继任候选人的能力雷达与逐项证据。
            </p>
          </TalentComparison>
        )}
      </SlideOverDrawer>

      {/* 5. 局部关系图抽屉（复用受控 graphApi 与 TalentLocalGraphPanel） */}
      <SlideOverDrawer
        open={Boolean(graphTarget)}
        onClose={() => setGraphTarget(null)}
        title={
          graphTarget
            ? `候选人局部关系图 · ${graphTarget.name}`
            : '候选人局部关系图'
        }
        subtitle="基于受控图谱查询入口与当前账号权限展示 1～3 跳关联关系与原始依据"
        widthClass="max-w-4xl"
        footer={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setGraphTarget(null)}
          >
            关闭
          </Button>
        }
      >
        {graphTarget && <TalentLocalGraphPanel targets={[graphTarget]} />}
      </SlideOverDrawer>
    </div>
  );
}
