import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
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
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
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
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedTalentId, setSelectedTalentId] = useState<number | null>(null);
  const [includeInService, setIncludeInService] = useState(true);
  const [includeCandidates, setIncludeCandidates] = useState(true);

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
    setLoading(true);
    setErrorMsg(null);
    try {
      const [deptRes, posRes, alertRes, talentRes] = await Promise.all([
        authOrgApi.listDepartments(),
        matchingApi.listPositions(),
        matchingApi.getShortageAlerts(),
        talentApi.list({ page: 1, page_size: 50 }),
      ]);
      setDepartments(deptRes);
      setPositions(posRes);
      setAlerts(alertRes);
      setTalents(talentRes.items);

      setSelectedJobId((prev) => prev ?? posRes[0]?.id ?? null);
      setSelectedTalentId((prev) => prev ?? talentRes.items[0]?.id ?? null);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载岗位模型与预警数据失败',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBaseData();
  }, [loadBaseData]);

  const runMatching = useCallback(async () => {
    if (mode === 'job-to-talents' && !selectedJobId) return;
    if (mode === 'talent-to-jobs' && !selectedTalentId) return;

    setMatchLoading(true);
    setMatchError(null);
    try {
      if (mode === 'job-to-talents' && selectedJobId) {
        const res = await matchingApi.matchJobToTalents({
          job_id: selectedJobId,
          include_in_service: includeInService,
          include_candidates: includeCandidates,
          top_k: 12,
        });
        setMatches(res);
        if (res.length > 0) triggerCelebrate();
      } else if (mode === 'talent-to-jobs' && selectedTalentId) {
        const res = await matchingApi.matchTalentToJobs({
          talent_id: selectedTalentId,
          top_k: 8,
        });
        setMatches(res);
        if (res.length > 0) triggerCelebrate();
      }
    } catch (err) {
      setMatchError(
        err instanceof Error ? err.message : '执行人岗双向匹配失败',
      );
    } finally {
      setMatchLoading(false);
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
    if (!loading) {
      void runMatching();
    }
  }, [loading, runMatching]);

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
    const talentSkills = (activeMatchTalent.profile_tags?.skills ?? []).map(
      (s) => s.toLowerCase(),
    );
    return activeMatchJob.required_skills_json.map((req) => {
      const low = req.toLowerCase();
      const matched = talentSkills.some(
        (ts) => ts.includes(low) || low.includes(ts),
      );
      return { skill: req, matched };
    });
  }, [activeMatchJob, activeMatchTalent]);

  const lumiState: LumiState = useMemo(() => {
    if (matchError || (!matchLoading && matches.length === 0)) return 'empty';
    if (matchLoading) return 'thinking';
    if (celebrating) return 'celebrate';
    return 'idle';
  }, [celebrating, matchError, matchLoading, matches.length]);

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
            人岗精准匹配与编制缺口决策台
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            学历/年限硬门槛刚性过滤 + Milvus 双向语义向量加权打分，自动预警关键岗位断层并推荐补位人选。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* 弹簧滑块方向切换器 */}
          <LayoutGroup id="matching-direction-tabs">
            <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
              {[
                {
                  key: 'job-to-talents' as const,
                  label: '按岗选人（正向）',
                  icon: Briefcase,
                },
                {
                  key: 'talent-to-jobs' as const,
                  label: '为人荐岗（反向）',
                  icon: ArrowLeftRight,
                },
              ].map((item) => {
                const Icon = item.icon;
                const active = mode === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setMode(item.key)}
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
        alerts.length > 0 && (
          <section
            aria-label="关键岗位缺口预警"
            className="rounded-xl border border-border bg-surface p-4 shadow-island"
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <span className="flex h-6 w-6 items-center justify-center rounded-md bg-status-danger-bg text-status-danger">
                  <AlertTriangle className="h-3.5 w-3.5" />
                </span>
                <span>
                  关键岗位编制缺口预警（
                  <span className="font-mono text-status-danger tabular-nums">
                    {alerts.length}
                  </span>{' '}
                  个岗位 · 合计缺口{' '}
                  <span className="font-mono text-status-danger tabular-nums">
                    {totalShortageGap}
                  </span>{' '}
                  席）
                </span>
              </div>
              <span className="text-[11.5px] text-muted">
                点击任一缺口岗位，立即切换下方决策台核验 Top 补位候选人
              </span>
            </div>

            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {alerts.map((al) => {
                const isHigh = al.risk_level === 'high';
                const isSelected =
                  mode === 'job-to-talents' && selectedJobId === al.job_id;
                const topBackup = al.recommended_backups[0];
                return (
                  <button
                    key={al.job_id}
                    type="button"
                    onClick={() => {
                      setMode('job-to-talents');
                      setSelectedJobId(al.job_id);
                    }}
                    className={cn(
                      'group flex cursor-pointer flex-col justify-between rounded-xl border p-3.5 text-left transition-all duration-150',
                      isSelected
                        ? 'border-border-accent bg-accent-subtle/60 shadow-xs'
                        : 'border-border bg-elevated/70 hover:border-border-strong hover:bg-surface hover:shadow-xs',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              'h-2 w-2 shrink-0 rounded-full',
                              isHigh ? 'bg-status-danger' : 'bg-status-warning',
                            )}
                          />
                          <span
                            className={cn(
                              'truncate text-[13.5px] font-semibold',
                              isSelected ? 'text-accent' : 'text-primary',
                            )}
                          >
                            {al.job_name}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                          {al.dept_name} · 在岗 {al.current_qualified_count} /{' '}
                          {al.target_headcount} 人
                        </div>
                      </div>
                      <Badge
                        tone={isHigh ? 'danger' : 'warning'}
                        className="shrink-0 font-mono text-[11px] tabular-nums"
                      >
                        缺 {al.shortage_gap} 席
                      </Badge>
                    </div>

                    {topBackup && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-[11.5px]">
                        <span className="truncate text-secondary">
                          首推补位：
                          <strong className="font-semibold text-primary">
                            {topBackup.full_name}
                          </strong>
                          <span className="ml-1 font-mono text-[10.5px] text-muted">
                            {topBackup.talent_level}
                          </span>
                        </span>
                        <span className="shrink-0 font-mono font-bold text-accent tabular-nums">
                          {topBackup.match_score} 分
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        )
      )}

      {/* 3. 核心 4:8 非对称能力光谱决策画布 */}
      <div className="grid min-w-0 grid-cols-12 items-start gap-3.5">
        {/* 左侧 4 列：深曜石目标锚点卡 + 岗位/人才选择器浮岛 */}
        <div className="col-span-12 min-w-0 space-y-3.5 lg:col-span-4">
          {/* 深曜石精密目标锚点卡（与左侧导航形成视觉重量呼应） */}
          {mode === 'job-to-talents' && selectedJob ? (
            <div className="sidebar-obsidian rounded-xl border p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div
                    className="text-[11px] font-semibold tracking-wide"
                    style={{ color: 'var(--sidebar-active-text)' }}
                  >
                    当前对标目标岗位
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
                    编制达标席位
                  </span>
                  <span
                    className="font-mono font-bold tabular-nums"
                    style={{ color: 'var(--sidebar-text)' }}
                  >
                    {qualifiedCount} / {targetHeadcount} 人
                  </span>
                </div>
                <div className="mt-2 flex gap-1.5">
                  {Array.from(
                    { length: Math.max(1, Math.min(targetHeadcount, 8)) },
                    (_, i) => (
                      <span
                        key={i}
                        className={cn(
                          'h-2 flex-1 rounded-full',
                          i < qualifiedCount
                            ? 'bg-accent-cyan'
                            : 'bg-status-danger/55',
                        )}
                      />
                    ),
                  )}
                </div>
              </div>

              {/* 学历与年限硬门槛 */}
              <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="sidebar-user-card rounded-lg px-3 py-2">
                  <div
                    className="text-[10.5px]"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    硬性学历门槛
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
                    硬性年限门槛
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
                当前反向荐岗人才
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
                {selectedTalent.dept_name} · {selectedTalent.highest_education} ·{' '}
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
                  ? `切换岗位数字模型（${positions.length}）`
                  : `切换待荐岗人才（${talents.length}）`}
              </div>
            </div>

            <div className="max-h-[420px] space-y-1 overflow-y-auto p-2">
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
                : talents.map((t) => {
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
                          {t.dept_name} · {t.highest_education} · {t.work_years}年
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
                    ? `《${selectedJob?.job_name ?? '请选择岗位'}》AI 匹配排行榜`
                    : `${selectedTalent?.full_name ?? '请选择人才'} · 反向推荐岗位榜`}
                </div>
                <div className="mt-0.5 text-xs text-muted tabular-nums">
                  {matchLoading
                    ? 'Lumi 正在执行硬门槛过滤与三维加权重排...'
                    : `共召回 ${matches.length} 项高适配结果 · 点击卡片查看雷达叠加与可解释依据`}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {mode === 'job-to-talents' && (
                <>
                  <button
                    type="button"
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
                重跑匹配
              </Button>
            </div>
          </div>

          <div className="p-5">
            {matchLoading ? (
              <div className="space-y-3">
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
                description="请勾选同时包含内部在职与外部储备库，或调整目标岗位硬门槛要求。"
                icon={<Users className="h-5 w-5" />}
              />
            ) : (
              <div className="space-y-3">
                {matches.map((m, idx) => {
                  const matchedPos =
                    mode === 'talent-to-jobs'
                      ? positions.find((p) => p.id === m.job_id)
                      : undefined;
                  const dims = [
                    {
                      label: '技能向量契合',
                      val: m.dimension_scores.skill_fit ?? 82,
                    },
                    {
                      label: '履历年限匹配',
                      val: m.dimension_scores.experience_fit ?? 80,
                    },
                    {
                      label: '测评胜任度',
                      val: m.dimension_scores.assessment_fit ?? 84,
                    },
                  ];

                  return (
                    <motion.div
                      key={`${m.id}-${idx}`}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.28,
                        delay: idx * 0.055,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      onClick={() => setActiveMatch(m)}
                      className="group cursor-pointer rounded-xl border border-border bg-surface p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-accent hover:shadow-float"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
                          <div
                            className={cn(
                              'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg font-mono text-sm font-bold tabular-nums',
                              idx === 0
                                ? 'bg-accent text-on-accent shadow-xs'
                                : 'bg-subtle text-secondary',
                            )}
                          >
                            {String(idx + 1).padStart(2, '0')}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[15px] font-semibold text-primary group-hover:text-accent">
                                {mode === 'job-to-talents'
                                  ? m.talent_name
                                  : m.job_name}
                              </span>
                              {m.talent_level && (
                                <span className="rounded-md bg-inverse px-1.5 py-0.5 font-mono text-[11px] font-bold text-on-inverse">
                                  {m.talent_level}
                                </span>
                              )}
                              {m.person_status && (
                                <Badge
                                  tone={
                                    m.person_status === 'in_service'
                                      ? 'success'
                                      : 'neutral'
                                  }
                                >
                                  {m.person_status === 'in_service'
                                    ? '内部在职'
                                    : '外部储备'}
                                </Badge>
                              )}
                              <Badge tone="accent">
                                {m.explanation_json.recommendation}
                              </Badge>
                            </div>
                            <div className="mt-1 text-xs text-muted tabular-nums">
                              {mode === 'job-to-talents'
                                ? `${m.dept_name ?? '-'} · ${m.highest_education ?? '-'} · ${m.work_years ?? '-'} 年经验 · 语义基准 ${m.vector_score}`
                                : `${matchedPos?.dept_name ?? m.dept_name ?? '核心岗位'} · 门槛：${matchedPos?.min_education ?? '本科'} / ${matchedPos?.min_work_years ?? 0} 年 · 语义基准 ${m.vector_score}`}
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-3.5">
                          <ScoreRing
                            score={m.total_score}
                            size={64}
                            strokeWidth={5.5}
                            label="匹配分"
                          />
                          <span className="hidden items-center gap-1 rounded-lg border border-border bg-elevated px-2.5 py-1.5 text-xs font-medium text-secondary transition-colors group-hover:border-border-accent group-hover:bg-accent-subtle group-hover:text-accent sm:inline-flex">
                            <span>可解释报告</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </span>
                        </div>
                      </div>

                      {/* 三大分项得分动态进度条 */}
                      <div className="mt-3.5 grid grid-cols-3 gap-4 border-t border-border pt-3 text-xs">
                        {dims.map((sub, dIdx) => (
                          <div key={sub.label}>
                            <div className="flex items-center justify-between text-secondary">
                              <span className="text-[11.5px]">{sub.label}</span>
                              <span className="font-mono font-bold text-primary tabular-nums">
                                {Math.round(sub.val)}
                              </span>
                            </div>
                            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-subtle">
                              <motion.div
                                initial={{ width: 0 }}
                                animate={{ width: `${Math.min(100, sub.val)}%` }}
                                transition={{
                                  duration: 0.65,
                                  delay: 0.1 + idx * 0.05 + dIdx * 0.06,
                                  ease: [0.22, 1, 0.36, 1],
                                }}
                                className={cn(
                                  'h-full rounded-full',
                                  sub.val >= 85
                                    ? 'table-bar-grad-hi'
                                    : 'table-bar-grad',
                                )}
                              />
                            </div>
                          </div>
                        ))}
                      </div>

                      <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-secondary">
                        <span className="font-semibold text-primary">
                          Lumi 研判：
                        </span>
                        {m.explanation_json.explanation}
                      </p>
                    </motion.div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 可解释匹配报告右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(activeMatch)}
        onClose={() => setActiveMatch(null)}
        title={
          activeMatch
            ? `${activeMatch.talent_name ?? activeMatchTalent?.full_name ?? '候选人'} × 《${activeMatch.job_name}》可解释匹配报告`
            : ''
        }
        subtitle={
          activeMatch
            ? `综合加权匹配分 ${activeMatch.total_score} 分 · 向量相似度基准 ${activeMatch.vector_score} 分`
            : undefined
        }
        widthClass="max-w-2xl"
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
                    调配与录用研判结论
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
                  label: '技能向量契合',
                  val: activeMatch.dimension_scores.skill_fit ?? 82,
                },
                {
                  label: '履历年限匹配',
                  val: activeMatch.dimension_scores.experience_fit ?? 80,
                },
                {
                  label: '测评胜任度',
                  val: activeMatch.dimension_scores.assessment_fit ?? 84,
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
                    {Math.round(d.val)}
                  </div>
                </div>
              ))}
            </div>

            {/* 必备技能覆盖矩阵 */}
            {activeMatchSkillCoverage.length > 0 && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2.5 flex items-center justify-between text-xs font-semibold text-primary">
                  <span>岗位必备技能覆盖核验</span>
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

            {/* 六维能力雷达叠加对比 */}
            {activeMatchTalent && activeMatchJob && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2 text-xs font-semibold text-primary">
                  个人实测能力 vs 岗位达标雷达叠加对比
                </div>
                <EChartBox
                  key={`match-radar-${activeMatch.id}`}
                  height={265}
                  option={buildCapabilityRadarOption(
                    activeMatchTalent.radar_scores,
                    activeMatchJob.standard_radar_json,
                    `${activeMatchTalent.full_name} 实测分`,
                    `${activeMatchJob.job_name} 标准分`,
                  )}
                />
              </div>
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
        subtitle="输入 JD 原文，job_matcher 将自动抽取学历/年限硬门槛、必备技能词与六维标准分并写入 Milvus"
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
              placeholder="粘贴岗位职责、学历/年限门槛及核心技能要求，如：要求硕士及以上学历，4年以上政企研发经验，精通 LangGraph、Milvus、FastAPI 与 PostgreSQL 数据治理..."
            />
          </div>

          {jdError && <ErrorState message={jdError} />}
        </div>
      </ModalDialog>
    </div>
  );
}
