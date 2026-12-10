import type { EChartsOption } from 'echarts';
import {
  Award,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  GraduationCap,
  Plus,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  getChartColorPalette,
  readCssToken,
} from '@/components/ui';
import { talentApi, trainingApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  CapabilityDiagnosisData,
  GrowthTimelineData,
  TalentLevel,
  TalentListItemOut,
  TrainingCourseOut,
  TrainingPlanOut,
} from '@/types';

const LEVEL_RANK_ORDER: Record<TalentLevel, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
};

function parsePlanTargetLevel(planTitle: string): TalentLevel | null {
  const m = planTitle.match(/(?:冲击|晋升)\s*(L[1-5])/i);
  return m ? (m[1].toUpperCase() as TalentLevel) : null;
}

export function TrainingPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isHrOrAdmin = user?.role_code === 'hr' || user?.role_code === 'admin';
  const isEmployee = user?.role_code === 'employee';

  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [selectedTalentId, setSelectedTalentId] = useState<number>(
    user?.bound_talent_id ?? 1,
  );

  const [diagnosis, setDiagnosis] = useState<CapabilityDiagnosisData | null>(null);
  const [plans, setPlans] = useState<TrainingPlanOut[]>([]);
  const [timeline, setTimeline] = useState<GrowthTimelineData | null>(null);
  const [courses, setCourses] = useState<TrainingCourseOut[]>([]);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [generatingPlan, setGeneratingPlan] = useState(false);

  // Course Check-in & Quiz Modal
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [generatingQuizPlanId, setGeneratingQuizPlanId] = useState<number | null>(null);
  const [quizPlan, setQuizPlan] = useState<TrainingPlanOut | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [quizSubmitting, setQuizSubmitting] = useState(false);

  // Course Library Drawer (HR/Admin)
  const [courseDrawerOpen, setCourseDrawerOpen] = useState(false);
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseDim, setNewCourseDim] = useState('项目管理');
  const [newCourseHours, setNewCourseHours] = useState('2.5');
  const [newCourseSummary, setNewCourseSummary] = useState('');
  const [creatingCourse, setCreatingCourse] = useState(false);

  useEffect(() => {
    if (!isHrOrAdmin) {
      setSelectedTalentId(user?.bound_talent_id ?? 1);
      return;
    }
    talentApi
      .list({ page: 1, page_size: 50, person_status: 'in_service' })
      .then((res) => {
        setTalents(res.items);
        if (res.items.length > 0 && !res.items.some((t) => t.id === selectedTalentId)) {
          setSelectedTalentId(res.items[0].id);
        }
      })
      .catch(() => {
        // ignore
      });
  }, [isHrOrAdmin, selectedTalentId, user?.bound_talent_id]);

  const loadTrainingData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [diagRes, plansRes, timelineRes, coursesRes] = await Promise.all([
        trainingApi.getDiagnosis(selectedTalentId),
        trainingApi.listPlans(isHrOrAdmin ? selectedTalentId : undefined),
        talentApi.getGrowthTimeline(selectedTalentId),
        trainingApi.listCourses(),
      ]);
      setDiagnosis(diagRes);
      setPlans(plansRes);
      setTimeline(timelineRes);
      setCourses(coursesRes);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载培训赋能与成长台账失败');
    } finally {
      setLoading(false);
    }
  }, [isHrOrAdmin, selectedTalentId]);

  useEffect(() => {
    void loadTrainingData();
  }, [loadTrainingData]);

  const currentTalentLevel: TalentLevel | undefined = useMemo(() => {
    return (
      timeline?.current_level ??
      talents.find((t) => t.id === selectedTalentId)?.talent_level
    );
  }, [selectedTalentId, talents, timeline?.current_level]);

  const visiblePlans = useMemo(() => {
    if (!isHrOrAdmin) return plans;
    return plans.filter((p) => p.talent_id === selectedTalentId);
  }, [isHrOrAdmin, plans, selectedTalentId]);

  const handleGeneratePlan = async () => {
    setGeneratingPlan(true);
    setNoticeMsg(null);
    try {
      await trainingApi.generatePlan(selectedTalentId);
      setNoticeMsg(
        '已基于岗位雷达短板生成千人千面培训草稿并推送至【AI 待办审批中心】，HR 确认后立即激活。',
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成定制培训草稿失败');
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleCheckin = async (planId: number, courseId: number) => {
    const key = `${planId}-${courseId}`;
    setCheckingKey(key);
    try {
      const updated = await trainingApi.checkinCourse(planId, {
        course_id: courseId,
      });
      setPlans((prev) => prev.map((p) => (p.id === planId ? updated : p)));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '课件打卡失败');
    } finally {
      setCheckingKey(null);
    }
  };

  const handleStartQuiz = async (plan: TrainingPlanOut) => {
    setGeneratingQuizPlanId(plan.id);
    setErrorMsg(null);
    try {
      const res = await trainingApi.generateQuiz(plan.id);
      const mergedPlan: TrainingPlanOut = {
        ...plan,
        ...res,
        quiz_questions_json:
          res.quiz_questions_json ??
          (res as unknown as { questions?: TrainingPlanOut['quiz_questions_json'] })
            .questions ??
          plan.quiz_questions_json,
      };
      setPlans((prev) => prev.map((p) => (p.id === plan.id ? mergedPlan : p)));
      setQuizPlan(mergedPlan);
      setQuizAnswers({});
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '生成随堂测验失败');
    } finally {
      setGeneratingQuizPlanId(null);
    }
  };

  const handleSubmitQuiz = async () => {
    if (!quizPlan || !quizPlan.quiz_questions_json) return;
    setQuizSubmitting(true);
    try {
      const answers = quizPlan.quiz_questions_json.map((q) => ({
        question_idx: q.question_idx,
        answer: quizAnswers[q.question_idx] ?? '',
      }));
      const updated = await trainingApi.submitQuiz(quizPlan.id, { answers });
      setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      setQuizPlan(updated);
      void loadTrainingData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '提交随堂测验失败');
    } finally {
      setQuizSubmitting(false);
    }
  };

  const handleCreateCourse = async () => {
    if (!newCourseTitle.trim() || !newCourseSummary.trim()) return;
    setCreatingCourse(true);
    try {
      await trainingApi.createCourse({
        course_title: newCourseTitle.trim(),
        target_dimension: newCourseDim,
        target_level: 'L3' as TalentLevel,
        content_type: 'doc',
        resource_url: 'storage/policies/course_custom_2026.pdf',
        duration_hours: Math.max(0.5, Number(newCourseHours) || 2),
        course_summary: newCourseSummary.trim(),
      });
      setNewCourseTitle('');
      setNewCourseSummary('');
      const refreshed = await trainingApi.listCourses();
      setCourses(refreshed);
    } finally {
      setCreatingCourse(false);
    }
  };

  // Growth score trend chart option (strictly CSS token driven)
  const trendChartOption = useMemo<EChartsOption>(() => {
    const events = timeline?.events ?? [];
    const palette = getChartColorPalette();
    const borderColor = readCssToken('--border-default');
    const textSecondary = readCssToken('--text-secondary');

    return {
      tooltip: { trigger: 'axis' },
      grid: { top: 20, left: 14, right: 18, bottom: 16, containLabel: true },
      xAxis: {
        type: 'category',
        data: events.map((e) => e.occurred_at.slice(0, 10)),
        axisLine: { lineStyle: { color: borderColor } },
        axisLabel: { color: textSecondary, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        min: 60,
        max: 100,
        splitLine: { lineStyle: { color: borderColor, type: 'dashed' } },
        axisLabel: { color: textSecondary, fontSize: 11 },
      },
      series: [
        {
          name: '能力综合分',
          type: 'line',
          smooth: true,
          symbolSize: 8,
          itemStyle: { color: palette[0] },
          lineStyle: { width: 2.5, color: palette[0] },
          data: events.map((e) => {
            const snap = e.snapshot_json as { score?: number } | null;
            return snap?.score ?? 80;
          }),
        },
      ],
    };
  }, [timeline]);

  // First vs Latest radar comparison for Growth Ledger
  const growthRadarComparison = useMemo(() => {
    const events = timeline?.events ?? [];
    const firstSnap = (events[0]?.snapshot_json as {
      radar_scores?: Record<string, number>;
    } | null)?.radar_scores;
    const latestSnap = (events[events.length - 1]?.snapshot_json as {
      radar_scores?: Record<string, number>;
    } | null)?.radar_scores;
    if (!latestSnap) return null;
    return buildCapabilityRadarOption(
      latestSnap,
      firstSnap && events.length > 1 ? firstSnap : null,
      '当前最新能力雷达',
      '入库初始能力基线',
    );
  }, [timeline]);

  return (
    <div className="space-y-5">
      {/* 顶部标题与角色切换 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            {isHrOrAdmin ? '短板诊断、千人千面培训与成长台账' : '我的能力短板赋能与成长轨迹'}
          </h1>
          <p className="mt-1 text-sm text-secondary">
            对比岗位达标雷达自动定位薄弱项，通过课件阅读打卡、课后 AI 随堂测验与全周期时间轴实现“测-诊-训-考”闭环。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isHrOrAdmin && talents.length > 0 && (
            <Select
              aria-label="切换查看员工成长档案"
              value={selectedTalentId}
              onChange={(e) => setSelectedTalentId(Number(e.target.value))}
            >
              {talents.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}（{t.dept_name} · {t.talent_level}）
                </option>
              ))}
            </Select>
          )}
          {isHrOrAdmin && (
            <>
              <Button
                variant="secondary"
                onClick={() => setCourseDrawerOpen(true)}
              >
                <BookOpen className="h-4 w-4" />
                课程资源库（<span className="font-mono tabular-nums">{courses.length}</span>）
              </Button>
              <Button
                variant="primary"
                loading={generatingPlan}
                onClick={() => void handleGeneratePlan()}
              >
                <Sparkles className="h-4 w-4" />
                AI 定制培训草稿
              </Button>
            </>
          )}
        </div>
      </div>

      {noticeMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-status-success-bg px-4 py-3 text-xs text-status-success">
          <span className="font-medium">{noticeMsg}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/approvals')}
          >
            前往审批中心确认派发
          </Button>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-12 gap-5">
          <SkeletonBlock className="col-span-12 h-56 lg:col-span-5" />
          <SkeletonBlock className="col-span-12 h-56 lg:col-span-7" />
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadTrainingData()} />
      ) : (
        <>
          {/* 第一行：能力短板智能诊断 + 在途培训计划打卡 */}
          <div className="grid grid-cols-12 gap-5">
            {/* 左 5 列：能力缺口智能诊断 */}
            <Card className="col-span-12 flex flex-col lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-primary">
                    岗位能力短板智能诊断
                  </h2>
                  <p className="mt-0.5 text-xs text-secondary">
                    {diagnosis?.full_name ?? '-'} · 对标岗位《
                    {diagnosis?.job_name ?? '-'}》
                  </p>
                </div>
                <Badge tone="accent">岗位对标诊断</Badge>
              </div>

              <div className="mt-4 flex-1 space-y-3">
                {!diagnosis || diagnosis.weaknesses.length === 0 ? (
                  <EmptyState
                    title="当前六维能力已全部达到岗位标准"
                    description="该员工各项实测分均高于或等于当前岗位标准分，可纳入高阶梯队培养。"
                    icon={<Award className="h-5 w-5" />}
                  />
                ) : (
                  diagnosis.weaknesses.map((w) => (
                    <div
                      key={w.dimension}
                      className="rounded-md border border-border bg-elevated p-3.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-primary">
                          {w.dimension}
                        </span>
                        <Badge tone="warning" className="font-mono tabular-nums">
                          缺口 -{w.gap} 分
                        </Badge>
                      </div>
                      <div className="mt-2 flex items-center justify-between font-mono text-xs text-secondary tabular-nums">
                        <span>当前实测：{w.actual_score} 分</span>
                        <span>岗位达标线：{w.standard_score} 分</span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-sm bg-subtle">
                        <div
                          className="h-full bg-status-warning"
                          style={{ width: `${Math.min(100, w.actual_score)}%` }}
                        />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </Card>

            {/* 右 7 列：个性化培训计划、课件学习打卡与 AI 随堂测验 */}
            <Card className="col-span-12 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-primary">
                    个性化培训计划与课件打卡管控
                  </h2>
                  <p className="mt-0.5 text-xs text-secondary">
                    完成全部必修课件阅读打卡后，解锁 AI 课后随堂测验（60 分及以上通过并记入成长台账）
                  </p>
                </div>
                <GraduationCap className="h-4 w-4 text-accent" />
              </div>

              <div className="mt-4 space-y-4">
                {visiblePlans.length === 0 ? (
                  <EmptyState
                    title={`${diagnosis?.full_name ?? '当前员工'}暂无在途培训计划`}
                    description={
                      !diagnosis || diagnosis.weaknesses.length === 0
                        ? '该员工六维实测能力均已达到当前岗位标准；如需拔高培养，可点击右上角「AI 定制培训草稿」定向派发高阶课程。'
                        : '已识别出岗位能力短板，请点击右上角「AI 定制培训草稿」生成千人千面赋能方案并经审批后激活。'
                    }
                  />
                ) : (
                  visiblePlans.map((plan) => {
                    const allChecked =
                      plan.course_items_json.length > 0 &&
                      plan.course_items_json.every((c) => c.checked_in);
                    const planTargetLvl = parsePlanTargetLevel(plan.plan_title);
                    const levelAlreadyReached = Boolean(
                      plan.status !== 'completed' &&
                        currentTalentLevel &&
                        planTargetLvl &&
                        LEVEL_RANK_ORDER[currentTalentLevel] >=
                          LEVEL_RANK_ORDER[planTargetLvl],
                    );
                    return (
                      <div
                        key={plan.id}
                        className="rounded-lg border border-border bg-elevated p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-primary">
                                {plan.plan_title}
                              </span>
                              <Badge
                                tone={
                                  plan.status === 'completed'
                                    ? 'success'
                                    : plan.status === 'overdue'
                                      ? 'danger'
                                      : 'accent'
                                }
                              >
                                {plan.status === 'completed'
                                  ? '已结业通过'
                                  : plan.status === 'overdue'
                                    ? '已逾期滞后'
                                    : '学习进行中'}
                              </Badge>
                              {levelAlreadyReached && currentTalentLevel && (
                                <Badge tone="success">
                                  当前职级（{currentTalentLevel}）已晋升达标
                                </Badge>
                              )}
                            </div>
                            <div className="mt-1 font-mono text-xs text-muted tabular-nums">
                              学习进度 {plan.progress_pct}%
                              {plan.due_date
                                ? ` · 截止日期 ${plan.due_date.slice(0, 10)}`
                                : ''}
                              {plan.quiz_score !== null
                                ? ` · 随堂测验 ${plan.quiz_score} 分`
                                : ''}
                            </div>
                          </div>

                          {plan.status !== 'completed' &&
                            (isEmployee ? (
                              <Button
                                variant={allChecked ? 'primary' : 'secondary'}
                                size="sm"
                                loading={generatingQuizPlanId === plan.id}
                                disabled={!allChecked}
                                onClick={() => void handleStartQuiz(plan)}
                                title={
                                  allChecked
                                    ? '立即生成并参加课后 AI 随堂测验'
                                    : '请先完成全部课件学习打卡'
                                }
                              >
                                <ClipboardList className="h-3.5 w-3.5" />
                                {allChecked ? '参加 AI 随堂测验' : '完课后解锁测验'}
                              </Button>
                            ) : (
                              <Badge tone="neutral">
                                {allChecked ? '待员工随堂测验' : '待员工完课后测验'}
                              </Badge>
                            ))}
                        </div>

                        {levelAlreadyReached && currentTalentLevel && planTargetLvl && (
                          <div className="mt-2.5 rounded-md border border-border bg-status-success-bg px-3 py-2 text-xs leading-relaxed text-status-success">
                            职级联动提示：该计划为晋升 {planTargetLvl} 前派发的历史在途课程（保留已修{' '}
                            <span className="font-mono tabular-nums">
                              {plan.progress_pct}%
                            </span>{' '}
                            学时记录）。该员工现已晋升至 {currentTalentLevel}，可继续修完剩余学时，或点击右上角「AI 定制培训草稿」按新职级生成高阶方案。
                          </div>
                        )}

                        {/* 进度条 */}
                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-sm bg-subtle">
                          <div
                            className="h-full bg-accent transition-[width] duration-200"
                            style={{ width: `${plan.progress_pct}%` }}
                          />
                        </div>

                        {/* 课件清单 */}
                        <div className="mt-3 space-y-2">
                          {plan.course_items_json.map((c) => {
                            const matchedCourse = courses.find(
                              (item) => item.id === c.course_id,
                            );
                            const isChecking =
                              checkingKey === `${plan.id}-${c.course_id}`;
                            return (
                              <div
                                key={c.course_id}
                                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3.5 py-2.5 text-xs"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-2">
                                    <span className="font-medium text-primary">
                                      {c.course_title}
                                    </span>
                                    {matchedCourse?.content_type === 'link' && (
                                      <a
                                        href={matchedCourse.resource_url}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="inline-flex items-center gap-0.5 text-accent underline"
                                      >
                                        外部课件
                                        <ExternalLink className="h-3 w-3" />
                                      </a>
                                    )}
                                  </div>
                                  {matchedCourse && (
                                    <p className="mt-0.5 truncate text-[11px] text-muted">
                                      提升维度：{matchedCourse.target_dimension} ·{' '}
                                      {matchedCourse.duration_hours} 学时 —{' '}
                                      {matchedCourse.course_summary}
                                    </p>
                                  )}
                                </div>

                                {c.checked_in ? (
                                  <Badge tone="success">
                                    <CheckCircle2 className="h-3 w-3" />
                                    已打卡
                                  </Badge>
                                ) : isEmployee ? (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    loading={isChecking}
                                    onClick={() =>
                                      void handleCheckin(plan.id, c.course_id)
                                    }
                                  >
                                    完成阅读打卡
                                  </Button>
                                ) : (
                                  <Badge tone="neutral">待员工学习打卡</Badge>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </Card>
          </div>

          {/* 第二行：个人全周期成长轨迹可视化台账 (FR-404) */}
          <Card className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-accent" />
                <div>
                  <h2 className="text-sm font-semibold text-primary">
                    个人全周期成长轨迹可视化台账 — {timeline?.full_name ?? '-'}
                  </h2>
                  <p className="text-xs text-secondary">
                    聚合历次档案建模、能力测评、培训考核与职级跃迁里程碑
                  </p>
                </div>
              </div>
              {timeline && (
                <Badge tone="accent" className="font-mono">
                  当前职级 {timeline.current_level}
                </Badge>
              )}
            </div>

            <div className="mt-5 grid grid-cols-12 gap-5">
              {/* 趋势折线图与初/新雷达对比 */}
              <div className="col-span-12 space-y-4 lg:col-span-5">
                <div className="rounded-lg border border-border bg-elevated p-4">
                  <div className="mb-1 text-xs font-semibold text-primary">
                    历次能力综合分成长曲线
                  </div>
                  <EChartBox height={200} option={trendChartOption} />
                </div>

                {growthRadarComparison && (
                  <div className="rounded-lg border border-border bg-elevated p-4">
                    <div className="mb-1 text-xs font-semibold text-primary">
                      入库基线 vs 最新能力六维跃迁对比
                    </div>
                    <EChartBox height={220} option={growthRadarComparison} />
                  </div>
                )}
              </div>

              {/* 成长事件时间轴 */}
              <div className="col-span-12 lg:col-span-7">
                {!timeline || timeline.events.length === 0 ? (
                  <EmptyState
                    title="暂无历史成长事件记录"
                    description="完成首次测评或培训打卡后将自动记录个人能力跃迁轨迹。"
                  />
                ) : (
                  <ol className="relative ml-3 space-y-5 border-l border-border-strong pl-6">
                    {timeline.events.map((ev) => (
                      <li key={ev.id} className="relative">
                        <span className="absolute -left-[31px] top-1.5 h-3 w-3 rounded-full border-2 border-surface bg-accent" />
                        <div className="rounded-lg border border-border bg-surface p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-sm font-semibold text-primary">
                              {ev.event_title}
                            </span>
                            <span className="font-mono text-xs text-muted tabular-nums">
                              {ev.occurred_at.slice(0, 10)}
                            </span>
                          </div>
                          {ev.summary && (
                            <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                              {ev.summary}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </Card>
        </>
      )}

      {/* AI 课后随堂测验弹窗 */}
      <ModalDialog
        open={Boolean(quizPlan)}
        onClose={() => setQuizPlan(null)}
        title={`课后 AI 随堂测验 — ${quizPlan?.plan_title ?? ''}`}
        subtitle="及格线 60 分，通过后自动更新培训计划为已结业并写入个人成长轨迹台账"
        footer={
          quizPlan?.quiz_score !== null && quizPlan?.quiz_score !== undefined ? (
            <Button variant="primary" onClick={() => setQuizPlan(null)}>
              完成并返回成长台账
            </Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setQuizPlan(null)}>
                暂不作答
              </Button>
              <Button
                variant="primary"
                loading={quizSubmitting}
                onClick={() => void handleSubmitQuiz()}
              >
                提交随堂测验并自动判分
              </Button>
            </>
          )
        }
      >
        {quizPlan && (
          <div className="space-y-4">
            {quizPlan.quiz_score !== null && (
              <div
                className={cn(
                  'rounded-lg border p-4 text-sm',
                  quizPlan.quiz_passed
                    ? 'border-border bg-status-success-bg text-status-success'
                    : 'border-border bg-status-warning-bg text-status-warning',
                )}
              >
                <div className="font-semibold tabular-nums">
                  测验得分：{quizPlan.quiz_score} 分（
                  {quizPlan.quiz_passed ? '考核通过，已记入成长台账' : '未达 60 分及格线，可复习后重测'}）
                </div>
              </div>
            )}

            {(quizPlan.quiz_questions_json ?? []).map((q, idx) => {
              const picked = quizAnswers[q.question_idx] ?? '';
              return (
                <div
                  key={q.question_idx}
                  className="rounded-md border border-border bg-elevated p-4"
                >
                  <div className="text-xs font-semibold text-accent">
                    第 {idx + 1} 题 · {q.capability_dim}（{q.score_weight} 分）
                  </div>
                  <p className="mt-1.5 text-sm font-medium text-primary">
                    {q.stem}
                  </p>
                  <div className="mt-3 space-y-1.5">
                    {(q.options_json ?? []).map((opt) => {
                      const letter = opt.trim().slice(0, 1).toUpperCase();
                      const active = picked === letter;
                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            setQuizAnswers((prev) => ({
                              ...prev,
                              [q.question_idx]: letter,
                            }))
                          }
                          className={cn(
                            'w-full cursor-pointer rounded-md border px-3 py-2 text-left text-xs transition-colors',
                            active
                              ? 'border-accent bg-accent-subtle font-medium text-accent'
                              : 'border-border bg-surface text-secondary hover:bg-subtle',
                          )}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ModalDialog>

      {/* 课程资源库管理抽屉（HR/Admin） */}
      <SlideOverDrawer
        open={courseDrawerOpen}
        onClose={() => setCourseDrawerOpen(false)}
        title="培训课程资源库管理"
        subtitle="供 training_coach 按短板能力维度自动配课及生成随堂测验"
        widthClass="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-3 rounded-lg border border-border bg-elevated p-4">
            <div className="text-xs font-semibold text-primary">新增内部课件资源</div>
            <Input
              value={newCourseTitle}
              onChange={(e) => setNewCourseTitle(e.target.value)}
              placeholder="输入课程名称，如：政企大模型安全护栏工程实务"
            />
            <div className="grid grid-cols-2 gap-2.5">
              <Select
                value={newCourseDim}
                onChange={(e) => setNewCourseDim(e.target.value)}
              >
                {['专业技术', '数智应用', '业务理解', '项目管理', '协同沟通', '创新潜力'].map(
                  (d) => (
                    <option key={d} value={d}>
                      提升维度：{d}
                    </option>
                  ),
                )}
              </Select>
              <Input
                type="number"
                step="0.5"
                value={newCourseHours}
                onChange={(e) => setNewCourseHours(e.target.value)}
                placeholder="学时"
                className="tabular-nums"
              />
            </div>
            <Textarea
              rows={2}
              value={newCourseSummary}
              onChange={(e) => setNewCourseSummary(e.target.value)}
              placeholder="输入核心知识点摘要（供 AI 自动生成课后随堂测验）"
            />
            <Button
              variant="primary"
              size="sm"
              loading={creatingCourse}
              onClick={() => void handleCreateCourse()}
            >
              <Plus className="h-3.5 w-3.5" />
              添加到课程库
            </Button>
          </div>

          <div className="space-y-2.5">
            {courses.map((c) => (
              <div
                key={c.id}
                className="rounded-md border border-border bg-surface p-3.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-primary">
                    {c.course_title}
                  </span>
                  <Badge tone="accent" className="shrink-0 tabular-nums">
                    {c.target_dimension} · {c.duration_hours}h
                  </Badge>
                </div>
                <p className="mt-1 leading-relaxed text-secondary">
                  {c.course_summary}
                </p>
              </div>
            ))}
          </div>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
