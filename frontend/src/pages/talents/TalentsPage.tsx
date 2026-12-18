import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  FileUp,
  History,
  Layers,
  Loader2,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Tag,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AiThinkingOrbInput } from '@/components/ai/AiThinkingOrbInput';
import {
  FormattedMarkdownText,
  ModalDialog,
  SlideOverDrawer,
  ThinkingStepBar,
} from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { OrgReviewDrawer } from './OrgReviewWorkspace';
import { ProfileHistoryDrawer } from './ProfileHistoryDrawer';
import { SkillTagsDrawer } from './SkillTagsDrawer';
import { TalentComparison } from './TalentComparison';
import { TalentProfile } from './TalentProfile';
import { canCompare, computeAvgRadar } from './scores';
import { ScoreRing } from '@/components/brand/ScoreRing';
import { TalentIdentityCell } from '@/components/brand/TalentIdentityCell';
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
import {
  authOrgApi,
  matchingApi,
  skillsHitlAdminApi,
  talentApi,
} from '@/services/api';
import {
  classifyTalentError,
  loadUploadRecoveryTask,
  saveUploadRecoveryTask,
  talentsM6Api,
} from '@/services/talents';
import { useAuthStore } from '@/stores/authStore';
import { useResumeUploadStore } from '@/stores/resumeUploadStore';
import {
  BUSINESS_ERROR_CODES,
  type DepartmentOut,
  type EducationLevel,
  type PersonStatus,
  type PositionOut,
  type SemanticSearchHitItem,
  type TalentDetailOut,
  type TalentLevel,
  type TalentListItemOut,
  type UploadTaskProgressData,
} from '@/types';

const columnHelper = createColumnHelper<TalentListItemOut>();

const EDUCATION_OPTIONS: EducationLevel[] = ['博士', '硕士', '本科', '大专', '其他'];
const LEVEL_OPTIONS: TalentLevel[] = ['L1', 'L2', 'L3', 'L4', 'L5'];

const STATUS_TABS: Array<{ value: string; label: string }> = [
  { value: '', label: '全部人才' },
  { value: 'in_service', label: '在职员工' },
  { value: 'candidate_pool', label: '外部储备' },
];

const SEMANTIC_EXAMPLES = [
  {
    short: '政企大模型研发骨干',
    query: '查找有政企大模型与 AI 项目落地经验的骨干人才',
  },
  {
    short: '政务数据治理专家',
    query: '寻找具备政务数据治理与敏感字段脱敏经验的资深专家',
  },
  {
    short: '硕士以上 AI 青年高潜',
    query: '筛选硕士及以上学历且擅长知识库与智能体研发的青年高潜',
  },
];

export function TalentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);
  const setUnreadCount = useAuthStore((s) => s.setUnreadCount);
  const canEdit = user?.role_code === 'hr' || user?.role_code === 'admin';

  // Filters & table state
  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [talentNameMap, setTalentNameMap] = useState<Record<number, string>>({});
  const [globalSnapshot, setGlobalSnapshot] = useState<Awaited<ReturnType<typeof talentApi.summary>>>();
  const [totalRows, setTotalRows] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageNumber, setPageNumber] = useState(1);
  const latestFetch = useRef(0);
  const pageCount = Math.max(1, Math.ceil(totalRows / pageSize));
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const hasLoadedRef = useRef(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [deptId, setDeptId] = useState<string>('');
  const [params] = useSearchParams();
  const [personStatus, setPersonStatus] = useState<string>(() => {
    const status = params.get('status');
    return status === 'in_service' || status === 'candidate_pool' ? status : '';
  });
  const [education, setEducation] = useState<string>('');
  const [level, setLevel] = useState<string>('');
  const [onlyCoreHighPot, setOnlyCoreHighPot] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');

  useEffect(() => {
    const t = window.setTimeout(() => setDebouncedKeyword(keyword.trim()), 260);
    return () => window.clearTimeout(t);
  }, [keyword]);

  // Semantic search state
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticHits, setSemanticHits] = useState<SemanticSearchHitItem[] | null>(
    null,
  );
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);
  const celebrateTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // Selected rows for multi-candidate RAG comparison
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const selectionAction = canCompare(selectedIds.length) ? '对比画像' :
    selectedIds.length > 10 ? '研判最多选 10 人' : selectedIds.length === 1 ? 'AI 研判' : 'AI 对比研判';

  // Detail profile drawer
  const detailRequest = useRef(0);
  const [detailId, setDetailId] = useState<number | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeTalent, setActiveTalent] = useState<TalentDetailOut | null>(null);
  const [converting, setConverting] = useState(false);
  const [onboardModalOpen, setOnboardModalOpen] = useState(false);
  const [onboardDeptId, setOnboardDeptId] = useState<string>('');
  const [onboardJobId, setOnboardJobId] = useState<string>('');
  const [positions, setPositions] = useState<PositionOut[]>([]);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingTalent, setDeletingTalent] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [pageNotice, setPageNotice] = useState<{
    tone: 'success' | 'danger';
    text: string;
  } | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionHasApprovalJump, setActionHasApprovalJump] = useState(false);

  // Level change HITL application modal
  const [levelModalOpen, setLevelModalOpen] = useState(false);
  const [targetLevel, setTargetLevel] = useState<TalentLevel>('L4');
  const [submittingLevel, setSubmittingLevel] = useState(false);

  // Batch upload drawer（解析进度托管至全局 store，切换左侧菜单不丢失进度）
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadStatus, setUploadStatus] = useState<PersonStatus>('candidate_pool');
  const [uploadDeptId, setUploadDeptId] = useState<string>('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [recoveryTaskInput, setRecoveryTaskInput] = useState('');
  const [recoveredTask, setRecoveredTask] =
    useState<UploadTaskProgressData | null>(null);
  const [recoveringTask, setRecoveringTask] = useState(false);
  const [recoveryError, setRecoveryError] = useState<string | null>(null);
  const [recoveryAuthRevoked, setRecoveryAuthRevoked] = useState<string | null>(
    null,
  );
  const [recentUploadTasks, setRecentUploadTasks] = useState<
    UploadTaskProgressData[]
  >([]);
  const [loadingRecentTasks, setLoadingRecentTasks] = useState(false);

  // Secondary drawers: skill tag governance, profile history & org/period review
  const [tagsDrawerOpen, setTagsDrawerOpen] = useState(false);
  const [historyDrawerOpen, setHistoryDrawerOpen] = useState(false);
  const [orgReviewDrawerOpen, setOrgReviewDrawerOpen] = useState(false);

  const uploading = useResumeUploadStore((s) => s.uploading);
  const uploadTaskId = useResumeUploadStore((s) => s.taskId);
  const uploadQueueNames = useResumeUploadStore((s) => s.queueNames);
  const uploadError = useResumeUploadStore((s) => s.error);
  const uploadProgress = useResumeUploadStore((s) => s.progress);
  const uploadBanner = useResumeUploadStore((s) => s.banner);
  const uploadRefreshTick = useResumeUploadStore((s) => s.refreshTick);
  const uploadCelebrateTick = useResumeUploadStore((s) => s.celebrateTick);
  const uploadDrawerRequested = useResumeUploadStore((s) => s.drawerRequested);
  const startGlobalUpload = useResumeUploadStore((s) => s.startUpload);
  const resumeUploadIfActive = useResumeUploadStore((s) => s.resumeIfActive);
  const setUploadError = useResumeUploadStore((s) => s.setError);
  const dismissUploadBanner = useResumeUploadStore((s) => s.dismissBanner);
  const consumeDrawerRequest = useResumeUploadStore(
    (s) => s.consumeDrawerRequest,
  );
  const lastRefreshTickRef = useRef(uploadRefreshTick);
  const lastCelebrateTickRef = useRef(uploadCelebrateTick);

  // Single / Multi candidate RAG comparison drawer
  const [ragOpen, setRagOpen] = useState(false);
  const [ragTargetIds, setRagTargetIds] = useState<number[]>([]);
  const [ragStopped, setRagStopped] = useState(false);
  const [ragQuestion, setRagQuestion] = useState(
    '请客观对比所选人才的技术优势、政企项目适配度与潜在培养风险',
  );
  const ragSSE = useUnifiedSSE();

  const triggerCelebrate = useCallback(() => {
    setCelebrating(true);
    if (celebrateTimerRef.current) {
      window.clearTimeout(celebrateTimerRef.current);
    }
    celebrateTimerRef.current = window.setTimeout(() => {
      setCelebrating(false);
    }, 2000);
  }, []);

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (uploadDrawerRequested) {
      setUploadOpen(true);
      consumeDrawerRequest();
    }
  }, [consumeDrawerRequest, uploadDrawerRequested]);

  useEffect(() => {
    if (uploadCelebrateTick > lastCelebrateTickRef.current) {
      lastCelebrateTickRef.current = uploadCelebrateTick;
      triggerCelebrate();
    }
  }, [triggerCelebrate, uploadCelebrateTick]);

  const loadRecentUploadTasks = useCallback(async () => {
    if (!canEdit) return;
    setLoadingRecentTasks(true);
    try {
      const list = await talentsM6Api.listUploadTasks();
      setRecentUploadTasks(list);
      if (list[0]?.task_id) {
        setRecoveryTaskInput((prev) => prev || list[0].task_id);
      }
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setRecentUploadTasks([]);
        setRecoveredTask(null);
        setRecoveryAuthRevoked(classified.message);
      } else {
        setRecentUploadTasks([]);
      }
    } finally {
      setLoadingRecentTasks(false);
    }
  }, [canEdit]);

  // 切页或刷新回到人才台账时自动恢复进行中的上传轮询，并回填最近一次任务号供复查
  useEffect(() => {
    setRecentUploadTasks([]);
    setRecoveredTask(null);
    setRecoveryAuthRevoked(null);
    resumeUploadIfActive();
    const saved = loadUploadRecoveryTask(user?.id);
    if (saved) {
      setRecoveryTaskInput(saved.taskId);
    } else {
      setRecoveryTaskInput('');
    }
  }, [resumeUploadIfActive, user?.id]);

  useEffect(() => {
    if (uploadOpen) {
      void loadRecentUploadTasks();
    }
  }, [loadRecentUploadTasks, uploadOpen]);

  useEffect(() => {
    const activeId =
      uploadTaskId ||
      (uploadProgress?.task_id && uploadProgress.task_id !== 'uploading'
        ? uploadProgress.task_id
        : null);
    if (!activeId || !user?.id) return;
    setRecoveryTaskInput(activeId);
    saveUploadRecoveryTask({
      taskId: activeId,
      ownerUserId: user.id,
      queueNames: uploadQueueNames,
      total: uploadProgress?.total ?? uploadQueueNames.length,
      savedAt: new Date().toISOString(),
    });
  }, [uploadProgress?.task_id, uploadProgress?.total, uploadQueueNames, uploadTaskId, user?.id]);

  const handleRecoverUploadTask = useCallback(async (taskIdOverride?: string) => {
    const tid = (taskIdOverride ?? recoveryTaskInput).trim();
    if (!tid) {
      setRecoveryError('请输入需要回查的上传任务编号。');
      return;
    }
    setRecoveringTask(true);
    setRecoveryError(null);
    setRecoveryAuthRevoked(null);
    try {
      const prog = await talentsM6Api.getUploadTask(tid);
      setRecoveredTask(prog);
      if (user?.id) {
        saveUploadRecoveryTask({
          taskId: prog.task_id,
          ownerUserId: user.id,
          queueNames: prog.items.map((item) => item.filename),
          total: prog.total,
          savedAt: new Date().toISOString(),
        });
      }
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setRecoveredTask(null);
        setRecoveryAuthRevoked(classified.message);
      } else {
        setRecoveryError(classified.message);
      }
    } finally {
      setRecoveringTask(false);
    }
  }, [recoveryTaskInput, user?.id]);

  const deptsLoadedRef = useRef(false);

  const fetchSummaryAndDepts = useCallback(async () => {
    try {
      const [deptRes, summary] = await Promise.all([
        deptsLoadedRef.current
          ? Promise.resolve(null)
          : authOrgApi.listDepartments(),
        talentApi.summary(),
      ]);
      if (deptRes) {
        setDepartments(deptRes);
        deptsLoadedRef.current = true;
      }
      setGlobalSnapshot(summary);
    } catch {
      // list fetch handles primary error state
    }
  }, []);

  useEffect(() => {
    void fetchSummaryAndDepts();
  }, [fetchSummaryAndDepts, uploadRefreshTick]);

  const listAbortRef = useRef<AbortController | null>(null);

  const fetchTalents = useCallback(async () => {
    const id = ++latestFetch.current;
    listAbortRef.current?.abort();
    const ac = new AbortController();
    listAbortRef.current = ac;
    if (!hasLoadedRef.current) {
      setLoading(true);
    } else {
      setRefreshing(true);
    }
    setErrorMsg(null);
    try {
      const listRes = await talentApi.list(
        {
          page: pageNumber,
          page_size: pageSize,
          core_only: onlyCoreHighPot || undefined,
          dept_id: deptId ? Number(deptId) : undefined,
          person_status: (personStatus || undefined) as PersonStatus | undefined,
          highest_education: (education || undefined) as
            | EducationLevel
            | undefined,
          talent_level: (level || undefined) as TalentLevel | undefined,
          keyword: debouncedKeyword || undefined,
        },
        ac.signal,
      );
      if (id !== latestFetch.current || ac.signal.aborted) return;
      setTotalRows(listRes.total);
      setPageNumber(Math.min(pageNumber, Math.max(1, Math.ceil(listRes.total / pageSize))));
      setTalents(listRes.items);
      setTalentNameMap((prev) => {
        const next = { ...prev };
        listRes.items.forEach((item) => {
          next[item.id] = item.full_name;
        });
        return next;
      });
      hasLoadedRef.current = true;
    } catch (err) {
      if (id !== latestFetch.current || ac.signal.aborted) return;
      setErrorMsg(
        err instanceof Error ? err.message : '加载人才档案列表失败',
      );
    } finally {
      if (id === latestFetch.current && !ac.signal.aborted) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [deptId, education, debouncedKeyword, level, personStatus, onlyCoreHighPot, pageNumber, pageSize]);

  useEffect(() => {
    setPageNumber(1);
    setSelectedIds([]);
    setConfirmBatchDeleteOpen(false);
  }, [deptId, education, debouncedKeyword, level, personStatus, onlyCoreHighPot, pageSize]);

  useEffect(() => {
    void fetchTalents();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [fetchTalents]);

  useEffect(() => {
    if (uploadRefreshTick > lastRefreshTickRef.current) {
      lastRefreshTickRef.current = uploadRefreshTick;
      void fetchTalents();
    }
  }, [fetchTalents, uploadRefreshTick]);

  const handleOpenDetail = useCallback(async (talentId: number) => {
    const version = ++detailRequest.current;
    setDetailId(talentId);
    setActiveTalent(null);
    setDetailOpen(true);
    setDetailLoading(true);
    setConfirmDeleteOpen(false);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const detail = await talentApi.getDetail(talentId);
      if (version === detailRequest.current) setActiveTalent(detail);
    } catch {
      if (version === detailRequest.current) setActiveTalent(null);
    } finally {
      if (version === detailRequest.current) setDetailLoading(false);
    }
  }, []);

  const handleSemanticSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? semanticQuery).trim();
    if (!q) {
      setSemanticHits(null);
      return;
    }
    if (queryOverride) {
      setSemanticQuery(queryOverride);
    }
    setSemanticLoading(true);
    setSemanticError(null);
    try {
      const res = await talentApi.semanticSearch({
        query: q,
        top_k: 6,
        person_status: (personStatus || null) as PersonStatus | null,
        dept_id: deptId ? Number(deptId) : null,
      });
      setSemanticHits(res.items);
      if (res.items.length > 0) {
        triggerCelebrate();
      }
    } catch (err) {
      setSemanticError(
        err instanceof Error ? err.message : '语义检索服务异常',
      );
    } finally {
      setSemanticLoading(false);
    }
  };

  const toggleSelectRow = useCallback((id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }, []);

  const handleOpenRag = (ids: number[]) => {
    setRagQuestion(ids.length === 1
      ? '总结核心技术优势、短板弱项及近期培养重点'
      : '请客观对比所选人才的技术优势、政企项目适配度与潜在培养风险');
    setRagTargetIds(ids);
    setRagStopped(false);
    ragSSE.resetStreamState();
    setRagOpen(true);
  };

  const handleRunRag = () => {
    if (ragTargetIds.length === 0 || !ragQuestion.trim()) {
      return;
    }
    setRagStopped(false);
    void ragSSE.startStreaming('/talents/rag/stream', {
      talent_ids: ragTargetIds,
      question: ragQuestion.trim(),
      session_id: null,
    });
  };

  const handleStopRag = () => {
    ragSSE.stopStreaming();
    setRagStopped(true);
  };

  const ragAuthRevoked =
    ragSSE.error?.code === BUSINESS_ERROR_CODES.FORBIDDEN ||
    ragSSE.error?.code === BUSINESS_ERROR_CODES.UNAUTHORIZED;

  const handleOpenOnboardModal = async () => {
    if (!activeTalent) return;
    const defaultDept = activeTalent.dept_id
      ? String(activeTalent.dept_id)
      : departments[0]
        ? String(departments[0].id)
        : '';
    setOnboardDeptId(defaultDept);
    setOnboardJobId(activeTalent.job_id ? String(activeTalent.job_id) : '');
    setOnboardModalOpen(true);
    if (positions.length === 0) {
      try {
        const list = await matchingApi.listPositions();
        setPositions(list);
      } catch {
        // ignore
      }
    }
  };

  const handleConfirmOnboard = async () => {
    if (!activeTalent || !onboardDeptId) return;
    setConverting(true);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const updated = await talentApi.update(activeTalent.id, {
        person_status: 'in_service',
        dept_id: Number(onboardDeptId),
        job_id: onboardJobId ? Number(onboardJobId) : null,
      });
      setActiveTalent(updated);
      setOnboardModalOpen(false);
      setActionNotice(
        `已为「${updated.full_name}」办理录用入职，归属「${updated.dept_name ?? '已分配部门'}」${
          updated.job_name ? ` · ${updated.job_name}` : ''
        }，已正式转为在职员工并同步更新档案信息。`,
      );
      void fetchTalents();
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : '办理入职失败');
    } finally {
      setConverting(false);
    }
  };

  const handleOpenLevelModal = () => {
    if (!activeTalent) return;
    const currentIdx = LEVEL_OPTIONS.indexOf(activeTalent.talent_level);
    const nextDefault =
      currentIdx >= 0 && currentIdx < LEVEL_OPTIONS.length - 1
        ? LEVEL_OPTIONS[currentIdx + 1]
        : LEVEL_OPTIONS[Math.max(0, currentIdx - 1)];
    setTargetLevel(nextDefault);
    setLevelModalOpen(true);
  };

  const handleSubmitLevelChange = async () => {
    if (!activeTalent || targetLevel === activeTalent.talent_level) return;
    setSubmittingLevel(true);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const prevLevel = activeTalent.talent_level;
      const updated = await talentApi.update(activeTalent.id, {
        talent_level: targetLevel,
      });
      setActiveTalent(updated);
      setLevelModalOpen(false);
      setActionHasApprovalJump(true);
      setActionNotice(
        user?.role_code === 'hr'
          ? `已提交「${activeTalent.full_name}」职级调整申请（${prevLevel} → ${targetLevel}）。按政企“经办与复核分离”门禁，原档案保持 ${prevLevel} 不变，需切换【管理决策层（exec_demo）】或【系统管理员（admin_demo）】账号复核批准后生效。`
          : `已提交「${activeTalent.full_name}」职级调整申请（${prevLevel} → ${targetLevel}）。按“经办与复核分离（禁止自审自批）”门禁，请切换【管理决策层（exec_demo）】账号完成异人复核批准。`,
      );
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
      setActionNotice(
        err instanceof Error ? err.message : '提交职级调整申请失败',
      );
    } finally {
      setSubmittingLevel(false);
    }
  };

  const handleSoftDelete = async (talentId: number) => {
    setDeletingTalent(true);
    try {
      await talentApi.remove(talentId);
      setConfirmDeleteOpen(false);
      setDetailOpen(false);
      setSelectedIds((prev) => prev.filter((i) => i !== talentId));
      void fetchTalents();
    } catch {
      // ignore
    } finally {
      setDeletingTalent(false);
    }
  };

  const handleBatchSoftDelete = async () => {
    if (selectedIds.length === 0) return;
    setBatchDeleting(true);
    setPageNotice(null);
    const targetIds = [...selectedIds];
    try {
      const results = await Promise.allSettled(
        targetIds.map((id) => talentApi.remove(id)),
      );
      const succeededIds: number[] = [];
      const failedIds: number[] = [];
      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          succeededIds.push(targetIds[idx]);
        } else {
          failedIds.push(targetIds[idx]);
        }
      });
      setConfirmBatchDeleteOpen(false);
      setSelectedIds(failedIds);
      if (activeTalent && succeededIds.includes(activeTalent.id)) {
        setDetailOpen(false);
        setActiveTalent(null);
      }
      void fetchTalents();
      if (failedIds.length === 0) {
        setPageNotice({
          tone: 'success',
          text: `已一键删除 ${succeededIds.length} 份人才档案，并同步更新智能检索库。`,
        });
      } else {
        setPageNotice({
          tone: 'danger',
          text: `已删除 ${succeededIds.length} 份档案，另有 ${failedIds.length} 份删除失败，请重试。`,
        });
      }
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    setUploadError(null);
    if (picked.length > 20) {
      setUploadError('单次批量上传最多支持 20 份简历，请分批上传。');
      return;
    }
    setUploadFiles(picked);
  };

  const handleUploadSubmit = async () => {
    if (uploadFiles.length === 0) {
      setUploadError(
        '请先选择至少 1 份简历文件（PDF / Word / TXT / 扫描图片）',
      );
      return;
    }
    const pickedFiles = [...uploadFiles];
    setUploadFiles([]);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    await startGlobalUpload(pickedFiles, uploadStatus, uploadDeptId);
  };

  const handleSimulateDuplicateUpload = () => {
    const fakeDupFile = new File(
      ['张伟 数字化研发部 高级工程师 6.5年经验'],
      '张伟_2026最新履历补充版.pdf',
      { type: 'application/pdf' },
    );
    setUploadFiles([fakeDupFile]);
    setUploadError(null);
  };

  const visibleTalents = talents;

  const allVisibleSelected = useMemo(() => {
    return (
      visibleTalents.length > 0 &&
      visibleTalents.every((t) => selectedIds.includes(t.id))
    );
  }, [selectedIds, visibleTalents]);

  const toggleSelectAllVisible = useCallback(() => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleTalents.map((t) => t.id));
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        visibleTalents.forEach((t) => next.add(t.id));
        return Array.from(next);
      });
    }
  }, [allVisibleSelected, visibleTalents]);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: 'select',
        header: () => (
          <button
            type="button"
            aria-label={allVisibleSelected ? '取消全选当前页' : '全选当前页'}
            onClick={toggleSelectAllVisible}
            className={cn(
              'flex h-4.5 w-4.5 cursor-pointer items-center justify-center rounded-sm border transition-all duration-150',
              allVisibleSelected
                ? 'border-accent bg-accent text-on-accent shadow-xs'
                : 'border-border-strong bg-surface hover:border-accent',
            )}
          >
            {allVisibleSelected && (
              <Check className="h-3 w-3 stroke-[2.75]" aria-hidden="true" />
            )}
          </button>
        ),
        cell: ({ row }) => {
          const id = row.original.id;
          const checked = selectedIds.includes(id);
          return (
            <button
              type="button"
              role="checkbox"
              aria-checked={checked}
              aria-label={`选择 ${row.original.full_name}`}
              onClick={(e) => {
                e.stopPropagation();
                toggleSelectRow(id);
              }}
              className="group/chk -m-2 flex cursor-pointer items-center justify-center p-2"
            >
              <span
                className={cn(
                  'flex h-4.5 w-4.5 items-center justify-center rounded-sm border transition-all duration-150',
                  checked
                    ? 'scale-105 border-accent bg-accent text-on-accent shadow-xs'
                    : 'border-border-strong bg-surface group-hover/chk:border-accent group-hover/chk:bg-accent-subtle',
                )}
              >
                <motion.span
                  initial={false}
                  animate={{ scale: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 28 }}
                  className="flex items-center justify-center"
                >
                  <Check className="h-3 w-3 stroke-[2.75]" aria-hidden="true" />
                </motion.span>
              </span>
            </button>
          );
        },
      }),
      columnHelper.accessor('full_name', {
        header: '人才档案',
        cell: ({ row }) => {
          const t = row.original;
          return (
            <TalentIdentityCell
              talent={t}
              avgScore={computeAvgRadar(t.radar_scores)}
              onOpenDetail={(id) => void handleOpenDetail(id)}
            />
          );
        },
      }),
      columnHelper.accessor('dept_name', {
        header: '部门与在岗岗位',
        cell: ({ row }) => (
          <div className="min-w-[124px]">
            <div className="text-[13px] font-medium text-primary">
              {row.original.job_name ?? '待定岗'}
            </div>
            <div className="mt-0.5 text-xs text-muted">
              {row.original.dept_name ?? '公共人才池'}
            </div>
          </div>
        ),
      }),
      columnHelper.accessor('talent_level', {
        header: '职级 / 潜力',
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 whitespace-nowrap tabular-nums">
            <span
              className={cn(
                'inline-flex h-6 shrink-0 items-center rounded-md px-2 font-mono text-xs font-bold whitespace-nowrap',
                row.original.talent_level === 'L4' ||
                  row.original.talent_level === 'L5'
                  ? 'bg-inverse text-on-inverse'
                  : row.original.talent_level === 'L3'
                    ? 'bg-accent-subtle text-accent'
                    : 'bg-subtle text-secondary',
              )}
            >
              {row.original.talent_level}
            </span>
            <Badge
              tone={
                row.original.potential_grade === 'A' ? 'warning' : 'neutral'
              }
              className="shrink-0 whitespace-nowrap text-[11px]"
            >
              潜力 {row.original.potential_grade}
            </Badge>
          </div>
        ),
      }),
      columnHelper.display({
        id: 'radar_avg',
        header: '六维均分',
        cell: ({ row }) => {
          const avg = computeAvgRadar(row.original.radar_scores);
          if (avg === null) return <span className="text-xs text-muted">暂无评估</span>;
          return (
            <div className="flex min-w-[96px] items-center gap-2">
              <span className="w-6 shrink-0 font-mono text-xs font-bold text-primary tabular-nums">
                {avg}
              </span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-subtle">
                <div
                  className={cn(
                    'h-full rounded-full',
                    avg >= 85 ? 'table-bar-grad-hi' : 'table-bar-grad',
                  )}
                  style={{ width: `${Math.min(100, avg)}%` }}
                />
              </div>
            </div>
          );
        },
      }),
      columnHelper.display({
        id: 'skills',
        header: 'AI 核心技能标签',
        cell: ({ row }) => {
          const skills = row.original.profile_tags?.skills ?? [];
          return (
            <div className="flex max-w-[240px] flex-nowrap items-center gap-1 overflow-hidden">
              {skills.slice(0, 2).map((s) => (
                <span
                  key={s}
                  className="inline-flex max-w-[96px] truncate items-center rounded-full border border-border bg-elevated px-2 py-0.5 text-[11px] font-medium whitespace-nowrap text-secondary"
                  title={s}
                >
                  {s}
                </span>
              ))}
              {skills.length > 2 && (
                <span
                  className="shrink-0 rounded-full bg-accent-subtle px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-accent tabular-nums"
                  title={skills.slice(2).join('、')}
                >
                  +{skills.length - 2}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('phone', {
        header: '脱敏联系',
        cell: (info) => (
          <span className="font-mono text-xs whitespace-nowrap text-muted tabular-nums">
            {info.getValue() ?? '-'}
          </span>
        ),
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <span className="block text-right">画像</span>,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handleOpenDetail(row.original.id);
              }}
              className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-border bg-surface px-2.5 py-1 text-xs font-medium whitespace-nowrap text-primary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent active:scale-95"
            >
              <span>全景画像</span>
              <ArrowUpRight className="h-3 w-3 shrink-0" />
            </button>
          </div>
        ),
      }),
    ],
    [
      allVisibleSelected,
      handleOpenDetail,
      selectedIds,
      toggleSelectAllVisible,
      toggleSelectRow,
    ],
  );

  const table = useReactTable({
    data: visibleTalents,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const kpiStats = {
    total: globalSnapshot?.total ?? '—',
    inService: globalSnapshot?.in_service ?? '—',
    candidates: globalSnapshot?.candidate_pool ?? '—',
    backbone: globalSnapshot?.core ?? '—',
    highPot: globalSnapshot?.core_high_potential ?? '—',
  };

  const selectedTalentsList = useMemo(() => {
    return selectedIds.map((id) => ({
      id,
      name:
        talentNameMap[id] ??
        talents.find((t) => t.id === id)?.full_name ??
        `档案#${id}`,
    }));
  }, [selectedIds, talentNameMap, talents]);

  const ragTargetNames = useMemo(() => {
    return ragTargetIds
      .map(
        (id) =>
          talentNameMap[id] ??
          talents.find((t) => t.id === id)?.full_name ??
          `档案#${id}`,
      )
      .join('、');
  }, [ragTargetIds, talentNameMap, talents]);

  const activeFilterCount = [
    keyword,
    deptId,
    personStatus,
    education,
    level,
    onlyCoreHighPot ? 'core' : '',
  ].filter(Boolean).length;

  return (
    <div className="min-w-0 space-y-3.5 pb-16">
      {/* 1. 高管四栏 KPI 浮岛读数带（支持微浮交互与一键联动筛选） */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          {
            key: 'all',
            label: '在库数字人才',
            value: kpiStats.total,
            unit: '人',
            sub: `覆盖 ${globalSnapshot?.departments.filter((d) => d.dept_id != null).length ?? '—'} 个核心部门`,
            icon: Users,
            tone: 'accent' as const,
            active: !personStatus && !onlyCoreHighPot && !level,
            onClick: () => {
              setPersonStatus('');
              setOnlyCoreHighPot(false);
              setLevel('');
            },
          },
          {
            key: 'in_service',
            label: '内部在职员工',
            value: kpiStats.inService,
            unit: '人',
            sub: '查看内部在职人才档案',
            icon: UserCheck,
            tone: 'success' as const,
            active: personStatus === 'in_service' && !onlyCoreHighPot,
            onClick: () => {
              setOnlyCoreHighPot(false);
              setPersonStatus((prev) => (prev === 'in_service' ? '' : 'in_service'));
            },
          },
          {
            key: 'candidate_pool',
            label: '外部储备候选池',
            value: kpiStats.candidates,
            unit: '人',
            sub: '查看外部储备人才档案',
            icon: Briefcase,
            tone: 'neutral' as const,
            active: personStatus === 'candidate_pool' && !onlyCoreHighPot,
            onClick: () => {
              setOnlyCoreHighPot(false);
              setPersonStatus((prev) =>
                prev === 'candidate_pool' ? '' : 'candidate_pool',
              );
            },
          },
          {
            key: 'core',
            label: 'L3 及以上人才',
            value: kpiStats.backbone,
            unit: '人',
            sub: `其中 A 级高潜骨干 ${kpiStats.highPot} 人`,
            icon: Layers,
            tone: 'warning' as const,
            active: onlyCoreHighPot,
            onClick: () => {
              setLevel('');
              setPersonStatus('');
              setOnlyCoreHighPot((prev) => !prev);
            },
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
              {/* 顶部微光强调条（悬停或激活时丝滑展开） */}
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
                <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                  <span>{item.label}</span>
                  {item.active && item.key !== 'all' && (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                  )}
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
                    {item.active && item.key !== 'all' ? '已筛选' : '筛选'}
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

      {/* 2. 启脉 3D 思考光球语义搜人命令坞 + 批量简历解析入口 */}
      <div>
        <AiThinkingOrbInput
          value={semanticQuery}
          onChange={setSemanticQuery}
          onSubmit={(q) => void handleSemanticSearch(q)}
          onClearResults={() => {
            setSemanticQuery('');
            setSemanticHits(null);
            setSemanticError(null);
          }}
          loading={semanticLoading}
          celebrating={celebrating}
          resultCount={semanticHits ? semanticHits.length : null}
          examples={SEMANTIC_EXAMPLES}
          inputRef={searchInputRef}
          canUpload={canEdit}
          uploading={uploading}
          uploadProgress={uploadProgress}
          onOpenUpload={() => {
            if (!uploading) {
              setUploadError(null);
            }
            setUploadOpen(true);
          }}
        />

        {semanticError && (
          <div className="mt-3">
            <ErrorState
              message={semanticError}
              onRetry={() => void handleSemanticSearch()}
            />
          </div>
        )}

        {/* 语义召回高质感卡片区（带光学圆环相似度） */}
        <AnimatePresence>
          {semanticHits !== null && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="mt-3 rounded-xl border border-border bg-surface p-3.5 shadow-island"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                  <Sparkles className="h-3.5 w-3.5 text-accent" />
                  <span>
                    智能语义匹配结果（按相关度降序 · 共{' '}
                    <span className="font-mono text-accent tabular-nums">
                      {semanticHits.length}
                    </span>{' '}
                    人）
                  </span>
                </div>
                <span className="text-xs text-muted">
                  点击卡片查看全景画像
                </span>
              </div>

              {semanticHits.length === 0 ? (
                <EmptyState
                  title="未检索到符合该语义条件的人才"
                  description="可适当放宽学历或部门筛选条件，或上传新的候选人简历。"
                />
              ) : (
                <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {semanticHits.map((hit, idx) => (
                    <motion.div
                      key={hit.talent.id}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{
                        duration: 0.24,
                        delay: idx * 0.05,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      onClick={() => void handleOpenDetail(hit.talent.id)}
                      className="group flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-border bg-elevated p-4 transition-all duration-150 hover:-translate-y-0.5 hover:border-border-accent hover:bg-surface hover:shadow-float"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-primary group-hover:text-accent">
                            {hit.talent.full_name}
                          </span>
                          <span className="rounded-md bg-inverse px-1.5 py-0.5 font-mono text-[11px] font-bold text-on-inverse">
                            {hit.talent.talent_level}
                          </span>
                          <span className="truncate text-xs text-secondary">
                            {hit.talent.dept_name ?? '公共人才池'} ·{' '}
                            {hit.talent.job_name ?? '待定岗'}
                          </span>
                        </div>
                        <div className="mt-2 space-y-1 text-xs leading-relaxed text-secondary">
                          {hit.matched_highlights.slice(0, 2).map((hl, i) => (
                            <p key={i} className="line-clamp-2">
                              {hl}
                            </p>
                          ))}
                        </div>
                      </div>
                      <ScoreRing
                        score={hit.similarity_score}
                        size={58}
                        strokeWidth={5}
                        label="相关度"
                      />
                    </motion.div>
                  ))}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* 2.5 后台解析实时进度条 / 完成结果通知横幅 */}
      {uploading && !uploadOpen && uploadProgress && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-accent bg-accent-subtle/60 px-4 py-3 shadow-island">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-2 font-semibold text-accent">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                AI 正在后台解析简历…
              </span>
              <span className="font-mono text-secondary tabular-nums">
                已处理 {uploadProgress.done + uploadProgress.failed} /{' '}
                {uploadProgress.total} 份（
                {Math.min(
                  100,
                  Math.round(
                    ((uploadProgress.done + uploadProgress.failed) /
                      Math.max(1, uploadProgress.total)) *
                      100,
                  ),
                )}
                %）
              </span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
              <motion.div
                className="h-full rounded-full bg-accent"
                initial={{ width: 0 }}
                animate={{
                  width: `${Math.max(
                    4,
                    Math.min(
                      100,
                      Math.round(
                        ((uploadProgress.done + uploadProgress.failed) /
                          Math.max(1, uploadProgress.total)) *
                          100,
                      ),
                    ),
                  )}%`,
                }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
              />
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setUploadOpen(true)}
          >
            查看解析详情
          </Button>
        </div>
      )}

      {uploadBanner && !uploading && (
        <div
          className={cn(
            'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs shadow-island',
            uploadBanner.tone === 'success' &&
              'border-border bg-status-success-bg text-status-success',
            uploadBanner.tone === 'warning' &&
              'border-border bg-status-warning-bg text-status-warning',
            uploadBanner.tone === 'danger' &&
              'border-border bg-status-danger-bg text-status-danger',
          )}
        >
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            {uploadBanner.tone === 'success' ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-semibold">{uploadBanner.title}</div>
              <p className="mt-0.5 opacity-90">{uploadBanner.detail}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {uploadBanner.hitlCount > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => navigate('/approvals')}
              >
                前往审批中心
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setUploadOpen(true)}
            >
              查看明细
            </Button>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={dismissUploadBanner}
              className="cursor-pointer rounded-md p-1 opacity-70 transition-opacity hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {pageNotice && (
        <div
          className={cn(
            'flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-2.5 text-xs font-medium shadow-island',
            pageNotice.tone === 'success'
              ? 'bg-status-success-bg text-status-success'
              : 'bg-status-danger-bg text-status-danger',
          )}
        >
          <span className="inline-flex items-center gap-2">
            {pageNotice.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            )}
            {pageNotice.text}
          </span>
          <button
            type="button"
            aria-label="关闭提示"
            onClick={() => setPageNotice(null)}
            className="cursor-pointer rounded-md p-1 opacity-70 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* 3. 高工艺人才台账浮岛（弹簧状态分段 + 多选批量 RAG 操作条 + 舒展表格） */}
      <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
        {/* 筛选顶栏 */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-4 py-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* 弹簧滑块身份筛选器（高对比光学钴蓝滑块 + 弹性过渡 + 实时人数） */}
            <LayoutGroup id="talent-status-tabs">
              <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
                {STATUS_TABS.map((tab) => {
                  const active = personStatus === tab.value;
                  const tabCount =
                    tab.value === ''
                      ? kpiStats.total
                      : tab.value === 'in_service'
                        ? kpiStats.inService
                        : kpiStats.candidates;
                  return (
                    <button
                      key={tab.value || 'all'}
                      type="button"
                      onClick={() => setPersonStatus(tab.value)}
                      className={cn(
                        'relative inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                        active
                          ? 'text-on-accent'
                          : 'text-secondary hover:text-primary',
                      )}
                    >
                      {active && (
                        <motion.span
                          layoutId="talent-status-pill"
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
                          'relative z-10 rounded-full px-1.5 py-0.2 font-mono text-[10.5px] tabular-nums',
                          active
                            ? 'bg-surface/20 text-on-accent'
                            : 'bg-surface/80 text-muted',
                        )}
                      >
                        {tabCount}
                      </span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>

            <Input
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              placeholder="按姓名筛选…"
              className="h-8 w-48 text-xs"
            />
            <Select
              aria-label="按部门筛选"
              value={deptId}
              onChange={(e) => setDeptId(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="">全部部门</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dept_name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="按学历筛选"
              value={education}
              onChange={(e) => setEducation(e.target.value)}
              className="h-8 text-xs"
            >
              <option value="">全部学历</option>
              {EDUCATION_OPTIONS.map((edu) => (
                <option key={edu} value={edu}>
                  {edu}
                </option>
              ))}
            </Select>
            <Select
              aria-label="按职级筛选"
              value={level}
              onChange={(e) => { setOnlyCoreHighPot(false); setLevel(e.target.value); }}
              className="h-8 text-xs"
            >
              <option value="">全部职级</option>
              {LEVEL_OPTIONS.map((lvl) => (
                <option key={lvl} value={lvl}>
                  {lvl}
                </option>
              ))}
            </Select>

            {onlyCoreHighPot && (
              <Badge tone="warning" className="gap-1">
                L3+ 核心骨干
                <button
                  type="button"
                  aria-label="取消 L3+ 核心骨干筛选"
                  onClick={() => setOnlyCoreHighPot(false)}
                  className="ml-0.5 cursor-pointer hover:opacity-75"
                >
                  <X className="h-3 w-3" />
                </button>
              </Badge>
            )}

            {activeFilterCount > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setKeyword('');
                  setDeptId('');
                  setPersonStatus('');
                  setEducation('');
                  setLevel('');
                  setOnlyCoreHighPot(false);
                }}
              >
                重置（{activeFilterCount}）
              </Button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {refreshing && (
              <Loader2
                className="h-3.5 w-3.5 animate-spin text-accent"
                aria-label="正在刷新列表"
              />
            )}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setOrgReviewDrawerOpen(true)}
            >
              <Building2 className="h-3.5 w-3.5 text-accent" />
              组织编制与盘点
            </Button>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setTagsDrawerOpen(true)}
            >
              <Tag className="h-3.5 w-3.5 text-accent" />
              标签治理
            </Button>
            {selectedIds.length > 0 && (
              <Badge tone="accent" className="font-mono tabular-nums">
                已勾选 {selectedIds.length} 人
              </Badge>
            )}
            <span className="font-mono text-xs text-muted tabular-nums">
              共 {totalRows} 条记录
            </span>
          </div>
        </div>

        {/* 勾选后的表顶过渡提示条（与底部深曜石悬浮命令坞联动） */}
        <AnimatePresence initial={false}>
          {selectedIds.length > 0 && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ type: 'spring', stiffness: 360, damping: 28 }}
              className="overflow-hidden border-b border-border-accent bg-accent-subtle"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-accent">
                  <span>
                    已选中{' '}
                    <span className="font-mono tabular-nums">
                      {selectedIds.length}
                    </span>{' '}
                    位人才
                  </span>
                  <span className="font-normal text-secondary">
                    · 勾选 2～3 人可对比画像，AI 研判最多支持 10 人
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedIds([])}
                  >
                    取消勾选
                  </Button>
                  {canEdit && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setConfirmBatchDeleteOpen(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      一键批量删除（{selectedIds.length}）
                    </Button>
                  )}
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={selectedIds.length > 10} onClick={() => handleOpenRag(selectedIds)}
                  >
                    <MessageSquareText className="h-3.5 w-3.5" />
                    {selectionAction}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 人才台账数据表 */}
        {loading ? (
          <div className="space-y-2.5 p-5">
            <SkeletonBlock className="h-11 w-full rounded-lg" />
            <SkeletonBlock className="h-14 w-full rounded-lg" />
            <SkeletonBlock className="h-14 w-full rounded-lg" />
            <SkeletonBlock className="h-14 w-full rounded-lg" />
          </div>
        ) : errorMsg ? (
          <div className="p-5">
            <ErrorState message={errorMsg} onRetry={() => void fetchTalents()} />
          </div>
        ) : visibleTalents.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="当前筛选条件下暂无人才档案"
              description="请尝试调整部门/职级筛选，或点击上方批量上传简历进行 AI 自动建模入库。"
              actionLabel="重置全部筛选"
              onAction={() => {
                setKeyword('');
                setDeptId('');
                setPersonStatus('');
                setEducation('');
                setLevel('');
                setOnlyCoreHighPot(false);
              }}
            />
          </div>
        ) : (
          <div
            className={cn(
              'max-h-[600px] w-full overflow-auto transition-opacity duration-200',
              refreshing && 'opacity-65',
            )}
          >
            <table className="w-full border-collapse text-left text-sm">
              <thead className="sticky top-0 z-10 bg-elevated/95 backdrop-blur-xs">
                {table.getHeaderGroups().map((hg) => (
                  <tr
                    key={hg.id}
                    className="border-b border-border text-xs font-semibold text-secondary"
                  >
                    {hg.headers.map((header) => (
                      <th
                        key={header.id}
                        className="px-3 py-2.5 whitespace-nowrap"
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-border">
                {table.getRowModel().rows.map((row) => {
                  const isChecked = selectedIds.includes(row.original.id);
                  return (
                    <tr
                      key={row.id}
                      onClick={() => void handleOpenDetail(row.original.id)}
                      className={cn(
                        'cursor-pointer transition-colors duration-150 hover:bg-elevated',
                        isChecked && 'bg-accent-subtle/60',
                      )}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className="px-3 py-2.5 align-middle"
                        >
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {!loading && !errorMsg && totalRows > 0 && (
          <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-3 text-xs text-secondary">
            <span className="tabular-nums">
              第 {(pageNumber - 1) * pageSize + 1}–{Math.min(pageNumber * pageSize, totalRows)} 条，共 {totalRows} 条
            </span>
            <div className="flex items-center gap-3">
              <Select aria-label="每页条数" value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))}>
                {[20, 50, 100].map((size) => <option key={size} value={size}>每页 {size} 条</option>)}
              </Select>
              <Button size="sm" variant="secondary" disabled={refreshing || pageNumber <= 1} onClick={() => setPageNumber(pageNumber - 1)}>上一页</Button>
              <span className="shrink-0 tabular-nums">{pageNumber} / {pageCount}</span>
              <Button size="sm" variant="secondary" disabled={refreshing || pageNumber >= pageCount} onClick={() => setPageNumber(pageNumber + 1)}>下一页</Button>
            </div>
          </div>
        )}
      </div>

      {/* 勾选后从底部平滑弹出的深曜石多候选人 RAG 悬浮命令坞（滚动到任意行都立即可见） */}
      <AnimatePresence>
        {selectedIds.length > 0 && (
          <motion.div
            initial={{ y: 76, opacity: 0, scale: 0.94 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 68, opacity: 0, scale: 0.95 }}
            transition={{ type: 'spring', stiffness: 340, damping: 24, mass: 0.9 }}
            className="floating-obsidian-dock fixed bottom-6 left-1/2 z-40 flex max-w-[94vw] -translate-x-1/2 flex-nowrap items-center gap-3 rounded-xl px-4 py-2.5 whitespace-nowrap"
          >
            <div className="flex shrink-0 items-center gap-2">
              <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-accent px-2 font-mono text-xs font-bold text-on-accent tabular-nums">
                {selectedIds.length}
              </span>
              <span className="text-xs font-semibold whitespace-nowrap text-on-inverse">
                位已选人才
              </span>
            </div>

            <div className="hidden shrink-0 items-center gap-1.5 md:flex">
              <AnimatePresence initial={false}>
                {selectedTalentsList.slice(0, 2).map((item) => (
                  <motion.span
                    key={item.id}
                    initial={{ scale: 0.8, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.75, opacity: 0 }}
                    transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                    className="sidebar-user-card inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11.5px] font-medium whitespace-nowrap text-on-inverse"
                  >
                    <span className="max-w-[72px] truncate">{item.name}</span>
                    <button
                      type="button"
                      aria-label={`移除 ${item.name}`}
                      onClick={() => toggleSelectRow(item.id)}
                      className="shrink-0 cursor-pointer opacity-70 transition-opacity hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </motion.span>
                ))}
              </AnimatePresence>
              {selectedTalentsList.length > 2 && (
                <span className="shrink-0 font-mono text-[11.5px] whitespace-nowrap text-on-inverse/80 tabular-nums">
                  +{selectedTalentsList.length - 2}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 border-l border-border-strong pl-3">
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="sidebar-btn-subtle cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors"
              >
                取消勾选
              </button>
              {canEdit && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setConfirmBatchDeleteOpen(true)}
                  className="whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  一键删除（{selectedIds.length}）
                </Button>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={selectedIds.length > 10} onClick={() => handleOpenRag(selectedIds)}
                className="whitespace-nowrap"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                {selectionAction}
              </Button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 右侧宽幅人才数字画像抽屉 */}
      <SlideOverDrawer
        open={detailOpen}
        onClose={() => {
          setConfirmDeleteOpen(false);
          setDetailOpen(false);
        }}
        title="人才全景画像"
        subtitle={activeTalent ? '档案更新于 ' + activeTalent.updated_at.slice(0, 10) : undefined}
        widthClass="max-w-5xl"
        footer={
          activeTalent ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenRag([activeTalent.id])}
                >
                  <MessageSquareText className="h-3.5 w-3.5 text-accent" />
                  针对此人发起 AI 深度研判
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setHistoryDrawerOpen(true)}
                >
                  <History className="h-3.5 w-3.5 text-accent" />
                  画像历史与版本
                </Button>
                {canEdit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleOpenLevelModal}
                  >
                    <Award className="h-3.5 w-3.5 text-accent" />
                    申请调整职级
                  </Button>
                )}
                {canEdit && activeTalent.person_status === 'candidate_pool' && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={converting}
                    onClick={() => void handleOpenOnboardModal()}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    办理录用入职
                  </Button>
                )}
              </div>

              {canEdit && (
                <div className="flex items-center gap-1.5">
                  {confirmDeleteOpen ? (
                    <div className="flex items-center gap-1.5 rounded-lg border border-status-danger/30 bg-status-danger-bg px-2.5 py-1">
                      <span className="text-[11px] font-medium text-status-danger">
                        确认删除该人才档案？
                      </span>
                      <button
                        type="button"
                        disabled={deletingTalent}
                        onClick={() => setConfirmDeleteOpen(false)}
                        className="cursor-pointer rounded-sm bg-surface px-2 py-0.5 text-[11px] text-secondary hover:text-primary"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={deletingTalent}
                        onClick={() => void handleSoftDelete(activeTalent.id)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-sm bg-status-danger px-2 py-0.5 text-[11px] font-semibold text-on-accent"
                      >
                        {deletingTalent && (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        )}
                        确认删除
                      </button>
                    </div>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
                      onClick={() => setConfirmDeleteOpen(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      删除档案
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : undefined
        }
      >
        {detailLoading ? (
          <div className="space-y-4">
            <SkeletonBlock className="h-24 w-full rounded-xl" />
            <SkeletonBlock className="h-64 w-full rounded-xl" />
            <SkeletonBlock className="h-32 w-full rounded-xl" />
          </div>
        ) : !activeTalent ? (
          <ErrorState message="无法加载人才画像" onRetry={() => { if (detailId) void handleOpenDetail(detailId); }} />
        ) : (
          <div className="space-y-5">
            {actionNotice && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-success-bg px-4 py-3 text-xs font-medium text-status-success">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{actionNotice}</span>
                </div>
                {actionHasApprovalJump && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDetailOpen(false);
                      navigate('/approvals');
                    }}
                  >
                    前往审批中心查看
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            )}

            <TalentProfile key={activeTalent.id} person={activeTalent} />
          </div>
        )}
      </SlideOverDrawer>

      {/* 批量上传简历与异步进度抽屉 */}
      <SlideOverDrawer
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="多格式简历批量上传与智能查重解析"
        subtitle="支持 PDF / Word(.docx) / TXT / 扫描件图片（单次 <= 20 份，单文件 <= 20MB）"
        widthClass="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>
              关闭
            </Button>
            <Button
              variant="primary"
              loading={uploading}
              onClick={() => void handleUploadSubmit()}
            >
              开始 AI 解析入库
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                导入人才身份归类
              </label>
              <Select
                className="w-full"
                value={uploadStatus}
                onChange={(e) =>
                  setUploadStatus(e.target.value as PersonStatus)
                }
              >
                <option value="candidate_pool">外部储备候选人</option>
                <option value="in_service">在职员工档案更新</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                默认归属 / 意向部门（可选）
              </label>
              <Select
                className="w-full"
                value={uploadDeptId}
                onChange={(e) => setUploadDeptId(e.target.value)}
              >
                <option value="">暂不指定（先入公共人才池）</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dept_name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-[11.5px] leading-relaxed text-secondary">
            多岗位混合简历建议保持
            <span className="font-semibold text-primary">「暂不指定」</span>
            ，由 AI 自动提取技能画像与推荐适配岗位先入公共候选人池，后续在「人岗匹配」按
            JD 精准分配；仅单部门专场或在职员工导入时再指定默认部门。
          </p>

          <div className="rounded-xl border border-dashed border-border-strong bg-elevated p-6 text-center">
            <FileUp className="mx-auto h-7 w-7 text-accent" />
            <div className="mt-2 text-sm font-semibold text-primary">
              选择本地多格式简历文件（支持多选）
            </div>
            <p className="mt-1 text-xs text-secondary">
              发现与在库档案高度相似或同名履历时，系统将自动挂起生成合并审批草稿，绝不静默覆盖原记录。
            </p>
            <div className="mt-3.5 flex flex-wrap items-center justify-center gap-2">
              <label className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-primary hover:bg-subtle">
                浏览本地文件
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
                  className="sr-only"
                  onChange={handleFileChange}
                />
              </label>
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSimulateDuplicateUpload}
              >
                装填演示样本（触发张伟查重挂起）
              </Button>
            </div>
          </div>

          {uploadFiles.length > 0 && (
            <div className="space-y-1.5 rounded-xl border border-border bg-surface p-3.5">
              <div className="text-xs font-medium text-secondary">
                待上传队列（
                <span className="font-mono tabular-nums">
                  {uploadFiles.length}
                </span>{' '}
                份）
              </div>
              <div className="max-h-40 space-y-1 overflow-y-auto pr-1">
                {uploadFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${idx}`}
                    className="flex items-center justify-between text-xs text-primary"
                  >
                    <span className="truncate">{f.name}</span>
                    <span className="font-mono text-muted tabular-nums">
                      {(f.size / 1024).toFixed(1)} KB
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {uploadError && (
            <ErrorState title="上传校验未通过" message={uploadError} />
          )}

          {/* 任务进度回查（支持切页、刷新后按任务编号复核解析状态） */}
          <div className="space-y-2.5 rounded-xl border border-border bg-surface p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-primary">
                按任务编号回查解析进度
              </span>
              <span className="text-[11px] text-muted">
                切页或刷新后可继续追踪当前解析批次
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Input
                aria-label="上传任务编号"
                value={recoveryTaskInput}
                onChange={(e) => setRecoveryTaskInput(e.target.value)}
                placeholder="输入任务编号（例如 task-20261216-01）"
                className="h-8 flex-1 font-mono text-xs"
              />
              <Button
                variant="secondary"
                size="sm"
                loading={recoveringTask}
                onClick={() => void handleRecoverUploadTask()}
              >
                <RefreshCw className="h-3 w-3" />
                回查进度
              </Button>
            </div>

            {recoveryAuthRevoked && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-status-danger"
              >
                <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{recoveryAuthRevoked}</span>
              </div>
            )}

            {recoveryError && (
              <ErrorState
                message={recoveryError}
                onRetry={() => void handleRecoverUploadTask()}
              />
            )}

            {/* 本人近期解析任务列表（GET /api/v1/talents/tasks，支持刷新/重登找回） */}
            {!recoveryAuthRevoked &&
              (loadingRecentTasks ? (
                <SkeletonBlock className="h-12 w-full rounded-lg" />
              ) : recentUploadTasks.length > 0 ? (
                <div className="space-y-1.5 rounded-lg border border-border bg-elevated/60 p-2.5">
                  <div className="flex items-center justify-between text-[11px] font-medium text-secondary">
                    <span>本人近期解析批次（{recentUploadTasks.length}）</span>
                    <button
                      type="button"
                      onClick={() => void loadRecentUploadTasks()}
                      className="cursor-pointer text-accent hover:underline"
                    >
                      刷新列表
                    </button>
                  </div>
                  <div className="max-h-32 space-y-1 overflow-y-auto pr-1">
                    {recentUploadTasks.map((task) => (
                      <div
                        key={task.task_id}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate font-mono font-medium text-primary tabular-nums">
                            {task.task_id}
                          </div>
                          <div className="font-mono text-muted tabular-nums">
                            共 {task.total} 份 · 完成 {task.done} · 待审 {task.hitl_count} · 失败 {task.failed}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <Badge
                            tone={
                              task.status === 'completed' ? 'success' : 'accent'
                            }
                          >
                            {task.status === 'completed' ? '已完成' : '解析中'}
                          </Badge>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setRecoveryTaskInput(task.task_id);
                              void handleRecoverUploadTask(task.task_id);
                            }}
                          >
                            查看进度
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null)}

            {recoveredTask && !recoveryAuthRevoked && (
              <div className="space-y-2 rounded-lg border border-border bg-elevated p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-primary tabular-nums">
                    任务 {recoveredTask.task_id}
                  </span>
                  <Badge
                    tone={
                      recoveredTask.status === 'completed'
                        ? 'success'
                        : 'accent'
                    }
                  >
                    {recoveredTask.status === 'completed'
                      ? '已处理完成'
                      : '后台解析中'}
                  </Badge>
                </div>
                <div className="font-mono text-[11px] text-secondary tabular-nums">
                  共 {recoveredTask.total} 份 · 已完成 {recoveredTask.done} · 待审查重{' '}
                  {recoveredTask.hitl_count} · 失败 {recoveredTask.failed}
                </div>
                {recoveredTask.hitl_count > 0 && (
                  <p className="text-[11px] text-status-warning">
                    存在疑似重复档案已转审批中心；审批通过不等于自动生效，须待版本化回执执行完成。
                  </p>
                )}
                {recoveredTask.items.length > 0 && (
                  <div className="max-h-36 space-y-1 overflow-y-auto pr-1">
                    {recoveredTask.items.map((item, idx) => (
                      <div
                        key={`rec-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[11.5px]"
                      >
                        <span className="truncate text-primary">
                          {item.filename}
                        </span>
                        {item.result_status === 'awaiting_approval' ? (
                          <Badge tone="warning">待审批确认合并</Badge>
                        ) : item.result_status === 'completed' ? (
                          <Badge tone="success">已建档入库</Badge>
                        ) : item.result_status === 'failed' ? (
                          <Badge tone="danger">
                            {item.error_msg ?? '解析失败'}
                          </Badge>
                        ) : (
                          <Badge tone="neutral">解析中</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {uploadProgress &&
            (() => {
              const processedCount =
                uploadProgress.done + uploadProgress.failed;
              const createdCount = Math.max(
                0,
                uploadProgress.done - uploadProgress.hitl_count,
              );
              const totalCount = Math.max(1, uploadProgress.total);
              const pct = Math.min(
                100,
                Math.round((processedCount / totalCount) * 100),
              );
              const isCompleted = uploadProgress.status === 'completed';
              const pendingNames = isCompleted
                ? []
                : uploadQueueNames.slice(uploadProgress.items.length);
              const currentFile = pendingNames[0] ?? null;
              const barColorClass = !isCompleted
                ? 'bg-accent'
                : uploadProgress.done === 0 && uploadProgress.failed > 0
                  ? 'bg-status-danger'
                  : uploadProgress.failed > 0 || uploadProgress.hitl_count > 0
                    ? 'bg-status-warning'
                    : 'bg-status-success';

              return (
                <div className="space-y-3 rounded-xl border border-border bg-elevated p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
                      {isCompleted ? (
                        uploadProgress.done === 0 &&
                        uploadProgress.failed > 0 ? (
                          <AlertTriangle className="h-4 w-4 text-status-danger" />
                        ) : (
                          <CheckCircle2 className="h-4 w-4 text-status-success" />
                        )
                      ) : (
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                      )}
                      {isCompleted
                        ? `解析完成（共 ${uploadProgress.total} 份）`
                        : `简历解析进度（已处理 ${processedCount} / ${uploadProgress.total} 份）`}
                    </span>
                    <span className="font-mono font-semibold text-primary tabular-nums">
                      {pct}%
                    </span>
                  </div>

                  {/* 实时进度条 */}
                  <div className="space-y-1.5">
                    <div className="h-2.5 w-full overflow-hidden rounded-full bg-subtle">
                      <motion.div
                        className={cn(
                          'h-full rounded-full transition-colors duration-200',
                          barColorClass,
                        )}
                        initial={{ width: 0 }}
                        animate={{
                          width: `${isCompleted ? 100 : Math.max(4, pct)}%`,
                        }}
                        transition={{
                          duration: 0.35,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-secondary">
                      <span className="truncate">
                        {isCompleted
                          ? '全部文件已处理完毕，人才列表已自动刷新。'
                          : currentFile
                            ? `正在解析：${currentFile}（含图文识别、画像建模与重复核查，约 15~35 秒/份）`
                            : '正在等待后台解析结果返回…'}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        入库 {createdCount} / 查重待审{' '}
                        {uploadProgress.hitl_count} / 失败{' '}
                        {uploadProgress.failed}
                      </span>
                    </div>
                  </div>

                  {/* 完成结果汇总提示条 */}
                  {isCompleted && (
                    <div
                      className={cn(
                        'flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-border px-3 py-2.5 text-xs',
                        uploadProgress.done === 0 && uploadProgress.failed > 0
                          ? 'bg-status-danger-bg text-status-danger'
                          : uploadProgress.failed > 0 ||
                              uploadProgress.hitl_count > 0
                            ? 'bg-status-warning-bg text-status-warning'
                            : 'bg-status-success-bg text-status-success',
                      )}
                    >
                      <span className="font-medium">
                        {uploadProgress.done === 0 && uploadProgress.failed > 0
                          ? `本次 ${uploadProgress.failed} 份简历未能完成解析，请查看下方失败原因。`
                          : `成功入库 ${createdCount} 份${
                              uploadProgress.hitl_count > 0
                                ? `，${uploadProgress.hitl_count} 份疑似重复已转审批`
                                : ''
                            }${
                              uploadProgress.failed > 0
                                ? `，${uploadProgress.failed} 份失败`
                                : ''
                            }。`}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {uploadProgress.hitl_count > 0 && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setUploadOpen(false);
                              navigate('/approvals');
                            }}
                          >
                            前往审批中心
                          </Button>
                        )}
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => {
                            setUploadOpen(false);
                            void fetchTalents();
                          }}
                        >
                          完成并查看人才库
                        </Button>
                      </div>
                    </div>
                  )}

                  {/* 逐份文件解析明细（含解析中与排队态） */}
                  <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
                    {uploadProgress.items.map((item, idx) => (
                      <div
                        key={`done-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs"
                      >
                        <span className="truncate font-medium text-primary">
                          {item.filename}
                        </span>
                        <div className="flex shrink-0 items-center gap-2">
                          {item.result_status === 'awaiting_approval' ? (
                            <>
                              <Badge tone="warning">
                                疑似重复 · 待 HR 确认合并
                              </Badge>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setUploadOpen(false);
                                  navigate('/approvals');
                                }}
                              >
                                前往审批
                              </Button>
                            </>
                          ) : item.result_status === 'completed' ? (
                            <Badge tone="success">已建档入库</Badge>
                          ) : (
                            <Badge tone="danger">
                              {item.error_msg ?? '解析失败'}
                            </Badge>
                          )}
                        </div>
                      </div>
                    ))}
                    {pendingNames.map((fname, idx) => (
                      <div
                        key={`pending-${fname}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface/70 px-3 py-2 text-xs"
                      >
                        <span className="truncate text-secondary">{fname}</span>
                        {idx === 0 ? (
                          <Badge tone="accent">
                            <Loader2 className="mr-1 inline h-3 w-3 animate-spin" />
                            解析中…
                          </Badge>
                        ) : (
                          <Badge tone="neutral">排队等待</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
        </div>
      </SlideOverDrawer>

      {/* 单档案 / 多候选人对比流式 RAG 问答抽屉 */}
      <SlideOverDrawer
        open={ragOpen}
        onClose={() => {
          ragSSE.stopStreaming();
          setRagOpen(false);
        }}
        title={canCompare(ragTargetIds.length) ? '多人画像对比' : ragTargetIds.length === 1 ? '人才档案 AI 研判' : '人才档案 AI 对比研判'}
        subtitle={`研判对象：${ragTargetNames}`}
        widthClass={canCompare(ragTargetIds.length) ? 'max-w-6xl' : 'max-w-2xl'}
      >
        <TalentComparison ids={ragTargetIds}>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-secondary">
              提问指令（基于所选人才真实履历与能力雷达流式作答，不编造事实）
            </label>
            <Textarea
              value={ragQuestion}
              onChange={(e) => setRagQuestion(e.target.value)}
              rows={3}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setRagQuestion('总结核心技术优势、短板弱项及近期培养重点')
                  }
                  className="cursor-pointer rounded-full border border-border bg-elevated px-2.5 py-1 text-secondary hover:border-border-accent hover:text-accent"
                >
                  优劣势与培养重点
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRagQuestion(
                      ragTargetIds.length === 1
                        ? '请结合履历说明推荐岗位的匹配依据和待核实条件'
                        : '若需立即顶岗 AI智能体架构师，谁的综合匹配风险更低？',
                    )
                  }
                  className="cursor-pointer rounded-full border border-border bg-elevated px-2.5 py-1 text-secondary hover:border-border-accent hover:text-accent"
                >
                  {ragTargetIds.length === 1 ? '岗位匹配依据' : '关键岗位顶岗风险比选'}
                </button>
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={ragSSE.isStreaming}
                onClick={handleRunRag}
              >
                发起流式研判
              </Button>
            </div>
          </div>

          <ThinkingStepBar
            currentStep={ragSSE.currentStep}
            stepHistory={ragSSE.stepHistory}
            isStreaming={ragSSE.isStreaming}
            onStop={handleStopRag}
          />

          {ragStopped && !ragSSE.isStreaming && !ragAuthRevoked && (
            <div
              role="status"
              className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs text-status-warning"
            >
              <span>已中断本次研判，当前结论未完整生成，可调整问题后重新发起。</span>
              <Button variant="secondary" size="sm" onClick={handleRunRag}>
                重新生成
              </Button>
            </div>
          )}

          {ragAuthRevoked ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">权限已变更 · 研判内容已隐藏</div>
                <p className="mt-0.5 leading-relaxed">
                  {ragSSE.error?.message || '当前账号无权继续查看所选人才研判内容，请重新核验权限。'}
                </p>
              </div>
            </div>
          ) : (
            <>
              {ragSSE.error && (
                <ErrorState
                  message={ragSSE.error.message}
                  onRetry={handleRunRag}
                />
              )}

              {ragSSE.streamedText ? (
                <div className="rounded-xl border border-border bg-elevated p-5">
                  <FormattedMarkdownText text={ragSSE.streamedText} />
                  {ragSSE.doneStats && (
                    <div className="mt-4 flex items-center gap-4 border-t border-border pt-2.5 text-[11px] text-muted tabular-nums">
                      <span>
                        分析耗时 {(ragSSE.doneStats.latency_ms / 1000).toFixed(1)}s
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                !ragSSE.isStreaming && !ragSSE.error && (
                  <EmptyState
                    title="点击上方「发起流式研判」生成结论"
                    description="系统将提取所选档案的工作项目经历与最新测评能力雷达，实时生成对比结论。"
                  />
                )
              )}
            </>
          )}
        </div>
        </TalentComparison>
      </SlideOverDrawer>

      {/* 申请调整人才能力职级（触发 HITL 人工审批门禁）弹窗 */}
      <ModalDialog
        open={levelModalOpen && Boolean(activeTalent)}
        onClose={() => setLevelModalOpen(false)}
        title="申请调整人才能力职级"
        subtitle="按政企“经办与复核分离”内控门禁，人工提交的职级调整申请须由【管理决策层】或【系统管理员】（非发起人本人）复核批准后正式落库生效。"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLevelModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submittingLevel}
              disabled={
                !activeTalent || targetLevel === activeTalent.talent_level
              }
              onClick={() => void handleSubmitLevelChange()}
            >
              提交职级调整审批
            </Button>
          </>
        }
      >
        {activeTalent && (
          <div className="space-y-4">
            <div className="rounded-xl border border-border bg-elevated p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-primary">
                  {activeTalent.full_name}
                </span>
                <span className="text-secondary">
                  {activeTalent.dept_name ?? '公共人才池'} ·{' '}
                  {activeTalent.job_name ?? '待定岗'}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-secondary">
                <span>当前在库职级：</span>
                <Badge tone="neutral" className="font-mono tabular-nums">
                  {activeTalent.talent_level}
                </Badge>
                <span className="text-muted">→</span>
                <span>拟申请新职级：</span>
                <Badge tone="accent" className="font-mono tabular-nums">
                  {targetLevel}
                </Badge>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium text-secondary">
                选择拟调整的目标能力职级（L1 初级 ～ L5 首席领军）
              </label>
              <div className="grid grid-cols-5 gap-2">
                {LEVEL_OPTIONS.map((lvl) => {
                  const isCurrent = lvl === activeTalent.talent_level;
                  const isSelected = lvl === targetLevel;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => setTargetLevel(lvl)}
                      className={cn(
                        'flex flex-col items-center justify-center rounded-lg border px-2 py-2.5 font-mono text-xs font-semibold tabular-nums transition-all duration-150',
                        isCurrent
                          ? 'cursor-not-allowed border-border bg-subtle text-muted'
                          : isSelected
                            ? 'cursor-pointer border-accent bg-accent-subtle text-accent shadow-xs'
                            : 'cursor-pointer border-border bg-surface text-primary hover:border-border-accent hover:bg-elevated',
                      )}
                    >
                      <span>{lvl}</span>
                      <span className="mt-0.5 font-sans text-[10px] font-normal">
                        {isCurrent ? '当前' : isSelected ? '拟申请' : '可选'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>

      {/* 批量软删除二次确认弹窗 */}
      <ModalDialog
        open={confirmBatchDeleteOpen}
        onClose={() => setConfirmBatchDeleteOpen(false)}
        title={`确认一键删除 ${selectedIds.length} 份人才档案？`}
        subtitle="删除后所选档案将从人才列表与智能检索中同步移除，历史测评与培训记录仍保留可追溯。"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setConfirmBatchDeleteOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="destructive"
              loading={batchDeleting}
              onClick={() => void handleBatchSoftDelete()}
            >
              <Trash2 className="h-3.5 w-3.5" />
              确认删除 {selectedIds.length} 份档案
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-secondary">
          <div>
            即将删除的候选人（共{' '}
            <span className="font-mono font-semibold text-primary tabular-nums">
              {selectedIds.length}
            </span>{' '}
            人）：
          </div>
          <div className="flex flex-wrap gap-1.5 rounded-lg border border-border bg-elevated p-3">
            {selectedTalentsList.slice(0, 12).map((item) => (
              <Badge key={item.id} tone="neutral">
                {item.name}
              </Badge>
            ))}
            {selectedTalentsList.length > 12 && (
              <Badge tone="neutral">
                等共 {selectedTalentsList.length} 人
              </Badge>
            )}
          </div>
        </div>
      </ModalDialog>

      {/* 公共人才池候选人办理录用入职弹窗 */}
      <ModalDialog
        open={onboardModalOpen}
        onClose={() => setOnboardModalOpen(false)}
        title={`办理录用入职 · ${activeTalent?.full_name ?? ''}`}
        subtitle="将候选人从公共人才池正式转为在职员工，指定归属部门与在岗岗位并同步更新档案信息。"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => setOnboardModalOpen(false)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={converting}
              disabled={!onboardDeptId}
              onClick={() => void handleConfirmOnboard()}
            >
              <UserCheck className="h-3.5 w-3.5" />
              确认办理入职
            </Button>
          </>
        }
      >
        {activeTalent && (
          <div className="space-y-4 text-xs">
            {(activeTalent.profile_tags?.fit_positions ?? []).length > 0 && (
              <div className="rounded-lg border border-border bg-elevated p-3">
                <div className="mb-1.5 text-[11px] font-medium text-muted">
                  AI 画像推荐适配岗位（供入职定岗参考）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {Array.from(
                    new Set(activeTalent.profile_tags?.fit_positions ?? []),
                  ).map((fp) => (
                    <Badge key={fp} tone="success">
                      {fp}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1.5 block font-medium text-secondary">
                入职归属部门 <span className="text-status-danger">*</span>
              </label>
              <Select
                className="w-full"
                value={onboardDeptId}
                onChange={(e) => {
                  setOnboardDeptId(e.target.value);
                  setOnboardJobId('');
                }}
              >
                <option value="">请选择入职部门</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dept_name}
                  </option>
                ))}
              </Select>
            </div>

            <div>
              <label className="mb-1.5 block font-medium text-secondary">
                拟入职岗位（可选，按所选部门联动）
              </label>
              <Select
                className="w-full"
                value={onboardJobId}
                onChange={(e) => setOnboardJobId(e.target.value)}
                disabled={!onboardDeptId}
              >
                <option value="">暂不定岗（入职后再分配）</option>
                {positions
                  .filter(
                    (p) => !onboardDeptId || p.dept_id === Number(onboardDeptId),
                  )
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.job_name}（{p.min_education} · {p.min_work_years}年+）
                    </option>
                  ))}
              </Select>
            </div>
          </div>
        )}
      </ModalDialog>
      <SkillTagsDrawer
        open={tagsDrawerOpen}
        canManage={canEdit}
        onClose={() => setTagsDrawerOpen(false)}
      />

      <ProfileHistoryDrawer
        open={historyDrawerOpen}
        talentId={activeTalent?.id ?? null}
        talentName={activeTalent?.full_name ?? ''}
        onClose={() => setHistoryDrawerOpen(false)}
      />

      <OrgReviewDrawer
        open={orgReviewDrawerOpen}
        onClose={() => setOrgReviewDrawerOpen(false)}
      />
    </div>
  );
}
