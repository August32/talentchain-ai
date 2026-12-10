import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FilePlus2,
  FileText,
  GraduationCap,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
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
  {
    label: string;
    tone: 'neutral' | 'accent' | 'warning' | 'success' | 'danger';
  }
> = {
  draft: { label: '草稿待审批', tone: 'warning' },
  assigned: { label: '已派发待作答', tone: 'accent' },
  grading: { label: 'AI 阅卷中', tone: 'warning' },
  completed: { label: '已完成研判', tone: 'success' },
  expired: { label: '逾期已失效', tone: 'danger' },
};

const FILTER_TABS: Array<{ value: AssessmentStatus | ''; label: string }> = [
  { value: '', label: '全部测评' },
  { value: 'assigned', label: '待作答' },
  { value: 'completed', label: '已完成' },
  { value: 'draft', label: '草稿待审' },
];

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
  const isEmployee = user?.role_code === 'employee';

  const [assessments, setAssessments] = useState<AssessmentOut[]>([]);
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [statusFilter, setStatusFilter] = useState<AssessmentStatus | ''>('');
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
  const [confirmEarlySubmit, setConfirmEarlySubmit] = useState(false);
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
    setConfirmEarlySubmit(false);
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
    setConfirmEarlySubmit(false);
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
      setConfirmEarlySubmit(false);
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
        try {
          window.localStorage.removeItem(draftStorageKey(takingPaper.id));
        } catch {
          // ignore
        }
        setTakingPaper(null);
        setReportPaper(graded);
        void loadData();
      } catch (err) {
        setExamError(
          err instanceof Error ? err.message : '提交试卷失败，请重试',
        );
      } finally {
        setSubmittingExam(false);
      }
    },
    [answersMap, loadData, submittingExam, takingPaper],
  );

  // Authoritative countdown tick + auto submit on zero (only for employee examinee)
  useEffect(() => {
    if (!takingPaper || !isEmployee) return;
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
  }, [isEmployee, submitExam, takingPaper]);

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
          setTabSwitchWarning(
            '系统检测到切屏失焦操作，请专注留在当前答题页作答。',
          );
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

  const stats = useMemo(() => {
    const assigned = assessments.filter((a) => a.status === 'assigned').length;
    const completedList = assessments.filter((a) => a.status === 'completed');
    const drafts = assessments.filter((a) => a.status === 'draft').length;
    const scored = completedList.filter((a) => a.total_score !== null);
    const avgScore =
      scored.length > 0
        ? Math.round(
            scored.reduce((acc, cur) => acc + (cur.total_score ?? 0), 0) /
              scored.length,
          )
        : 0;
    return {
      total: assessments.length,
      assigned,
      completed: completedList.length,
      drafts,
      avgScore,
    };
  }, [assessments]);

  const talentMap = useMemo(() => {
    const map = new Map<number, TalentListItemOut>();
    talents.forEach((t) => map.set(t.id, t));
    return map;
  }, [talents]);

  const resolveExaminee = useCallback(
    (paper: AssessmentOut) => {
      const matched = talentMap.get(paper.talent_id);
      const name =
        paper.talent_name ??
        matched?.full_name ??
        (user?.bound_talent_id === paper.talent_id
          ? user.display_name
          : null) ??
        `档案 #${paper.talent_id}`;
      const metaParts = [matched?.dept_name, matched?.talent_level].filter(
        Boolean,
      );
      return {
        name,
        jobName: matched?.job_name ?? null,
        meta: metaParts.length > 0 ? metaParts.join(' · ') : null,
      };
    },
    [talentMap, user?.bound_talent_id, user?.display_name],
  );

  const visibleAssessments = useMemo(() => {
    if (!statusFilter) return assessments;
    return assessments.filter((a) => a.status === statusFilter);
  }, [assessments, statusFilter]);

  const scrollToQuestion = (qIdx: number) => {
    const el = document.getElementById(`exam-q-${qIdx}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  // =========================================================================
  // 专注限时在线考场模式（深曜石锁时顶栏 + 3:9 题号导航与沉浸答题流）
  // =========================================================================
  if (takingPaper) {
    const totalQuestions = takingPaper.questions_snapshot.length;
    const unansweredCount = Math.max(0, totalQuestions - answeredCount);
    const progressPct =
      totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;
    const isUrgent = remainingSec <= 180;
    const examLumiState: LumiState = submittingExam
      ? 'thinking'
      : unansweredCount === 0
        ? 'celebrate'
        : 'idle';

    return (
      <div className="min-w-0 space-y-4">
        {/* 顶部深曜石锁时倒计时与防丢题遥测条 */}
        <div className="sidebar-obsidian sticky top-3 z-20 rounded-xl border px-5 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="accent">限时在线测评中</Badge>
                <h2 className="truncate text-[15px] font-semibold text-on-inverse">
                  {takingPaper.paper_title}
                </h2>
              </div>
              <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-on-inverse/75 tabular-nums">
                <span>
                  已作答{' '}
                  <strong className="font-mono text-on-inverse">
                    {answeredCount} / {totalQuestions}
                  </strong>{' '}
                  题（{progressPct}%）
                </span>
                <span>·</span>
                <span>本地防刷新存稿实时同步</span>
                {restoredFromDraft && (
                  <Badge tone="success">已自动恢复上次未交卷草稿</Badge>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2.5">
              <div
                className={cn(
                  'flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold tabular-nums',
                  isUrgent
                    ? 'border-status-danger bg-status-danger-bg text-status-danger'
                    : 'sidebar-user-card text-on-inverse',
                )}
              >
                <Clock className="h-4 w-4" />
                <span>{formatCountdown(remainingSec)}</span>
              </div>

              <Badge
                tone={tabSwitchCount > 0 ? 'warning' : 'neutral'}
                className="tabular-nums"
              >
                切屏 {tabSwitchCount} 次
              </Badge>

              <button
                type="button"
                onClick={() => setTakingPaper(null)}
                className="sidebar-btn-subtle cursor-pointer rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium transition-colors"
              >
                暂退保留草稿
              </button>

              <Button
                variant="primary"
                size="sm"
                loading={submittingExam}
                onClick={() => {
                  if (unansweredCount > 0 && !confirmEarlySubmit) {
                    setConfirmEarlySubmit(true);
                    return;
                  }
                  void submitExam(false);
                }}
              >
                <Send className="h-3.5 w-3.5" />
                立即交卷并 AI 阅卷
              </Button>
            </div>
          </div>

          {/* 答题进度细轨 */}
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-surface/15">
            <motion.div
              initial={false}
              animate={{ width: `${progressPct}%` }}
              transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              className="table-bar-grad h-full rounded-full"
            />
          </div>

          {/* 未答完内联交卷确认条（替代生硬弹窗） */}
          <AnimatePresence>
            {confirmEarlySubmit && unansweredCount > 0 && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="overflow-hidden"
              >
                <div className="sidebar-user-card mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg px-3.5 py-2 text-xs text-on-inverse">
                  <span className="flex items-center gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 text-status-warning" />
                    仍有{' '}
                    <strong className="font-mono tabular-nums">
                      {unansweredCount}
                    </strong>{' '}
                    题尚未作答，确认现在交卷进入 AI 阅卷吗？
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmEarlySubmit(false)}
                      className="sidebar-btn-subtle cursor-pointer rounded-md px-2.5 py-1 text-xs"
                    >
                      继续作答
                    </button>
                    <Button
                      variant="primary"
                      size="sm"
                      loading={submittingExam}
                      onClick={() => void submitExam(false)}
                    >
                      确认交卷
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* 温和切屏警示横幅 */}
        <AnimatePresence>
          {tabSwitchWarning && (
            <motion.div
              role="status"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning shadow-xs"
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
            </motion.div>
          )}
        </AnimatePresence>

        {examError && <ErrorState message={examError} />}

        {/* 3:9 专注考场双栏：左题卡导航 + 右沉浸答题流 */}
        <div className="grid grid-cols-12 items-start gap-4">
          <aside className="col-span-12 min-w-0 rounded-xl border border-border bg-surface p-4 shadow-island lg:sticky lg:top-36 lg:col-span-3">
            <div className="flex items-center gap-2.5 border-b border-border pb-3">
              <div className="lumi-stage flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border">
                <LumiMascot state={examLumiState} size={34} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-primary">
                  答题卡导航
                </div>
                <div className="text-[11px] text-muted">
                  {unansweredCount === 0
                    ? '全部作答完成，可随时交卷'
                    : `剩余 ${unansweredCount} 题待作答`}
                </div>
              </div>
            </div>

            <div className="mt-3.5 grid grid-cols-5 gap-2">
              {takingPaper.questions_snapshot.map((q, idx) => {
                const done = (answersMap[q.question_idx] ?? '').trim().length > 0;
                return (
                  <button
                    key={q.question_idx}
                    type="button"
                    onClick={() => scrollToQuestion(q.question_idx)}
                    className={cn(
                      'flex h-9 cursor-pointer items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums transition-all duration-150 active:scale-95',
                      done
                        ? 'border-accent bg-accent text-on-accent shadow-xs'
                        : 'border-border bg-elevated text-secondary hover:border-border-accent hover:text-accent',
                    )}
                  >
                    {String(idx + 1).padStart(2, '0')}
                  </button>
                );
              })}
            </div>

            <div className="mt-3.5 flex items-center justify-between border-t border-border pt-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
                已作答
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm border border-border-strong bg-elevated" />
                未作答
              </span>
            </div>
          </aside>

          {/* 右 9 列：题目作答流 */}
          <div className="col-span-12 min-w-0 space-y-4 lg:col-span-9">
            {takingPaper.questions_snapshot.map((q, idx) => {
              const currentAns = answersMap[q.question_idx] ?? '';
              const selectedMulti = currentAns
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
              const isDone = currentAns.trim().length > 0;

              return (
                <div
                  key={q.question_idx}
                  id={`exam-q-${q.question_idx}`}
                  className={cn(
                    'rounded-xl border bg-surface p-5 shadow-island transition-colors duration-150',
                    isDone ? 'border-border-accent' : 'border-border',
                  )}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={cn(
                          'inline-flex h-6 min-w-6 items-center justify-center rounded-md px-2 font-mono text-xs font-bold tabular-nums',
                          isDone
                            ? 'bg-accent text-on-accent'
                            : 'bg-accent-subtle text-accent',
                        )}
                      >
                        Q{String(idx + 1).padStart(2, '0')}
                      </span>
                      <Badge tone="neutral">
                        {q.question_type === 'single'
                          ? '单选题'
                          : q.question_type === 'multi'
                            ? '多选题'
                            : '情景主观题'}
                      </Badge>
                      <Badge tone="accent">考察维度：{q.capability_dim}</Badge>
                    </div>
                    <span className="font-mono text-xs text-muted tabular-nums">
                      分值 {q.score_weight} 分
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
                              'flex w-full cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-all duration-150 active:scale-[0.995]',
                              isChecked
                                ? 'border-accent bg-accent-subtle text-primary shadow-xs'
                                : 'border-border bg-elevated text-secondary hover:border-border-strong hover:bg-surface',
                            )}
                          >
                            <span
                              className={cn(
                                'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-sm border font-mono text-xs font-bold transition-colors',
                                isChecked
                                  ? 'border-accent bg-accent text-on-accent'
                                  : 'border-border-strong bg-surface text-muted',
                              )}
                            >
                              {isChecked ? (
                                <Check className="h-3 w-3 stroke-[2.75]" />
                              ) : (
                                letter
                              )}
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
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 测评总览工作台（交互式 4 栏 KPI + 弹簧状态切换 + ScoreRing 测评台账）
  // =========================================================================
  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部 4 栏交互式高管 KPI 读数带 */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            key: 'all',
            label: '全部测评试卷',
            value: stats.total,
            unit: '份',
            sub: '千人千卷自适应能力评估',
            icon: FileText,
            tone: 'accent' as const,
            active: statusFilter === '',
            onClick: () => setStatusFilter(''),
          },
          {
            key: 'assigned',
            label: '待在线作答',
            value: stats.assigned,
            unit: '份',
            sub: '支持防刷新存稿与权威锁时',
            icon: Clock,
            tone: 'warning' as const,
            active: statusFilter === 'assigned',
            onClick: () =>
              setStatusFilter((p) => (p === 'assigned' ? '' : 'assigned')),
          },
          {
            key: 'completed',
            label: '已完成 AI 研判',
            value: stats.completed,
            unit: '份',
            sub: `草稿待审批 ${stats.drafts} 份`,
            icon: CheckCircle2,
            tone: 'success' as const,
            active: statusFilter === 'completed',
            onClick: () =>
              setStatusFilter((p) => (p === 'completed' ? '' : 'completed')),
          },
          {
            key: 'avg',
            label: '已完卷均分',
            value: stats.avgScore,
            unit: '分',
            sub: '交卷秒出六维能力雷达报告',
            icon: Award,
            tone: 'neutral' as const,
            active: false,
            onClick: () => setStatusFilter('completed'),
          },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              className={cn(
                'kpi-card-hover group relative flex cursor-pointer items-start justify-between gap-3 overflow-hidden rounded-xl border bg-surface px-4 py-3.5 text-left shadow-island',
                item.active ? 'border-border-accent' : 'border-border',
              )}
            >
              <span
                aria-hidden="true"
                className={cn(
                  'pointer-events-none absolute inset-x-4 top-0 h-[2.5px] origin-center rounded-b-full transition-all duration-300 ease-out',
                  item.tone === 'accent' && 'bg-accent',
                  item.tone === 'success' && 'bg-status-success',
                  item.tone === 'warning' && 'bg-status-warning',
                  item.tone === 'neutral' && 'bg-inverse',
                  item.active
                    ? 'scale-x-100 opacity-90'
                    : 'scale-x-0 opacity-0 group-hover:scale-x-100 group-hover:opacity-80',
                )}
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-muted">
                  {item.label}
                </div>
                <div
                  className={cn(
                    'mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums transition-colors duration-200',
                    item.tone === 'accent' && 'group-hover:text-accent',
                    item.tone === 'success' && 'group-hover:text-status-success',
                    item.tone === 'warning' && 'group-hover:text-status-warning',
                  )}
                >
                  <span>{item.value}</span>
                  <span className="font-sans text-xs font-normal text-muted">
                    {item.unit}
                  </span>
                </div>
                <div className="mt-1 flex items-center justify-between gap-2 text-[11.5px] text-secondary">
                  <span className="truncate">{item.sub}</span>
                  <span className="inline-flex shrink-0 translate-x-1 items-center gap-0.5 text-[10.5px] font-medium text-accent opacity-0 transition-all duration-200 group-hover:translate-x-0 group-hover:opacity-100">
                    查看
                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                  </span>
                </div>
              </div>
              <span
                className={cn(
                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6',
                  item.tone === 'accent' && 'bg-accent-subtle text-accent',
                  item.tone === 'success' &&
                    'bg-status-success-bg text-status-success',
                  item.tone === 'warning' &&
                    'bg-status-warning-bg text-status-warning',
                  item.tone === 'neutral' && 'bg-subtle text-secondary',
                )}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>
          );
        })}
      </div>

      {/* 2. 工具控制岛：高对比弹簧状态切换 + AI 按岗自适应组卷 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="flex flex-wrap items-center gap-3">
          <LayoutGroup id="assessment-status-tabs">
            <div className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1">
              {FILTER_TABS.map((tab) => {
                const active = statusFilter === tab.value;
                const cnt =
                  tab.value === ''
                    ? stats.total
                    : tab.value === 'assigned'
                      ? stats.assigned
                      : tab.value === 'completed'
                        ? stats.completed
                        : stats.drafts;
                return (
                  <button
                    key={tab.value || 'all'}
                    type="button"
                    onClick={() => setStatusFilter(tab.value)}
                    className={cn(
                      'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                      active
                        ? 'text-on-accent'
                        : 'text-secondary hover:text-primary',
                    )}
                  >
                    {active && (
                      <motion.span
                        layoutId="assessment-status-pill"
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
                    <span className="relative z-10">{tab.label}</span>
                    <span
                      className={cn(
                        'relative z-10 rounded-full px-1.5 font-mono text-[10.5px] tabular-nums',
                        active
                          ? 'bg-surface/20 text-on-accent'
                          : 'bg-surface/80 text-muted',
                      )}
                    >
                      {cnt}
                    </span>
                  </button>
                );
              })}
            </div>
          </LayoutGroup>

          <p className="hidden text-xs text-muted xl:block">
            {isHrOrAdmin
              ? '自适应生成差异化试卷草稿，经 HITL 确认下发，交卷自动接力产出调级与培训建议'
              : '未交卷期间隐藏标准答案并启用服务器锁时与本地存稿，交卷秒出六维雷达研判'}
          </p>
        </div>

        {isHrOrAdmin && (
          <Button variant="primary" onClick={() => setGenOpen(true)}>
            <FilePlus2 className="h-4 w-4" />
            AI 按岗自适应组卷
          </Button>
        )}
      </div>

      {/* 组卷成功提示条 */}
      <AnimatePresence>
        {genNotice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-success-bg px-4 py-3 text-xs text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{genNotice}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/approvals')}
            >
              前往审批中心确认下发
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 3. 测评试卷清单 */}
      {loading ? (
        <div className="space-y-3">
          <SkeletonBlock className="h-28 w-full rounded-xl" />
          <SkeletonBlock className="h-28 w-full rounded-xl" />
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadData()} />
      ) : visibleAssessments.length === 0 ? (
        <div className="rounded-xl border border-border bg-surface p-10 shadow-island">
          <EmptyState
            title="当前筛选条件下暂无能力测评任务"
            description={
              isHrOrAdmin
                ? '点击右上角「AI 按岗自适应组卷」，按目标岗位标准生成千人千卷草稿。'
                : '当前暂无已派发的在线测评任务，HR 下发新测评后将通过顶栏小铃铛实时通知您。'
            }
            icon={<ClipboardCheck className="h-5 w-5" />}
          />
        </div>
      ) : (
        <div className="space-y-3">
          {visibleAssessments.map((paper, idx) => {
            const meta = STATUS_META[paper.status] ?? {
              label: paper.status,
              tone: 'neutral' as const,
            };
            const examinee = resolveExaminee(paper);
            return (
              <motion.div
                key={paper.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{
                  duration: 0.24,
                  delay: Math.min(idx * 0.04, 0.24),
                  ease: [0.22, 1, 0.36, 1],
                }}
                className="rounded-xl border border-border bg-surface p-5 shadow-island transition-all duration-150 hover:border-border-accent"
              >
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {paper.suggested_level && (
                        <span className="rounded-md bg-inverse px-2 py-0.5 font-mono text-[11px] font-bold text-on-inverse">
                          建议 {paper.suggested_level}
                        </span>
                      )}
                      <h2 className="text-[15.5px] font-semibold text-primary">
                        {paper.paper_title}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-secondary tabular-nums">
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-border bg-elevated px-2.5 py-0.5 font-medium text-primary">
                        <PersonaAvatar
                          name={examinee.name}
                          jobName={examinee.jobName}
                          size="xs"
                          showPip={false}
                        />
                        <span>被测人：{examinee.name}</span>
                        {examinee.meta && (
                          <span className="text-[11px] font-normal text-muted">
                            （{examinee.meta}）
                          </span>
                        )}
                      </span>
                      <span className="rounded-md bg-elevated px-2 py-0.5">
                        题量：{paper.questions_snapshot.length} 题
                      </span>
                      <span className="rounded-md bg-elevated px-2 py-0.5">
                        限时：{paper.time_limit_minutes} 分钟
                      </span>
                      {paper.tab_switch_count > 0 && (
                        <Badge tone="warning" className="text-[11px]">
                          切屏记录 {paper.tab_switch_count} 次
                        </Badge>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-4">
                    {paper.status === 'completed' &&
                      paper.total_score !== null && (
                        <ScoreRing
                          score={paper.total_score}
                          size={60}
                          strokeWidth={5}
                          label="测评总分"
                        />
                      )}

                    {paper.status === 'assigned' &&
                      (isEmployee ? (
                        <Button
                          variant="primary"
                          onClick={() => void handleStartExam(paper.id)}
                        >
                          <Clock className="h-4 w-4" />
                          进入限时作答
                        </Button>
                      ) : (
                        <Badge tone="neutral">待员工本人限时作答</Badge>
                      ))}

                    {paper.status === 'completed' && (
                      <Button
                        variant="secondary"
                        onClick={() => setReportPaper(paper)}
                      >
                        <Eye className="h-4 w-4 text-accent" />
                        查看雷达研判报告
                      </Button>
                    )}

                    {paper.status === 'draft' && isHrOrAdmin && (
                      <Button
                        variant="secondary"
                        onClick={() => navigate('/approvals')}
                      >
                        去审批派发
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {paper.status === 'completed' && paper.ai_evaluation_report && (
                  <div className="mt-3.5 flex items-start gap-2.5 rounded-lg border border-border bg-elevated px-3.5 py-2.5 text-xs leading-relaxed text-secondary">
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
                    <p className="line-clamp-2">{paper.ai_evaluation_report}</p>
                  </div>
                )}
              </motion.div>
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
            ? (() => {
                const ex = resolveExaminee(reportPaper);
                return `被测人：${ex.name}${ex.meta ? `（${ex.meta}）` : ''} · 建议职级 ${reportPaper.suggested_level ?? '维持现级'}`;
              })()
            : undefined
        }
        widthClass="max-w-2xl"
        footer={
          reportPaper ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setReportPaper(null);
                  navigate('/training');
                }}
              >
                <GraduationCap className="h-3.5 w-3.5 text-accent" />
                查看培训成长台账
              </Button>
              <Button variant="primary" size="sm" onClick={() => setReportPaper(null)}>
                关闭报告
              </Button>
            </div>
          ) : undefined
        }
      >
        {reportPaper && (
          <div className="space-y-4">
            {/* 深曜石成绩总览英雄卡 */}
            <div className="sidebar-obsidian flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5">
              <div className="flex items-center gap-4">
                <div className="rounded-xl bg-surface p-2 shadow-island">
                  <ScoreRing
                    score={reportPaper.total_score ?? 0}
                    size={72}
                    strokeWidth={6}
                    label="实测总分"
                  />
                </div>
                <div>
                  <div className="text-xs text-on-inverse/70">
                    AI 综合定级与考纪遥测
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-2xl font-bold text-on-inverse">
                      {reportPaper.suggested_level ?? '维持现级'}
                    </span>
                    <Badge
                      tone={reportPaper.tab_switch_count > 0 ? 'warning' : 'success'}
                    >
                      切屏 {reportPaper.tab_switch_count} 次
                    </Badge>
                  </div>
                  <div className="mt-1 text-[11.5px] text-on-inverse/70">
                    题量 {reportPaper.questions_snapshot.length} 题 · 限时{' '}
                    {reportPaper.time_limit_minutes} 分钟
                  </div>
                </div>
              </div>

              <div className="sidebar-user-card rounded-xl p-1.5">
                <LumiMascot state="celebrate" size={44} />
              </div>
            </div>

            {reportPaper.dimension_scores && (
              <div className="rounded-xl border border-border bg-surface p-4">
                <div className="mb-2 text-xs font-semibold text-primary">
                  六维能力实测雷达图
                </div>
                <EChartBox
                  key={`report-radar-${reportPaper.id}`}
                  height={264}
                  option={buildCapabilityRadarOption(
                    reportPaper.dimension_scores,
                    null,
                    '本次测评维度分',
                  )}
                />
              </div>
            )}

            <div className="rounded-xl border border-border bg-elevated p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Sparkles className="h-4 w-4 text-accent" />
                AI 深度短板剖析与测训接力说明
              </div>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-secondary">
                {reportPaper.ai_evaluation_report}
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-border-accent bg-accent-subtle p-3.5 text-xs text-accent">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                人机协同红线：动态调级与个性化短板培训计划已自动生成草稿并推送至 HR 审批中心，经人工核准后方可正式生效。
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
