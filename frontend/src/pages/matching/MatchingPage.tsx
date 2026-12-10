import {
  AlertTriangle,
  ArrowLeftRight,
  Briefcase,
  CheckCircle2,
  Plus,
  Sparkles,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import {
  Badge,
  Button,
  Card,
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
  const [mode, setMode] = useState<'job-to-talents' | 'talent-to-jobs'>('job-to-talents');
  const [selectedJobId, setSelectedJobId] = useState<number | null>(null);
  const [selectedTalentId, setSelectedTalentId] = useState<number | null>(null);
  const [includeInService, setIncludeInService] = useState(true);
  const [includeCandidates, setIncludeCandidates] = useState(true);

  const [matches, setMatches] = useState<JobMatchResultOut[]>([]);
  const [matchLoading, setMatchLoading] = useState(false);
  const [matchError, setMatchError] = useState<string | null>(null);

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
      setErrorMsg(err instanceof Error ? err.message : '加载岗位模型与预警数据失败');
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
      } else if (mode === 'talent-to-jobs' && selectedTalentId) {
        const res = await matchingApi.matchTalentToJobs({
          talent_id: selectedTalentId,
          top_k: 8,
        });
        setMatches(res);
      }
    } catch (err) {
      setMatchError(err instanceof Error ? err.message : '执行人岗双向匹配失败');
    } finally {
      setMatchLoading(false);
    }
  }, [includeCandidates, includeInService, mode, selectedJobId, selectedTalentId]);

  useEffect(() => {
    if (!loading) {
      void runMatching();
    }
  }, [loading, runMatching]);

  const selectedJob = useMemo(
    () => positions.find((p) => p.id === selectedJobId) ?? null,
    [positions, selectedJobId],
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

  return (
    <div className="space-y-5">
      {/* 顶部标题与双视角切换 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            人岗精准匹配与编制缺口预警
          </h1>
          <p className="mt-1 text-sm text-secondary">
            硬性门槛（学历/年限）刚性过滤 + Milvus 双向向量语义打分，自动识别关键岗位编制断层并推荐内部补位人选。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex rounded-md border border-border bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setMode('job-to-talents')}
              className={cn(
                'flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors',
                mode === 'job-to-talents'
                  ? 'bg-accent text-on-accent'
                  : 'text-secondary hover:text-primary',
              )}
            >
              <Briefcase className="h-3.5 w-3.5" />
              按岗选人（正向）
            </button>
            <button
              type="button"
              onClick={() => setMode('talent-to-jobs')}
              className={cn(
                'flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors',
                mode === 'talent-to-jobs'
                  ? 'bg-accent text-on-accent'
                  : 'text-secondary hover:text-primary',
              )}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              为人荐岗（反向）
            </button>
          </div>

          {canEditJob && (
            <Button
              variant="primary"
              onClick={() => {
                setJdError(null);
                setJdModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" />
              AI 解析新岗位 JD
            </Button>
          )}
        </div>
      </div>

      {/* 关键岗位编制缺口与梯队断层预警横幅看板 (FR-304) */}
      {loading ? (
        <SkeletonBlock className="h-32 w-full" />
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadBaseData()} />
      ) : (
        alerts.length > 0 && (
          <section aria-label="关键岗位缺口预警" className="space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <AlertTriangle className="h-4 w-4 text-status-danger" />
                <span>
                  关键岗位编制缺口与梯队断层预警（共{' '}
                  <span className="font-mono tabular-nums">{alerts.length}</span>{' '}
                  个岗位触发预警）
                </span>
              </div>
              <span className="text-xs text-muted">
                点击预警岗位可直接切换右侧匹配排行榜核验 Top 3 补位人选
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              {alerts.map((al) => {
                const isHigh = al.risk_level === 'high';
                return (
                  <div
                    key={al.job_id}
                    onClick={() => {
                      setMode('job-to-talents');
                      setSelectedJobId(al.job_id);
                    }}
                    className={cn(
                      'cursor-pointer rounded-lg border p-4 transition-colors duration-150',
                      isHigh
                        ? 'border-border bg-status-danger-bg hover:border-status-danger'
                        : 'border-border bg-status-warning-bg hover:border-status-warning',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-semibold text-primary">
                          {al.job_name}
                        </div>
                        <div className="text-xs text-secondary">{al.dept_name}</div>
                      </div>
                      <Badge tone={isHigh ? 'danger' : 'warning'} className="tabular-nums">
                        {isHigh ? '高危缺口' : '中度缺口'} -{al.shortage_gap}人
                      </Badge>
                    </div>

                    <div className="mt-2.5 flex items-center gap-3 font-mono text-xs text-secondary tabular-nums">
                      <span>目标编制 {al.target_headcount} 人</span>
                      <span>·</span>
                      <span>在岗达标 {al.current_qualified_count} 人</span>
                    </div>

                    <div className="mt-3 space-y-1.5 border-t border-border pt-2.5">
                      <div className="text-[11px] font-medium text-secondary">
                        AI 推荐 Top 3 补位人选：
                      </div>
                      {al.recommended_backups.map((bk) => (
                        <div
                          key={bk.talent_id}
                          className="flex items-center justify-between gap-2 rounded-sm bg-surface px-2.5 py-1.5 text-xs"
                        >
                          <span className="truncate font-medium text-primary">
                            {bk.full_name}
                            <span className="ml-1.5 text-[11px] font-normal text-muted">
                              {bk.talent_level} ·{' '}
                              {bk.person_status === 'in_service' ? '内部在职' : '外部储备'}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono font-semibold text-accent tabular-nums">
                            {bk.match_score}分
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )
      )}

      {/* 下方双栏核心匹配工作区：左栏岗位/人才选择列表 + 右栏可解释匹配排行榜 */}
      <div className="grid grid-cols-12 gap-5">
        {/* 左栏 4 列：岗位模型列表 或 人才列表 */}
        <Card className="col-span-12 flex flex-col p-0 overflow-hidden lg:col-span-4">
          <div className="border-b border-border bg-elevated px-4 py-3">
            <div className="text-xs font-semibold text-primary">
              {mode === 'job-to-talents'
                ? `岗位数字模型库（${positions.length}）`
                : `待荐岗人才列表（${talents.length}）`}
            </div>
            <p className="mt-0.5 text-[11px] text-secondary">
              {mode === 'job-to-talents'
                ? '已由 AI 拆解学历/年限硬门槛与六维达标雷达'
                : '选择任意人才，反向检索全单位最适配岗位'}
            </p>
          </div>

          <div className="max-h-[560px] divide-y divide-border overflow-y-auto">
            {mode === 'job-to-talents'
              ? positions.map((pos) => {
                  const active = pos.id === selectedJobId;
                  const gap = pos.target_headcount - pos.current_qualified_count;
                  return (
                    <button
                      key={pos.id}
                      type="button"
                      onClick={() => setSelectedJobId(pos.id)}
                      className={cn(
                        'w-full cursor-pointer p-4 text-left transition-colors duration-150',
                        active ? 'bg-accent-subtle' : 'bg-surface hover:bg-elevated',
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span
                          className={cn(
                            'text-sm font-semibold',
                            active ? 'text-accent' : 'text-primary',
                          )}
                        >
                          {pos.job_name}
                        </span>
                        {gap > 0 ? (
                          <Badge tone="warning" className="tabular-nums">
                            缺 {gap}
                          </Badge>
                        ) : (
                          <Badge tone="success">满编</Badge>
                        )}
                      </div>
                      <div className="mt-1 text-xs text-secondary tabular-nums">
                        {pos.dept_name} · {pos.min_education}及以上 · {pos.min_work_years}年+
                      </div>
                      <div className="mt-2 flex flex-wrap gap-1">
                        {pos.required_skills_json.slice(0, 4).map((sk) => (
                          <span
                            key={sk}
                            className="rounded-sm bg-subtle px-1.5 py-0.5 text-[11px] text-secondary"
                          >
                            {sk}
                          </span>
                        ))}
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
                        'w-full cursor-pointer p-3.5 text-left transition-colors duration-150',
                        active ? 'bg-accent-subtle' : 'bg-surface hover:bg-elevated',
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-primary">
                          {t.full_name}
                        </span>
                        <Badge tone="accent">{t.talent_level}</Badge>
                      </div>
                      <div className="mt-0.5 text-xs text-secondary tabular-nums">
                        {t.dept_name} · {t.highest_education} · {t.work_years}年
                      </div>
                    </button>
                  );
                })}
          </div>
        </Card>

        {/* 右栏 8 列：匹配结果排行榜与可解释概览 */}
        <Card className="col-span-12 flex flex-col p-0 overflow-hidden lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-elevated px-5 py-3.5">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                <Sparkles className="h-4 w-4 text-accent" />
                {mode === 'job-to-talents' ? (
                  <span>
                    《{selectedJob?.job_name ?? '请选择岗位'}》双向匹配候选人排行榜
                  </span>
                ) : (
                  <span>
                    {selectedTalent?.full_name ?? '请选择人才'} · 反向推荐适配岗位榜
                  </span>
                )}
              </div>
              {mode === 'job-to-talents' && selectedJob && (
                <div className="mt-0.5 text-xs text-secondary tabular-nums">
                  硬性过滤门槛：最低学历「{selectedJob.min_education}」 · 最低经验{' '}
                  {selectedJob.min_work_years} 年（不符合硬门槛人员已自动剔除）
                </div>
              )}
            </div>

            {mode === 'job-to-talents' && (
              <div className="flex items-center gap-3 text-xs text-secondary">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={includeInService}
                    onChange={(e) => setIncludeInService(e.target.checked)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  含内部在职
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={includeCandidates}
                    onChange={(e) => setIncludeCandidates(e.target.checked)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  含外部储备
                </label>
              </div>
            )}
          </div>

          <div className="flex-1 p-5">
            {matchLoading ? (
              <div className="space-y-3">
                <SkeletonBlock className="h-24 w-full" />
                <SkeletonBlock className="h-24 w-full" />
                <SkeletonBlock className="h-24 w-full" />
              </div>
            ) : matchError ? (
              <ErrorState message={matchError} onRetry={() => void runMatching()} />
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
                  return (
                  <div
                    key={m.id}
                    onClick={() => setActiveMatch(m)}
                    className="cursor-pointer rounded-lg border border-border bg-surface p-4 transition-colors duration-150 hover:border-accent hover:bg-elevated"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-subtle font-mono text-xs font-semibold text-primary tabular-nums">
                          {idx + 1}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-primary">
                              {mode === 'job-to-talents'
                                ? m.talent_name
                                : m.job_name}
                            </span>
                            {m.talent_level && (
                              <Badge tone="accent">{m.talent_level}</Badge>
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
                          </div>
                          <div className="mt-0.5 text-xs text-secondary tabular-nums">
                            {mode === 'job-to-talents'
                              ? `${m.dept_name ?? '-'} · ${m.highest_education ?? '-'} · ${m.work_years ?? '-'}年经验 · 向量基准 ${m.vector_score}`
                              : `${matchedPos?.dept_name ?? m.dept_name ?? '核心岗位'} · 门槛：${matchedPos?.min_education ?? '本科'} / ${matchedPos?.min_work_years ?? 0}年经验 · 向量基准 ${m.vector_score}`}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <div className="text-[11px] text-muted">综合匹配分</div>
                          <div className="font-mono text-xl font-semibold text-accent tabular-nums">
                            {m.total_score}
                          </div>
                        </div>
                        <Button variant="secondary" size="sm">
                          可解释报告
                        </Button>
                      </div>
                    </div>

                    {/* 三大分项得分进度指示 */}
                    <div className="mt-3 grid grid-cols-3 gap-3 border-t border-border pt-3 text-xs">
                      {[
                        { label: '技能向量契合', val: m.dimension_scores.skill_fit ?? 82 },
                        { label: '履历年限匹配', val: m.dimension_scores.experience_fit ?? 80 },
                        { label: '测评胜任度', val: m.dimension_scores.assessment_fit ?? 84 },
                      ].map((sub) => (
                        <div key={sub.label}>
                          <div className="flex items-center justify-between text-secondary">
                            <span>{sub.label}</span>
                            <span className="font-mono font-medium text-primary tabular-nums">
                              {sub.val}
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 w-full overflow-hidden rounded-sm bg-subtle">
                            <div
                              className="h-full bg-accent"
                              style={{ width: `${Math.min(100, sub.val)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <p className="mt-2.5 text-xs text-secondary">
                      <span className="font-medium text-primary">AI 建议：</span>
                      {m.explanation_json.recommendation} — {m.explanation_json.explanation}
                    </p>
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* 可解释匹配报告右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(activeMatch)}
        onClose={() => setActiveMatch(null)}
        title={
          activeMatch
            ? `${activeMatch.talent_name ?? activeMatchTalent?.full_name ?? '候选人'} × 《${activeMatch.job_name}》匹配可解释报告`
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
            <div className="rounded-lg border border-border bg-elevated p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-primary">
                  调配与录用研判结论
                </span>
                <Badge tone="accent">{activeMatch.explanation_json.recommendation}</Badge>
              </div>
              <p className="mt-2 text-sm leading-relaxed text-secondary">
                {activeMatch.explanation_json.explanation}
              </p>
            </div>

            {activeMatchTalent && activeMatchJob && (
              <div className="rounded-lg border border-border bg-surface p-4">
                <div className="mb-2 text-xs font-semibold text-primary">
                  个人实测能力 vs 岗位达标雷达叠加对比
                </div>
                <EChartBox
                  height={260}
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
              <div className="rounded-lg border border-border bg-status-success-bg p-4">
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

              <div className="rounded-lg border border-border bg-status-warning-bg p-4">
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
