import type { EChartsOption } from 'echarts';
import {
  ArrowRight,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  ExternalLink,
  GraduationCap,
  Loader2,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  UserPlus,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import {
  AnimatedTabs,
  Badge,
  Button,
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
import {
  authOrgApi,
  skillsHitlAdminApi,
  talentApi,
  trainingApi,
} from '@/services/api';
import {
  classifyTrainingError,
  createTrainingIdempotencyKey,
  trainingM7Api,
  type SuccessionDraftOut,
} from '@/services/training';
import { useAuthStore } from '@/stores/authStore';
import type {
  CapabilityDiagnosisData,
  GrowthTimelineData,
  TalentLevel,
  TalentListItemOut,
  TrainingCourseOut,
  TrainingPlanOut,
} from '@/types';
import {
  canPerformLearningAction,
  isTrainingResponseValid,
  parseSuccessionBridgeParams,
  resolveEffectiveTalentId,
} from './m7Logic';
import { TrainingEffectsSection } from './TrainingEffectsSection';
import { TrainingStepsSection } from './TrainingStepsSection';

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

function getMilestoneVisual(title: string): {
  tag: string;
  tone: 'accent' | 'success' | 'warning' | 'neutral';
  icon: typeof Award;
} {
  if (title.includes('测评') || title.includes('考核')) {
    return { tag: '能力测评', tone: 'accent', icon: ClipboardCheck };
  }
  if (title.includes('培训') || title.includes('结业') || title.includes('课程')) {
    return { tag: '培训赋能', tone: 'success', icon: GraduationCap };
  }
  if (title.includes('晋升') || title.includes('等级') || title.includes('职级')) {
    return { tag: '职级跃迁', tone: 'warning', icon: Award };
  }
  return { tag: '档案建模', tone: 'neutral', icon: UserPlus };
}

function isVersionedTrainingPlan(plan: TrainingPlanOut): boolean {
  return !plan.legacy_unfrozen;
}

function extractGrowthEventScore(
  snapshot: Record<string, unknown> | null | undefined,
): number | null {
  if (!snapshot) return null;
  for (const key of ['total_score', 'score', 'quiz_score', 'avg_score']) {
    const val = snapshot[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Number(val.toFixed(1));
    }
  }
  const radar = snapshot.radar_scores as Record<string, unknown> | undefined;
  if (radar && typeof radar === 'object') {
    const nums = Object.values(radar).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v),
    );
    if (nums.length > 0) {
      return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(1));
    }
  }
  return null;
}

export function TrainingPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuthStore((s) => s.user);
  const token = useAuthStore((s) => s.token);
  const caps = useAuthStore((s) => s.capabilities);
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);
  const setUnreadCount = useAuthStore((s) => s.setUnreadCount);
  const isHrOrAdmin = user?.role_code === 'hr' || user?.role_code === 'admin';
  const isEmployee = user?.role_code === 'employee';
  const canReadTimeline =
    !caps?.features.includes('access:v1') ||
    caps.features.includes('nav:talents') ||
    isEmployee;
  const currentUserId = user?.id ?? null;

  const bridgeParams = useMemo(
    () => parseSuccessionBridgeParams(location.search),
    [location.search],
  );

  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [activeTab, setActiveTab] = useState<'plans' | 'timeline'>('plans');
  const [selectedTalentId, setSelectedTalentId] = useState<number | null>(() => {
    if (user?.role_code === 'employee') {
      return resolveEffectiveTalentId('employee', user.bound_talent_id, null, 1);
    }
    return bridgeParams.talentId ?? null;
  });

  const [diagnosis, setDiagnosis] = useState<CapabilityDiagnosisData | null>(null);
  const [plans, setPlans] = useState<TrainingPlanOut[]>([]);
  const [timeline, setTimeline] = useState<GrowthTimelineData | null>(null);
  const [courses, setCourses] = useState<TrainingCourseOut[]>([]);

  // Succession bridge verified draft state (HR/Admin only)
  const [successionDraft, setSuccessionDraft] = useState<SuccessionDraftOut | null>(null);
  const [bridgeLoading, setBridgeLoading] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);
  const [baselineAssessmentIdInput, setBaselineAssessmentIdInput] = useState('');
  const [effectsRefreshSignal, setEffectsRefreshSignal] = useState(0);

  // Auth/identity/revocation epoch guards
  const [authEpoch, setAuthEpoch] = useState(1);
  const authEpochRef = useRef(1);
  const activeUserIdRef = useRef<number | null>(currentUserId);
  const activeTalentIdRef = useRef<number | null>(selectedTalentId);
  const loadSeqRef = useRef(0);
  const dataAbortRef = useRef<AbortController | null>(null);
  const bridgeSeqRef = useRef(0);
  const revokedRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [genModalOpen, setGenModalOpen] = useState(false);
  const [genResult, setGenResult] = useState<{
    approvalId: number;
    talentName: string;
  } | null>(null);
  const [genModalError, setGenModalError] = useState<string | null>(null);
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimerRef = useRef<number | null>(null);

  // Course Check-in & Quiz Modal
  const [checkingKey, setCheckingKey] = useState<string | null>(null);
  const [generatingQuizPlanId, setGeneratingQuizPlanId] = useState<number | null>(null);
  const [quizPlan, setQuizPlan] = useState<TrainingPlanOut | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<number, string>>({});
  const [quizSubmitting, setQuizSubmitting] = useState(false);

  // Course Library Drawer (HR/Admin)
  const [courseDrawerOpen, setCourseDrawerOpen] = useState(false);
  const [newCourseTitle, setNewCourseTitle] = useState('');
  const [newCourseDim, setNewCourseDim] = useState('项目协同');
  const [newCourseLevel, setNewCourseLevel] = useState<TalentLevel>('L3');
  const [newCourseHours, setNewCourseHours] = useState('2.5');
  const [newCourseSummary, setNewCourseSummary] = useState('');
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [courseError, setCourseError] = useState<string | null>(null);
  const [courseNotice, setCourseNotice] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDeleteCourseId, setConfirmDeleteCourseId] = useState<number | null>(null);
  const [deletingCourseId, setDeletingCourseId] = useState<number | null>(null);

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

  const clearSensitiveState = useCallback((message?: string) => {
    revokedRef.current = true;
    setDiagnosis(null);
    setPlans([]);
    setTimeline(null);
    setCourses([]);
    setSuccessionDraft(null);
    setQuizPlan(null);
    if (message) {
      setErrorMsg(message);
    }
  }, []);

  // Reset sensitive data and bump auth epoch on account/token switch
  useEffect(() => {
    authEpochRef.current += 1;
    setAuthEpoch(authEpochRef.current);
    activeUserIdRef.current = currentUserId;
    revokedRef.current = false;
    setDiagnosis(null);
    setPlans([]);
    setTimeline(null);
    setSuccessionDraft(null);
    setQuizPlan(null);
    hasLoadedRef.current = false;
  }, [currentUserId, token]);

  useEffect(() => {
    activeTalentIdRef.current = selectedTalentId;
  }, [selectedTalentId]);

  useEffect(() => {
    if (!isHrOrAdmin) {
      const selfId = resolveEffectiveTalentId(
        user?.role_code,
        user?.bound_talent_id,
        null,
        1,
      );
      setSelectedTalentId(selfId);
      setSuccessionDraft(null);
      setBridgeError(null);
      return;
    }
    if (bridgeParams.talentId) {
      setSelectedTalentId(bridgeParams.talentId);
    }
    talentApi
      .list({ page: 1, page_size: 50, person_status: 'in_service' })
      .then((res) => {
        setTalents(res.items);
        if (
          res.items.length > 0 &&
          !bridgeParams.talentId &&
          (activeTalentIdRef.current === null ||
            !res.items.some((t) => t.id === activeTalentIdRef.current))
        ) {
          setSelectedTalentId(res.items[0].id);
        } else if (res.items.length === 0 && activeTalentIdRef.current === null) {
          setLoading(false);
        }
      })
      .catch(() => {
        setLoading(false);
      });
  }, [bridgeParams.talentId, isHrOrAdmin, user?.bound_talent_id, user?.role_code]);

  // Re-validate succession draft from server when HR enters via /training?succession_candidate_id=...&job_id=...
  useEffect(() => {
    if (!isHrOrAdmin || !bridgeParams.successionCandidateId || !bridgeParams.jobId) {
      setSuccessionDraft(null);
      setBridgeError(null);
      setBridgeLoading(false);
      return;
    }
    const seq = ++bridgeSeqRef.current;
    const issuedEpoch = authEpochRef.current;
    const issuedUserId = currentUserId;
    const targetDraftId = bridgeParams.successionCandidateId;
    const targetJobId = bridgeParams.jobId;
    setBridgeLoading(true);
    setBridgeError(null);

    void trainingM7Api
      .getSuccessionDraft(targetJobId, targetDraftId)
      .then((draft) => {
        if (
          !isTrainingResponseValid({
            issuedSeq: seq,
            currentSeq: bridgeSeqRef.current,
            issuedUserId,
            currentUserId: activeUserIdRef.current,
            issuedTargetId: targetDraftId,
            currentTargetId: targetDraftId,
            issuedAuthEpoch: issuedEpoch,
            currentAuthEpoch: authEpochRef.current,
            revoked: revokedRef.current,
          })
        ) {
          return;
        }
        setSuccessionDraft(draft);
        setSelectedTalentId(draft.talent_id);
      })
      .catch((err) => {
        if (seq !== bridgeSeqRef.current) return;
        const classified = classifyTrainingError(err);
        setSuccessionDraft(null);
        setBridgeError(classified.message);
        if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
          clearSensitiveState(classified.message);
        }
      })
      .finally(() => {
        if (seq === bridgeSeqRef.current) {
          setBridgeLoading(false);
        }
      });
  }, [
    bridgeParams.jobId,
    bridgeParams.successionCandidateId,
    clearSensitiveState,
    canReadTimeline,
    currentUserId,
    isHrOrAdmin,
  ]);

  const loadTrainingData = useCallback(async () => {
    if (selectedTalentId === null) {
      return;
    }
    const seq = ++loadSeqRef.current;
    dataAbortRef.current?.abort();
    const ac = new AbortController();
    dataAbortRef.current = ac;

    const targetTalentId = resolveEffectiveTalentId(
      user?.role_code,
      user?.bound_talent_id,
      selectedTalentId,
      1,
    );
    const issuedUserId = currentUserId;
    const issuedEpoch = authEpochRef.current;

    if (!hasLoadedRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setErrorMsg(null);
    try {
      const [diagRes, plansRes, timelineRes, coursesRes] = await Promise.all([
        trainingApi.getDiagnosis(targetTalentId, ac.signal),
        trainingApi.listPlans(isHrOrAdmin ? targetTalentId : undefined, ac.signal),
        canReadTimeline
          ? talentApi.getGrowthTimeline(targetTalentId, ac.signal).catch(() => null)
          : Promise.resolve(null),
        trainingApi.listCourses(),
      ]);
      if (
        ac.signal.aborted ||
        !isTrainingResponseValid({
          issuedSeq: seq,
          currentSeq: loadSeqRef.current,
          issuedUserId,
          currentUserId: activeUserIdRef.current,
          issuedTargetId: targetTalentId,
          currentTargetId: activeTalentIdRef.current ?? -1,
          issuedAuthEpoch: issuedEpoch,
          currentAuthEpoch: authEpochRef.current,
          revoked: revokedRef.current,
        })
      ) {
        return;
      }
      setDiagnosis(diagRes);
      setPlans(plansRes);
      setTimeline(timelineRes);
      setCourses(coursesRes);
      hasLoadedRef.current = true;
    } catch (err) {
      if (ac.signal.aborted || seq !== loadSeqRef.current) return;
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        clearSensitiveState(classified.message);
        return;
      }
      setErrorMsg(classified.message);
    } finally {
      if (seq === loadSeqRef.current && !ac.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [
    clearSensitiveState,
    canReadTimeline,
    currentUserId,
    isHrOrAdmin,
    selectedTalentId,
    user?.bound_talent_id,
    user?.role_code,
  ]);

  useEffect(() => {
    void loadTrainingData();
    return () => {
      dataAbortRef.current?.abort();
    };
  }, [loadTrainingData]);

  const handleStepsChanged = useCallback(() => {
    setEffectsRefreshSignal((n) => n + 1);
    void loadTrainingData();
  }, [loadTrainingData]);

  const handleNavigateApprovals = useCallback(() => {
    navigate('/approvals');
  }, [navigate]);

  const currentTalentLevel: TalentLevel | undefined = useMemo(() => {
    return (
      timeline?.current_level ??
      talents.find((t) => t.id === selectedTalentId)?.talent_level
    );
  }, [selectedTalentId, talents, timeline?.current_level]);

  const visiblePlans = useMemo(() => {
    return plans.filter((p) => {
      if (isEmployee) {
        return p.status !== 'draft' && p.talent_id === selectedTalentId;
      }
      return p.status !== 'draft' && p.talent_id === selectedTalentId;
    });
  }, [isEmployee, plans, selectedTalentId]);

  const draftPlans = useMemo(() => {
    if (!isHrOrAdmin) return [];
    return plans.filter(
      (p) => p.status === 'draft' && p.talent_id === selectedTalentId,
    );
  }, [isHrOrAdmin, plans, selectedTalentId]);

  const handleOpenGenerateModal = () => {
    setGenResult(null);
    setGenModalError(null);
    setGenModalOpen(true);
  };

  const handleConfirmGeneratePlan = async () => {
    if (selectedTalentId === null) return;
    setGeneratingPlan(true);
    setGenModalError(null);
    setNoticeMsg(null);
    const trimmedBaseline = baselineAssessmentIdInput.trim();
    const baselineId = trimmedBaseline ? Number(trimmedBaseline) : null;
    if (
      trimmedBaseline &&
      (!Number.isInteger(baselineId) || (baselineId ?? 0) < 1)
    ) {
      setGenModalError('基线测评编号须为正整数，留空则由服务端自动匹配最新有效报告。');
      setGeneratingPlan(false);
      return;
    }

    const linkedSuccessionId =
      successionDraft && successionDraft.talent_id === selectedTalentId
        ? successionDraft.id
        : null;

    try {
      const res = await trainingM7Api.generatePlan(
        {
          talent_id: selectedTalentId,
          succession_candidate_id: linkedSuccessionId,
          baseline_assessment_id: baselineId,
        },
        createTrainingIdempotencyKey(`plan-gen-${selectedTalentId}`),
      );
      const tName =
        diagnosis?.full_name ??
        talents.find((t) => t.id === selectedTalentId)?.full_name ??
        '当前员工';
      setGenResult({
        approvalId: res.approval_id,
        talentName: tName,
      });
      setNoticeMsg(
        `已为「${tName}」生成培养草稿（审批单 ${res.approval_id}），当前为草稿态，须经独立审批核准后方可学习与派发。`,
      );
      triggerCelebrate();
      void loadTrainingData();
      try {
        const [pendingRes, notifRes] = await Promise.all([
          skillsHitlAdminApi.listApprovals({ status: 'pending' }),
          authOrgApi.listNotifications(true),
        ]);
        setPendingApprovalCount(pendingRes.total);
        setUnreadCount(notifRes.unread_count);
      } catch {
        // ignore badge sync error
      }
    } catch (err) {
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        setGenModalOpen(false);
        clearSensitiveState(classified.message);
        return;
      }
      setGenModalError(classified.message);
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleCheckin = async (plan: TrainingPlanOut, courseId: number) => {
    if (!canPerformLearningAction(plan.status, user?.role_code)) return;
    const key = `${plan.id}-${courseId}`;
    setCheckingKey(key);
    try {
      const updated = await trainingApi.checkinCourse(plan.id, {
        course_id: courseId,
      });
      setPlans((prev) => prev.map((p) => (p.id === plan.id ? updated : p)));
      setEffectsRefreshSignal((n) => n + 1);
      triggerCelebrate();
    } catch (err) {
      const classified = classifyTrainingError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        clearSensitiveState(classified.message);
        return;
      }
      setErrorMsg(classified.message);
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
          (
            res as unknown as {
              questions?: TrainingPlanOut['quiz_questions_json'];
            }
          ).questions ??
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
      if (updated.quiz_passed) {
        triggerCelebrate();
      }
      void loadTrainingData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '提交随堂测验失败');
    } finally {
      setQuizSubmitting(false);
    }
  };

  const handleCreateCourse = async () => {
    setCourseNotice(null);
    const hours = Number(newCourseHours);
    if (newCourseTitle.trim().length < 2 || !newCourseSummary.trim()) {
      setCourseError('请填写至少两个字的课程名称和课程摘要。');
      return;
    }
    if (!(hours >= 0.5 && hours <= 999.5 && Number.isInteger(hours * 2))) {
      setCourseError('请填写 0.5 至 999.5 之间的学时，每次增加 0.5 学时。');
      return;
    }
    setCourseError(null);
    setCreatingCourse(true);
    try {
      const created = await trainingApi.createCourse({
        course_title: newCourseTitle.trim(),
        target_dimension: newCourseDim,
        target_level: newCourseLevel,
        content_type: 'doc',
        resource_url: '',
        duration_hours: hours,
        course_summary: newCourseSummary.trim(),
      });
      setNewCourseTitle('');
      setNewCourseSummary('');
      setCourses((prev) => [created, ...prev]);
      setCourseNotice('课程已添加到资源库。');
    } catch (err) {
      setCourseError(err instanceof Error ? err.message : '添加课程失败，请稍后重试');
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleDeleteCourse = async (courseId: number) => {
    setDeletingCourseId(courseId);
    setDeleteError(null);
    setCourseNotice(null);
    try {
      await trainingApi.deleteCourse(courseId);
      setCourses((prev) => prev.filter((c) => c.id !== courseId));
      setConfirmDeleteCourseId(null);
      setCourseNotice('已从培训课程资源库移除该课程。');
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : '删除课程失败，请稍后重试');
    } finally {
      setDeletingCourseId(null);
    }
  };

  const lumiState: LumiState = useMemo(() => {
    if (generatingPlan || generatingQuizPlanId !== null) return 'thinking';
    if (celebrating) return 'celebrate';
    if (diagnosis && diagnosis.weaknesses.length === 0) return 'celebrate';
    return 'idle';
  }, [celebrating, diagnosis, generatingPlan, generatingQuizPlanId]);

  // Growth score trend chart option (real milestone scores + dynamic axis scale, never hardcoded 80)
  const trendChartOption = useMemo<EChartsOption>(() => {
    const rawEvents = timeline?.events ?? [];
    const scoredEvents = rawEvents
      .map((e) => ({
        date: e.occurred_at.slice(0, 10),
        title: e.event_title,
        score: extractGrowthEventScore(e.snapshot_json as Record<string, unknown> | null),
      }))
      .filter((e): e is { date: string; title: string; score: number } => e.score !== null);

    const palette = getChartColorPalette();
    const borderColor = readCssToken('--border-default');
    const textSecondary = readCssToken('--text-secondary');
    const tooltipBg = readCssToken('--chart-tooltip-bg');
    const tooltipBorder = readCssToken('--chart-tooltip-border');
    const tooltipText = readCssToken('--chart-tooltip-text');
    const barTop = readCssToken('--chart-bar-top');
    const barBottom = readCssToken('--chart-bar-bottom');

    const minScore = scoredEvents.length
      ? Math.max(0, Math.floor((Math.min(...scoredEvents.map((e) => e.score)) - 10) / 10) * 10)
      : 0;

    return {
      animation: true,
      animationDuration: 360,
      animationEasing: 'cubicOut',
      tooltip: {
        trigger: 'axis',
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: { color: tooltipText, fontSize: 12 },
      },
      grid: { top: 26, left: 12, right: 18, bottom: 16, containLabel: true },
      xAxis: {
        type: 'category',
        data: scoredEvents.map((e) => e.date),
        axisLine: { lineStyle: { color: borderColor } },
        axisTick: { show: false },
        axisLabel: { color: textSecondary, fontSize: 11 },
      },
      yAxis: {
        type: 'value',
        min: minScore,
        max: 100,
        splitLine: { lineStyle: { color: borderColor, type: 'dashed' } },
        axisLabel: { color: textSecondary, fontSize: 11 },
      },
      series: [
        {
          name: '能力综合分',
          type: 'line',
          smooth: true,
          symbol: 'circle',
          symbolSize: 8,
          label: {
            show: true,
            position: 'top',
            fontSize: 11,
            fontWeight: 600,
            color: barTop,
          },
          itemStyle: { color: palette[0] },
          lineStyle: { width: 2.5, color: palette[0] },
          areaStyle: {
            opacity: 0.16,
            color: barBottom,
          },
          data: scoredEvents.map((e) => e.score),
        },
      ],
    };
  }, [timeline]);

  const diagnosisRadarOption = useMemo(() => {
    if (!diagnosis || !diagnosis.weaknesses.length) return null;
    const actual: Record<string, number> = {};
    const standard: Record<string, number> = {};
    for (const w of diagnosis.weaknesses) {
      actual[w.dimension] = w.actual_score;
      standard[w.dimension] = w.standard_score;
    }
    if (Object.keys(actual).length < 3) return null;
    return buildCapabilityRadarOption(actual, standard, '当前实测', '岗位达标线');
  }, [diagnosis]);

  // First vs Latest radar comparison for Growth Ledger
  const growthRadarComparison = useMemo(() => {
    const events = timeline?.events ?? [];
    const firstSnap = (
      events[0]?.snapshot_json as {
        radar_scores?: Record<string, number>;
      } | null
    )?.radar_scores;
    const latestSnap = (
      events[events.length - 1]?.snapshot_json as {
        radar_scores?: Record<string, number>;
      } | null
    )?.radar_scores;
    if (!latestSnap) return null;
    return buildCapabilityRadarOption(
      latestSnap,
      firstSnap && events.length > 1 ? firstSnap : null,
      '当前最新能力雷达',
      '入库初始能力基线',
    );
  }, [timeline]);

  return (
    <div className="min-w-0 space-y-4">
      {/* 1. 顶部培养工作台指挥条 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-[18px] font-semibold tracking-tight text-primary">
              {isHrOrAdmin
                ? '短板诊断、千人千面培训与成长台账'
                : '我的能力短板赋能与成长轨迹'}
            </h1>
            {refreshing && (
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-accent"
                aria-label="切换员工成长数据"
              />
            )}
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            对比岗位达标雷达自动定位薄弱项，通过课件阅读打卡、课后 AI 随堂测验与全周期时间轴实现“测-诊-训-考”闭环。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isHrOrAdmin && talents.length > 0 && selectedTalentId !== null && (
            <Select
              aria-label="切换查看员工成长档案"
              value={selectedTalentId}
              onChange={(e) => setSelectedTalentId(Number(e.target.value))}
              className="h-9 text-xs font-medium"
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
                <BookOpen className="h-3.5 w-3.5 text-accent" />
                课程资源库（
                <span className="font-mono tabular-nums">{courses.length}</span>）
              </Button>
              <Button
                variant="primary"
                onClick={handleOpenGenerateModal}
              >
                <Sparkles className="h-3.5 w-3.5" />
                AI 定制培训草稿
              </Button>
            </>
          )}
        </div>
      </div>

      {/* 继任建议来源桥接条（服务端重验，URL 参数不代表授权或生效） */}
      {isHrOrAdmin && (bridgeLoading || bridgeError || successionDraft) && (
        <div className="rounded-xl border border-border-accent bg-surface px-5 py-3.5 shadow-island">
          {bridgeLoading ? (
            <SkeletonBlock className="h-12 w-full rounded-lg" />
          ) : bridgeError ? (
            <ErrorState message={`继任来源草稿校验失败：${bridgeError}`} />
          ) : successionDraft ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="accent">继任建议来源已核验</Badge>
                  <span className="text-sm font-semibold text-primary">
                    候选人：{successionDraft.candidate.candidate.talent_name}（草稿单{' '}
                    {successionDraft.id}）
                  </span>
                  <Badge tone="warning">仅草稿，须独立审批</Badge>
                </div>
                <p className="text-xs text-secondary">
                  继任理由：{successionDraft.reason}
                </p>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={handleOpenGenerateModal}
              >
                <Sparkles className="h-3.5 w-3.5" />
                基于继任草稿生成培养方案
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {/* 生成草稿提示条 */}
      <AnimatePresence>
        {noticeMsg && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-success-bg px-4 py-3 text-xs text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{noticeMsg}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/approvals')}
            >
              前往审批中心确认派发
            </Button>
          </motion.div>
        )}
      </AnimatePresence>

      {loading ? (
        <div className="grid grid-cols-12 gap-4">
          <SkeletonBlock className="col-span-12 h-72 rounded-xl lg:col-span-4" />
          <SkeletonBlock className="col-span-12 h-72 rounded-xl lg:col-span-8" />
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadTrainingData()} />
      ) : (
        <div
          className={cn(
            'space-y-4 transition-opacity duration-200',
            refreshing && 'opacity-65',
          )}
        >
          {/* 2. 4:8 空间工作台：左瓷白精密短板诊断卡（消除双深蓝夹击） + 右 B3 分页签计划/成长台账 */}
          <div className="grid grid-cols-12 items-start gap-4">
            {/* 左 4 列：瓷白光学对标诊断浮岛 */}
            <aside className="col-span-12 min-w-0 rounded-xl border border-border border-t-2 border-t-accent bg-surface p-5 shadow-island lg:sticky lg:top-0 lg:col-span-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Badge tone="accent">岗位对标诊断</Badge>
                    {currentTalentLevel && (
                      <Badge tone="neutral" className="font-mono tabular-nums">
                        {currentTalentLevel}
                      </Badge>
                    )}
                  </div>
                  <h2 className="mt-2.5 text-lg font-semibold tracking-tight text-primary">
                    {diagnosis?.full_name ?? '-'}
                  </h2>
                  <p className="mt-0.5 text-xs text-secondary">
                    对标岗位《{diagnosis?.job_name ?? '-'}》
                  </p>
                </div>
                <div className="lumi-stage shrink-0 rounded-xl border border-border p-1.5">
                  <LumiMascot state={lumiState} size={40} />
                </div>
              </div>

              {diagnosisRadarOption && (
                <div className="mt-3 rounded-xl border border-border bg-elevated/60 p-2">
                  <EChartBox height={190} option={diagnosisRadarOption} />
                </div>
              )}

              <div className="mt-4 space-y-2.5">
                {!diagnosis || diagnosis.weaknesses.length === 0 ? (
                  <div className="rounded-xl border border-border bg-elevated p-4 text-center">
                    <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-status-success-bg text-status-success">
                      <Award className="h-5 w-5" />
                    </div>
                    <div className="mt-2.5 text-sm font-semibold text-primary">
                      六维能力已全部达到岗位标准
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-secondary">
                      各项实测分均高于或等于当前岗位达标线，可纳入高阶梯队拔高培养。
                    </p>
                  </div>
                ) : (
                  diagnosis.weaknesses.map((w) => {
                    const untested = w.actual_score === 0;
                    return (
                      <div
                        key={w.dimension}
                        className="rounded-xl border border-border bg-elevated/80 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-primary">
                            {w.dimension}
                          </span>
                          <Badge
                            tone={untested ? 'neutral' : 'warning'}
                            className="font-mono tabular-nums"
                          >
                            {untested ? '待实测' : `缺口 -${w.gap} 分`}
                          </Badge>
                        </div>

                        <div className="mt-2 flex items-center justify-between font-mono text-[11px] text-secondary tabular-nums">
                          <span>{untested ? '尚无实测分' : `当前实测 ${w.actual_score}`}</span>
                          <span>达标线 {w.standard_score}</span>
                        </div>

                        <div className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-subtle">
                          <div
                            style={{ width: `${Math.min(100, w.actual_score)}%` }}
                            className={cn(
                              'h-full rounded-full transition-all duration-300',
                              untested ? 'bg-muted/40' : 'bg-status-warning',
                            )}
                          />
                          <span
                            aria-hidden="true"
                            title={`岗位达标线 ${w.standard_score}`}
                            style={{
                              left: `${Math.min(98, w.standard_score)}%`,
                            }}
                            className="absolute inset-y-0 w-0.5 bg-accent"
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </aside>

            {/* 右 8 列：B3 切签聚合培养计划与全周期成长台账 */}
            <section className="col-span-12 min-w-0 rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
                <AnimatedTabs
                  ariaLabel="培养工作台分区"
                  value={activeTab}
                  onChange={setActiveTab}
                  tabs={[
                    {
                      id: 'plans',
                      label: '培训计划与打卡',
                      icon: GraduationCap,
                      badge: visiblePlans.length + draftPlans.length,
                    },
                    {
                      id: 'timeline',
                      label: '全周期成长台账',
                      icon: TrendingUp,
                      badge: timeline?.events.length ?? 0,
                    },
                  ]}
                />
                {timeline && (
                  <Badge tone="accent" className="font-mono tabular-nums">
                    当前职级 {timeline.current_level}
                  </Badge>
                )}
              </div>

              {activeTab === 'plans' ? (
              <div className="mt-4 space-y-4">
                {isHrOrAdmin && draftPlans.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-border bg-status-warning-bg/40 p-3.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-status-warning">
                      <span>待独立审批的培养方案草稿（未核准不可学习打卡）</span>
                      <span className="font-mono tabular-nums">
                        {draftPlans.length} 份草稿
                      </span>
                    </div>
                    {draftPlans.map((draft) => (
                      <div
                        key={draft.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-semibold text-primary">
                            {draft.plan_title}
                          </span>
                          <span className="ml-2 text-muted">
                            {draft.course_items_json.length} 门课程 · 草稿待审批
                          </span>
                        </div>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => navigate('/approvals')}
                        >
                          前往审批中心
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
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
                    const doneCount = plan.course_items_json.filter(
                      (c) => c.checked_in,
                    ).length;

                    return (
                      <div
                        key={plan.id}
                        className="rounded-xl border border-border bg-elevated p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-[15px] font-semibold text-primary">
                                {plan.plan_title}
                              </h3>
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

                            <div className="mt-1 flex flex-wrap items-center gap-2.5 font-mono text-xs text-muted tabular-nums">
                              <span>
                                打卡进度 {doneCount}/{plan.course_items_json.length}（
                                {plan.progress_pct}%）
                              </span>
                              {plan.due_date && (
                                <span>· 截止 {plan.due_date.slice(0, 10)}</span>
                              )}
                              {plan.quiz_score !== null && (
                                <span className="font-semibold text-accent">
                                  · 随堂测验 {plan.quiz_score} 分
                                </span>
                              )}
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
                                {allChecked
                                  ? '待员工随堂测验'
                                  : '待员工完课后测验'}
                              </Badge>
                            ))}
                        </div>

                        {levelAlreadyReached &&
                          currentTalentLevel &&
                          planTargetLvl && (
                            <div className="mt-3 rounded-lg border border-border bg-status-success-bg px-3.5 py-2.5 text-xs leading-relaxed text-status-success">
                              职级联动提示：该计划为晋升 {planTargetLvl} 前派发的历史在途课程（保留已修{' '}
                              <span className="font-mono font-semibold tabular-nums">
                                {plan.progress_pct}%
                              </span>{' '}
                              学时记录）。该员工现已晋升至 {currentTalentLevel}，可继续修完剩余学时，或点击右上角「AI 定制培训草稿」按新职级生成高阶方案。
                            </div>
                          )}

                        {/* 平滑光学渐变进度条 */}
                        <div className="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-subtle">
                          <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${plan.progress_pct}%` }}
                            transition={{
                              duration: 0.7,
                              ease: [0.22, 1, 0.36, 1],
                            }}
                            className={cn(
                              'h-full rounded-full',
                              plan.progress_pct >= 100
                                ? 'table-bar-grad-hi'
                                : 'table-bar-grad',
                            )}
                          />
                        </div>

                        {/* Things 3 质感课件清单 */}
                        <div className="mt-3.5 space-y-2">
                          {plan.course_items_json.map((c) => {
                            const matchedCourse = courses.find(
                              (item) => item.id === c.course_id,
                            );
                            const isChecking =
                              checkingKey === `${plan.id}-${c.course_id}`;

                            return (
                              <div
                                key={c.course_id}
                                className={cn(
                                  'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-xs transition-all duration-150',
                                  c.checked_in
                                    ? 'border-border bg-surface/80'
                                    : 'border-border bg-surface hover:border-border-accent hover:shadow-xs',
                                )}
                              >
                                <div className="flex min-w-0 flex-1 items-start gap-3">
                                  <span
                                    className={cn(
                                      'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all duration-200',
                                      c.checked_in
                                        ? 'border-status-success bg-status-success text-on-accent'
                                        : 'border-border-strong bg-elevated',
                                    )}
                                  >
                                    {c.checked_in && (
                                      <Check
                                        className="h-3 w-3 stroke-[2.75]"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span
                                        className={cn(
                                          'font-semibold',
                                          c.checked_in
                                            ? 'text-secondary'
                                            : 'text-primary',
                                        )}
                                      >
                                        {c.course_title}
                                      </span>
                                      {matchedCourse && (
                                        <span className="rounded-md bg-elevated px-1.5 py-0.5 font-mono text-[10.5px] text-muted tabular-nums">
                                          {matchedCourse.target_dimension} ·{' '}
                                          {matchedCourse.duration_hours}h
                                        </span>
                                      )}
                                      {matchedCourse?.content_type === 'link' && (
                                        <a
                                          href={matchedCourse.resource_url}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-0.5 font-medium text-accent underline"
                                        >
                                          外部课件
                                          <ExternalLink className="h-3 w-3" />
                                        </a>
                                      )}
                                    </div>
                                    {matchedCourse && (
                                      <p className="mt-0.5 truncate text-[11.5px] text-muted">
                                        {matchedCourse.course_summary}
                                      </p>
                                    )}
                                  </div>
                                </div>

                                {c.checked_in ? (
                                  <Badge tone="success">
                                    <CheckCircle2 className="h-3 w-3" />
                                    已打卡
                                  </Badge>
                                ) : canPerformLearningAction(plan.status, user?.role_code) ? (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    loading={isChecking}
                                    onClick={() =>
                                      void handleCheckin(plan, c.course_id)
                                    }
                                  >
                                    完成阅读打卡
                                  </Button>
                                ) : (
                                  <Badge tone="neutral">
                                    {plan.status === 'completed'
                                      ? '计划已结业'
                                      : '待员工学习打卡'}
                                  </Badge>
                                )}
                              </div>
                            );
                          })}
                        </div>

                        {isVersionedTrainingPlan(plan) ? (
                          <>
                            <TrainingStepsSection
                              plan={plan}
                              roleCode={user?.role_code}
                              userId={currentUserId}
                              authEpoch={authEpoch}
                              onNavigateApprovals={handleNavigateApprovals}
                              onStepsChanged={handleStepsChanged}
                              onRevoked={clearSensitiveState}
                            />

                            <TrainingEffectsSection
                              planId={plan.id}
                              userId={currentUserId}
                              authEpoch={authEpoch}
                              refreshSignal={effectsRefreshSignal}
                              onRevoked={clearSensitiveState}
                            />
                          </>
                        ) : (
                          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-surface/80 px-3 py-2 text-[11.5px] text-secondary">
                            <span>历史标准课程计划 · 完成全部课件打卡后可参加随堂测验</span>
                            <Badge tone="neutral">经典打卡模式</Badge>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
              ) : (
              /* 3. 个人全周期成长轨迹可视化台账 (切换至独立页签，单屏紧凑呈现) */
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-12 items-start gap-5">
                  <div className="col-span-12 min-w-0 space-y-4 lg:col-span-5">
                    <div className="rounded-xl border border-border bg-elevated p-4">
                      <div className="mb-1.5 flex items-center justify-between text-xs">
                        <span className="font-semibold text-primary">
                          历次能力综合分成长曲线
                        </span>
                        <span className="font-mono text-[11px] text-muted tabular-nums">
                          {timeline?.events.length ?? 0} 个里程碑
                        </span>
                      </div>
                      <EChartBox
                        height={200}
                        option={trendChartOption}
                      />
                    </div>

                    {growthRadarComparison && (
                      <div className="rounded-xl border border-border bg-elevated p-4">
                        <div className="mb-1.5 text-xs font-semibold text-primary">
                          入库基线 vs 最新能力六维跃迁对比
                        </div>
                        <EChartBox
                          height={224}
                          option={growthRadarComparison}
                        />
                      </div>
                    )}
                  </div>

                  {/* 右 7 列：里程碑成长时间轴 */}
                  <div className="col-span-12 min-w-0 lg:col-span-7">
                {!timeline || timeline.events.length === 0 ? (
                  <EmptyState
                    title={canReadTimeline ? "暂无历史成长事件记录" : "当前账号无权查看档案成长时间轴"}
                    description={canReadTimeline ? "完成首次测评或培训打卡后将自动记录个人能力跃迁轨迹。" : "已授权的培养计划与学习步骤仍可使用。"}
                  />
                ) : (
                  <ol className="space-y-0">
                    {timeline.events.map((ev, idx) => {
                      const snapScore = extractGrowthEventScore(
                        ev.snapshot_json as Record<string, unknown> | null,
                      );
                      const isFirst = idx === 0;
                      const isLatest = idx === timeline.events.length - 1;
                      const visual = getMilestoneVisual(ev.event_title);
                      const MilestoneIcon = visual.icon;

                      return (
                        <motion.li
                          key={ev.id}
                          initial={{ opacity: 0, y: 8 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{
                            duration: 0.26,
                            delay: idx * 0.05,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="group grid grid-cols-[40px_1fr] gap-3"
                        >
                          {/* 左侧精确居中轨道与语义图标徽章 */}
                          <div className="flex flex-col items-center">
                            <div
                              className={cn(
                                'w-[2px] h-3.5',
                                isFirst ? 'bg-transparent' : 'bg-border-strong',
                              )}
                            />
                            <div
                              className={cn(
                                'relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border transition-transform duration-200 group-hover:scale-110',
                                isLatest
                                  ? 'btn-optical-primary border-transparent text-on-accent ring-4 ring-accent-subtle'
                                  : visual.tone === 'accent'
                                    ? 'border-border-accent bg-accent-subtle text-accent'
                                    : visual.tone === 'success'
                                      ? 'border-border bg-status-success-bg text-status-success'
                                      : visual.tone === 'warning'
                                        ? 'border-border bg-status-warning-bg text-status-warning'
                                        : 'border-border-strong bg-surface text-secondary',
                              )}
                            >
                              <MilestoneIcon
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                            </div>
                            <div
                              className={cn(
                                'w-[2px] flex-1 min-h-4',
                                isLatest ? 'bg-transparent' : 'bg-border-strong',
                              )}
                            />
                          </div>

                          {/* 右侧里程碑卡片 */}
                          <div className={cn('min-w-0', !isLatest && 'pb-3.5')}>
                            <div
                              className={cn(
                                'rounded-xl border px-4 py-3.5 transition-all duration-200 group-hover:-translate-y-0.5 group-hover:border-border-accent group-hover:bg-surface group-hover:shadow-xs',
                                isLatest
                                  ? 'border-border-accent bg-accent-subtle/40'
                                  : 'border-border bg-elevated/75',
                              )}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-mono text-[10.5px] font-bold text-muted tabular-nums">
                                    #{String(idx + 1).padStart(2, '0')}
                                  </span>
                                  <Badge
                                    tone={isLatest ? 'accent' : visual.tone}
                                    className="px-2 py-0 text-[10.5px]"
                                  >
                                    {isLatest ? '最新里程碑' : visual.tag}
                                  </Badge>
                                  {snapScore !== null && (
                                    <Badge
                                      tone="accent"
                                      className="font-mono text-[10.5px] tabular-nums"
                                    >
                                      {snapScore} 分
                                    </Badge>
                                  )}
                                </div>
                                <span className="rounded-md bg-surface/90 px-2 py-0.5 font-mono text-[11px] text-muted tabular-nums">
                                  {ev.occurred_at.slice(0, 10)}
                                </span>
                              </div>

                              <div className="mt-1.5 text-sm font-semibold text-primary">
                                {ev.event_title}
                              </div>

                              {ev.summary && (
                                <p className="mt-1 text-xs leading-relaxed text-secondary">
                                  {ev.summary}
                                </p>
                              )}
                            </div>
                          </div>
                        </motion.li>
                      );
                    })}
                  </ol>
                )}
              </div>
            </div>
          </div>
              )}
            </section>
          </div>
        </div>
      )}

      {/* AI 定制千人千面培训草稿确认与结果引导弹窗 */}
      <ModalDialog
        open={genModalOpen}
        onClose={() => setGenModalOpen(false)}
        title={
          genResult
            ? 'AI 定制培训草稿已生成并挂起审批'
            : '确认生成 AI 定制培训方案草稿'
        }
        subtitle={
          genResult
            ? `审批单号 #${genResult.approvalId} · 已同步推送至审批中心并点亮顶部待办提醒`
            : '由 AI 培训顾问依据当前员工岗位短板与课程库智能配课，经人工审批后正式下发'
        }
        footer={
          genResult ? (
            <>
              <Button variant="secondary" onClick={() => setGenModalOpen(false)}>
                留在成长台账
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  setGenModalOpen(false);
                  navigate('/approvals');
                }}
              >
                <span>立即前往审批中心核准</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setGenModalOpen(false)}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={generatingPlan}
                onClick={() => void handleConfirmGeneratePlan()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                确认生成并推送审批
              </Button>
            </>
          )
        }
      >
        {genResult ? (
          <div className="space-y-4">
            <div className="sidebar-obsidian flex items-center gap-4 rounded-xl border p-4">
              <div className="sidebar-user-card shrink-0 rounded-xl p-1.5">
                <LumiMascot state="celebrate" size={44} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone="success">
                    <CheckCircle2 className="h-3 w-3" />
                    草稿已入审批队列
                  </Badge>
                  <span className="font-mono text-xs text-on-inverse/75 tabular-nums">
                    审批单 #{genResult.approvalId}
                  </span>
                </div>
                <div className="mt-1.5 text-sm font-semibold text-on-inverse">
                  已为「{genResult.talentName}」定制专属赋能培训草稿
                </div>
                <p className="mt-1 text-xs leading-relaxed text-on-inverse/75">
                  按照人工把关规则，新方案暂未直接下发员工；请前往【AI 待办审批中心】核对配置课程（支持原位增删微调），批准后即刻激活学习计划。
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-border bg-elevated p-4">
              <div className="lumi-stage flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-border">
                <LumiMascot
                  state={generatingPlan ? 'thinking' : 'idle'}
                  size={40}
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-primary">
                    目标学员：{diagnosis?.full_name ?? '-'}
                  </span>
                  {currentTalentLevel && (
                    <span className="rounded-md bg-inverse px-2 py-0.5 font-mono text-[11px] font-bold text-on-inverse">
                      {currentTalentLevel}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-secondary">
                  对标岗位《{diagnosis?.job_name ?? '-'}》 · 课程库可用{' '}
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    {courses.length}
                  </span>{' '}
                  门内部课件
                </p>
              </div>
            </div>

            {diagnosis && diagnosis.weaknesses.length > 0 ? (
              <div className="rounded-xl border border-border bg-surface p-3.5">
                <div className="text-xs font-semibold text-primary">
                  本次 AI 将重点补齐以下短板维度：
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {diagnosis.weaknesses.map((w) => (
                    <Badge
                      key={w.dimension}
                      tone="warning"
                      className="font-mono tabular-nums"
                    >
                      {w.dimension}（缺口 -{w.gap} 分）
                    </Badge>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-status-success-bg px-3.5 py-3 text-xs leading-relaxed text-status-success">
                各项能力均已达标。系统将匹配本岗位更高职级的课程，未匹配到课程时不会生成草稿。
              </div>
            )}

            {successionDraft && successionDraft.talent_id === selectedTalentId && (
              <div className="rounded-xl border border-border-accent bg-accent-subtle px-3.5 py-2.5 text-xs text-accent">
                <div className="font-semibold">
                  已关联继任建议草稿（草稿单 {successionDraft.id}）
                </div>
                <p className="mt-0.5 text-secondary">
                  服务端将在生成时重新核验候选人、岗位与来源版本，仍须经独立审批生效。
                </p>
              </div>
            )}

            <label className="block text-xs font-medium text-secondary">
              关联基线测评编号（可选，留空由服务端匹配最新有效报告）
              <Input
                className="mt-1 tabular-nums"
                value={baselineAssessmentIdInput}
                onChange={(e) => setBaselineAssessmentIdInput(e.target.value)}
                placeholder="输入正整数基线测评编号"
              />
            </label>

            <div className="flex items-start gap-2 rounded-xl border border-border-accent bg-accent-subtle px-3.5 py-2.5 text-xs text-accent">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                人机协同护栏：草稿生成后不会直接覆盖现有在途课程或调整正式职级，需经【AI 待办审批中心】人工确认后方正式生效。
              </span>
            </div>

            {genModalError && <ErrorState message={genModalError} />}
          </div>
        )}
      </ModalDialog>

      {/* AI 课后随堂测验弹窗 */}
      <ModalDialog
        open={Boolean(quizPlan)}
        onClose={() => setQuizPlan(null)}
        title={`课后 AI 随堂测验 — ${quizPlan?.plan_title ?? ''}`}
        subtitle="及格线 60 分，随堂测验仅记录学习过程，不直接增加能力分；能力提升须经独立复测审批评定"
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
                  'flex items-center gap-4 rounded-xl border p-4',
                  quizPlan.quiz_passed
                    ? 'border-border bg-status-success-bg text-status-success'
                    : 'border-border bg-status-warning-bg text-status-warning',
                )}
              >
                <ScoreRing
                  score={quizPlan.quiz_score}
                  size={60}
                  strokeWidth={5}
                  label="测验分"
                />
                <div className="min-w-0 flex-1 text-sm">
                  <div className="font-semibold">
                    {quizPlan.quiz_passed
                      ? '考核通过，已记入个人成长台账'
                      : '未达 60 分及格线，可复习课件后重测'}
                  </div>
                  <div className="mt-0.5 text-xs opacity-85">
                    本次随堂测验结果已自动同步至全周期成长轨迹与培训计划状态。
                  </div>
                </div>
              </div>
            )}

            {(quizPlan.quiz_questions_json ?? []).map((q, idx) => {
              const picked = quizAnswers[q.question_idx] ?? '';
              return (
                <div
                  key={q.question_idx}
                  className="rounded-xl border border-border bg-elevated p-4"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-accent">
                      第 {idx + 1} 题 · {q.capability_dim}
                    </span>
                    <span className="font-mono text-muted tabular-nums">
                      {q.score_weight} 分
                    </span>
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
                            'flex w-full cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2.5 text-left text-xs transition-all duration-150',
                            active
                              ? 'border-accent bg-accent-subtle font-medium text-accent shadow-xs'
                              : 'border-border bg-surface text-secondary hover:border-border-strong hover:text-primary',
                          )}
                        >
                          <span
                            className={cn(
                              'flex h-5 w-5 shrink-0 items-center justify-center rounded-sm font-mono text-[11px] font-bold',
                              active
                                ? 'bg-accent text-on-accent'
                                : 'bg-elevated text-muted',
                            )}
                          >
                            {letter}
                          </span>
                          <span>{opt.replace(/^[A-Z]\.\s*/, '')}</span>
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
        onClose={() => {
          setCourseDrawerOpen(false);
          setCourseNotice(null);
          setConfirmDeleteCourseId(null);
          setCourseError(null);
          setDeleteError(null);
        }}
        title="培训课程资源库管理"
        subtitle="供 AI 培训顾问按短板能力维度自动配课及生成随堂测验"
        widthClass="max-w-xl"
      >
        <div className="space-y-5">
          <div className="space-y-3 rounded-xl border border-border bg-elevated p-4">
            <div className="text-xs font-semibold text-primary">
              新增内部课件资源
            </div>
            <Input
              value={newCourseTitle}
              maxLength={255}
              onChange={(e) => setNewCourseTitle(e.target.value)}
              placeholder="输入课程名称，如：政企大模型安全护栏工程实务"
            />
            <div className="grid grid-cols-3 gap-2.5">
              <Select
                aria-label="提升维度"
                value={newCourseDim}
                onChange={(e) => setNewCourseDim(e.target.value)}
              >
                {[
                  '专业技术',
                  '数智应用',
                  '业务理解',
                  '项目协同',
                  '管理潜质',
                  '创新突破',
                ].map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="课程目标职级"
                value={newCourseLevel}
                onChange={(e) => setNewCourseLevel(e.target.value as TalentLevel)}
              >
                {Object.keys(LEVEL_RANK_ORDER).map((level) => (
                  <option key={level} value={level}>目标职级 {level}</option>
                ))}
              </Select>
              <Input
                aria-label="课程学时"
                type="number"
                step="0.5"
                min="0.5"
                max="999.5"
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
            {courseError && <p role="alert" className="text-xs text-status-danger">{courseError}</p>}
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

          {courseNotice && <p role="status" className="text-xs text-status-success">{courseNotice}</p>}
          <div className="space-y-2.5">
            {courses.map((c) => {
              const isConfirming = confirmDeleteCourseId === c.id;
              const isDeleting = deletingCourseId === c.id;
              return (
                <div
                  key={c.id}
                  className="rounded-xl border border-border bg-surface p-3.5 text-xs transition-colors hover:border-border-accent"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="min-w-0 break-all font-semibold text-primary">
                      {c.course_title}
                    </span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <Badge tone="accent" className="shrink-0 tabular-nums">
                        {c.target_dimension} · {c.target_level} · {c.duration_hours} 学时
                      </Badge>
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => void handleDeleteCourse(c.id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-status-danger px-2 py-0.5 text-[11px] font-medium text-on-accent transition-opacity hover:opacity-90 disabled:opacity-50"
                          >
                            {isDeleting ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : null}
                            确认删除
                          </button>
                          <button
                            type="button"
                            disabled={isDeleting}
                            onClick={() => setConfirmDeleteCourseId(null)}
                            className="cursor-pointer rounded-md border border-border bg-elevated px-2 py-0.5 text-[11px] font-medium text-secondary hover:text-primary"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          title="删除该课程"
                          aria-label={`删除课程 ${c.course_title}`}
                          disabled={deletingCourseId !== null}
                          onClick={() => {
                            setDeleteError(null);
                            setConfirmDeleteCourseId(c.id);
                          }}
                          className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted transition-colors hover:bg-status-danger-bg hover:text-status-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  {isConfirming && deleteError && (
                    <p role="alert" className="mt-1 text-xs text-status-danger">{deleteError}</p>
                  )}
                  <p className="mt-1 break-words leading-relaxed text-secondary">
                    {c.course_summary}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </SlideOverDrawer>
    </div>
  );
}
