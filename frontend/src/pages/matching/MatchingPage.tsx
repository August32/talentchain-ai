import * as Tabs from '@radix-ui/react-tabs';
import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Briefcase,
  Check,
  CheckCircle2,
  GitBranch,
  Info,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Users,
} from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { TalentLocalGraphPanel } from '@/pages/talents/TalentLocalGraphPanel';
import {
  AbilityComparison,
  M6FactorEvidencePanel,
  M6RankedMatch,
  M6UnrankedRow,
} from './MatchEvidence';
import { SuccessionPanel } from './SuccessionPanel';
import { WeightSimulationPanel } from './WeightSimulationPanel';
import { skillEvidence } from './evidence';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { authOrgApi, matchingApi, talentApi } from '@/services/api';
import {
  classifyMatchingError,
  formatHardStatus,
  isRankableCandidate,
  matchingM6Api,
  partitionMatchPairs,
  type MatchPair,
} from '@/services/matching';
import { useAuthStore } from '@/stores/authStore';
import type {
  DepartmentOut,
  PositionOut,
  PositionShortageAlertOut,
  TalentListItemOut,
} from '@/types';

async function loadTalents() {
  const items: TalentListItemOut[] = [];
  for (let page = 1; ; page++) {
    const result = await talentApi.list({ page, page_size: 100 });
    items.push(...result.items);
    if (!result.items.length || items.length >= result.total) return items;
  }
}

const subTabClass =
  'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-medium text-secondary hover:text-accent focus-visible:ring-2 focus-visible:ring-accent data-[state=active]:bg-surface data-[state=active]:text-accent data-[state=active]:shadow-xs';

export function MatchingPage() {
  const user = useAuthStore((s) => s.user);
  const canEditJob = user?.role_code === 'hr' || user?.role_code === 'admin';

  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [alerts, setAlerts] = useState<PositionShortageAlertOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [alertsError, setAlertsError] = useState<string | null>(null);

  // Bidirectional matching mode & right-panel sub-tab
  const [mode, setMode] = useState<'job-to-talents' | 'talent-to-jobs'>(
    'job-to-talents',
  );
  const [rightTab, setRightTab] = useState<'ranking' | 'weights' | 'succession'>(
    'ranking',
  );
  const [query] = useSearchParams();
  const requestedJob = Number(query.get('job'));
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedTalentId, setSelectedTalentId] = useState<number | null>(null);
  const [includeInService, setIncludeInService] = useState(true);
  const [includeCandidates, setIncludeCandidates] = useState(true);

  const [search, setSearch] = useState('');
  const request = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const [matchPairs, setMatchPairs] = useState<MatchPair[]>([]);
  const [scopeNote, setScopeNote] = useState<string>('');
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimerRef = useRef<number | null>(null);
  const matchCacheRef = useRef<
    Map<string, { items: MatchPair[]; scopeNote: string }>
  >(new Map());

  // Explainable match report drawer
  const [activePair, setActivePair] = useState<MatchPair | null>(null);

  // JD AI Parse Modal
  const [jdModalOpen, setJdModalOpen] = useState(false);
  const [jdDeptId, setJdDeptId] = useState('2');
  const [jdJobName, setJdJobName] = useState('');
  const [jdHeadcount, setJdHeadcount] = useState('3');
  const [jdRawText, setJdRawText] = useState('');
  const [jdParsing, setJdParsing] = useState(false);
  const [jdError, setJdError] = useState<string | null>(null);

  const triggerCelebrate = useCallback(() => {
    setCelebrating(true);
    if (celebrateTimerRef.current) {
      window.clearTimeout(celebrateTimerRef.current);
    }
    celebrateTimerRef.current = window.setTimeout(() => {
      setCelebrating(false);
    }, 1800);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  const loadShortageAlerts = useCallback(async () => {
    setAlertsLoading(true);
    setAlertsError(null);
    try {
      const items = await matchingApi.getShortageAlerts();
      setAlerts(items);
    } catch (err) {
      setAlerts([]);
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setMatchPairs([]);
        setActivePair(null);
        setAuthRevokedMsg(classified.message);
      } else {
        setAlertsError(classified.message);
      }
    } finally {
      setAlertsLoading(false);
    }
  }, []);

  const loadBaseData = useCallback(async () => {
    request.current++;
    setLoading(true);
    setErrorMsg(null);
    setAlertsError(null);
    setAuthRevokedMsg(null);
    void loadShortageAlerts();
    try {
      const [deptRes, posRes, talentRes] = await Promise.all([
        authOrgApi.listDepartments(),
        matchingApi.listPositions(),
        loadTalents(),
      ]);
      setDepartments(deptRes);
      setPositions(posRes);
      setTalents(talentRes);

      setSelectedJobId(
        (prev) =>
          prev ??
          posRes.find((p) => p.id === requestedJob)?.id ??
          posRes[0]?.id ??
          null,
      );
      setSelectedTalentId((prev) => prev ?? talentRes[0]?.id ?? null);
    } catch (err) {
      const classified = classifyMatchingError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setMatchPairs([]);
        setActivePair(null);
        setAuthRevokedMsg(classified.message);
      } else {
        setErrorMsg(classified.message);
      }
    } finally {
      setLoading(false);
    }
  }, [loadShortageAlerts, requestedJob]);

  useEffect(() => {
    matchCacheRef.current.clear();
    setMatchPairs([]);
    setActivePair(null);
    void loadBaseData();
  }, [loadBaseData, user?.id]);

  const runMatching = useCallback(
    async (forceRefresh = false) => {
      const version = ++request.current;
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      setMatchError(null);
      setAuthRevokedMsg(null);
      if (mode === 'job-to-talents' && !selectedJobId) {
        setMatchPairs([]);
        setScopeNote('');
        setMatchLoading(false);
        return;
      }
      if (mode === 'talent-to-jobs' && !selectedTalentId) {
        setMatchPairs([]);
        setScopeNote('');
        setMatchLoading(false);
        return;
      }

      const cacheKey =
        mode === 'job-to-talents'
          ? `${user?.id ?? 'anon'}:job:${selectedJobId}:${includeInService}:${includeCandidates}`
          : `${user?.id ?? 'anon'}:talent:${selectedTalentId}`;

      if (!forceRefresh) {
        const cached = matchCacheRef.current.get(cacheKey);
        if (cached) {
          setMatchPairs(cached.items);
          setScopeNote(cached.scopeNote);
          setMatchLoading(false);
          return;
        }
      }

      setMatchPairs([]);
      setScopeNote('');
      setMatchLoading(true);
      try {
        if (mode === 'job-to-talents' && selectedJobId) {
          const res = await matchingM6Api.matchJobToTalents(
            {
              job_id: selectedJobId,
              include_in_service: includeInService,
              include_candidates: includeCandidates,
              top_k: 50,
            },
            ac.signal,
          );
          if (version !== request.current || ac.signal.aborted) return;
          const items = res.items ?? [];
          const note = res.scope_note ?? '';
          matchCacheRef.current.set(cacheKey, { items, scopeNote: note });
          setMatchPairs(items);
          setScopeNote(note);
          if (items.some((i) => isRankableCandidate(i.candidate))) {
            triggerCelebrate();
          }
        } else if (mode === 'talent-to-jobs' && selectedTalentId) {
          const res = await matchingM6Api.matchTalentToJobs(
            {
              talent_id: selectedTalentId,
              top_k: 20,
            },
            ac.signal,
          );
          if (version !== request.current || ac.signal.aborted) return;
          const items = res.items ?? [];
          const note = res.scope_note ?? '';
          matchCacheRef.current.set(cacheKey, { items, scopeNote: note });
          setMatchPairs(items);
          setScopeNote(note);
          if (items.some((i) => isRankableCandidate(i.candidate))) {
            triggerCelebrate();
          }
        }
      } catch (err) {
        if (version !== request.current || ac.signal.aborted) return;
        const classified = classifyMatchingError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          matchCacheRef.current.clear();
          setMatchPairs([]);
          setActivePair(null);
          setAuthRevokedMsg(classified.message);
        } else {
          setMatchError(classified.message);
        }
      } finally {
        if (version === request.current) setMatchLoading(false);
      }
    },
    [
      includeCandidates,
      includeInService,
      mode,
      selectedJobId,
      selectedTalentId,
      triggerCelebrate,
      user?.id,
    ],
  );

  useEffect(() => {
    if (!loading && !errorMsg) {
      void runMatching();
    }
  }, [loading, errorMsg, runMatching]);

  const partitioned = useMemo(
    () => partitionMatchPairs(matchPairs),
    [matchPairs],
  );

  const alertByJobId = useMemo(
    () => Object.fromEntries(alerts.map((a) => [a.job_id, a])),
    [alerts],
  );

  const totalShortageGap = useMemo(
    () => alerts.reduce((sum, a) => sum + a.shortage_gap, 0),
    [alerts],
  );

  const selectedJob = useMemo(
    () => positions.find((p) => p.id === selectedJobId) ?? null,
    [positions, selectedJobId],
  );

  const selectedJobAlert = useMemo(
    () => (selectedJob ? alertByJobId[selectedJob.id] ?? null : null),
    [alertByJobId, selectedJob],
  );

  const selectedTalent = useMemo(
    () => talents.find((t) => t.id === selectedTalentId) ?? null,
    [talents, selectedTalentId],
  );

  const requiredQualifications = useMemo(() => {
    const raw = (
      selectedJob as (PositionOut & { required_qualifications_json?: string[] }) | null
    )?.required_qualifications_json;
    return Array.isArray(raw) ? raw.filter(Boolean) : [];
  }, [selectedJob]);

  const handleParseJD = async () => {
    if (!jdJobName.trim() || !jdRawText.trim()) {
      setJdError('请完整填写岗位名称与岗位说明书（JD）原文');
      return;
    }
    setJdParsing(true);
    setJdError(null);
    try {
      const created = await matchingApi.parseJD({
        dept_id: Number(jdDeptId) || 2,
        job_name: jdJobName.trim(),
        job_category: 'tech',
        target_headcount: Math.max(1, Number(jdHeadcount) || 2),
        jd_raw_text: jdRawText.trim(),
      });
      setJdModalOpen(false);
      setJdJobName('');
      setJdRawText('');
      matchCacheRef.current.clear();
      await loadBaseData();
      setSelectedJobId(created.id);
      setMode('job-to-talents');
    } catch (err) {
      setJdError(err instanceof Error ? err.message : 'AI 解析岗位 JD 建模失败');
    } finally {
      setJdParsing(false);
    }
  };

  const activePairJob = useMemo(
    () => positions.find((p) => p.id === activePair?.job_id) ?? null,
    [activePair, positions],
  );
  const activePairTalent = useMemo(
    () => talents.find((t) => t.id === activePair?.candidate.talent_id) ?? null,
    [activePair, talents],
  );

  const activePairSkillCoverage = useMemo(() => {
    if (!activePairJob || !activePairTalent) return [];
    return skillEvidence(
      activePairJob.required_skills_json,
      activePairTalent.profile_tags?.skills,
    );
  }, [activePairJob, activePairTalent]);

  const lumiState: LumiState = useMemo(() => {
    if (
      authRevokedMsg ||
      matchError ||
      (!matchLoading && matchPairs.length === 0)
    ) {
      return 'empty';
    }
    if (matchLoading) return 'thinking';
    if (celebrating) return 'celebrate';
    return 'idle';
  }, [authRevokedMsg, celebrating, matchError, matchLoading, matchPairs.length]);

  const inServiceCountByJobName = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const t of talents) {
      if (t.person_status === 'in_service' && t.job_name) {
        counts[t.job_name] = (counts[t.job_name] ?? 0) + 1;
      }
    }
    return counts;
  }, [talents]);

  const computeVacancyGap = useCallback(
    (pos: PositionOut) => {
      const al = alertByJobId[pos.id];
      if (al) return al.shortage_gap;
      if (!alertsLoading && !alertsError) return 0;
      const inService = inServiceCountByJobName[pos.job_name] ?? 0;
      return Math.max(0, pos.target_headcount - inService);
    },
    [alertByJobId, alertsError, alertsLoading, inServiceCountByJobName],
  );

  const filteredTalents = talents.filter((t) =>
    [t.full_name, t.dept_name].some((v) =>
      v?.toLowerCase().includes(search.trim().toLowerCase()),
    ),
  );
  const qualifiedCount =
    selectedJobAlert?.current_qualified_count ??
    selectedJob?.current_qualified_count ??
    0;
  const targetHeadcount = selectedJob?.target_headcount ?? 0;
  const currentGap = selectedJob ? computeVacancyGap(selectedJob) : 0;
  const currentInServiceCount = selectedJob
    ? Math.max(0, targetHeadcount - currentGap)
    : 0;

  const renderRankingContent = () => {
    if (authRevokedMsg) {
      return (
        <div className="p-5">
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">权限重验未通过 · 匹配结果已隐藏</div>
              <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
            </div>
          </div>
        </div>
      );
    }

    if (matchLoading || loading) {
      return (
        <div aria-label="正在匹配" className="space-y-3 p-4">
          <SkeletonBlock className="h-28 w-full rounded-xl" />
          <SkeletonBlock className="h-28 w-full rounded-xl" />
          <SkeletonBlock className="h-28 w-full rounded-xl" />
        </div>
      );
    }

    if (matchError) {
      return (
        <div className="p-5">
          <ErrorState
            message={matchError}
            onRetry={() => void runMatching()}
          />
        </div>
      );
    }

    if (matchPairs.length === 0) {
      return (
        <div className="p-6">
          <EmptyState
            title="暂无匹配候选记录"
            description={
              mode === 'job-to-talents'
                ? '请扩大人才范围或切换岗位。'
                : '请选择其他人才查看推荐岗位。'
            }
            icon={<Users className="h-5 w-5" />}
          />
        </div>
      );
    }

    return (
      <div className="space-y-4">
        {scopeNote && (
          <div className="mx-5 mt-4 flex items-center gap-2 rounded-lg border border-border-accent bg-accent-subtle/40 px-3 py-2 text-xs text-secondary">
            <Info className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span>{scopeNote}</span>
          </div>
        )}

        {/* 1. 保留已批准旧圆环排名（仅 hard_filter_status === 'passed' 且有分者） */}
        {partitioned.ranked.length > 0 ? (
          <div className="divide-y divide-border" aria-label="匹配列表">
            {partitioned.ranked.map((pair, idx) => (
              <M6RankedMatch
                key={`${pair.job_id}-${pair.candidate.talent_id}`}
                rank={pair.candidate.official_rank ?? idx + 1}
                pair={pair}
                reverse={mode === 'talent-to-jobs'}
                job={positions.find((p) => p.id === pair.job_id)}
                person={talents.find((t) => t.id === pair.candidate.talent_id)}
                onOpen={() => setActivePair(pair)}
              />
            ))}
          </div>
        ) : (
          <div className="px-5 py-4 text-xs text-secondary">
            当前暂无同时通过硬性门槛且具备完整评分的正式入围人选。
          </div>
        )}

        {/* 2. 待核实单列（不画假 0 分圆环，不进入正式名次） */}
        {partitioned.pending.length > 0 && (
          <section className="mx-5 space-y-2 rounded-xl border border-border bg-elevated p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-primary">
                待核实（共 {partitioned.pending.length} 项 · 不计入正式名次）
              </span>
              <span className="text-muted">
                缺少硬性资质或评分依据，未画 0 分
              </span>
            </div>
            <div className="space-y-2">
              {partitioned.pending.map((pair) => (
                <M6UnrankedRow
                  key={`pending-${pair.job_id}-${pair.candidate.talent_id}`}
                  pair={pair}
                  reverse={mode === 'talent-to-jobs'}
                  onOpen={() => setActivePair(pair)}
                />
              ))}
            </div>
          </section>
        )}

        {/* 3. 硬条件未通过明确排除区 */}
        {partitioned.excluded.length > 0 && (
          <section className="mx-5 mb-5 space-y-2 rounded-xl border border-border bg-status-danger-bg/30 p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-status-danger">
                硬性门槛未通过 · 已排除（共 {partitioned.excluded.length} 项）
              </span>
              <span className="text-secondary">不参与正式评分与名次排序</span>
            </div>
            <div className="space-y-2">
              {partitioned.excluded.map((pair) => (
                <M6UnrankedRow
                  key={`excluded-${pair.job_id}-${pair.candidate.talent_id}`}
                  pair={pair}
                  reverse={mode === 'talent-to-jobs'}
                  onOpen={() => setActivePair(pair)}
                />
              ))}
            </div>
          </section>
        )}
      </div>
    );
  };

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部操作栏：双视角弹簧切换 + AI 解析新岗位 JD */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-primary">
            人岗匹配、权重试算与继任预警
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            硬性门槛与四维证据分离核验，支持两版权重试算对照、继任差距与培养草稿。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <LayoutGroup id="matching-direction-tabs">
            <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
              {[
                {
                  key: 'job-to-talents' as const,
                  label: '按岗选人',
                  icon: Briefcase,
                },
                {
                  key: 'talent-to-jobs' as const,
                  label: '为人荐岗',
                  icon: ArrowLeftRight,
                },
              ].map((item) => {
                const Icon = item.icon;
                const active = mode === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setMode(item.key);
                      setSearch('');
                      if (item.key === 'talent-to-jobs') {
                        setRightTab('ranking');
                      }
                    }}
                    className={cn(
                      'relative flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'text-on-accent'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="matching-direction-pill"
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
                    <Icon className="relative z-10 h-3.5 w-3.5" />
                    <span className="relative z-10">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          {canEditJob && (
            <Button
              variant="primary"
              size="md"
              onClick={() => {
                setJdError(null);
                setJdModalOpen(true);
              }}
              className="rounded-lg"
            >
              <Plus className="h-4 w-4" />
              AI 解析新岗位 JD
            </Button>
          )}
        </div>
      </div>

      {/* 2. 紧凑型关键岗位编制缺口预警条带 */}
      {loading ? (
        <SkeletonBlock className="h-24 w-full rounded-xl" />
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadBaseData()} />
      ) : alertsLoading && mode === 'job-to-talents' ? (
        <div
          aria-label="正在加载岗位缺口预警"
          className="flex items-center gap-2.5 rounded-xl border border-border bg-surface px-5 py-3 text-xs text-secondary shadow-island"
        >
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-accent" />
          <span>正在异步计算关键岗位缺口预警，下方岗位列表已可直接使用…</span>
        </div>
      ) : alertsError && mode === 'job-to-talents' ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-status-warning/30 bg-status-warning-bg px-4 py-2.5 text-xs text-status-warning"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              岗位缺口预警暂不可用（{alertsError}），不影响下方正常人岗匹配。
            </span>
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadShortageAlerts()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试预警
          </Button>
        </div>
      ) : (
        alerts.length > 0 &&
        mode === 'job-to-talents' && (
          <details className="group rounded-xl border border-border bg-surface shadow-island">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3">
              <AlertTriangle className="h-4 w-4 text-status-warning" />
              <strong className="text-sm text-primary">岗位预警</strong>
              <span className="text-sm text-secondary">
                {alerts.filter((a) => a.shortage_gap > 0).length} 个岗位有缺口
              </span>
              <Badge tone="warning">共缺 {totalShortageGap} 人</Badge>
              <span className="ml-auto text-sm text-accent">
                查看内部补位人选
              </span>
              <ChevronDown className="h-4 w-4 text-accent group-open:rotate-180" />
            </summary>
            <p className="border-t border-border px-5 pt-3 text-sm text-secondary">
              各岗位按能力覆盖率列出最多三名在职人选。点击岗位查看综合匹配排名。
            </p>
            <div className="grid grid-cols-3 gap-3 p-4">
              {alerts.map((a) => (
                <button
                  type="button"
                  key={a.job_id}
                  onClick={(e) => {
                    setSelectedJobId(a.job_id);
                    setSearch('');
                    e.currentTarget.closest('details')?.removeAttribute('open');
                  }}
                  className="cursor-pointer rounded-lg border border-border p-3 text-left hover:border-border-accent hover:bg-accent-subtle"
                >
                  <span className="flex justify-between gap-2 text-sm font-semibold text-primary">
                    {a.job_name}
                    <Badge tone="warning">
                      {a.shortage_gap ? `缺 ${a.shortage_gap} 人` : '无储备'}
                    </Badge>
                  </span>
                  {a.recommended_backups.map((b, i) => (
                    <span
                      key={b.talent_id}
                      className="mt-2 flex justify-between gap-2 text-sm text-secondary"
                    >
                      <span>
                        {i + 1}. {b.full_name} · {b.talent_level}
                      </span>
                      <span className="tabular-nums">
                        覆盖率 {b.match_score}%
                      </span>
                    </span>
                  ))}
                  {!a.recommended_backups.length && (
                    <span className="text-xs text-muted">暂无内部补位人选</span>
                  )}
                </button>
              ))}
            </div>
          </details>
        )
      )}

      {/* 3. 核心 4:8 非对称能力光谱决策画布 */}
      <div className="grid min-w-0 grid-cols-12 items-start gap-3.5">
        {/* 左侧 4 列：深曜石目标锚点卡 + 岗位/人才选择器浮岛 */}
        <div className="col-span-12 min-w-0 space-y-3.5 lg:sticky lg:top-0 lg:col-span-4">
          {mode === 'job-to-talents' && selectedJob ? (
            <div className="sidebar-obsidian rounded-xl border p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div
                    className="text-[11px] font-semibold tracking-wide"
                    style={{ color: 'var(--sidebar-active-text)' }}
                  >
                    当前岗位
                  </div>
                  <h2
                    className="mt-1 text-lg font-semibold tracking-tight"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {selectedJob.job_name}
                  </h2>
                  <div
                    className="mt-0.5 text-xs"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    {selectedJobAlert?.dept_name ??
                      selectedJob.dept_name ??
                      '重点业务部门'}
                  </div>
                </div>
                {currentGap > 0 ? (
                  <Badge tone="danger" className="font-mono tabular-nums">
                    缺 {currentGap} 席
                  </Badge>
                ) : (
                  <Badge tone="success">满编</Badge>
                )}
              </div>

              <div className="sidebar-user-card mt-4 rounded-lg p-3">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--sidebar-text-secondary)' }}>
                    在职占编 / 目标编制
                  </span>
                  <span
                    className="font-mono font-bold tabular-nums"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {currentInServiceCount} / {targetHeadcount} 人
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-status-danger/55">
                  <div
                    className="h-full rounded-full bg-accent-cyan"
                    style={{
                      width:
                        Math.min(
                          100,
                          (currentInServiceCount * 100) /
                            Math.max(targetHeadcount, 1),
                        ) + '%',
                    }}
                  />
                </div>
                <div
                  className="mt-1.5 flex items-center justify-between text-[11px] tabular-nums"
                  style={{ color: 'var(--sidebar-text-muted)' }}
                >
                  <span>已达标合格人数</span>
                  <span>{qualifiedCount} 人</span>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="sidebar-user-card rounded-lg px-3 py-2">
                  <div
                    className="text-[10.5px]"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    最低学历
                  </div>
                  <div
                    className="mt-0.5 font-semibold"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {selectedJob.min_education}及以上
                  </div>
                </div>
                <div className="sidebar-user-card rounded-lg px-3 py-2">
                  <div
                    className="text-[10.5px]"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    最低工作年限
                  </div>
                  <div
                    className="mt-0.5 font-mono font-semibold tabular-nums"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {selectedJob.min_work_years} 年+
                  </div>
                </div>
              </div>

              {requiredQualifications.length > 0 && (
                <div className="mt-3">
                  <div
                    className="mb-1.5 text-[11px]"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    岗位必备资质
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {requiredQualifications.map((q) => (
                      <span
                        key={q}
                        className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                        style={{
                          backgroundColor: 'var(--sidebar-surface)',
                          color: 'var(--sidebar-text)',
                        }}
                      >
                        {q}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="mt-3.5">
                <div
                  className="mb-1.5 text-[11px]"
                  style={{ color: 'var(--sidebar-text-muted)' }}
                >
                  必备核心技能
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedJob.required_skills_json.map((sk) => (
                    <span
                      key={sk}
                      className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                      style={{
                        backgroundColor: 'var(--sidebar-active-bg)',
                        color: 'var(--sidebar-active-text)',
                      }}
                    >
                      {sk}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          ) : mode === 'talent-to-jobs' && selectedTalent ? (
            <div className="sidebar-obsidian rounded-xl border p-5">
              <div
                className="text-[11px] font-semibold tracking-wide"
                style={{ color: 'var(--sidebar-active-text)' }}
              >
                当前人才
              </div>
              <div className="mt-1.5 flex items-center justify-between gap-2">
                <h2
                  className="text-lg font-semibold"
                  style={{ color: 'var(--sidebar-text)' }}
                >
                  {selectedTalent.full_name}
                </h2>
                <span
                  className="rounded-md px-2 py-0.5 font-mono text-xs font-bold"
                  style={{
                    backgroundColor: 'var(--sidebar-active-bg)',
                    color: 'var(--sidebar-active-text)',
                  }}
                >
                  {selectedTalent.talent_level} · 潜力{' '}
                  {selectedTalent.potential_grade}
                </span>
              </div>
              <div
                className="mt-1 text-xs tabular-nums"
                style={{ color: 'var(--sidebar-text-muted)' }}
              >
                {selectedTalent.dept_name || '未分配部门'} ·{' '}
                {selectedTalent.highest_education} · {selectedTalent.work_years}{' '}
                年经验
              </div>
              <div className="mt-3.5 flex flex-wrap gap-1.5">
                {(selectedTalent.profile_tags?.skills ?? []).map((sk) => (
                  <span
                    key={sk}
                    className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                    style={{
                      backgroundColor: 'var(--sidebar-surface)',
                      color: 'var(--sidebar-text-secondary)',
                    }}
                  >
                    {sk}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {/* 岗位 / 人才切换列表浮岛 */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="border-b border-border bg-elevated px-4 py-3">
              <div className="text-xs font-semibold text-primary">
                {mode === 'job-to-talents'
                  ? `切换岗位（${positions.length}）`
                  : `切换人才（${talents.length}）`}
              </div>
              {mode === 'talent-to-jobs' && (
                <Input
                  className="mt-2"
                  placeholder="搜索姓名或部门"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              )}
            </div>

            <div className="max-h-[clamp(16rem,calc(100vh-42rem),32rem)] space-y-1 overflow-y-auto p-2">
              {mode === 'talent-to-jobs' && !filteredTalents.length && (
                <p className="p-3 text-sm text-secondary">
                  未找到人才，请更换关键词。
                </p>
              )}
              {mode === 'job-to-talents'
                ? positions.map((pos) => {
                    const active = pos.id === selectedJobId;
                    const al = alertByJobId[pos.id];
                    const gap = computeVacancyGap(pos);
                    return (
                      <button
                        key={pos.id}
                        type="button"
                        onClick={() => setSelectedJobId(pos.id)}
                        className={cn(
                          'relative w-full cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors duration-150',
                          active
                            ? 'text-accent'
                            : 'text-primary hover:bg-elevated',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="matching-target-active"
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 34,
                            }}
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 rounded-lg bg-accent-subtle"
                          />
                        )}
                        <div className="relative z-10 flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'truncate text-[13px]',
                              active
                                ? 'font-semibold text-accent'
                                : 'font-medium',
                            )}
                          >
                            {pos.job_name}
                          </span>
                          {gap > 0 ? (
                            <span className="shrink-0 font-mono text-[11px] font-semibold text-status-warning tabular-nums">
                              缺 {gap}
                            </span>
                          ) : (
                            <span className="shrink-0 text-[11px] font-medium text-status-success">
                              满编
                            </span>
                          )}
                        </div>
                        <div className="relative z-10 mt-0.5 truncate text-[11px] text-muted tabular-nums">
                          {al?.dept_name ?? pos.dept_name ?? '核心部门'} ·{' '}
                          {pos.min_education}+ · {pos.min_work_years}年+
                        </div>
                      </button>
                    );
                  })
                : filteredTalents.map((t) => {
                    const active = t.id === selectedTalentId;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setSelectedTalentId(t.id)}
                        className={cn(
                          'relative w-full cursor-pointer rounded-lg px-3 py-2.5 text-left transition-colors duration-150',
                          active
                            ? 'text-accent'
                            : 'text-primary hover:bg-elevated',
                        )}
                      >
                        {active && (
                          <motion.span
                            layoutId="matching-target-active"
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 34,
                            }}
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 rounded-lg bg-accent-subtle"
                          />
                        )}
                        <div className="relative z-10 flex items-center justify-between gap-2">
                          <span
                            className={cn(
                              'text-[13px]',
                              active
                                ? 'font-semibold text-accent'
                                : 'font-medium',
                            )}
                          >
                            {t.full_name}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-secondary">
                            {t.talent_level}
                          </span>
                        </div>
                        <div className="relative z-10 mt-0.5 truncate text-[11px] text-muted tabular-nums">
                          {t.dept_name || '未分配部门'} · {t.highest_education}{' '}
                          · {t.work_years}年
                        </div>
                      </button>
                    );
                  })}
            </div>
          </div>
        </div>

        {/* 右侧 8 列：综合匹配排名 / 权重试算对照 / 继任梯队与培养草稿 */}
        <div className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-elevated px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="lumi-stage flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border">
                <LumiMascot state={lumiState} size={36} showHalo={false} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-primary">
                  {mode === 'job-to-talents'
                    ? `《${selectedJob?.job_name ?? '请选择岗位'}》候选人排名与继任`
                    : `${selectedTalent?.full_name ?? '请选择人才'} · 岗位推荐`}
                </div>
                <div className="mt-0.5 text-xs text-muted tabular-nums">
                  {matchLoading
                    ? '正在核对硬性门槛与四维证据…'
                    : matchError
                      ? '匹配未完成，请重试'
                      : `入围 ${partitioned.ranked.length} 项 · 待核实 ${partitioned.pending.length} 项 · 排除 ${partitioned.excluded.length} 项`}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mode === 'job-to-talents' && (
                <>
                  <button
                    type="button"
                    aria-pressed={includeInService}
                    title={
                      !includeCandidates ? '请至少保留一种人才来源' : undefined
                    }
                    disabled={!includeCandidates}
                    onClick={() => setIncludeInService((v) => !v)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
                      includeInService
                        ? 'border-border-accent bg-accent-subtle text-accent'
                        : 'border-border bg-surface text-muted',
                    )}
                  >
                    {includeInService && <Check className="h-3 w-3" />}
                    含内部在职
                  </button>
                  <button
                    type="button"
                    aria-pressed={includeCandidates}
                    title={
                      !includeInService ? '请至少保留一种人才来源' : undefined
                    }
                    disabled={!includeInService}
                    onClick={() => setIncludeCandidates((v) => !v)}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all',
                      includeCandidates
                        ? 'border-border-accent bg-accent-subtle text-accent'
                        : 'border-border bg-surface text-muted',
                    )}
                  >
                    {includeCandidates && <Check className="h-3 w-3" />}
                    含外部储备
                  </button>
                </>
              )}
              <Button
                variant="secondary"
                size="sm"
                loading={matchLoading}
                onClick={() => void runMatching(true)}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新匹配
              </Button>
            </div>
          </div>

          {mode === 'job-to-talents' && selectedJob ? (
            <Tabs.Root
              value={rightTab}
              onValueChange={(v) =>
                setRightTab(v as 'ranking' | 'weights' | 'succession')
              }
            >
              <div className="border-b border-border bg-elevated/50 px-5 py-2">
                <Tabs.List
                  aria-label="岗位匹配与继任功能页签"
                  className="flex w-fit gap-1 rounded-lg bg-subtle p-1"
                >
                  <Tabs.Trigger value="ranking" className={subTabClass}>
                    <Users className="h-3.5 w-3.5" />
                    综合匹配排名
                  </Tabs.Trigger>
                  <Tabs.Trigger value="weights" className={subTabClass}>
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                    权重试算对照
                  </Tabs.Trigger>
                  <Tabs.Trigger value="succession" className={subTabClass}>
                    <GitBranch className="h-3.5 w-3.5" />
                    继任梯队与培养草稿
                  </Tabs.Trigger>
                </Tabs.List>
              </div>

              <Tabs.Content value="ranking">{renderRankingContent()}</Tabs.Content>
              <Tabs.Content value="weights">
                <WeightSimulationPanel
                  jobId={selectedJob.id}
                  jobName={selectedJob.job_name}
                  includeInService={includeInService}
                  includeCandidates={includeCandidates}
                />
              </Tabs.Content>
              <Tabs.Content value="succession">
                <SuccessionPanel
                  jobId={selectedJob.id}
                  jobName={selectedJob.job_name}
                  canEdit={canEditJob}
                />
              </Tabs.Content>
            </Tabs.Root>
          ) : (
            renderRankingContent()
          )}
        </div>
      </div>

      {/* 匹配依据右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(activePair)}
        onClose={() => setActivePair(null)}
        title={
          activePair
            ? `${activePair.candidate.talent_name} × 《${activePair.job_name}》匹配依据`
            : ''
        }
        subtitle={
          activePair
            ? `岗位版本 v${activePair.job_version} · 档案版本 v${activePair.candidate.talent_version}`
            : undefined
        }
        widthClass="max-w-5xl"
      >
        {activePair && (
          <div className="space-y-5">
            {/* 顶部摘要 + 仅对通过且有分者展示圆环 */}
            <div className="flex items-center gap-4 rounded-xl border border-border-accent bg-accent-subtle/50 p-4">
              {isRankableCandidate(activePair.candidate) ? (
                <ScoreRing
                  score={activePair.candidate.official_score!}
                  size={72}
                  strokeWidth={6}
                  label="综合分"
                />
              ) : (
                <div className="flex h-16 w-20 shrink-0 flex-col items-center justify-center rounded-xl border border-border bg-surface text-xs">
                  <Badge
                    tone={
                      formatHardStatus(activePair.candidate.hard_filter_status)
                        .tone
                    }
                  >
                    {
                      formatHardStatus(activePair.candidate.hard_filter_status)
                        .label
                    }
                  </Badge>
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-accent">
                    匹配核验摘要
                  </span>
                  <Badge
                    tone={
                      formatHardStatus(activePair.candidate.hard_filter_status)
                        .tone
                    }
                  >
                    {
                      formatHardStatus(activePair.candidate.hard_filter_status)
                        .label
                    }
                  </Badge>
                </div>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-primary">
                  {activePair.candidate.advantages?.[0] ||
                    activePair.candidate.uncertainty?.[0] ||
                    '请对照下方四项分项依据与硬性门槛核验明细进行人工研判。'}
                </p>
              </div>
            </div>

            <M6FactorEvidencePanel candidate={activePair.candidate} />

            {activePairSkillCoverage.length > 0 && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-primary">
                  <span>必备技能 · 实线为标签匹配，虚线需核实</span>
                  <span className="font-mono text-accent tabular-nums">
                    已命中{' '}
                    {activePairSkillCoverage.filter((c) => c.matched).length} /{' '}
                    {activePairSkillCoverage.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activePairSkillCoverage.map((item) => (
                    <span
                      key={item.skill}
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium',
                        item.matched
                          ? 'bg-accent-subtle text-accent'
                          : 'border border-dashed border-border-strong bg-elevated text-muted',
                      )}
                    >
                      {item.matched && <Check className="h-3 w-3" />}
                      {item.skill}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {activePairTalent && activePairJob && (
              <AbilityComparison job={activePairJob} person={activePairTalent} />
            )}

            {/* 局部关系图（复用受控 graphApi 与 TalentLocalGraphPanel） */}
            <section className="rounded-xl border border-border bg-surface p-4">
              <TalentLocalGraphPanel
                targets={[
                  {
                    id: activePair.candidate.talent_id,
                    name: activePair.candidate.talent_name,
                  },
                ]}
              />
            </section>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-status-success-bg p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-status-success">
                  <CheckCircle2 className="h-4 w-4" />
                  核心匹配优势亮点
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-primary">
                  {(activePair.candidate.advantages ?? []).length > 0 ? (
                    (activePair.candidate.advantages ?? []).map((adv, idx) => (
                      <li key={idx}>• {adv}</li>
                    ))
                  ) : (
                    <li className="text-secondary">暂无额外优势摘要</li>
                  )}
                </ul>
              </div>

              <div className="rounded-xl border border-border bg-status-warning-bg p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-status-warning">
                  <AlertTriangle className="h-4 w-4" />
                  短板与待核实关注点
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-primary">
                  {[
                    ...(activePair.candidate.shortcomings ?? []),
                    ...(activePair.candidate.uncertainty ?? []),
                  ].length > 0 ? (
                    [
                      ...(activePair.candidate.shortcomings ?? []),
                      ...(activePair.candidate.uncertainty ?? []),
                    ].map((sh, idx) => <li key={idx}>• {sh}</li>)
                  ) : (
                    <li className="text-secondary">暂无额外短板提示</li>
                  )}
                </ul>
              </div>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* AI 解析新岗位 JD 建模弹窗 */}
      <ModalDialog
        open={jdModalOpen}
        onClose={() => setJdModalOpen(false)}
        title="岗位说明书（JD）AI 结构化建模"
        subtitle="输入岗位说明书原文，AI 将自动提炼学历/年限硬门槛、核心技能词与六维能力标准并即时入库"
        footer={
          <>
            <Button variant="secondary" onClick={() => setJdModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={jdParsing}
              onClick={() => void handleParseJD()}
            >
              <Sparkles className="h-4 w-4" />
              执行 AI 解析建模
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="mb-1 block text-xs font-medium text-secondary">
                岗位名称
              </label>
              <Input
                value={jdJobName}
                onChange={(e) => setJdJobName(e.target.value)}
                placeholder="例如：信创云原生与大模型安全架构师"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                目标编制人数
              </label>
              <Input
                type="number"
                min={1}
                value={jdHeadcount}
                onChange={(e) => setJdHeadcount(e.target.value)}
                className="tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              所属部门
            </label>
            <Select
              className="w-full"
              value={jdDeptId}
              onChange={(e) => setJdDeptId(e.target.value)}
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dept_name}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              岗位说明书（JD）原文
            </label>
            <Textarea
              rows={5}
              value={jdRawText}
              onChange={(e) => setJdRawText(e.target.value)}
              placeholder="粘贴岗位职责、学历/年限门槛及核心技能要求，如：要求硕士及以上学历，4年以上政企研发经验，精通大模型应用落地、数据治理与系统架构设计..."
            />
          </div>

          {jdError && <ErrorState message={jdError} />}
        </div>
      </ModalDialog>
    </div>
  );
}
