import { useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  ChevronDown,
  Briefcase,
  Check,
  CheckCircle2,
  Plus,
  RefreshCw,
  Sparkles,
  Users,
} from 'lucide-react';
import { LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { AbilityComparison, RankedMatch } from './MatchEvidence';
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
import { useAuthStore } from '@/stores/authStore';
import type {
  DepartmentOut,
  JobMatchResultOut,
  PositionOut,
  PositionShortageAlertOut,
  TalentListItemOut,
} from '@/types';

async function loadTalents() {
  const items: TalentListItemOut[] = [];
  for (let page = 1; ; page++) {
    const result = await talentApi.list({page, page_size:100});
    items.push(...result.items);
    if (!result.items.length || items.length >= result.total) return items;
  }
}

export function MatchingPage() {
  const user = useAuthStore((s) => s.user);
  const canEditJob = user?.role_code === 'hr' || user?.role_code === 'admin';

  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [alerts, setAlerts] = useState<PositionShortageAlertOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Bidirectional matching mode
  const [mode, setMode] = useState<'job-to-talents' | 'talent-to-jobs'>(
    'job-to-talents',
  );
  const [query] = useSearchParams();
  const requestedJob = Number(query.get('job'));
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedTalentId, setSelectedTalentId] = useState<number | null>(null);
  const [includeInService, setIncludeInService] = useState(true);
  const [includeCandidates, setIncludeCandidates] = useState(true);

  const [search, setSearch] = useState('');
  const request = useRef(0);
  const [matches, setMatches] = useState<JobMatchResultOut[]>([]);
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimerRef = useRef<number | null>(null);

  // Explainable match report drawer
  const [activeMatch, setActiveMatch] = useState<JobMatchResultOut | null>(null);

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
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  const loadBaseData = useCallback(async () => {
    request.current++;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [deptRes, posRes, alertRes, talentRes] = await Promise.all([
        authOrgApi.listDepartments(),
        matchingApi.listPositions(),
        matchingApi.getShortageAlerts(),
        loadTalents(),
      ]);
      setDepartments(deptRes);
      setPositions(posRes);
      setAlerts(alertRes);
      setTalents(talentRes);

      setSelectedJobId((prev) => prev ?? posRes.find(p => p.id === requestedJob)?.id ?? posRes[0]?.id ?? null);
      setSelectedTalentId((prev) => prev ?? talentRes[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载岗位模型与预警数据失败',
      );
    } finally {
      setLoading(false);
    }
  }, [requestedJob]);

  useEffect(() => {
    void loadBaseData();
  }, [loadBaseData]);

  const runMatching = useCallback(async () => {
    const version = ++request.current;
    setMatches([]);
    setMatchLoading(false);
    setMatchError(null);
    if (mode === 'job-to-talents' && !selectedJobId) return;
    if (mode === 'talent-to-jobs' && !selectedTalentId) return;

    setMatchLoading(true);
    try {
      if (mode === 'job-to-talents' && selectedJobId) {
        const res = await matchingApi.matchJobToTalents({
          job_id: selectedJobId,
          include_in_service: includeInService,
          include_candidates: includeCandidates,
          top_k: 12,
        });
        if (version !== request.current) return;
        setMatches([...res].sort((a,b) => b.total_score - a.total_score));
        if (res.length > 0) triggerCelebrate();
      } else if (mode === 'talent-to-jobs' && selectedTalentId) {
        const res = await matchingApi.matchTalentToJobs({
          talent_id: selectedTalentId,
          top_k: 8,
        });
        if (version !== request.current) return;
        setMatches([...res].sort((a,b) => b.total_score - a.total_score));
        if (res.length > 0) triggerCelebrate();
      }
    } catch (err) {
      if (version !== request.current) return;
      setMatchError(
        err instanceof Error ? err.message : '执行人岗双向匹配失败',
      );
    } finally {
      if (version === request.current) setMatchLoading(false);
    }
  }, [
    includeCandidates,
    includeInService,
    mode,
    selectedJobId,
    selectedTalentId,
    triggerCelebrate,
  ]);

  useEffect(() => {
    if (!loading && !errorMsg) {
      void runMatching();
    }
  }, [loading, errorMsg, runMatching]);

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
      await loadBaseData();
      setSelectedJobId(created.id);
      setMode('job-to-talents');
    } catch (err) {
      setJdError(err instanceof Error ? err.message : 'AI 解析岗位 JD 建模失败');
    } finally {
      setJdParsing(false);
    }
  };

  const activeMatchJob = useMemo(
    () => positions.find((p) => p.id === activeMatch?.job_id) ?? null,
    [activeMatch, positions],
  );
  const activeMatchTalent = useMemo(
    () => talents.find((t) => t.id === activeMatch?.talent_id) ?? null,
    [activeMatch, talents],
  );

  const activeMatchSkillCoverage = useMemo(() => {
    if (!activeMatchJob || !activeMatchTalent) return [];
    return skillEvidence(activeMatchJob.required_skills_json, activeMatchTalent.profile_tags?.skills);
  }, [activeMatchJob, activeMatchTalent]);

  const lumiState: LumiState = useMemo(() => {
    if (matchError || (!matchLoading && matches.length === 0)) return 'empty';
    if (matchLoading) return 'thinking';
    if (celebrating) return 'celebrate';
    return 'idle';
  }, [celebrating, matchError, matchLoading, matches.length]);

  const filteredTalents = talents.filter(t =>
    [t.full_name, t.dept_name].some(v => v?.toLowerCase().includes(search.trim().toLowerCase())));
  const qualifiedCount =
    selectedJobAlert?.current_qualified_count ??
    selectedJob?.current_qualified_count ??
    0;
  const targetHeadcount = selectedJob?.target_headcount ?? 0;
  const currentGap = Math.max(0, targetHeadcount - qualifiedCount);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部操作栏：双视角弹簧切换 + AI 解析新岗位 JD */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-primary">
            人岗匹配与预警
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            按学历和工作年限初筛，结合技能、经历和能力评分查看匹配依据。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* 弹簧滑块方向切换器 */}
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
                    onClick={() => {setMode(item.key); setSearch('');}}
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

      {/* 2. 紧凑型关键岗位编制缺口预警条带（点击直切岗位并触发匹配） */}
      {loading ? (
        <SkeletonBlock className="h-24 w-full rounded-xl" />
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadBaseData()} />
      ) : (
        alerts.length > 0 && mode === 'job-to-talents' && (
          <details className="group rounded-xl border border-border bg-surface shadow-island">
            <summary className="flex cursor-pointer list-none items-center gap-3 px-5 py-3">
              <AlertTriangle className="h-4 w-4 text-status-warning" />
              <strong className="text-sm text-primary">岗位预警</strong>
              <span className="text-sm text-secondary">{alerts.filter(a => a.shortage_gap > 0).length} 个岗位有缺口</span>
              <Badge tone="warning">共缺 {totalShortageGap} 人</Badge>
              <span className="ml-auto text-sm text-accent">查看内部补位人选</span>
              <ChevronDown className="h-4 w-4 text-accent group-open:rotate-180" />
            </summary>
            <p className="border-t border-border px-5 pt-3 text-sm text-secondary">各岗位按能力覆盖率列出最多三名在职人选。点击岗位查看综合匹配排名。</p>
            <div className="grid grid-cols-3 gap-3 p-4">
              {alerts.map(a => <button type="button" key={a.job_id}
                onClick={e => {
                  setSelectedJobId(a.job_id);
                  setSearch('');
                  e.currentTarget.closest('details')?.removeAttribute('open');
                }} className="cursor-pointer rounded-lg border border-border p-3 text-left hover:border-border-accent hover:bg-accent-subtle">
                <span className="flex justify-between gap-2 text-sm font-semibold text-primary">{a.job_name}
                  <Badge tone="warning">{a.shortage_gap ? '缺 ' + a.shortage_gap + ' 人' : '无储备'}</Badge>
                </span>
                {a.recommended_backups.map((b,i) => <span key={b.talent_id} className="mt-2 flex justify-between gap-2 text-sm text-secondary">
                  <span>{i+1}. {b.full_name} · {b.talent_level}</span><span className="tabular-nums">覆盖率 {b.match_score}%</span>
                </span>)}
                {!a.recommended_backups.length && <span className="text-xs text-muted">暂无内部补位人选</span>}
              </button>)}
            </div>
          </details>
        )
      )}

      {/* 3. 核心 4:8 非对称能力光谱决策画布 */}
      <div className="grid min-w-0 grid-cols-12 items-start gap-3.5">
        {/* 左侧 4 列：深曜石目标锚点卡 + 岗位/人才选择器浮岛 */}
        <div className="col-span-12 min-w-0 space-y-3.5 lg:sticky lg:top-0 lg:col-span-4">
          {/* 深曜石精密目标锚点卡（与左侧导航形成视觉重量呼应） */}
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

              {/* 编制席位可视化格 */}
              <div className="sidebar-user-card mt-4 rounded-lg p-3">
                <div className="flex items-center justify-between text-xs">
                  <span style={{ color: 'var(--sidebar-text-secondary)' }}>
                    达标人数 / 目标编制
                  </span>
                  <span
                    className="font-mono font-bold tabular-nums"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {qualifiedCount} / {targetHeadcount} 人
                  </span>
                </div>
                <div className="mt-2 h-2 overflow-hidden rounded-full bg-status-danger/55">
                  <div className="h-full rounded-full bg-accent-cyan" style={{width: Math.min(100, qualifiedCount * 100 / Math.max(targetHeadcount,1)) + '%'}} />
                </div>
              </div>

              {/* 学历与年限硬门槛 */}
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

              {/* 必备技能玻璃胶囊 */}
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
                {selectedTalent.dept_name || '未分配部门'} · {selectedTalent.highest_education} ·{' '}
                {selectedTalent.work_years} 年经验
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
              {mode === 'talent-to-jobs' && <Input className="mt-2" placeholder="搜索姓名或部门" value={search} onChange={e => setSearch(e.target.value)} />}
            </div>

            <div className="max-h-[clamp(16rem,calc(100vh-42rem),32rem)] space-y-1 overflow-y-auto p-2">
              {mode === 'talent-to-jobs' && !filteredTalents.length && <p className="p-3 text-sm text-secondary">未找到人才，请更换关键词。</p>}
              {mode === 'job-to-talents'
                ? positions.map((pos) => {
                    const active = pos.id === selectedJobId;
                    const al = alertByJobId[pos.id];
                    const gap =
                      al?.shortage_gap ??
                      Math.max(
                        0,
                        pos.target_headcount - pos.current_qualified_count,
                      );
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
                              active ? 'font-semibold text-accent' : 'font-medium',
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
                              active ? 'font-semibold text-accent' : 'font-medium',
                            )}
                          >
                            {t.full_name}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-secondary">
                            {t.talent_level}
                          </span>
                        </div>
                        <div className="relative z-10 mt-0.5 truncate text-[11px] text-muted tabular-nums">
                          {t.dept_name || '未分配部门'} · {t.highest_education} · {t.work_years}年
                        </div>
                      </button>
                    );
                  })}
            </div>
          </div>
        </div>

        {/* 右侧 8 列：可解释人岗匹配排行榜浮岛 */}
        <div className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-elevated px-5 py-3.5">
            <div className="flex min-w-0 items-center gap-3">
              <div className="lumi-stage flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border">
                <LumiMascot state={lumiState} size={36} showHalo={false} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-primary">
                  {mode === 'job-to-talents'
                    ? `《${selectedJob?.job_name ?? '请选择岗位'}》候选人排名`
                    : `${selectedTalent?.full_name ?? '请选择人才'} · 岗位推荐`}
                </div>
                <div className="mt-0.5 text-xs text-muted tabular-nums">
                  {matchLoading
                    ? '正在核对岗位要求并计算匹配分…'
                    : matchError ? '匹配未完成，请重试' : `共 ${matches.length} 项 · 按综合匹配分排序 · 点击查看能力差距`}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mode === 'job-to-talents' && (
                <>
                  <button
                    type="button"
                    aria-pressed={includeInService}
                    title={!includeCandidates ? '请至少保留一种人才来源' : undefined}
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
                    title={!includeInService ? '请至少保留一种人才来源' : undefined}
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
                onClick={() => void runMatching()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新匹配
              </Button>
            </div>
          </div>

          <div>
            {matchLoading || loading ? (
              <div aria-label="正在匹配" className="space-y-3 p-4">
                <SkeletonBlock className="h-28 w-full rounded-xl" />
                <SkeletonBlock className="h-28 w-full rounded-xl" />
                <SkeletonBlock className="h-28 w-full rounded-xl" />
              </div>
            ) : matchError ? (
              <ErrorState
                message={matchError}
                onRetry={() => void runMatching()}
              />
            ) : matches.length === 0 ? (
              <EmptyState
                title="暂无满足硬性学历/年限门槛的匹配结果"
                description={mode === 'job-to-talents' ? '请扩大人才范围或切换岗位。' : '请选择其他人才查看推荐岗位。'}
                icon={<Users className="h-5 w-5" />}
              />
            ) : (
              <div className="divide-y divide-border" aria-label="匹配列表">
                {matches.map((m, idx) => <RankedMatch key={m.id} rank={idx + 1}
                  match={m} reverse={mode === 'talent-to-jobs'}
                  job={positions.find(p => p.id === m.job_id)}
                  person={talents.find(t => t.id === m.talent_id)}
                  onOpen={() => setActiveMatch(m)} />)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 匹配依据右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(activeMatch)}
        onClose={() => setActiveMatch(null)}
        title={
          activeMatch
            ? `${activeMatch.talent_name ?? activeMatchTalent?.full_name ?? '候选人'} × 《${activeMatch.job_name}》匹配依据`
            : ''
        }
        subtitle={
          activeMatch
            ? `综合加权匹配分 ${activeMatch.total_score} 分 · 语义契合基准 ${activeMatch.vector_score} 分`
            : undefined
        }
        widthClass="max-w-5xl"
      >
        {activeMatch && (
          <div className="space-y-5">
            {/* Lumi 结论摘要 + 光学圆环 */}
            <div className="flex items-center gap-4 rounded-xl border border-border-accent bg-accent-subtle/50 p-4">
              <ScoreRing
                score={activeMatch.total_score}
                size={72}
                strokeWidth={6}
                label="综合分"
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-accent">
                    匹配摘要
                  </span>
                  <Badge tone="accent">
                    {activeMatch.explanation_json.recommendation}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-primary">
                  {activeMatch.explanation_json.explanation}
                </p>
              </div>
            </div>

            {/* 三维得分卡 */}
            <div className="grid grid-cols-3 gap-3">
              {[
                {
                  label: '核心技能契合',
                  val: activeMatch.dimension_scores?.skill_fit,
                },
                {
                  label: '履历年限匹配',
                  val: activeMatch.dimension_scores?.experience_fit,
                },
                {
                  label: '测评胜任度',
                  val: activeMatch.dimension_scores?.assessment_fit,
                },
              ].map((d) => (
                <div
                  key={d.label}
                  className="rounded-xl border border-border bg-elevated px-4 py-3 text-center"
                >
                  <div className="text-[11px] font-medium text-muted">
                    {d.label}
                  </div>
                  <div className="mt-1 font-mono text-2xl font-bold text-primary tabular-nums">
                    {Number.isFinite(d.val) ? Math.round(d.val) : '暂无评估'}
                  </div>
                </div>
              ))}
            </div>

            {/* 必备技能覆盖矩阵 */}
            {activeMatchSkillCoverage.length > 0 && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-primary">
                  <span>必备技能 · 实线为标签匹配，虚线需核实</span>
                  <span className="font-mono text-accent tabular-nums">
                    已命中{' '}
                    {activeMatchSkillCoverage.filter((c) => c.matched).length} /{' '}
                    {activeMatchSkillCoverage.length}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activeMatchSkillCoverage.map((item) => (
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

            {activeMatchTalent && activeMatchJob && (
              <AbilityComparison job={activeMatchJob} person={activeMatchTalent}/>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-xl border border-border bg-status-success-bg p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-status-success">
                  <CheckCircle2 className="h-4 w-4" />
                  核心匹配优势亮点
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-primary">
                  {activeMatch.explanation_json.advantages.map((adv, idx) => (
                    <li key={idx}>• {adv}</li>
                  ))}
                </ul>
              </div>

              <div className="rounded-xl border border-border bg-status-warning-bg p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-status-warning">
                  <AlertTriangle className="h-4 w-4" />
                  潜在短板与培养关注点
                </div>
                <ul className="mt-2 space-y-1.5 text-xs leading-relaxed text-primary">
                  {activeMatch.explanation_json.shortcomings.map((sh, idx) => (
                    <li key={idx}>• {sh}</li>
                  ))}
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
