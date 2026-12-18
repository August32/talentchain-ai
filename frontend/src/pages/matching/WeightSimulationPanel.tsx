import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  History,
  Info,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LumiMascot } from '@/components/brand/LumiMascot';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
} from '@/components/ui';
import {
  MATCH_FACTOR_LABELS,
  MATCH_FACTOR_ORDER,
  classifyMatchingError,
  computeRankDelta,
  formatHardStatus,
  matchingM6Api,
  validateWeights,
  type MatchWeights,
  type VersionList,
  type WeightComparison,
  type WeightSuggestion,
} from '@/services/matching';
import { useAuthStore } from '@/stores/authStore';

const DEFAULT_WEIGHTS: MatchWeights = {
  skill_fit: 0.35,
  experience_fit: 0.25,
  assessment_fit: 0.25,
  vector_score: 0.15,
};

export function WeightSimulationPanel({
  jobId,
  jobName,
  includeInService,
  includeCandidates,
}: {
  jobId: number;
  jobName: string;
  includeInService: boolean;
  includeCandidates: boolean;
}) {
  const user = useAuthStore((s) => s.user);
  const [inputs, setInputs] = useState<Record<keyof MatchWeights, string>>({
    skill_fit: String(DEFAULT_WEIGHTS.skill_fit),
    experience_fit: String(DEFAULT_WEIGHTS.experience_fit),
    assessment_fit: String(DEFAULT_WEIGHTS.assessment_fit),
    vector_score: String(DEFAULT_WEIGHTS.vector_score),
  });

  const [simLoading, setSimLoading] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);
  const [comparison, setComparison] = useState<WeightComparison | null>(null);

  const [sugLoading, setSugLoading] = useState(false);
  const [sugError, setSugError] = useState<string | null>(null);
  const [suggestion, setSuggestion] = useState<WeightSuggestion | null>(null);
  const [adoptedNotice, setAdoptedNotice] = useState<string | null>(null);

  const [versionsList, setVersionsList] = useState<VersionList | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  const simAbortRef = useRef<AbortController | null>(null);
  const sugAbortRef = useRef<AbortController | null>(null);
  const seqRef = useRef(0);

  // 换岗位或切号时中止在途请求并清空旧结果
  useEffect(() => {
    seqRef.current += 1;
    simAbortRef.current?.abort();
    sugAbortRef.current?.abort();
    setComparison(null);
    setSimError(null);
    setSuggestion(null);
    setSugError(null);
    setAdoptedNotice(null);
    setVersionsList(null);
    setVersionsOpen(false);
    setAuthRevokedMsg(null);
    return () => {
      simAbortRef.current?.abort();
      sugAbortRef.current?.abort();
    };
  }, [jobId, user?.id]);

  const parsedWeights: MatchWeights = useMemo(
    () => ({
      skill_fit: Number(inputs.skill_fit),
      experience_fit: Number(inputs.experience_fit),
      assessment_fit: Number(inputs.assessment_fit),
      vector_score: Number(inputs.vector_score),
    }),
    [inputs],
  );

  const weightCheck = useMemo(
    () => validateWeights(parsedWeights),
    [parsedWeights],
  );

  const handleClearRevoked = useCallback((message: string) => {
    setComparison(null);
    setSuggestion(null);
    setVersionsList(null);
    setAuthRevokedMsg(message);
  }, []);

  const handleRunSimulation = async () => {
    if (!weightCheck.valid) {
      setSimError(weightCheck.error);
      return;
    }
    const seq = ++seqRef.current;
    simAbortRef.current?.abort();
    const ac = new AbortController();
    simAbortRef.current = ac;

    setSimLoading(true);
    setSimError(null);
    setAuthRevokedMsg(null);
    try {
      const res = await matchingM6Api.simulateWeights(
        {
          job_id: jobId,
          weights: parsedWeights,
          include_in_service: includeInService,
          include_candidates: includeCandidates,
          top_k: 12,
        },
        ac.signal,
      );
      if (seq !== seqRef.current || ac.signal.aborted) return;
      setComparison(res);
    } catch (err) {
      if (ac.signal.aborted || seq !== seqRef.current) return;
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        handleClearRevoked(classified.message);
      } else {
        setSimError(classified.message);
      }
    } finally {
      if (seq === seqRef.current) setSimLoading(false);
    }
  };

  const handleRequestSuggestion = async () => {
    const seq = ++seqRef.current;
    sugAbortRef.current?.abort();
    const ac = new AbortController();
    sugAbortRef.current = ac;

    setSugLoading(true);
    setSugError(null);
    setAdoptedNotice(null);
    setAuthRevokedMsg(null);
    try {
      const res = await matchingM6Api.suggestWeights(jobId, ac.signal);
      if (seq !== seqRef.current || ac.signal.aborted) return;
      setSuggestion(res);
    } catch (err) {
      if (ac.signal.aborted || seq !== seqRef.current) return;
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        handleClearRevoked(classified.message);
      } else {
        setSugError(classified.message);
      }
    } finally {
      if (seq === seqRef.current) setSugLoading(false);
    }
  };

  const handleAdoptSuggestion = () => {
    if (!suggestion) return;
    setInputs({
      skill_fit: String(suggestion.weights.skill_fit),
      experience_fit: String(suggestion.weights.experience_fit),
      assessment_fit: String(suggestion.weights.assessment_fit),
      vector_score: String(suggestion.weights.vector_score),
    });
    setAdoptedNotice(
      '已将建议权重填入试算草稿输入框，尚未保存为正式权重，请点击「开始权重试算」查看排序变化。',
    );
  };

  const handleLoadWeightHistory = async () => {
    if (versionsOpen) {
      setVersionsOpen(false);
      return;
    }
    setVersionsOpen(true);
    setVersionsLoading(true);
    try {
      const res = await matchingM6Api.listWeightVersions(jobId);
      setVersionsList(res);
    } catch {
      setVersionsList(null);
    } finally {
      setVersionsLoading(false);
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
          <div className="font-semibold">权限重验未通过 · 试算内容已隐藏</div>
          <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 p-5 text-xs">
      {/* 1. 试算权重配置卡 */}
      <section className="space-y-3 rounded-xl border border-border bg-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <SlidersHorizontal className="h-4 w-4 text-accent" />
            <span>《{jobName}》权重试算对照（不改动正式配置）</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              loading={versionsLoading}
              onClick={() => void handleLoadWeightHistory()}
            >
              <History className="h-3.5 w-3.5" />
              正式权重历史
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={sugLoading}
              onClick={() => void handleRequestSuggestion()}
            >
              <Sparkles className="h-3.5 w-3.5 text-accent" />
              获取 AI 权重建议
            </Button>
          </div>
        </div>

        {/* 实时四维权重占比堆叠条 */}
        <div className="space-y-1.5">
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-subtle">
            {MATCH_FACTOR_ORDER.map((key, idx) => {
              const raw = Number(inputs[key]);
              const pct =
                Number.isFinite(raw) && raw > 0
                  ? Math.min(100, (raw / Math.max(weightCheck.sum || 1, 1)) * 100)
                  : 0;
              const segColors = [
                'bg-accent',
                'bg-accent-cyan',
                'bg-status-success',
                'bg-status-warning',
              ];
              return (
                <div
                  key={key}
                  style={{ width: `${pct}%` }}
                  title={`${MATCH_FACTOR_LABELS[key]}：${Math.round((Number.isFinite(raw) ? raw : 0) * 100)}%`}
                  className={`${segColors[idx % segColors.length]} h-full transition-all duration-200`}
                />
              );
            })}
          </div>
          <div className="grid grid-cols-4 gap-3 pt-1">
            {MATCH_FACTOR_ORDER.map((key) => {
              const numVal = Number(inputs[key]);
              const sliderVal = Number.isFinite(numVal)
                ? Math.max(0, Math.min(1, numVal))
                : 0;
              return (
                <div key={key} className="rounded-lg border border-border bg-surface p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-1">
                    <label className="font-medium text-secondary">
                      {MATCH_FACTOR_LABELS[key]}
                    </label>
                    <span className="font-mono text-[11px] font-semibold text-accent tabular-nums">
                      {Math.round(sliderVal * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    aria-label={`${MATCH_FACTOR_LABELS[key]}滑块`}
                    value={sliderVal}
                    onChange={(e) => {
                      const val = Number(e.target.value).toFixed(2);
                      setInputs((prev) => ({ ...prev, [key]: val }));
                      setAdoptedNotice(null);
                    }}
                    className="mb-2 h-1.5 w-full cursor-pointer accent-accent"
                  />
                  <Input
                    aria-label={`试算权重 ${MATCH_FACTOR_LABELS[key]}`}
                    type="number"
                    step="0.05"
                    min="0"
                    max="1"
                    value={inputs[key]}
                    onChange={(e) => {
                      const val = e.target.value;
                      setInputs((prev) => ({ ...prev, [key]: val }));
                      setAdoptedNotice(null);
                    }}
                    className="h-8 font-mono text-xs tabular-nums"
                  />
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-secondary">
              当前四项权重合计：
              <strong
                className={
                  weightCheck.valid
                    ? 'ml-1 font-mono text-status-success tabular-nums'
                    : 'ml-1 font-mono text-status-danger tabular-nums'
                }
              >
                {Number.isFinite(weightCheck.sum)
                  ? weightCheck.sum.toFixed(2)
                  : '无效'}
              </strong>
              <span className="ml-1 text-muted">（须等于 1.00）</span>
            </span>
          </div>
          <Button
            variant="primary"
            size="sm"
            loading={simLoading}
            disabled={!weightCheck.valid}
            onClick={() => void handleRunSimulation()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            开始权重试算
          </Button>
        </div>

        {!weightCheck.valid && weightCheck.error && (
          <p className="text-status-danger">{weightCheck.error}</p>
        )}

        {adoptedNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{adoptedNotice}</span>
          </div>
        )}
      </section>

      {/* 2. AI 权重建议区（仅显式触发，只作草稿参考，不自动保存） */}
      {sugLoading && (
        <div
          aria-label="正在思考权重建议"
          className="flex items-center gap-3 rounded-xl border border-border-accent bg-accent-subtle/40 p-4"
        >
          <LumiMascot state="thinking" size={40} showHalo={false} />
          <div>
            <div className="font-semibold text-accent">
              青脉小呱正在结合岗位要求推导建议权重…
            </div>
            <p className="mt-0.5 text-secondary">
              仅生成参考草稿，不会自动覆盖或发布正式权重配置。
            </p>
          </div>
        </div>
      )}

      {sugError && !sugLoading && (
        <ErrorState
          title="获取权重建议失败"
          message={sugError}
          onRetry={() => void handleRequestSuggestion()}
        />
      )}

      {suggestion && !sugLoading && (
        <section className="space-y-2.5 rounded-xl border border-border-accent bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              <span className="font-semibold text-primary">
                AI 权重建议草稿（岗位版本 v{suggestion.job_version}）
              </span>
              <Badge tone="warning">仅建议草稿 · 未发布</Badge>
            </div>
            <Button
              variant="primary"
              size="sm"
              onClick={handleAdoptSuggestion}
            >
              采纳为试算草稿
            </Button>
          </div>

          <p className="leading-relaxed text-secondary">{suggestion.reason}</p>

          <div className="grid grid-cols-4 gap-2 font-mono tabular-nums">
            {MATCH_FACTOR_ORDER.map((k) => (
              <div
                key={k}
                className="rounded-lg border border-border bg-elevated px-2.5 py-2"
              >
                <div className="font-sans text-[11px] text-muted">
                  {MATCH_FACTOR_LABELS[k]}
                </div>
                <div className="mt-0.5 font-semibold text-accent">
                  {suggestion.weights[k].toFixed(2)}
                </div>
              </div>
            ))}
          </div>

          {suggestion.evidence.length > 0 && (
            <div className="space-y-1 text-[11px] text-secondary">
              {suggestion.evidence.map((ev, idx) => (
                <div key={idx}>
                  • {ev.field}
                  {ev.quote ? `：${ev.quote}` : ''}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. 正式权重历史（复用 /versions?object_type=weights） */}
      {versionsOpen && (
        <section className="space-y-2 rounded-xl border border-border bg-surface p-4">
          <div className="font-semibold text-primary">正式权重变更历史</div>
          {versionsLoading ? (
            <SkeletonBlock className="h-14 w-full rounded-lg" />
          ) : !versionsList || versionsList.items.length === 0 ? (
            <p className="text-secondary">暂无正式权重历史版本记录。</p>
          ) : (
            <div className="space-y-1.5">
              {versionsList.items.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-elevated px-3 py-2"
                >
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    v{item.version_no}
                  </span>
                  <span className="text-secondary">
                    生效自 {item.valid_from.slice(0, 10)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 4. 试算结果对照表 */}
      {simLoading ? (
        <div className="space-y-2.5" aria-label="正在执行权重试算">
          <SkeletonBlock className="h-14 w-full rounded-xl" />
          <SkeletonBlock className="h-48 w-full rounded-xl" />
        </div>
      ) : simError ? (
        <ErrorState
          title="权重试算失败"
          message={simError}
          onRetry={() => void handleRunSimulation()}
        />
      ) : !comparison ? (
        <EmptyState
          title="尚未执行权重试算"
          description="调整上方四项权重（合计 1.00）或采纳 AI 建议草稿后，点击「开始权重试算」查看同一批候选人的名次变化对照。"
        />
      ) : (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-accent bg-accent-subtle/40 px-3 py-2">
            <div className="flex items-center gap-2 text-secondary">
              <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
              <span>{comparison.scope_note || '按当前授权范围展示试算结果'}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] tabular-nums">
              <Badge tone="warning">仅试算对照 · 未改正式权重</Badge>
              <Badge tone="neutral">
                冻结证据快照 {comparison.snapshot_hash.slice(0, 12)}
              </Badge>
            </div>
          </div>

          {/* 两版权重对照条 */}
          <div className="grid grid-cols-4 gap-2.5 font-mono tabular-nums">
            {MATCH_FACTOR_ORDER.map((k) => (
              <div
                key={k}
                className="rounded-lg border border-border bg-elevated p-2.5"
              >
                <div className="font-sans text-[11px] text-muted">
                  {MATCH_FACTOR_LABELS[k]}
                </div>
                <div className="mt-1 flex items-baseline gap-1.5">
                  <span className="text-secondary">
                    正式 {comparison.official_weights[k].toFixed(2)}
                  </span>
                  <span className="text-muted">→</span>
                  <span className="font-bold text-accent">
                    试算 {comparison.simulated_weights[k].toFixed(2)}
                  </span>
                </div>
              </div>
            ))}
          </div>

          {comparison.candidates.length === 0 ? (
            <EmptyState
              title="暂无可对照候选人"
              description="当前范围下未检索到符合对照条件的候选人。"
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-left text-xs tabular-nums">
                <thead className="bg-elevated text-secondary">
                  <tr>
                    <th className="px-3 py-2 font-semibold">候选人</th>
                    <th className="px-3 py-2 font-semibold">硬门槛状态</th>
                    <th className="px-3 py-2 font-semibold">正式分 / 名次</th>
                    <th className="px-3 py-2 font-semibold">试算分 / 名次</th>
                    <th className="px-3 py-2 font-semibold">名次变化</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {comparison.candidates.map((cand) => {
                    const hard = formatHardStatus(cand.hard_filter_status);
                    const delta = computeRankDelta(
                      cand.official_rank,
                      cand.simulated_rank,
                    );
                    const isExcluded = cand.hard_filter_status === 'failed';
                    const isPending =
                      cand.hard_filter_status === 'pending_verification';
                    return (
                      <tr
                        key={cand.talent_id}
                        className={
                          isExcluded
                            ? 'bg-status-danger-bg/30 text-secondary'
                            : 'hover:bg-elevated/60'
                        }
                      >
                        <td className="px-3 py-2.5 font-semibold text-primary">
                          {cand.talent_name}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={hard.tone}>{hard.label}</Badge>
                        </td>
                        <td className="px-3 py-2.5 font-mono">
                          {isExcluded
                            ? '已排除'
                            : isPending || cand.official_score == null
                              ? '待核实'
                              : `${cand.official_score} 分 / 第 ${cand.official_rank ?? '—'} 名`}
                        </td>
                        <td className="px-3 py-2.5 font-mono font-semibold text-accent">
                          {isExcluded
                            ? '仍不排名'
                            : isPending || cand.simulated_score == null
                              ? '待核实'
                              : `${cand.simulated_score} 分 / 第 ${cand.simulated_rank ?? '—'} 名`}
                        </td>
                        <td className="px-3 py-2.5">
                          {isExcluded ? (
                            <span className="inline-flex items-center gap-1 text-status-danger">
                              <AlertTriangle className="h-3 w-3" />
                              硬条件未过不参排
                            </span>
                          ) : delta === null ? (
                            <span className="text-muted">未入正式排名</span>
                          ) : delta > 0 ? (
                            <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-status-success">
                              <ArrowUpRight className="h-3.5 w-3.5" />
                              上升 {delta} 名
                            </span>
                          ) : delta < 0 ? (
                            <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-status-warning">
                              <ArrowDownRight className="h-3.5 w-3.5" />
                              下降 {Math.abs(delta)} 名
                            </span>
                          ) : (
                            <span className="text-secondary">名次不变</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
