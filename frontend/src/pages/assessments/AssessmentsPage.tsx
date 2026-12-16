import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BookOpenCheck,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Eye,
  FileLock2,
  FilePlus2,
  FileText,
  GraduationCap,
  RefreshCw,
  Save,
  Send,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { AssessmentCard } from './AssessmentCard';
import {
  computeServerRemainingSeconds,
  isResponseStillValid,
  mergeAuthoritativeAnswers,
  resolvePaperVersionId,
  sanitizeQuestionsForExaminee,
} from './m7Logic';
import { PaperFreezePanel } from './PaperFreezePanel';
import { displayPaper, readAnswers, scoreSummary, secondsLeft } from './progress';
import { QuestionBankPanel } from './QuestionBankPanel';
import { ScoreReviewSection } from './ScoreReviewSection';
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
import {
  assessmentM7Api,
  classifyAssessmentError,
  createAssessmentIdempotencyKey,
  type QuestionOut,
} from '@/services/assessments';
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
  assigned: { label: '待作答', tone: 'accent' },
  grading: { label: 'AI 阅卷中', tone: 'warning' },
  completed: { label: '已完成', tone: 'success' },
  expired: { label: '逾期已失效', tone: 'danger' },
};

const FILTER_TABS: Array<{ value: AssessmentStatus | ''; label: string }> = [
  { value: '', label: '全部测评' },
  { value: 'assigned', label: '待作答' },
  { value: 'grading', label: '阅卷中' },
  { value: 'expired', label: '已失效' },
  { value: 'completed', label: '已完成' },
  { value: 'draft', label: '草稿待审' },
];

function draftStorageKey(assessmentId: number): string {
  return `tc_exam_draft_${assessmentId}`;
}

function activeExamSessionKey(userId: number | undefined): string {
  return `tc_exam_active_${userId ?? 'anon'}`;
}

type WorkspaceTab = 'tasks' | 'questions' | 'papers';
type SyncState = 'idle' | 'saving' | 'synced' | 'conflict' | 'interrupted' | 'local_only';

interface ServerClockAnchor {
  serverNowIso: string;
  deadlineAtIso: string | null;
  capturedAtMs: number;
}

function formatCountdown(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function localAnswers(paper: AssessmentOut) {
  try {
    return readAnswers(paper, window.localStorage.getItem(draftStorageKey(paper.id)));
  } catch {
    return readAnswers(paper, null);
  }
}

async function loadCandidates() {
  const people: TalentListItemOut[] = [];
  for (let page = 1; ; page++) {
    const result = await talentApi.list({ page, page_size: 100 });
    people.push(...result.items);
    if (!result.items.length || people.length >= result.total) return people;
  }
}

function DimensionReport({scores}: {scores:AssessmentOut['dimension_scores']}) {
  const values = Object.entries(scores ?? {}).filter(([,v])=>Number.isFinite(v) && v >= 0 && v <= 100).sort((a,b)=>b[1]-a[1]);
  const low = values.at(-1);
  if (!low) return <p className="rounded-lg bg-elevated p-4 text-sm text-secondary">本次测评暂无分维度成绩。</p>;
  return <section className="rounded-xl border border-border p-5">
    <h3 className="text-base font-semibold text-primary">能力表现</h3>
    <div className={cn('mt-3 items-center gap-6',values.length === 6 && 'grid grid-cols-2')}>
      {values.length === 6 && <EChartBox height="18rem" option={buildCapabilityRadarOption(Object.fromEntries(values),null,'本次测评')}/>}
      <div className="space-y-3">{values.map(([key,value]) => <div key={key} className="flex items-center gap-3 text-sm text-secondary">
        <span className="w-20">{key}</span>
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle">
          <div className="table-bar-grad h-full rounded-full" style={{width:value+'%'}}/>
        </div><strong className="w-10 text-right text-primary tabular-nums">{value}</strong>
      </div>)}</div>
    </div>
    {low[1] < values[0][1] && <p className="mt-3 rounded-lg bg-accent-subtle p-3 text-sm text-primary">
      本次相对薄弱的维度 · {values.filter(v=>v[1]===low[1]).map(v=>v[0]).join('、')}（{low[1]} 分）
    </p>}
  </section>;
}

export function AssessmentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const isHrOrAdmin = user?.role_code === 'hr' || user?.role_code === 'admin';
  const isEmployee = user?.role_code === 'employee';

  const [records, setAssessments] = useState<AssessmentOut[]>([]);
  const assessments = useMemo(() => records.map(displayPaper), [records]);
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('tasks');
  const [bankQuestions, setBankQuestions] = useState<QuestionOut[]>([]);
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [statusFilter, setStatusFilter] = useState<AssessmentStatus | ''>('');
  const [query, setQuery] = useState('');
  const [preview, setPreview] = useState<AssessmentOut | null>(null);
  const [startPaper, setStartPaper] = useState<AssessmentOut | null>(null);
  const [opening, setOpening] = useState(false);
  const [genError, setGenError] = useState('');
  const [genCount, setGenCount] = useState('10');
  const [saved, setSaved] = useState(true);
  const deadline = useRef(0);
  const serverClockRef = useRef<ServerClockAnchor | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // HR Adaptive Exam Generation Modal
  const [genOpen, setGenOpen] = useState(false);
  const [genTalentId, setGenTalentId] = useState('');
  const [genJobId, setGenJobId] = useState('');
  const [genLevel, setGenLevel] = useState<TalentLevel>('L3');
  const [genLimit, setGenLimit] = useState('30');
  const [genPaperVersionId, setGenPaperVersionId] = useState('');
  const [generating, setGenerating] = useState(false);
  const [genNotice, setGenNotice] = useState<string | null>(null);

  // Report Drawer
  const [reportPaper, setReportPaper] = useState<AssessmentOut | null>(null);

  // Employee Immersive Timed Exam Session
  const [takingPaper, setTakingPaper] = useState<AssessmentOut | null>(null);
  const [answersMap, setAnswersMap] = useState<Record<number, string>>({});
  const [remainingSec, setRemainingSec] = useState<number>(1800);
  const [sessionRowVersion, setSessionRowVersion] = useState<number | null>(null);
  const [sessionPaperVersionId, setSessionPaperVersionId] = useState<number | null>(null);
  const [syncState, setSyncState] = useState<SyncState>('idle');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [tabSwitchWarning, setTabSwitchWarning] = useState<string | null>(null);
  const [tabSwitchCount, setTabSwitchCount] = useState<number>(0);
  const [restoredFromDraft, setRestoredFromDraft] = useState(false);
  const [restoredFromServer, setRestoredFromServer] = useState(false);
  const [confirmEarlySubmit, setConfirmEarlySubmit] = useState(false);
  const [submittingExam, setSubmittingExam] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);
  const autoSubmittedRef = useRef(false);
  const examSeqRef = useRef(0);
  const activeExamIdRef = useRef<number | null>(null);
  const revokedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const autoResumedRef = useRef(false);
  const loadSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setErrorMsg(null);
    try {
      const listRes = await assessmentApi.list();
      if (!isResponseStillValid(seq, loadSeqRef.current, 'list', 'list', false)) {
        return;
      }
      const sanitizedList = listRes.map((item) => ({
        ...item,
        questions_snapshot: sanitizeQuestionsForExaminee(
          item.questions_snapshot,
          user?.role_code,
          item.status,
        ),
      }));
      setAssessments(sanitizedList);
      if (isHrOrAdmin) {
        const [posRes, talRes] = await Promise.all([
          matchingApi.listPositions(),
          loadCandidates(),
        ]);
        if (seq !== loadSeqRef.current) return;
        setPositions(posRes);
        setTalents(talRes);
        setGenJobId((prev) => prev || String(posRes[0]?.id ?? ''));
        setGenTalentId((prev) => prev || String(talRes[0]?.id ?? ''));
      }
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        setAssessments([]);
      }
      setErrorMsg(classified.message);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
      }
    }
  }, [isHrOrAdmin, user?.role_code]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!isHrOrAdmin || workspaceTab !== 'papers' || bankQuestions.length > 0) {
      return;
    }
    let cancelled = false;
    void assessmentM7Api
      .listQuestions({ page: 1, page_size: 100 })
      .then((res) => {
        if (!cancelled) setBankQuestions(res.items);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [bankQuestions.length, isHrOrAdmin, workspaceTab]);

  const clearActiveExamSession = useCallback(() => {
    try {
      window.sessionStorage.removeItem(activeExamSessionKey(user?.id));
    } catch {
      // ignore
    }
  }, [user?.id]);

  // Enter timed exam room (fetch authoritative server session: server_now, deadline_at, answers_json, row_version)
  const handleStartExam = useCallback(async (paperId: number) => {
    const seq = ++examSeqRef.current;
    activeExamIdRef.current = paperId;
    revokedRef.current = false;
    setOpening(true);
    setExamError(null);
    setSyncMessage(null);
    setSaved(true);
    setTabSwitchWarning(null);
    setConfirmEarlySubmit(false);
    autoSubmittedRef.current = false;
    try {
      const [detail, sessionResult] = await Promise.all([
        assessmentApi.getDetail(paperId),
        assessmentM7Api
          .getSession(paperId)
          .then((data) => ({ ok: true as const, data }))
          .catch((err) => ({ ok: false as const, err })),
      ]);

      if (
        !isResponseStillValid(
          seq,
          examSeqRef.current,
          paperId,
          activeExamIdRef.current,
          revokedRef.current,
        )
      ) {
        return;
      }

      if (!sessionResult.ok) {
        const classified = classifyAssessmentError(sessionResult.err);
        if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
          revokedRef.current = true;
          clearActiveExamSession();
          setStartPaper(null);
          setTakingPaper(null);
          setErrorMsg(classified.message);
          return;
        }
      }

      const sanitizedDetail: AssessmentOut = {
        ...detail,
        questions_snapshot: sanitizeQuestionsForExaminee(
          detail.questions_snapshot,
          user?.role_code,
          detail.status,
        ),
      };

      setStartPaper(null);
      if (
        sanitizedDetail.status !== 'assigned' ||
        displayPaper(sanitizedDetail).status === 'expired'
      ) {
        clearActiveExamSession();
        if (sanitizedDetail.status === 'completed') setReportPaper(sanitizedDetail);
        void loadData();
        return;
      }

      const capturedAt = Date.now();
      const sessionData = sessionResult.ok ? sessionResult.data : null;
      if (sessionData) {
        serverClockRef.current = {
          serverNowIso: sessionData.server_now,
          deadlineAtIso: sessionData.deadline_at,
          capturedAtMs: capturedAt,
        };
        const serverLeft = computeServerRemainingSeconds(
          sessionData.deadline_at,
          sessionData.server_now,
          capturedAt,
          capturedAt,
        );
        const fallbackLeft =
          sanitizedDetail.remaining_seconds ??
          sanitizedDetail.time_limit_minutes * 60;
        const effectiveLeft = serverLeft ?? fallbackLeft;
        deadline.current = capturedAt + effectiveLeft * 1000;
        setRemainingSec(effectiveLeft);
        setSessionRowVersion(sessionData.row_version);
        setSessionPaperVersionId(sessionData.paper_version_id);
        setSyncState('synced');
      } else {
        serverClockRef.current = null;
        const fallbackLeft =
          sanitizedDetail.remaining_seconds ??
          sanitizedDetail.time_limit_minutes * 60;
        deadline.current = capturedAt + fallbackLeft * 1000;
        setRemainingSec(fallbackLeft);
        setSessionRowVersion(null);
        setSessionPaperVersionId(resolvePaperVersionId(sanitizedDetail));
        setSyncState('local_only');
      }

      let rawLocal: string | null = null;
      try {
        rawLocal = window.localStorage.getItem(draftStorageKey(sanitizedDetail.id));
      } catch {
        rawLocal = null;
      }

      const merged = mergeAuthoritativeAnswers(
        sanitizedDetail,
        sessionData,
        rawLocal,
      );
      setTakingPaper(sanitizedDetail);
      setTabSwitchCount(sanitizedDetail.tab_switch_count ?? 0);
      setAnswersMap(merged.answers);
      setRestoredFromServer(
        merged.source === 'server' && Object.keys(merged.answers).length > 0,
      );
      setRestoredFromDraft(
        merged.source === 'local' && Object.keys(merged.answers).length > 0,
      );

      try {
        window.sessionStorage.setItem(
          activeExamSessionKey(user?.id),
          String(sanitizedDetail.id),
        );
      } catch {
        // ignore
      }
    } catch (err) {
      if (seq !== examSeqRef.current) return;
      const classified = classifyAssessmentError(err);
      if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
        revokedRef.current = true;
        clearActiveExamSession();
      }
      setStartPaper(null);
      setErrorMsg(classified.message);
    } finally {
      if (seq === examSeqRef.current) {
        setOpening(false);
      }
    }
  }, [clearActiveExamSession, loadData, user?.id, user?.role_code]);

  // Auto-resume active exam after page refresh (authoritative server session)
  useEffect(() => {
    if (!isEmployee || loading || takingPaper || autoResumedRef.current) return;
    let storedId: string | null = null;
    try {
      storedId = window.sessionStorage.getItem(activeExamSessionKey(user?.id));
    } catch {
      storedId = null;
    }
    if (!storedId) return;
    const parsedId = Number(storedId);
    const matching = assessments.find(
      (a) => a.id === parsedId && a.status === 'assigned',
    );
    autoResumedRef.current = true;
    if (matching) {
      void handleStartExam(matching.id);
    } else {
      clearActiveExamSession();
    }
  }, [assessments, clearActiveExamSession, handleStartExam, isEmployee, loading, takingPaper, user?.id]);

  const persistAnswersToServer = useCallback(
    async (
      paper: AssessmentOut,
      nextAnswers: Record<number, string>,
      expectedVersion: number | null,
    ) => {
      if (expectedVersion === null || revokedRef.current) return;
      const seq = ++examSeqRef.current;
      const targetId = paper.id;
      setSyncState('saving');
      setSyncMessage(null);
      try {
        const payloadAnswers: AnswerSubmitItem[] = paper.questions_snapshot.map(
          (q) => ({
            question_idx: q.question_idx,
            answer: nextAnswers[q.question_idx] ?? '',
          }),
        );
        const updated = await assessmentM7Api.saveAnswers(
          targetId,
          {
            expected_version: expectedVersion,
            answers_json: payloadAnswers,
          },
          createAssessmentIdempotencyKey(`ans-${targetId}-v${expectedVersion}`),
        );
        if (
          !isResponseStillValid(
            seq,
            examSeqRef.current,
            targetId,
            activeExamIdRef.current,
            revokedRef.current,
          )
        ) {
          return;
        }
        const capturedAt = Date.now();
        serverClockRef.current = {
          serverNowIso: updated.server_now,
          deadlineAtIso: updated.deadline_at,
          capturedAtMs: capturedAt,
        };
        const serverLeft = computeServerRemainingSeconds(
          updated.deadline_at,
          updated.server_now,
          capturedAt,
          capturedAt,
        );
        if (serverLeft !== null) {
          deadline.current = capturedAt + serverLeft * 1000;
          setRemainingSec(serverLeft);
        }
        setSessionRowVersion(updated.row_version);
        setSessionPaperVersionId(updated.paper_version_id);
        setSyncState('synced');
        setSyncMessage(null);
      } catch (err) {
        if (
          !isResponseStillValid(
            seq,
            examSeqRef.current,
            targetId,
            activeExamIdRef.current,
            revokedRef.current,
          )
        ) {
          return;
        }
        const classified = classifyAssessmentError(err);
        if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
          revokedRef.current = true;
          clearActiveExamSession();
          setTakingPaper(null);
          setAnswersMap({});
          setErrorMsg(classified.message);
          return;
        }
        if (classified.kind === 'conflict') {
          setSyncState('conflict');
          setSyncMessage(classified.message);
          return;
        }
        if (classified.kind === 'not_found') {
          setSyncState('local_only');
          setSyncMessage(null);
          return;
        }
        setSyncState('interrupted');
        setSyncMessage(classified.message);
      }
    },
    [clearActiveExamSession],
  );

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  const handleAnswerChange = (qIdx: number, val: string) => {
    if (
      !takingPaper ||
      submittingExam ||
      takingPaper.submitted_at ||
      remainingSec <= 0
    ) {
      return;
    }
    setConfirmEarlySubmit(false);
    const next = { ...answersMap, [qIdx]: val };
    setAnswersMap(next);
    try {
      window.localStorage.setItem(
        draftStorageKey(takingPaper.id),
        JSON.stringify(next),
      );
      setSaved(true);
    } catch {
      setSaved(false);
    }

    if (sessionRowVersion !== null) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      const paperSnapshot = takingPaper;
      const versionSnapshot = sessionRowVersion;
      saveTimerRef.current = window.setTimeout(() => {
        void persistAnswersToServer(paperSnapshot, next, versionSnapshot);
      }, 450);
    }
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
      if (!takingPaper || submittingExam || revokedRef.current) return;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
      const seq = ++examSeqRef.current;
      const targetId = takingPaper.id;
      setSubmittingExam(true);
      setExamError(null);
      setConfirmEarlySubmit(false);
      try {
        const answersList: AnswerSubmitItem[] =
          takingPaper.questions_snapshot.map((q) => ({
            question_idx: q.question_idx,
            answer: answersMap[q.question_idx] ?? '',
          }));
        const graded = await assessmentApi.submit(targetId, {
          answers_json: answersList,
          auto_submitted_by_timeout: autoByTimeout,
        });
        if (
          !isResponseStillValid(
            seq,
            examSeqRef.current,
            targetId,
            activeExamIdRef.current,
            revokedRef.current,
          )
        ) {
          return;
        }
        try {
          window.localStorage.removeItem(draftStorageKey(targetId));
        } catch {
          // ignore
        }
        clearActiveExamSession();
        activeExamIdRef.current = null;
        setTakingPaper(null);
        if (graded.status === 'completed') setReportPaper(graded);
        void loadData();
      } catch (err) {
        if (
          !isResponseStillValid(
            seq,
            examSeqRef.current,
            targetId,
            activeExamIdRef.current,
            revokedRef.current,
          )
        ) {
          return;
        }
        const classified = classifyAssessmentError(err);
        if (classified.kind === 'forbidden' || classified.kind === 'unauthorized') {
          revokedRef.current = true;
          clearActiveExamSession();
          setTakingPaper(null);
          setAnswersMap({});
          setErrorMsg(classified.message);
          return;
        }
        setExamError(classified.message);
      } finally {
        if (seq === examSeqRef.current) {
          setSubmittingExam(false);
        }
      }
    },
    [answersMap, clearActiveExamSession, loadData, submittingExam, takingPaper],
  );

  useEffect(() => {
    if (!takingPaper || !isEmployee || takingPaper.submitted_at || remainingSec > 0 ||
        autoSubmittedRef.current || submittingExam || examError) return;
    autoSubmittedRef.current = true;
    void submitExam(true);
  }, [examError, isEmployee, remainingSec, submitExam, submittingExam, takingPaper]);

  useEffect(() => {
    if (!takingPaper || !isEmployee || takingPaper.submitted_at) return;
    const tick = () => {
      const anchor = serverClockRef.current;
      if (anchor) {
        const serverLeft = computeServerRemainingSeconds(
          anchor.deadlineAtIso,
          anchor.serverNowIso,
          anchor.capturedAtMs,
          Date.now(),
        );
        if (serverLeft !== null) {
          setRemainingSec(serverLeft);
          return;
        }
      }
      const left = secondsLeft(deadline.current, Date.now());
      setRemainingSec(left);
    };
    tick();
    const timer = window.setInterval(tick, 500);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [isEmployee, takingPaper]);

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
    if (!genTalentId || !genJobId || generating) return;
    setGenError('');
    if (genPaperVersionId.trim() && (!Number.isSafeInteger(Number(genPaperVersionId)) || Number(genPaperVersionId) <= 0)) {
      setGenError('请输入有效的冻结试卷版本编号。');
      return;
    }
    if (![genCount,genLimit].every(n => Number.isInteger(Number(n))) ||
      +genCount < 3 || +genCount > 20 || +genLimit < 5 || +genLimit > 120) {
      setGenError('题量须为 3～20 道，限时须为 5～120 分钟，请输入整数。');
      return;
    }
    setGenerating(true);
    setGenNotice(null);
    try {
      const result = await assessmentApi.generate({
        ...(genPaperVersionId.trim() ? { paper_version_id: Number(genPaperVersionId) } : {}),
        talent_ids: [Number(genTalentId)],
        job_id: Number(genJobId),
        difficulty_level: genLevel,
        question_count: Number(genCount),
        time_limit_minutes: Number(genLimit),
      });
      setPreview(result.preview_papers[0] ?? null);
      setStatusFilter('');
      setQuery('');
      setGenOpen(false);
      setGenNotice(
        '试卷草稿已提交审批，核准后下发。',
      );
      void loadData();
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'AI 组卷失败');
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
    const avgScore = scoreSummary(assessments) ?? '—';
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
    const term = query.trim().toLowerCase();
    return assessments.filter(p => (!statusFilter || p.status === statusFilter) &&
      (!term || [p.paper_title, resolveExaminee(p).name].some(t => t.toLowerCase().includes(term))))
      .sort((a,b) => Number(b.status === 'assigned') - Number(a.status === 'assigned'));
  }, [assessments,statusFilter,query,resolveExaminee]);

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
                {sessionPaperVersionId !== null && (
                  <Badge tone="neutral" className="font-mono tabular-nums">
                    冻结卷 V{sessionPaperVersionId}
                  </Badge>
                )}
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
                <span>
                  {syncState === 'saving'
                    ? '正在同步服务端答卷…'
                    : syncState === 'synced' && sessionRowVersion !== null
                      ? `已同步服务端（版本 v${sessionRowVersion}）`
                      : syncState === 'conflict'
                        ? '检测到版本更新，请先同步最新答卷'
                        : syncState === 'interrupted'
                          ? '同步连接中断，尚未保存到服务端'
                          : !saved
                            ? '本机暂存失败，请勿离开'
                            : restoredFromDraft || answeredCount
                              ? '已暂存在本机'
                              : '作答后自动暂存'}
                </span>
                {restoredFromServer && (
                  <Badge tone="success">已从服务端续答恢复</Badge>
                )}
                {!restoredFromServer && restoredFromDraft && (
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

              {sessionRowVersion !== null && (
                <button
                  type="button"
                  disabled={submittingExam || syncState === 'saving' || !remainingSec}
                  onClick={() =>
                    void persistAnswersToServer(
                      takingPaper,
                      answersMap,
                      sessionRowVersion,
                    )
                  }
                  className="sidebar-btn-subtle inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium transition-colors"
                >
                  <Save className="h-3.5 w-3.5" />
                  {syncState === 'saving' ? '保存中…' : '保存进度'}
                </button>
              )}

              <button
                type="button"
                disabled={submittingExam || !saved}
                onClick={() => {
                  clearActiveExamSession();
                  activeExamIdRef.current = null;
                  setTakingPaper(null);
                  void loadData();
                }}
                className="sidebar-btn-subtle cursor-pointer rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium transition-colors"
              >
                暂退（继续计时）
              </button>

              <Button
                variant="primary"
                size="sm"
                loading={submittingExam}
                onClick={() => {
                  if (!remainingSec || takingPaper.submitted_at) {void submitExam(!remainingSec);return;}
                  if (unansweredCount > 0 && !confirmEarlySubmit) {
                    setConfirmEarlySubmit(true);
                    return;
                  }
                  void submitExam(false);
                }}
              >
                <Send className="h-3.5 w-3.5" />
                {takingPaper.submitted_at ? '重试阅卷' : '提交试卷'}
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

        {(syncState === 'conflict' || syncState === 'interrupted') && syncMessage && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning shadow-xs"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="font-medium">{syncMessage}</span>
            </div>
            <div className="flex items-center gap-2">
              {syncState === 'conflict' ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void handleStartExam(takingPaper.id)}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  同步最新服务端答卷
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    void persistAnswersToServer(
                      takingPaper,
                      answersMap,
                      sessionRowVersion,
                    )
                  }
                >
                  重试保存
                </Button>
              )}
            </div>
          </div>
        )}

        {examError && <ErrorState message={examError} onRetry={() => void submitExam(!remainingSec)} />}

        {/* 3:9 专注考场双栏：左题卡导航 + 右沉浸答题流 */}
        <div className="grid grid-cols-12 items-start gap-4">
          <aside className="col-span-12 min-w-0 rounded-xl border border-border bg-surface p-4 shadow-island lg:sticky lg:top-28 lg:col-span-3">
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
            {unansweredCount > 0 && <Button variant="secondary" className="mt-4 w-full" onClick={() => {
              const next = takingPaper.questions_snapshot.find(q => !answersMap[q.question_idx]?.trim());
              if (next) scrollToQuestion(next.question_idx);
            }}>定位首道未答题</Button>}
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
                            aria-pressed={isChecked}
                            disabled={submittingExam || !remainingSec || !!takingPaper.submitted_at}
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
                        disabled={submittingExam || !remainingSec || !!takingPaper.submitted_at}
                        value={currentAns}
                        onChange={(e) =>
                          handleAnswerChange(q.question_idx, e.target.value)
                        }
                        placeholder="请写下你的判断、依据和具体做法…"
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
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-surface px-5 py-4 shadow-island">
        <div className="flex items-center gap-4">
          <LumiMascot state={loading || generating ? 'thinking' : 'idle'} size={52} />
          <div>
            <h1 className="text-xl font-semibold text-primary">{isEmployee ? '我的测评' : '智能测评'}</h1>
            <p className="mt-1 text-sm text-secondary">{isEmployee
              ? '开始后由服务端统一计时，刷新可自动续答，未交卷前不展示参考答案。'
              : '统筹题库质量、冻结试卷版本、审批派发与评分复核全链路。'}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {isHrOrAdmin && (
            <LayoutGroup id="assessment-workspace-tabs">
              <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
                {(
                  [
                    { value: 'tasks', label: '测评任务', icon: ClipboardCheck },
                    { value: 'questions', label: '题库与质量', icon: BookOpenCheck },
                    { value: 'papers', label: '冻结试卷版本', icon: FileLock2 },
                  ] as const
                ).map((tab) => {
                  const active = workspaceTab === tab.value;
                  const TabIcon = tab.icon;
                  return (
                    <button
                      key={tab.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setWorkspaceTab(tab.value)}
                      className={cn(
                        'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                        active
                          ? 'text-on-accent'
                          : 'text-secondary hover:text-primary',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="assessment-workspace-pill"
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
                      <TabIcon className="relative z-10 h-3.5 w-3.5" />
                      <span className="relative z-10">{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          )}
          {isHrOrAdmin && workspaceTab === 'tasks' && (
            <Button variant="primary" disabled={loading} onClick={() => {setGenError('');setGenOpen(true);}}>
              <FilePlus2 className="h-4 w-4"/>AI 按岗出卷
            </Button>
          )}
        </div>
      </header>
      {isHrOrAdmin && workspaceTab === 'questions' ? (
        <QuestionBankPanel onQuestionsLoaded={setBankQuestions} />
      ) : isHrOrAdmin && workspaceTab === 'papers' ? (
        <PaperFreezePanel
          questions={bankQuestions}
          onRefreshQuestions={() => {
            void assessmentM7Api
              .listQuestions({ page: 1, page_size: 100 })
              .then((res) => setBankQuestions(res.items))
              .catch(() => undefined);
          }}
        />
      ) : (
      <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            key: 'all',
            label: '全部测评',
            value: stats.total,
            unit: '份',
            sub: isEmployee ? '我的测评记录' : '草稿待审 ' + stats.drafts + ' 份',
            icon: FileText,
            tone: 'accent' as const,
            active: statusFilter === '',
            onClick: () => setStatusFilter(''),
          },
          {
            key: 'assigned',
            label: '待作答',
            value: stats.assigned,
            unit: '份',
            sub: isEmployee ? '已下发且仍可作答' : '已下发的测评任务',
            icon: Clock,
            tone: 'warning' as const,
            active: statusFilter === 'assigned',
            onClick: () =>
              setStatusFilter((p) => (p === 'assigned' ? '' : 'assigned')),
          },
          {
            key: 'completed',
            label: '已完成',
            value: stats.completed,
            unit: '份',
            sub: '查看能力报告',
            icon: CheckCircle2,
            tone: 'success' as const,
            active: statusFilter === 'completed',
            onClick: () =>
              setStatusFilter((p) => (p === 'completed' ? '' : 'completed')),
          },
          {
            key: 'avg',
            label: '测评均分',
            value: stats.avgScore,
            unit: '分',
            sub: '仅统计已出分的试卷',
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
              {FILTER_TABS.filter(t => (!isEmployee || t.value !== 'draft') &&
                (!['grading','expired'].includes(t.value) || assessments.some(p => p.status === t.value))).map((tab) => {
                const active = statusFilter === tab.value;
                const cnt = tab.value ? assessments.filter(p => p.status === tab.value).length : stats.total;
                return (
                  <button
                    key={tab.value || 'all'}
                    aria-pressed={active}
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

        </div>
        <div className="flex items-center gap-2">
          <Input className="w-64" aria-label="搜索测评" value={query} placeholder={isEmployee ? '搜索试卷名称' : '搜索姓名或试卷名称'} onChange={e => setQuery(e.target.value)}/>
          <Button size="sm" variant="secondary" disabled={loading} onClick={() => void loadData()}>刷新</Button>
        </div>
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
            title="暂无符合条件的测评"
            description={query || statusFilter ? '请更换关键词或筛选状态。' : isEmployee ? '收到新试卷后可以在这里开始作答。' : '点击右上角「AI 按岗出卷」创建测评。'}
            icon={<ClipboardCheck className="h-5 w-5" />}
          />
          {(query || statusFilter) && <div className="mt-3 text-center"><Button variant="secondary" onClick={() => {setQuery('');setStatusFilter('');}}>清除筛选</Button></div>}
        </div>
      ) : (
        <div className={cn('grid grid-cols-2 items-stretch gap-4', visibleAssessments.length >= 3 && 'xl:grid-cols-3')}>
          {visibleAssessments.map(paper => {
            const resume = !!paper.started_at;
            const local = isEmployee && paper.status === 'assigned' ? localAnswers(paper) : {};
            const meta = STATUS_META[paper.status];
            return <AssessmentCard key={paper.id} paper={paper} person={resolveExaminee(paper)}
              saved={Object.values(local).filter(a => a.trim()).length}
              paperVersionId={resolvePaperVersionId(paper)}
              employee={isEmployee}
              status={<Badge tone={meta.tone}>{paper.status === 'assigned' && resume ? paper.submitted_at ? '已交卷' : '作答中' : meta.label}</Badge>}>
              {isHrOrAdmin && paper.status === 'draft' && <>
                <Button variant="secondary" size="sm" onClick={() => setPreview(paper)}>预览试卷</Button>
                <Button size="sm" onClick={() => navigate('/approvals')}>前往审批</Button>
              </>}
              {paper.status === 'grading' && isEmployee && records.find(r => r.id === paper.id)?.status === 'assigned' &&
                <Button size="sm" disabled={opening} onClick={() => void handleStartExam(paper.id)}>重试阅卷</Button>}
              {paper.status === 'expired' && <span className="text-sm text-secondary">{isEmployee ? '已结束，如需重测请联系 HR' : '作答时间已结束'}</span>}
              {paper.status === 'assigned' && (isEmployee ?
                <Button size="sm" disabled={opening} onClick={() => resume ? void handleStartExam(paper.id) : setStartPaper(paper)}>
                  {resume ? '继续作答' : '开始作答'}
                </Button> : <Badge tone="neutral">{paper.submitted_at ? '待阅卷' : resume ? '员工已开始作答' : '等待员工开始'}</Badge>)}
              {paper.status === 'completed' && <Button variant="secondary" size="sm" onClick={() => setReportPaper(paper)}>
                <Eye className="h-4 w-4 text-accent"/>查看报告
              </Button>}
            </AssessmentCard>;
          })}
        </div>
      )}

      <ModalDialog open={!!startPaper} title="准备开始测评" onClose={() => {if (!opening) setStartPaper(null);}}
        footer={<><Button variant="secondary" disabled={opening} onClick={() => setStartPaper(null)}>取消</Button>
          <Button variant="primary" loading={opening} onClick={() => startPaper && void handleStartExam(startPaper.id)}>确认开始计时</Button></>}>
        <p className="text-base font-semibold text-primary">{startPaper?.paper_title}</p>
        <p className="mt-3 text-sm text-secondary">限时 {startPaper?.time_limit_minutes} 分钟。确认后开始计时，退出或刷新不会暂停。请在同一浏览器内完成作答，切屏将被记录。</p>
      </ModalDialog>

      <SlideOverDrawer open={!!preview && isHrOrAdmin} title="试卷预览" subtitle={preview?.paper_title}
        onClose={() => setPreview(null)} footer={<Button onClick={() => navigate('/approvals')}>前往审批中心</Button>}>
        {preview && <div className="space-y-4">
          <p className="text-sm text-secondary">{preview.questions_snapshot.length} 题 · 限时 {preview.time_limit_minutes} 分钟 · 核准后下发</p>
          {preview.questions_snapshot.map((q,i) => <article key={q.question_idx} className="space-y-3 rounded-xl border border-border p-4">
            <Badge tone="accent">{q.capability_dim} · {q.score_weight} 分</Badge>
            <h3 className="font-medium text-primary">{i+1}. {q.stem}</h3>
            {q.options_json?.map(opt => <p className="text-sm text-secondary" key={opt}>{opt}</p>)}
            {q.reference_answer && <details><summary className="cursor-pointer text-sm text-accent">参考答案</summary>
              <p className="mt-2 text-sm text-secondary">{q.reference_answer}</p></details>}
          </article>)}
        </div>}
      </SlideOverDrawer>

      {/* 测评能力雷达研判报告右侧抽屉 */}
      <SlideOverDrawer
        open={Boolean(reportPaper)}
        onClose={() => setReportPaper(null)}
        title={reportPaper?.paper_title ?? '能力测评研判报告'}
        subtitle={
          reportPaper
            ? (() => {
                const ex = resolveExaminee(reportPaper);
                return `被测人：${ex.name}${ex.meta ? `（${ex.meta}）` : ''} · 建议职级 ${reportPaper.suggested_level ?? '暂无建议'}`;
              })()
            : undefined
        }
        widthClass="max-w-5xl"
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
                  {reportPaper.total_score === null ? <span className="text-sm text-secondary">暂无成绩</span> : <ScoreRing
                    score={reportPaper.total_score}
                    size={72}
                    strokeWidth={6}
                    label="实测总分"
                  />}
                </div>
                <div>
                  <div className="text-xs text-on-inverse/70">
                    AI 建议职级
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-2xl font-bold text-on-inverse">
                      {reportPaper.suggested_level ?? '暂无建议'}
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

            <DimensionReport scores={reportPaper.dimension_scores} />

            <div className="rounded-xl border border-border bg-elevated p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Sparkles className="h-4 w-4 text-accent" />
                AI 评价与培养建议
              </div>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-secondary">
                {reportPaper.ai_evaluation_report || '暂无 AI 评价'}
              </p>
            </div>

            <div className="flex items-start gap-2 rounded-xl border border-border-accent bg-accent-subtle p-3.5 text-xs text-accent">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                职级调整和培训计划须经人工审批后生效。请以审批记录为准。
              </span>
            </div>

            <ScoreReviewSection
              paper={reportPaper}
              canReview={isHrOrAdmin}
              bankQuestions={bankQuestions}
              onReviewCreated={(review) => {
                setReportPaper((prev) =>
                  prev && prev.id === review.assessment_id
                    ? { ...prev, total_score: review.new_score }
                    : prev,
                );
              }}
            />
          </div>
        )}
      </SlideOverDrawer>

      {/* HR 自适应组卷弹窗 */}
      <ModalDialog
        open={genOpen}
        onClose={() => {if (!generating) setGenOpen(false);}}
        title="AI 按岗出卷"
        subtitle="生成试卷草稿后自动提交至审批中心，HR 核准下发后员工端立即收到站内提醒"
        footer={
          <>
            <Button variant="secondary" disabled={generating} onClick={() => setGenOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!genJobId || !genTalentId}
              loading={generating}
              onClick={() => void handleGeneratePaper()}
            >
              <Sparkles className="h-4 w-4" />
              生成草稿并提交审批
            </Button>
          </>
        }
      >
        <fieldset disabled={generating} className="space-y-4">
          {genError && <p role="alert" className="rounded-lg bg-status-danger-bg p-3 text-sm text-status-danger">{genError}</p>}
          {(!genTalentId || !genJobId) && <p className="text-sm text-secondary">请先维护人才与岗位档案。</p>}
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              测评对象
            </label>
            <Select
              className="w-full"
              value={genTalentId}
              onChange={(e) => setGenTalentId(e.target.value)}
            >
              {talents.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.full_name}（{t.dept_name || '未分配部门'} · {t.talent_level}）
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              目标岗位
            </label>
            <Select
              className="w-full"
              value={genJobId}
              onChange={(e) => setGenJobId(e.target.value)}
            >
              {positions.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.job_name}{p.dept_name ? '（' + p.dept_name + '）' : ''}
                </option>
              ))}
            </Select>
          </div>

          <label className="block text-xs font-medium text-secondary">
            使用冻结试卷版本（选填）
            <Input className="mt-1" type="number" min={1} value={genPaperVersionId}
              onChange={e => setGenPaperVersionId(e.target.value)} placeholder="留空则按岗生成并冻结新卷" />
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label className="text-xs font-medium text-secondary">题量（3～20）
              <Input type="number" min={3} max={20} value={genCount} onChange={e=>setGenCount(e.target.value)} className="mt-1"/>
            </label>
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
                min={5}
                max={120}
                value={genLimit}
                onChange={(e) => setGenLimit(e.target.value)}
                className="tabular-nums"
              />
            </div>
          </div>
          {generating && <p role="status" className="text-sm text-accent">正在生成试题和参考答案，完成后将打开预览…</p>}
        </fieldset>
      </ModalDialog>
      </>
      )}
    </div>
  );
}
