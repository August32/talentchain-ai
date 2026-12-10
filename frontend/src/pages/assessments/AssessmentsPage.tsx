import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FilePlus2,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { assessmentApi, matchingApi, talentApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  AnswerSubmitItem,
  AssessmentOut,
  AssessmentStatus,
  PositionOut,
  TalentLevel,
  TalentListItemOut,
} from '@/types';

const STATUS_META: Record<
  AssessmentStatus,
  { label: string; tone: 'neutral' | 'accent' | 'warning' | 'success' | 'danger' }
> = {
  draft: { label: '草稿待审批', tone: 'warning' },
  assigned: { label: '已派发待作答', tone: 'accent' },
  grading: { label: 'AI 阅卷中', tone: 'warning' },
  completed: { label: '已完成研判', tone: 'success' },
  expired: { label: '逾期已失效', tone: 'danger' },
};

function draftStorageKey(assessmentId: number): string {
  return `tc_exam_draft_${assessmentId}`;
}

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

export function AssessmentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isHrOrAdmin = user?.role_code === 'hr' || user?.role_code === 'admin';

  const [assessments, setAssessments] = useState<AssessmentOut[]>([]);
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // HR Adaptive Exam Generation Modal
  const [genOpen, setGenOpen] = useState(false);
  const [genTalentId, setGenTalentId] = useState('');
  const [genJobId, setGenJobId] = useState('');
  const [genLevel, setGenLevel] = useState<TalentLevel>('L3');
  const [genLimit, setGenLimit] = useState('30');
  const [generating, setGenerating] = useState(false);
  const [genNotice, setGenNotice] = useState<string | null>(null);

  // Report Drawer
  const [reportPaper, setReportPaper] = useState<AssessmentOut | null>(null);

  // Employee Immersive Timed Exam Session
  const [takingPaper, setTakingPaper] = useState<AssessmentOut | null>(null);
  const [answersMap, setAnswersMap] = useState<Record<number, string>>({});
  const [remainingSec, setRemainingSec] = useState<number>(1800);
  const [tabSwitchWarning, setTabSwitchWarning] = useState<string | null>(null);
  const [tabSwitchCount, setTabSwitchCount] = useState<number>(0);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [submittingExam, setSubmittingExam] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const listRes = await assessmentApi.list();
      setAssessments(listRes);
      if (isHrOrAdmin) {
        const [posRes, talRes] = await Promise.all([
          matchingApi.listPositions(),
          talentApi.list({ page: 1, page_size: 50 }),
        ]);
        setPositions(posRes);
        setTalents(talRes.items);
        setGenJobId((prev) => prev || String(posRes[0]?.id ?? ''));
        setGenTalentId((prev) => prev || String(talRes.items[0]?.id ?? ''));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载测评任务失败');
    } finally {
      setLoading(false);
    }
  }, [isHrOrAdmin]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Enter timed exam room (fetch authoritative server remaining_seconds + restore localStorage draft)
  const handleStartExam = async (paperId: number) => {
    setExamError(null);
    setTabSwitchWarning(null);
    autoSubmittedRef.current = false;
    try {
      const detail = await assessmentApi.getDetail(paperId);
      setTakingPaper(detail);
      setTabSwitchCount(detail.tab_switch_count ?? 0);
      setRemainingSec(
        detail.remaining_seconds ?? detail.time_limit_minutes * 60,
      );

      // Restore localStorage draft if exists (Rule 3: prevent losing answers on refresh)
      try {
        const savedRaw = window.localStorage.getItem(draftStorageKey(paperId));
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw) as Record<number, string>;
          setAnswersMap(parsed);
          setRestoredFromDraft(Object.keys(parsed).length > 0);
        } else {
          setAnswersMap({});
          setRestoredFromDraft(false);
        }
      } catch {
        setAnswersMap({});
        setRestoredFromDraft(false);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '打开试卷失败');
    }
  };

  // Persist every single answer change immediately to localStorage
  const handleAnswerChange = (qIdx: number, val: string) => {
    if (!takingPaper) return;
    setAnswersMap((prev) => {
      const next = { ...prev, [qIdx]: val };
      try {
        window.localStorage.setItem(
          draftStorageKey(takingPaper.id),
          JSON.stringify(next),
        );
      } catch {
        // ignore quota errors
      }
      return next;
    });
  };

  const toggleMultiOption = (qIdx: number, optionLetter: string) => {
    const cur = (answersMap[qIdx] ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = cur.includes(optionLetter);
    const nextArr = exists
      ? cur.filter((x) => x !== optionLetter)
      : [...cur, optionLetter].sort();
    handleAnswerChange(qIdx, nextArr.join(','));
  };

  const submitExam = useCallback(
    async (autoByTimeout: boolean) => {
      if (!takingPaper || submittingExam) return;
      setSubmittingExam(true);
      setExamError(null);
      try {
        const answersList: AnswerSubmitItem[] =
          takingPaper.questions_snapshot.map((q) => ({
            question_idx: q.question_idx,
            answer: answersMap[q.question_idx] ?? '',
          }));
        const graded = await assessmentApi.submit(takingPaper.id, {
          answers_json: answersList,
          auto_submitted_by_timeout: autoByTimeout,
        });
        // Clear localStorage draft upon successful submission
        try {
          window.localStorage.removeItem(draftStorageKey(takingPaper.id));
        } catch {
          // ignore
        }
        setTakingPaper(null);
        setReportPaper(graded);
        void loadData();
      } catch (err) {
        setExamError(err instanceof Error ? err.message : '提交试卷失败，请重试');
      } finally {
        setSubmittingExam(false);
      }
    },
    [answersMap, loadData, submittingExam, takingPaper],
  );

  // Authoritative countdown tick + auto submit on zero
  useEffect(() => {
    if (!takingPaper) return;
    const timer = window.setInterval(() => {
      setRemainingSec((prev) => {
        if (prev <= 1) {
          if (!autoSubmittedRef.current) {
            autoSubmittedRef.current = true;
            void submitExam(true);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [submitExam, takingPaper]);

  // Gentle tab-switch detection (`visibilitychange` & `blur`)
  useEffect(() => {
    if (!takingPaper) return;
    let lastReportAt = 0;

    const reportSwitch = () => {
      const now = Date.now();
      if (now - lastReportAt < 2500) return;
      lastReportAt = now;
      void assessmentApi
        .recordTabSwitch(takingPaper.id)
        .then((res) => {
          setTabSwitchCount(res.tab_switch_count);
          setTabSwitchWarning(res.warning);
        })
        .catch(() => {
          setTabSwitchCount((c) => c + 1);
          setTabSwitchWarning('系统检测到切屏失焦操作，请专注留在当前答题页作答。');
        });
    };

    const onVisibility = () => {
      if (document.hidden) reportSwitch();
    };
    const onBlur = () => {
      reportSwitch();
    };

    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', onBlur);
    };
  }, [takingPaper]);

  const handleGeneratePaper = async () => {
    if (!genTalentId || !genJobId) return;
    setGenerating(true);
    setGenNotice(null);
    try {
      await assessmentApi.generate({
        talent_ids: [Number(genTalentId)],
        job_id: Number(genJobId),
        difficulty_level: genLevel,
        question_count: 10,
        time_limit_minutes: Math.max(10, Number(genLimit) || 30),
      });
      setGenOpen(false);
      setGenNotice(
        'AI 千人千卷草稿已生成并挂起至【AI 待办审批中心】，请 HR 核准后正式下发员工。',
      );
      void loadData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'AI 自适应组卷失败');
    } finally {
      setGenerating(false);
    }
  };

  const answeredCount = useMemo(() => {
    if (!takingPaper) return 0;
    return takingPaper.questions_snapshot.filter(
      (q) => (answersMap[q.question_idx] ?? '').trim().length > 0,
    ).length;
  }, [answersMap, takingPaper]);

  // 沉浸式限时在线作答视图
  if (takingPaper) {
    const isUrgent = remainingSec <= 180;
    return (
      <div className="space-y-4">
        {/* 顶部固定锁时倒计时与防丢题状态条 */}
        <div className="sticky top-14 z-20 flex flex-wrap items-center justify-between gap-4 rounded-lg border border-border bg-surface px-5 py-3.5 shadow-overlay">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Badge tone="accent">限时在线测评中</Badge>
              <h2 className="truncate text-sm font-semibold text-primary">
                {takingPaper.paper_title}
              </h2>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-secondary tabular-nums">
              <span>
                已作答 {answeredCount} / {takingPaper.questions_snapshot.length} 题
              </span>
              <span>·</span>
              <span>本地防刷新草稿实时同步已开启</span>
              {restoredFromDraft && (
                <Badge tone="success">已自动恢复上次未交卷作答进度</Badge>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <div
              className={cn(
                'flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums',
                isUrgent
                  ? 'border-status-danger bg-status-danger-bg text-status-danger'
                  : 'border-border bg-elevated text-primary',
              )}
            >
              <Clock className="h-4 w-4" />
              <span>{formatCountdown(remainingSec)}</span>
            </div>

            <Badge tone={tabSwitchCount > 0 ? 'warning' : 'neutral'} className="tabular-nums">
              切屏记录 {tabSwitchCount} 次
            </Badge>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTakingPaper(null)}
            >
              暂退（保留草稿）
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={submittingExam}
              onClick={() => void submitExam(false)}
            >
              <Send className="h-3.5 w-3.5" />
              立即交卷并 AI 阅卷
            </Button>
          </div>
        </div>

        {/* 温和切屏警示横幅 */}
        {tabSwitchWarning && (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-lg border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="font-medium">{tabSwitchWarning}</span>
            </div>
            <button
              type="button"
              onClick={() => setTabSwitchWarning(null)}
              className="cursor-pointer underline"
            >
              已知悉
            </button>
          </div>
        )}

        {examError && <ErrorState message={examError} />}

        {/* 题目作答纸页（单一无套娃长卷 + 1px 细线分隔） */}
        <section className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {takingPaper.questions_snapshot.map((q, idx) => {
            const currentAns = answersMap[q.question_idx] ?? '';
            const selectedMulti = currentAns
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean);

            return (
              <div key={q.question_idx} className="p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 items-center justify-center rounded-xs border border-border-strong bg-subtle px-2 font-mono text-xs font-medium text-primary tabular-nums">
                      Q{String(idx + 1).padStart(2, '0')}
                    </span>
                    <Badge tone="neutral">
                      {q.question_type === 'single'
                        ? '单选题'
                        : q.question_type === 'multi'
                          ? '多选题'
                          : '情景主观题'}
                    </Badge>
                    <Badge tone="accent">{q.capability_dim}</Badge>
                  </div>
                  <span className="font-mono text-xs text-muted tabular-nums">
                    {q.score_weight} PTS
                  </span>
                </div>

                <p className="mt-3 max-w-3xl text-[15px] leading-relaxed font-medium text-primary">
                  {q.stem}
                </p>

                {q.options_json && q.options_json.length > 0 ? (
                  <div className="mt-4 space-y-2">
                    {q.options_json.map((opt) => {
                      const letter = opt.trim().slice(0, 1).toUpperCase();
                      const isChecked =
                        q.question_type === 'multi'
                          ? selectedMulti.includes(letter)
                          : currentAns === letter;

                      return (
                        <button
                          key={opt}
                          type="button"
                          onClick={() =>
                            q.question_type === 'multi'
                              ? toggleMultiOption(q.question_idx, letter)
                              : handleAnswerChange(q.question_idx, letter)
                          }
                          className={cn(
                            'flex w-full cursor-pointer items-start gap-3 rounded-sm border px-4 py-3 text-left text-sm transition-colors duration-150',
                            isChecked
                              ? 'border-primary bg-elevated text-primary'
                              : 'border-border bg-surface text-secondary hover:border-border-strong hover:bg-elevated/60',
                          )}
                        >
                          <span
                            className={cn(
                              'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs border font-mono text-xs font-medium',
                              isChecked
                                ? 'border-ink-solid bg-ink-solid text-canvas'
                                : 'border-border-strong bg-surface text-muted',
                            )}
                          >
                            {letter}
                          </span>
                          <span className="leading-relaxed">
                            {opt.replace(/^[A-Z]\.\s*/, '')}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="mt-4">
                    <Textarea
                      rows={5}
                      value={currentAns}
                      onChange={(e) =>
                        handleAnswerChange(q.question_idx, e.target.value)
                      }
                      placeholder="请结合政企架构规范与业务落地风险条理作答，交卷后由大模型按评分 Rubric 语义判分..."
                    />
                  </div>
                )}
              </div>
            );
          })}
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        trace="agent :: assessment_analyst · milvus/col_exam_questions -> auto_relay"
        title={isHrOrAdmin ? 'AI 智能测评管理与千人千卷' : '我的在线能力测评与雷达报告'}
        subtitle={
          isHrOrAdmin
            ? '按岗位模型与人才层级自适应生成差异化试卷草稿，经 HITL 确认下发，交卷自动接力产出调级与培训建议。'
            : '未交卷期间严格隐藏标准答案并启用服务器权威锁时与本地防刷新存稿，交卷实时产出六维能力雷达研判。'
        }
        actions={
          isHrOrAdmin ? (
            <Button variant="primary" onClick={() => setGenOpen(true)}>
              <FilePlus2 className="h-3.5 w-3.5" />
              AI 按岗自适应组卷
            </Button>
          ) : undefined
        }
      />

      {genNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-sm border border-border border-l-2 border-l-status-success bg-surface px-4 py-3 text-xs text-primary">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-status-success" />
            <span>{genNotice}</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => navigate('/approvals')}
          >
            前往审批中心确认下发
          </Button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <SkeletonBlock className="h-24 w-full" />
          <SkeletonBlock className="h-24 w-full" />
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadData()} />
      ) : assessments.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            title="暂无能力测评任务"
            description={
              isHrOrAdmin
                ? '点击右上角「AI 按岗自适应组卷」，按目标岗位标准生成千人千卷草稿。'
                : '当前暂无已派发的在线测评任务，HR 下发新测评后将通过顶栏小铃铛实时通知您。'
            }
            icon={<ClipboardCheck className="h-4 w-4" />}
          />
        </div>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface">
          {assessments.map((paper) => {
            const meta = STATUS_META[paper.status] ?? {
              label: paper.status,
              tone: 'neutral' as const,
            };
            return (
              <div
                key={paper.id}
                className="px-6 py-5 transition-colors duration-150 hover:bg-elevated/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      <h2 className="text-[15px] font-medium tracking-[-0.01em] text-primary">
                        {paper.paper_title}
                      </h2>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-muted tabular-nums">
                      <span>candidate: {paper.talent_name ?? `#${paper.talent_id}`}</span>
                      <span>·</span>
                      <span>items: {paper.questions_snapshot.length}</span>
                      <span>·</span>
                      <span>limit: {paper.time_limit_minutes}m</span>
                      {paper.tab_switch_count > 0 && (
                        <>
                          <span>·</span>
                          <span className="text-status-warning">
                            focus_switches: {paper.tab_switch_count}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    {paper.status === 'completed' && paper.total_score !== null && (
                      <div className="text-right">
                        <div className="font-mono text-[10px] text-muted">SCORE</div>
                        <div className="font-mono text-2xl font-medium text-primary tabular-nums">
                          {paper.total_score}
                        </div>
                      </div>
                    )}

                    {paper.status === 'assigned' && (
                      <Button
                        variant={isHrOrAdmin ? 'ink' : 'primary'}
                        onClick={() => void handleStartExam(paper.id)}
                      >
                        <Clock className="h-3.5 w-3.5" />
                        进入限时作答
                      </Button>
                    )}

                    {paper.status === 'completed' && (
                      <Button
                        variant="secondary"
                        onClick={() => setReportPaper(paper)}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        查看雷达研判报告
                      </Button>
                    )}

                    {paper.status === 'draft' && isHrOrAdmin && (
                      <Button
                        variant="secondary"
                        onClick={() => navigate('/approvals')}
                      >
                        去审批派发
                      </Button>
                    )}
                  </div>
                </div>

                {paper.status === 'completed' && paper.ai_evaluation_report && (
                  <p className="mt-3 max-w-4xl border-t border-border-soft pt-2.5 text-xs leading-relaxed text-secondary">
                    {paper.ai_evaluation_report}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* 测评能力雷达研判报告右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(reportPaper)}
        onClose={() => setReportPaper(null)}
        title={reportPaper?.paper_title ?? '能力测评研判报告'}
        subtitle={
          reportPaper
            ? `综合总分 ${reportPaper.total_score ?? '-'} 分 · 建议职级 ${reportPaper.suggested_level ?? '-'} · 切屏 ${reportPaper.tab_switch_count} 次`
            : undefined
        }
        widthClass="max-w-2xl"
      >
        {reportPaper && (
          <div className="space-y-6">
            <div className="grid grid-cols-3 divide-x divide-border overflow-hidden rounded-md border border-border bg-elevated">
              <div className="px-4 py-3.5">
                <div className="font-mono text-[11px] text-muted">TOTAL_SCORE</div>
                <div className="mt-1 font-mono text-2xl font-normal text-primary tabular-nums">
                  {reportPaper.total_score ?? '-'}
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="font-mono text-[11px] text-muted">SUGGESTED_LEVEL</div>
                <div className="mt-1 font-mono text-2xl font-normal text-primary">
                  {reportPaper.suggested_level ?? '维持现级'}
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="font-mono text-[11px] text-muted">FOCUS_SWITCHES</div>
                <div className="mt-1 font-mono text-2xl font-normal text-primary tabular-nums">
                  {reportPaper.tab_switch_count}
                </div>
              </div>
            </div>

            {reportPaper.dimension_scores && (
              <div className="border-t border-border pt-5">
                <div className="mb-2 font-mono text-[11px] font-medium tracking-[0.03em] text-muted">
                  CAPABILITY_RADAR :: 六维能力实测雷达图
                </div>
                <EChartBox
                  height={260}
                  option={buildCapabilityRadarOption(
                    reportPaper.dimension_scores,
                    null,
                    '本次测评维度分',
                  )}
                />
              </div>
            )}

            <div className="border-t border-border pt-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-primary">
                  AI 深度短板剖析与测训接力说明
                </span>
                <Badge tone="spectrum-thinking">EVALUATION</Badge>
              </div>
              <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-secondary">
                {reportPaper.ai_evaluation_report}
              </p>
            </div>

            <div className="flex items-start gap-2.5 rounded-sm border border-border bg-elevated px-3.5 py-3 text-xs text-secondary">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
              <span>
                <strong className="font-medium text-primary">HITL 人机协同门禁：</strong>
                动态调级与个性化短板培训计划已自动生成草稿并推送至审批中心，经人工核准后方可正式生效。
              </span>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* HR 自适应组卷弹窗 */}
      <ModalDialog
        open={genOpen}
        onClose={() => setGenOpen(false)}
        title="AI 按岗自适应出卷（千人千卷）"
        subtitle="生成试卷草稿后自动挂起至 HITL 审批中心，HR 核准下发后员工端立即收到小铃铛通知"
        footer={
          <>
            <Button variant="secondary" onClick={() => setGenOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={generating}
              onClick={() => void handleGeneratePaper()}
            >
              <Sparkles className="h-4 w-4" />
              生成差异化试卷草稿
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              选择被测评员工 / 候选人
            </label>
            <Select
              className="w-full"
              value={genTalentId}
              onChange={(e) => setGenTalentId(e.target.value)}
            >
              {talents.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}（{t.dept_name} · {t.talent_level}）
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              对标目标岗位数字模型
            </label>
            <Select
              className="w-full"
              value={genJobId}
              onChange={(e) => setGenJobId(e.target.value)}
            >
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.job_name}（{p.dept_name}）
                </option>
              ))}
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                考察目标难度层级
              </label>
              <Select
                className="w-full"
                value={genLevel}
                onChange={(e) => setGenLevel(e.target.value as TalentLevel)}
              >
                {(['L1', 'L2', 'L3', 'L4', 'L5'] as TalentLevel[]).map((l) => (
                  <option key={l} value={l}>
                    {l} 能力标准
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                在线作答限时（分钟）
              </label>
              <Input
                type="number"
                min={10}
                max={120}
                value={genLimit}
                onChange={(e) => setGenLimit(e.target.value)}
                className="tabular-nums"
              />
            </div>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
