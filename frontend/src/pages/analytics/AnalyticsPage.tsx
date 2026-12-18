import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock3,
  Code2,
  Copy,
  Download,
  FileText,
  HelpCircle,
  History,
  LineChart,
  Loader2,
  PieChart,
  Plus,
  Radar,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  DEFAULT_DASHBOARD_SCOPE,
  DIMENSION_OPTIONS,
  METRIC_OPTIONS,
  POPULATION_OPTIONS,
  TASK_STATUS_LABELS,
  analyticsResultToChartPayload,
  buildScopePrompt,
  describeAnalyticsScope,
  extractAnalyticsResult,
  formatDataAsOf,
  formatMetricCell,
  isAuthRevokedCode,
  isTerminalTaskStatus,
  normalizeAnalyticsScope,
  parseScopeFromSearchParams,
  resolveExportDownloadUrl,
  toKnownNumber,
  validateAnalyticsScope,
} from './m8Helpers';
import { presentReport, presentText } from './presentation';
import { AiStepLoader } from '@/components/ai/AiComposerDock';
import { AiThinkingOrbInput } from '@/components/ai/AiThinkingOrbInput';
import { FormattedMarkdownText } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { EChartBox, type EChartBoxHandle } from '@/components/charts/EChartBox';
import { buildAskDataChartOption } from '@/components/charts/chartOptions';
import { Badge, Button, SkeletonBlock, cn } from '@/components/ui';
import {
  analyticsM8Api,
  generateExportIdempotencyKey,
} from '@/services/analytics';
import { chatAndKbApi } from '@/services/api';
import { ApiBusinessError } from '@/services/errors';
import type {
  ChatMessageOut,
  ChatSessionOut,
  RecommendedChartType,
  SSEChartDataPayload,
  SSEStepStatusPayload,
  TaskDetails,
} from '@/types';
import type {
  AnalyticsAskRequest,
  AnalyticsResult,
  AnalyticsScope,
} from '@/types/analyticsM8';

function DepartmentInsights({rows, reserve}: { rows: SSEChartDataPayload['rows']; reserve: number }) {
  const unassigned = Number(rows.find(r => r.所属部门 === '未分配部门')?.外部储备 ?? 0);
  const departments = rows.filter(r => r.所属部门 !== '未分配部门');
  departments.sort((a,b) => Number(b.内部在职) - Number(a.内部在职));
  const max = Math.max(0, ...departments.map(r => Number(r.内部在职)));
  const leaders = departments.filter(r => r.内部在职 === max).map(r => r.所属部门);
  return (
    <div className="mb-4 space-y-4 text-sm leading-relaxed text-secondary">
      <div className="rounded-lg bg-accent-subtle p-4">
        <h3 className="mb-1 font-semibold text-accent">储备人才归属</h3>
        {reserve ? <p>{reserve} 名储备人才中，{reserve - unassigned} 人已分配部门，
          <strong className="text-primary">{unassigned} 人未分配</strong>，占储备总数的 {(unassigned * 100 / reserve).toFixed(1)}%。</p>
          : <p>本次结果中没有外部储备人才。</p>}
      </div>
      {max > 0 && <div>
        <h3 className="mb-1 font-semibold text-primary">在职人员分布</h3>
        <ol className="my-3 space-y-2" aria-label="按在职人数排序">
          {departments.map(row => <li key={String(row.所属部门)} className="flex items-center gap-2">
            <span className="relative min-w-0 flex-1 overflow-hidden rounded-md bg-elevated">
              <span aria-hidden="true" className="absolute inset-y-0 left-0 rounded-md bg-accent/15"
                style={{width: (Number(row.内部在职) / max * 100) + '%'}}/>
              <span className="relative block break-all px-2 py-1 text-primary">{String(row.所属部门)}</span>
            </span>
            <strong className="min-w-10 text-right tabular-nums">{Number(row.内部在职)} 人</strong>
          </li>)}
        </ol>
        <p>涉及 {departments.filter(r => Number(r.内部在职) > 0).length} 个部门。
          {leaders.join('、')}{leaders.length > 1 ? '各有' : '有'} {max} 人在职，{leaders.length > 1 ? '并列' : ''}人数最多。</p>
      </div>}
      {unassigned > 0 && <p>安排岗位补充前，建议先核对未分配人员的意向部门和岗位要求。</p>}
    </div>
  );
}

const STARTER_CARDS = [
  {
    tag: '青年梯队',
    shortLabel: '青年骨干分布',
    title: '各部门 35 岁及以下青年骨干分布',
    question: '统计各部门35岁及以下本科及以上青年骨干人才分布',
    icon: BarChart3,
  },
  {
    tag: '学历结构',
    shortLabel: '学历层次占比',
    title: '全单位人才库最高学历层次占比',
    question: '统计全单位人才库最高学历层次人数占比',
    icon: PieChart,
  },
  {
    tag: '六维能力',
    shortLabel: '六维能力均值',
    title: '全员六维能力雷达平均分对比',
    question: '对比全员六维能力雷达平均分情况',
    icon: Radar,
  },
  {
    tag: '职级趋势',
    shortLabel: 'L1–L5 职级趋势',
    title: 'L1 到 L5 能力职级梯队分布趋势',
    question: '按能力职级 L1 到 L5 统计人才梯队分布趋势',
    icon: LineChart,
  },
];

const COMPLETED_STEP_LABELS: Record<string, string> = {
  retrieving: '统计口径核对完成',
  reranking: '规则匹配完成',
  generating_sql: '查询方案已生成',
  querying_db: '安全只读查数完成',
  analyzing: '数据分析完成',
};

const CHART_SWITCHERS: Array<{
  type: RecommendedChartType;
  label: string;
  icon: typeof BarChart3;
}> = [
  { type: 'bar', label: '柱状图', icon: BarChart3 },
  { type: 'pie', label: '饼图', icon: PieChart },
  { type: 'line', label: '折线图', icon: LineChart },
  { type: 'radar', label: '雷达图', icon: Radar },
  { type: 'table', label: '明细表', icon: Table2 },
];

const STACK_SEGMENT_BG = [
  'bg-accent',
  'bg-accent-cyan',
  'bg-status-success',
  'bg-status-warning',
  'bg-secondary',
];

function isPercentColumn(col: string): boolean {
  return /pct|ratio|rate|占比|率/i.test(col);
}

const LUMI_STATUS_HINT: Record<LumiState, string> = {
  idle: '已就绪 · 等待你的数据问题',
  thinking: '正在理解统计口径并执行只读安全校验...',
  streaming: '正在输出数据分析与决策建议...',
  celebrate: '分析与出图已完成',
  empty: '安全防护已生效或服务待重试',
};

export function AnalyticsPage() {
  const [searchParams] = useSearchParams();
  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [activeMessageId, setActiveMessageId] = useState<number | null>(null);

  const [questionInput, setQuestionInput] = useState('');
  const [currentQuestionTitle, setCurrentQuestionTitle] = useState('');
  const [report, setReport] = useState<ReturnType<typeof presentReport> | null>(null);
  const [analyticsResult, setAnalyticsResult] = useState<AnalyticsResult | null>(null);
  const chartPayload: SSEChartDataPayload | null = report?.payload ?? null;
  const totals = report?.totals;
  const total = totals ? totals.active + totals.reserve : 0;
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scopePanelOpen, setScopePanelOpen] = useState(false);
  const [scopeEnabled, setScopeEnabled] = useState(false);
  const [followUpEnabled, setFollowUpEnabled] = useState(true);
  const [scopeDraft, setScopeDraft] = useState<AnalyticsScope>(DEFAULT_DASHBOARD_SCOPE);
  const [scopeValidationError, setScopeValidationError] = useState('');
  const [cockpitHandoffNotice, setCockpitHandoffNotice] = useState('');
  const bodyRef = useRef<HTMLDivElement>(null);
  const historyRequest = useRef(0);
  const [snapshotDate, setSnapshotDate] = useState('');
  const showReport = useCallback((payload: SSEChartDataPayload) => {
    const parsedM8 = extractAnalyticsResult(payload);
    setAnalyticsResult(parsedM8);
    if (parsedM8) {
      setScopeDraft((prev) => ({ ...prev, ...parsedM8.scope }));
      setScopeEnabled(true);
      if (parsedM8.status !== 'ready') {
        setReport(null);
        return;
      }
      const effectivePayload =
        payload.rows.length > 0
          ? payload
          : analyticsResultToChartPayload(parsedM8);
      const view = presentReport(effectivePayload);
      setReport(view);
      setActiveChartType(view.totals ? 'bar' : effectivePayload.recommended_chart ?? 'bar');
      return;
    }
    const view = presentReport(payload);
    setReport(view);
    setActiveChartType(view.totals ? 'bar' : payload.recommended_chart ?? 'bar');
  }, []);
  const [activeChartType, setActiveChartType] = useState<RecommendedChartType>('bar');
  const [analysisText, setAnalysisText] = useState('');
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);

  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'docx' | 'pdf' | null>(null);
  const [exportSuccessMsg, setExportSuccessMsg] = useState<string | null>(null);
  const [exportError, setExportError] = useState<{
    code: number;
    message: string;
    canFallbackSync?: boolean;
    format?: 'docx' | 'pdf';
  } | null>(null);
  const [exportTask, setExportTask] = useState<TaskDetails | null>(null);
  const [exportTaskMeta, setExportTaskMeta] = useState<{
    title: string;
    format: 'docx' | 'pdf';
  } | null>(null);
  const [downloadingExport, setDownloadingExport] = useState(false);
  const [authRevokedNotice, setAuthRevokedNotice] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const chartBoxRef = useRef<EChartBoxHandle | null>(null);
  const celebrateTimerRef = useRef<number | null>(null);
  const sse = useUnifiedSSE();
  const { resetStreamState } = sse;

  const clearAuthorizedArtifacts = useCallback((reason?: string) => {
    resetStreamState();
    setReport(null);
    setAnalyticsResult(null);
    setAnalysisText('');
    setCurrentQuestionTitle('');
    setActiveMessageId(null);
    setExportTask(null);
    setExportTaskMeta(null);
    setExportSuccessMsg(null);
    setExportError(null);
    setSnapshotDate('');
    if (reason) {
      setAuthRevokedNotice(reason);
    }
  }, [resetStreamState]);

  // 从驾驶舱第二视图带入同口径筛选参数
  useEffect(() => {
    const incoming = parseScopeFromSearchParams(searchParams.toString());
    if (incoming) {
      setScopeDraft(incoming);
      setScopeEnabled(true);
      setScopePanelOpen(true);
      setQuestionInput((prev) => prev || buildScopePrompt(incoming));
      setCockpitHandoffNotice('已带入人才驾驶舱的统计口径，可直接发起问数或调整条件后导出报告。');
    }
  }, [searchParams]);

  // 监听 SSE 失权错误，立即清空旧正文、图表与附件状态
  useEffect(() => {
    if (sse.error && isAuthRevokedCode(sse.error.code)) {
      clearAuthorizedArtifacts(
        sse.error.message || '当前权限已失效，已自动清空旧正文、图表与附件。',
      );
    }
  }, [sse.error, clearAuthorizedArtifacts]);

  // 轮询异步报告真实任务状态
  useEffect(() => {
    if (!exportTask || isTerminalTaskStatus(exportTask.status)) {
      return;
    }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const latest = await analyticsM8Api.getExportTask(
          exportTask.task_id,
          ctrl.signal,
        );
        if (!ctrl.signal.aborted) {
          setExportTask(latest);
        }
      } catch (err) {
        if (ctrl.signal.aborted) return;
        const code = err instanceof ApiBusinessError ? err.code : 50302;
        const message =
          err instanceof ApiBusinessError ? err.message : '任务状态查询失败，请稍后刷新';
        if (isAuthRevokedCode(code)) {
          clearAuthorizedArtifacts(
            `${message}，已清空当前统计结果与导出附件。`,
          );
        } else {
          setExportError({ code, message });
        }
      }
    }, 1200);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [exportTask, clearAuthorizedArtifacts]);

  const triggerCelebrate = useCallback(() => {
    setCelebrating(true);
    if (celebrateTimerRef.current) {
      window.clearTimeout(celebrateTimerRef.current);
    }
    celebrateTimerRef.current = window.setTimeout(() => {
      setCelebrating(false);
    }, 2400);
  }, []);

  useEffect(() => {
    return () => {
      if (celebrateTimerRef.current) {
        window.clearTimeout(celebrateTimerRef.current);
      }
    };
  }, []);

  // 响应顶部快捷入口与命令面板带参聚焦（Ctrl+K/⌘K 交由全局 CommandMenu 统一接管）
  useEffect(() => {
    const onFocusEvent = () => {
      inputRef.current?.focus();
    };
    window.addEventListener('talentchain:focus-ask-dock', onFocusEvent);
    return () => {
      window.removeEventListener('talentchain:focus-ask-dock', onFocusEvent);
    };
  }, []);

  useEffect(() => {
    const q = searchParams.get('q')?.trim();
    if (q) {
      setQuestionInput(q);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [searchParams]);

  const loadSessions = useCallback(async (autoPickFirst = false) => {
    const version = historyRequest.current;
    setSessionsLoading(true);
    try {
      const list = await chatAndKbApi.listSessions('ask_data');
      setSessions(list);
      if (autoPickFirst && version === historyRequest.current && list.length > 0) {
        setActiveSessionId(list[0].id);
      }
    } catch {
      // ignore
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadSessionMessages = useCallback(async (sessionId: number) => {
    const version = ++historyRequest.current;
    setHistoryLoading(true);
    bodyRef.current?.scrollTo(0, 0);
    setExportSuccessMsg(null);
    setExportError(null);
    setExportTask(null);
    setExportTaskMeta(null);
    setSqlExpanded(false);
    try {
      const msgs: ChatMessageOut[] = await chatAndKbApi.listMessages(sessionId);
      if (version !== historyRequest.current) return;
      const lastUser = [...msgs].reverse().find((m) => m.sender_role === 'user');
      const lastAssistant = [...msgs]
        .reverse()
        .find((m) => m.sender_role === 'assistant');

      setSnapshotDate(lastAssistant?.created_at.slice(0, 10) ?? '');
      setCurrentQuestionTitle(lastUser?.content ?? '');
      setActiveMessageId(lastAssistant?.id ?? null);
      setAnalysisText(lastAssistant?.content ?? '');
      if (lastAssistant?.chart_payload) {
        showReport(lastAssistant.chart_payload);
      } else {
        setReport(null);
        setAnalyticsResult(null);
      }
    } catch (err) {
      if (err instanceof ApiBusinessError && isAuthRevokedCode(err.code)) {
        clearAuthorizedArtifacts(
          err.message || '当前会话权限已失效，已自动清空旧内容。',
        );
      }
    } finally {
      if (version === historyRequest.current) setHistoryLoading(false);
    }
  }, [showReport, clearAuthorizedArtifacts]);

  useEffect(() => {
    void loadSessions(true);
  }, [loadSessions]);

  useEffect(() => {
    if (activeSessionId && !sse.isStreaming) {
      void loadSessionMessages(activeSessionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  const handleAsk = async (
    overrideQuestion?: string,
    options?: { forceLegacy?: boolean },
  ) => {
    const q = (overrideQuestion ?? questionInput).trim();
    if (!q || sse.isStreaming) return;

    const useScopedRequest = !options?.forceLegacy && scopeEnabled;
    if (useScopedRequest) {
      const err = validateAnalyticsScope(scopeDraft);
      if (err) {
        setScopeValidationError(err);
        setScopePanelOpen(true);
        return;
      }
    }
    setScopeValidationError('');
    setAuthRevokedNotice(null);
    setCockpitHandoffNotice('');
    historyRequest.current++;
    setHistoryLoading(false);
    setSnapshotDate('');
    const prevSessionId = activeSessionId;
    const prevMessageId = activeMessageId;
    setActiveMessageId(null);
    bodyRef.current?.scrollTo(0, 0);
    if (overrideQuestion) {
      setQuestionInput(overrideQuestion);
    }
    setExportSuccessMsg(null);
    setExportError(null);
    setExportTask(null);
    setExportTaskMeta(null);
    setSqlExpanded(false);
    setCurrentQuestionTitle(q);
    setAnalysisText('');
    setReport(null);
    setAnalyticsResult(null);

    const requestBody: AnalyticsAskRequest = useScopedRequest
      ? {
          question: q,
          session_id: followUpEnabled ? prevSessionId : null,
          scope: normalizeAnalyticsScope(scopeDraft),
          previous_message_id: followUpEnabled ? prevMessageId : null,
        }
      : { question: q, session_id: null };

    await sse.startStreaming(
      '/ask-data/stream',
      requestBody,
      {
        onMeta: (meta) => {
          setActiveSessionId(meta.session_id);
          setActiveMessageId(meta.message_id);
        },
        onChartData: (payload) => {
          showReport(payload);
        },
        onDone: (finalState) => {
          setAnalysisText(finalState.text);
          setQuestionInput('');
          if (finalState.meta) {
            setActiveSessionId(finalState.meta.session_id);
            setActiveMessageId(finalState.meta.message_id);
          }
          triggerCelebrate();
          void loadSessions(false);
        },
        onAborted: (partialText) => {
          if (partialText) {
            setAnalysisText(partialText);
          }
          void loadSessions(false);
        },
      },
    );
  };

  const handleNewQuestion = () => {
    historyRequest.current++;
    setSnapshotDate('');
    setHistoryLoading(false);
    sse.resetStreamState();
    setActiveSessionId(null);
    setActiveMessageId(null);
    setReport(null);
    setAnalyticsResult(null);
    setAnalysisText('');
    setCurrentQuestionTitle('');
    setQuestionInput('');
    setExportSuccessMsg(null);
    setExportError(null);
    setExportTask(null);
    setExportTaskMeta(null);
    setAuthRevokedNotice(null);
    setSqlExpanded(false);
    inputRef.current?.focus();
  };

  const handleDeleteSession = async (id: number) => {
    setDeletingId(id);
    try {
      await chatAndKbApi.deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setConfirmDeleteId(null);
      if (activeSessionId === id) {
        handleNewQuestion();
      }
    } catch {
      // ignore
    } finally {
      setDeletingId(null);
    }
  };

  const handleCopySql = async () => {
    if (!chartPayload?.generated_sql) return;
    try {
      await navigator.clipboard.writeText(chartPayload.generated_sql);
      setSqlCopied(true);
      window.setTimeout(() => setSqlCopied(false), 1800);
    } catch {
      // ignore clipboard permission issues
    }
  };

  const handleExportReport = async (
    format: 'docx' | 'pdf',
    options?: { forceSync?: boolean },
  ) => {
    if (!activeSessionId || !activeMessageId) return;
    setExportingFormat(format);
    setExportSuccessMsg(null);
    setExportError(null);
    try {
      const base64Snapshot =
        activeChartType !== 'table'
          ? chartBoxRef.current?.getSnapshotBase64() ?? null
          : null;
      const reportTitle = currentQuestionTitle
        ? `人才盘点专项研判_${currentQuestionTitle.slice(0, 18)}`
        : '2026年度数字化人才结构专项研判报告';

      if (!options?.forceSync && analyticsResult?.query_id) {
        const receipt = await analyticsM8Api.createAsyncExport(
          {
            session_id: activeSessionId,
            message_id: activeMessageId,
            report_title: reportTitle,
            export_format: format,
            chart_image_base64: base64Snapshot,
            query_id: analyticsResult.query_id,
          },
          generateExportIdempotencyKey('ask-data-export'),
        );
        setExportTaskMeta({ title: reportTitle, format });
        setExportTask({
          task_id: receipt.task_id,
          status: receipt.status,
          progress: receipt.progress,
          row_version: 1,
          stage: '已受理异步报告任务',
          actions: [],
          succeeded: 0,
          failed: 0,
          unexecuted: 1,
          result_refs: [],
          error_code: null,
        });
        try {
          const detail = await analyticsM8Api.getExportTask(receipt.task_id);
          setExportTask(detail);
        } catch {
          // 后续轮询会继续刷新任务状态
        }
        return;
      }

      await analyticsM8Api.downloadSyncExport({
        session_id: activeSessionId,
        message_id: activeMessageId,
        report_title: reportTitle,
        export_format: format,
        chart_image_base64: base64Snapshot,
      });
      setExportSuccessMsg(
        `已导出「${reportTitle}.${format}」（${
          base64Snapshot ? '含高清可视化图表' : '结构化明细表排版'
        }）`,
      );
      triggerCelebrate();
    } catch (err) {
      const code = err instanceof ApiBusinessError ? err.code : 50302;
      const message =
        err instanceof ApiBusinessError
          ? err.message
          : '报告导出服务暂不可用，请稍后重试';
      if (isAuthRevokedCode(code)) {
        clearAuthorizedArtifacts(
          `${message}，已清空旧正文、图表与附件状态。`,
        );
      } else {
        setExportError({
          code,
          message,
          canFallbackSync: !options?.forceSync && Boolean(analyticsResult?.query_id) && code === 50302,
          format,
        });
      }
    } finally {
      setExportingFormat(null);
    }
  };

  const handleRefreshExportTask = async () => {
    if (!exportTask) return;
    setExportError(null);
    try {
      const detail = await analyticsM8Api.getExportTask(exportTask.task_id);
      setExportTask(detail);
    } catch (err) {
      const code = err instanceof ApiBusinessError ? err.code : 50302;
      const message =
        err instanceof ApiBusinessError ? err.message : '无法刷新报告任务状态';
      if (isAuthRevokedCode(code)) {
        clearAuthorizedArtifacts(
          `${message}，已清空当前统计结果与导出附件。`,
        );
      } else {
        setExportError({ code, message });
      }
    }
  };

  const handleDownloadAsyncExport = async () => {
    if (!exportTask || !exportTaskMeta) return;
    setDownloadingExport(true);
    setExportError(null);
    setExportSuccessMsg(null);
    try {
      const downloadUrl = resolveExportDownloadUrl(exportTask);
      const filename = `${exportTaskMeta.title}.${exportTaskMeta.format}`;
      await analyticsM8Api.downloadAsyncExport(downloadUrl, filename);
      setExportSuccessMsg(`已通过授权核验并下载「${filename}」`);
      triggerCelebrate();
    } catch (err) {
      const code = err instanceof ApiBusinessError ? err.code : 50302;
      const message =
        err instanceof ApiBusinessError
          ? err.message
          : '报告下载失败，未保存无效文件';
      if (isAuthRevokedCode(code)) {
        clearAuthorizedArtifacts(
          `${message}，已自动清空旧正文、图表与附件。`,
        );
      } else {
        setExportError({ code, message });
      }
    } finally {
      setDownloadingExport(false);
    }
  };

  const displayedAnalysis = presentText(
    sse.isStreaming ? sse.streamedText : analysisText || sse.streamedText, Boolean(totals || chartPayload?.columns.includes('最高学历')),
  );

  // 实时推导「链灵 Lumi」的 5 态表情
  const lumiState: LumiState = useMemo(() => {
    if (sse.error) return 'empty';
    if (sse.isStreaming) {
      return displayedAnalysis ? 'streaming' : 'thinking';
    }
    if (celebrating) return 'celebrate';
    return 'idle';
  }, [celebrating, displayedAnalysis, sse.error, sse.isStreaming]);

  // 去重后的推理步骤流（Manus 风格）
  const uniqueSteps: SSEStepStatusPayload[] = useMemo(() => {
    const out: SSEStepStatusPayload[] = [];
    for (const st of sse.stepHistory) {
      if (!out.some((u) => u.step === st.step)) {
        out.push(st);
      }
    }
    return out;
  }, [sse.stepHistory]);

  // 表格列的数值最大值与合计，严格排除未知值（null/undefined 不按 0 计算）
  const tableStats = useMemo(() => {
    const maxMap: Record<string, number> = {};
    const sumMap: Record<string, number> = {};
    const segments: Array<{ label: string; value: number; pct: number }> = [];
    if (!chartPayload || chartPayload.rows.length === 0) {
      return { maxMap, sumMap, segments };
    }
    const labelCol = chartPayload.columns[0];
    chartPayload.columns.slice(1).forEach((col) => {
      const nums = chartPayload.rows
        .map((r) => toKnownNumber(r[col]))
        .filter((n): n is number => n !== null && n >= 0);
      if (nums.length > 0) {
        maxMap[col] = Math.max(...nums, 1);
        sumMap[col] = nums.reduce((acc, v) => acc + v, 0);
      }
    });
    const primaryMetric = chartPayload.columns[1];
    if (
      labelCol &&
      primaryMetric &&
      !isPercentColumn(primaryMetric) &&
      !/分|均值|score|avg/i.test(primaryMetric) &&
      sumMap[primaryMetric] > 0
    ) {
      const totalSum = sumMap[primaryMetric];
      chartPayload.rows.forEach((r) => {
        const val = toKnownNumber(r[primaryMetric]);
        if (val !== null && val > 0) {
          segments.push({
            label: String(r[labelCol] ?? '未知'),
            value: val,
            pct: (val / totalSum) * 100,
          });
        }
      });
    }
    return { maxMap, sumMap, segments };
  }, [chartPayload]);

  // 提炼关键统计读数（严格排除未知值，不将 null 折算为 0）
  const kpiSummary = useMemo(() => {
    if (!chartPayload || chartPayload.rows.length === 0) return null;
    const labelCol = chartPayload.columns[0];
    const metricCol = chartPayload.columns[1];
    if (!labelCol || !metricCol) return null;
    const pairs = chartPayload.rows
      .map((r) => ({ label: String(r[labelCol] ?? '未知'), val: toKnownNumber(r[metricCol]) }))
      .filter((p): p is { label: string; val: number } => p.val !== null);
    if (pairs.length === 0) return null;
    const totalSum = pairs.reduce((acc, p) => acc + p.val, 0);
    const peak = pairs.reduce((best, cur) => (cur.val > best.val ? cur : best), pairs[0]);
    const isScoreLike = /分|均值|score|avg/i.test(metricCol) || isPercentColumn(metricCol);
    const formattedTotal = Number.isInteger(totalSum)
      ? String(totalSum)
      : totalSum.toFixed(1);
    const formattedAvg = (totalSum / pairs.length).toFixed(1);
    return {
      metricCol,
      primaryLabel: isScoreLike ? '分组平均值' : '统计合计',
      primaryValue: isScoreLike ? formattedAvg : formattedTotal,
      peakLabel: peak.label,
      peakValue: Number.isInteger(peak.val) ? String(peak.val) : peak.val.toFixed(1),
      dimCount: chartPayload.rows.length,
    };
  }, [chartPayload]);

  const chartOption = useMemo(() => {
    if (!chartPayload || activeChartType === 'table') {
      return null;
    }
    if (totals && (activeChartType === 'pie' || activeChartType === 'radar')) {
      return buildAskDataChartOption({
        ...chartPayload, columns: ['所属部门', '总人数'],
        rows: chartPayload.rows.map(r => ({所属部门: r.所属部门, 总人数: Number(r.内部在职) + Number(r.外部储备)})),
      }, activeChartType);
    }
    return buildAskDataChartOption(chartPayload, activeChartType);
  }, [activeChartType, chartPayload, totals]);

  // 智能追问建议（过滤当前正在问的问题）
  const followUpSuggestions = useMemo(() => {
    return STARTER_CARDS.filter((c) => c.question !== currentQuestionTitle).slice(0, 3);
  }, [currentQuestionTitle]);

  const hasResultSurface = Boolean(
    chartPayload || analyticsResult || displayedAnalysis || sse.isStreaming || historyLoading,
  );
  const activeScopeChips = useMemo(
    () => (analyticsResult ? describeAnalyticsScope(analyticsResult.scope) : scopeEnabled ? describeAnalyticsScope(scopeDraft) : []),
    [analyticsResult, scopeEnabled, scopeDraft],
  );

  return (
    <div className="grid min-w-0 grid-cols-12 gap-3.5 lg:h-full lg:grid-rows-1">
      {/* 左侧独立浮岛：历史问数快照轨（零消耗查看快照） */}
      {historyOpen && <aside className="col-span-12 flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:min-h-0 lg:col-span-3">
        <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3.5">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-accent" aria-hidden="true" />
            <span className="text-[13.5px] font-semibold text-primary">
              历史图表快照
            </span>
            {sessions.length > 0 && (
              <span className="rounded-full bg-subtle px-2 py-0.5 font-mono text-[11px] font-medium text-secondary tabular-nums">
                {sessions.length}
              </span>
            )}
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {sessionsLoading ? (
            <div className="space-y-2 p-1.5">
              <SkeletonBlock className="h-14 w-full rounded-lg" />
              <SkeletonBlock className="h-14 w-full rounded-lg" />
              <SkeletonBlock className="h-14 w-full rounded-lg" />
            </div>
          ) : sessions.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-10 text-center">
              <LumiMascot state="idle" size={52} showHalo={false} />
              <p className="mt-2.5 text-xs font-medium text-primary">
                暂无历史快照
              </p>
              <p className="mt-1 text-[11.5px] text-muted">
                发起首次问数后，图表与分析结论将自动永久归档，下次零消耗秒开。
              </p>
            </div>
          ) : (
            <AnimatePresence initial={false}>
              {sessions.map((s) => {
                const isActive = s.id === activeSessionId;
                const isConfirming = confirmDeleteId === s.id;
                const isDeleting = deletingId === s.id;
                return (
                  <motion.div
                    key={s.id}
                    layout
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: -20, height: 0, marginBottom: 0 }}
                    transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div
                      onClick={() => {
                        if (isConfirming || sse.isStreaming) return;
                        setConfirmDeleteId(null);
                        sse.resetStreamState();
                        setActiveSessionId(s.id);
                      }}
                      className={cn(
                        'group relative rounded-lg px-3 py-2.5 transition-colors duration-150',
                        isConfirming
                          ? 'border border-status-danger/25 bg-status-danger-bg'
                          : isActive
                            ? 'cursor-pointer text-accent'
                            : 'cursor-pointer text-primary hover:bg-elevated',
                      )}
                    >
                      {isActive && !isConfirming && (
                        <motion.span
                          layoutId="analytics-history-active"
                          transition={{
                            type: 'spring',
                            stiffness: 420,
                            damping: 34,
                          }}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 rounded-lg bg-accent-subtle"
                        />
                      )}
                      <div className="relative z-10 flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div
                            className={cn(
                              'line-clamp-2 text-[12.5px] leading-snug',
                              isConfirming
                                ? 'font-semibold text-status-danger'
                                : isActive
                                  ? 'font-semibold text-accent'
                                  : 'font-medium text-primary',
                            )}
                          >
                            {s.title}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-muted tabular-nums">
                            <span>{s.updated_at.slice(0, 10)}</span>
                            <span>·</span>
                            <span>查看快照</span>
                          </div>
                        </div>

                        {!isConfirming && (
                          <button
                            type="button"
                            aria-label="删除历史会话"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteId(s.id);
                            }}
                            className="relative z-10 cursor-pointer rounded-md p-1.5 text-muted opacity-0 transition-all duration-150 hover:bg-status-danger-bg hover:text-status-danger group-hover:opacity-100 active:scale-90"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      {/* 内联弹簧确认删除条（告别生硬浏览器弹窗） */}
                      <AnimatePresence initial={false}>
                        {isConfirming && (
                          <motion.div
                            initial={{ opacity: 0, height: 0, y: -4 }}
                            animate={{ opacity: 1, height: 'auto', y: 0 }}
                            exit={{ opacity: 0, height: 0, y: -4 }}
                            transition={{
                              duration: 0.18,
                              ease: [0.22, 1, 0.36, 1],
                            }}
                            className="relative z-10 overflow-hidden"
                          >
                            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-status-danger/20 pt-2">
                              <span className="text-[11px] font-medium text-status-danger">
                                确认删除该快照？
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setConfirmDeleteId(null);
                                  }}
                                  className="cursor-pointer rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-secondary transition-colors hover:bg-elevated hover:text-primary"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleDeleteSession(s.id);
                                  }}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-status-danger px-2.5 py-0.5 text-[11px] font-semibold text-on-accent transition-opacity hover:opacity-90 active:scale-95 disabled:opacity-60"
                                >
                                  {isDeleting && (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  )}
                                  确认删除
                                </button>
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          )}
        </div>

        {/* 底部安全沙箱状态卡 */}
        <div className="border-t border-border bg-elevated/70 px-3.5 py-3">
          <div className="flex items-center gap-2 text-xs font-medium text-status-success">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>只读安全保护已开启</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            仅允许统计汇总查询，系统自动拦截任何修改与删除操作。
          </p>
        </div>
      </aside>}
      <section className={cn('col-span-12 flex h-[calc(100vh-5rem)] min-h-0 min-w-0 flex-col gap-3 lg:h-full', historyOpen && 'lg:col-span-9')}>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" aria-expanded={historyOpen} onClick={() => setHistoryOpen(v => !v)}>
            <History className="h-4 w-4" />{historyOpen ? '收起历史' : '历史记录'}
          </Button>
          <Button variant="secondary" size="sm" disabled={sse.isStreaming} onClick={handleNewQuestion}>
            <Plus className="h-4 w-4" />新提问
          </Button>
          <Button
            variant="secondary"
            size="sm"
            aria-expanded={scopePanelOpen}
            onClick={() => setScopePanelOpen((v) => !v)}
            className={cn(scopeEnabled && 'border-border-accent bg-accent-subtle text-accent')}
          >
            <SlidersHorizontal className="h-4 w-4" />
            统计口径{scopeEnabled ? '（已启用）' : ''}
          </Button>
          {activeSessionId && activeMessageId && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1 text-xs text-secondary">
              <input
                type="checkbox"
                checked={followUpEnabled}
                onChange={(e) => setFollowUpEnabled(e.target.checked)}
                className="accent-accent"
              />
              延续当前口径追问
            </label>
          )}
          <span className="ml-auto inline-flex items-center gap-1 text-xs text-secondary">
            <ShieldCheck className="h-4 w-4 text-status-success" />只读查询
          </span>
        </div>

        {/* 可折叠统计口径筛选条（用于连续问数与驾驶舱带入口径） */}
        {scopePanelOpen && (
          <div className="shrink-0 rounded-xl border border-border bg-surface p-3 shadow-island" aria-label="统计口径设置">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-primary">
                <input
                  type="checkbox"
                  checked={scopeEnabled}
                  onChange={(e) => setScopeEnabled(e.target.checked)}
                  className="accent-accent"
                />
                随提问附带结构化统计口径（对象、维度与时间范围）
              </label>
              <button
                type="button"
                onClick={() => {
                  setScopeDraft(DEFAULT_DASHBOARD_SCOPE);
                  setScopeValidationError('');
                }}
                className="cursor-pointer text-xs text-accent hover:underline"
              >
                恢复默认口径
              </button>
            </div>
            <div className="grid grid-cols-12 gap-2.5">
              <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary">
                <span>指标</span>
                <select
                  aria-label="分析统计指标"
                  value={scopeDraft.metric}
                  onChange={(e) => {
                    setScopeEnabled(true);
                    setScopeDraft((prev) => ({
                      ...prev,
                      metric: e.target.value as AnalyticsScope['metric'],
                    }));
                  }}
                  className="rounded-md border border-border bg-elevated px-2 py-1 text-xs text-primary"
                >
                  {METRIC_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary">
                <span>统计对象</span>
                <select
                  aria-label="分析统计对象"
                  value={scopeDraft.population ?? 'active'}
                  onChange={(e) => {
                    setScopeEnabled(true);
                    setScopeDraft((prev) => ({
                      ...prev,
                      population: e.target.value as AnalyticsScope['population'],
                    }));
                  }}
                  className="rounded-md border border-border bg-elevated px-2 py-1 text-xs text-primary"
                >
                  {POPULATION_OPTIONS.map((p) => (
                    <option key={p.value} value={p.value}>{p.label}</option>
                  ))}
                </select>
              </label>
              <label className="col-span-2 flex flex-col gap-1 text-xs text-secondary">
                <span>分组维度</span>
                <select
                  aria-label="分析分组维度"
                  value={scopeDraft.dimension ?? 'department'}
                  onChange={(e) => {
                    setScopeEnabled(true);
                    setScopeDraft((prev) => ({
                      ...prev,
                      dimension: e.target.value as AnalyticsScope['dimension'],
                    }));
                  }}
                  className="rounded-md border border-border bg-elevated px-2 py-1 text-xs text-primary"
                >
                  {DIMENSION_OPTIONS.map((d) => (
                    <option key={d.value} value={d.value}>{d.label}</option>
                  ))}
                </select>
              </label>
              <label className="col-span-3 flex flex-col gap-1 text-xs text-secondary">
                <span>起始日期</span>
                <input
                  type="date"
                  aria-label="分析起始日期"
                  value={scopeDraft.start_date ?? ''}
                  onChange={(e) => {
                    setScopeEnabled(true);
                    setScopeDraft((prev) => ({ ...prev, start_date: e.target.value || null }));
                  }}
                  className="rounded-md border border-border bg-elevated px-2 py-1 text-xs text-primary tabular-nums"
                />
              </label>
              <label className="col-span-3 flex flex-col gap-1 text-xs text-secondary">
                <span>结束日期</span>
                <input
                  type="date"
                  aria-label="分析结束日期"
                  value={scopeDraft.end_date ?? ''}
                  onChange={(e) => {
                    setScopeEnabled(true);
                    setScopeDraft((prev) => ({ ...prev, end_date: e.target.value || null }));
                  }}
                  className="rounded-md border border-border bg-elevated px-2 py-1 text-xs text-primary tabular-nums"
                />
              </label>
            </div>
            {scopeValidationError && (
              <div role="alert" className="mt-2 flex items-center gap-1.5 text-xs font-medium text-status-danger">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{scopeValidationError}</span>
              </div>
            )}
          </div>
        )}

        {cockpitHandoffNotice && (
          <div className="shrink-0 flex items-center justify-between gap-2 rounded-xl border border-border-accent bg-accent-subtle px-4 py-2 text-xs text-accent">
            <span>{cockpitHandoffNotice}</span>
            <button
              type="button"
              onClick={() => setCockpitHandoffNotice('')}
              className="cursor-pointer font-medium hover:underline"
            >
              知道了
            </button>
          </div>
        )}

        <div
          ref={bodyRef}
          className={cn(
            'min-h-0 flex-1 space-y-3 pb-2 lg:flex lg:flex-col',
            hasResultSurface && !historyLoading ? 'overflow-y-auto lg:overflow-hidden' : 'overflow-y-auto',
          )}
        >
        {/* 1. Manus 风格实时透明推理步骤条 */}
        <AnimatePresence initial={false}>
          {(sse.isStreaming) && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-surface px-4 py-2.5 shadow-island"
            >
              <div className="flex flex-wrap items-center gap-2">
                {uniqueSteps.map((st) => {
                  const isCurrent =
                    sse.isStreaming && sse.currentStep?.step === st.step;
                  return (
                    <span
                      key={st.step}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                        isCurrent
                          ? 'bg-accent-subtle text-accent'
                          : 'bg-status-success-bg text-status-success',
                      )}
                    >
                      {isCurrent ? (
                        <Loader2
                          className="h-3 w-3 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                      )}
                      <span>
                        {isCurrent
                          ? st.label
                          : COMPLETED_STEP_LABELS[st.step] ??
                            st.label.replace(/\.{3,}$|…$/, '')}
                      </span>
                    </span>
                  );
                })}
                {sse.isStreaming && uniqueSteps.length === 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-subtle px-2.5 py-1 text-xs font-medium text-accent">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    <span>{sse.currentStep?.label ?? '正在唤醒智能问数引擎...'}</span>
                  </span>
                )}
              </div>

              {!sse.isStreaming && sse.doneStats && (
                <div className="flex items-center gap-2 font-mono text-[11px] text-muted tabular-nums">
                  <span>
                    耗时 {(sse.doneStats.latency_ms / 1000).toFixed(1)}s
                  </span>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 3. SQLGlot 40004 安全拦截 / 异常态（由链灵 Lumi 温和呈现） */}
        <AnimatePresence>
          {sse.error && (
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
              className="flex flex-wrap items-center gap-4 rounded-xl border border-border bg-status-danger-bg px-5 py-4"
            >
              <LumiMascot state="empty" size={62} showHalo={false} />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-status-danger">
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    {sse.error.code === 40004
                      ? '只读安全护栏已拦截修改/删除指令'
                      : '智能问数服务响应异常'}
                  </span>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-secondary">
                  {sse.error.message}
                  {sse.error.code === 40004
                    ? ' 业务数据库零风险，未执行任何写操作。'
                    : ''}
                </p>
              </div>
              {sse.error.code !== 40004 && (
                <div className="flex items-center gap-2">
                  {sse.error.code === 40001 && scopeEnabled && (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setScopeEnabled(false);
                        void handleAsk(currentQuestionTitle, { forceLegacy: true });
                      }}
                    >
                      改用基础问数重试
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleAsk(currentQuestionTitle)}
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    重新问数
                  </Button>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* 3.5 权限变更/失权清理提示条 */}
        {authRevokedNotice && (
          <div
            role="alert"
            className="shrink-0 flex items-center gap-3 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
          >
            <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="flex-1 font-medium">{authRevokedNotice}</span>
          </div>
        )}

        {/* 3.6 报告导出异常提示条 */}
        {exportError && (
          <div
            role="alert"
            className="shrink-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-status-danger-bg px-4 py-2.5 text-xs text-status-danger"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{exportError.message}</span>
            </div>
            {exportError.canFallbackSync && exportError.format && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleExportReport(exportError.format!, { forceSync: true })}
              >
                改用旧版同步导出
              </Button>
            )}
          </div>
        )}

        {/* 3.7 异步报告真实任务状态条与授权下载入口 */}
        {exportTask && exportTaskMeta && (
          <div
            aria-label="报告导出任务状态"
            className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-2.5 text-xs shadow-island"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <FileText className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate font-semibold text-primary">
                    {exportTaskMeta.title}.{exportTaskMeta.format}
                  </span>
                  <Badge
                    tone={
                      exportTask.status === 'succeeded'
                        ? 'success'
                        : exportTask.status === 'failed' || exportTask.status === 'cancelled'
                          ? 'warning'
                          : 'accent'
                    }
                  >
                    {TASK_STATUS_LABELS[exportTask.status] ?? exportTask.status}
                  </Badge>
                  <span className="font-mono text-muted tabular-nums">
                    {exportTask.progress}%
                  </span>
                </div>
                <div className="mt-0.5 text-muted">
                  {exportTask.stage || '正在按授权范围排版生成报告'}
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {!isTerminalTaskStatus(exportTask.status) && (
                <Button variant="secondary" size="sm" onClick={() => void handleRefreshExportTask()}>
                  <RefreshCw className="h-3.5 w-3.5" />
                  刷新进度
                </Button>
              )}
              {exportTask.status === 'succeeded' && (
                <Button
                  variant="primary"
                  size="sm"
                  loading={downloadingExport}
                  onClick={() => void handleDownloadAsyncExport()}
                >
                  <Download className="h-3.5 w-3.5" />
                  授权下载报告
                </Button>
              )}
            </div>
          </div>
        )}

        {/* 4. 导出成功微提示条 */}
        <AnimatePresence>
          {exportSuccessMsg && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success"
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{exportSuccessMsg}</span>
            </motion.div>
          )}
        </AnimatePresence>

        {/* 5. 主内容画布：欢迎空态 vs 7:5 出版级图表与 Lumi 研判双栏 */}
        {!hasResultSurface ? (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="flex min-h-full items-center justify-center rounded-xl border border-border bg-surface px-6 py-5 shadow-island"
          >
            <div className="mx-auto flex w-full max-w-2xl flex-col items-center text-center">
              <div className="lumi-stage flex h-16 w-16 items-center justify-center rounded-full border border-border shadow-float">
                <LumiMascot state="idle" size={56} />
              </div>
              <h1 className="mt-3 text-[19px] font-semibold tracking-tight text-primary">
                你好，我是青脉小呱 — 想盘点哪类人才数据？
              </h1>
              <p className="mt-1 max-w-lg text-[13px] text-secondary">
                选择常用问题，或输入想了解的部门、人员范围和统计指标。结果可导出为 Word 或 PDF。
              </p>

              <div className="mt-4 grid w-full grid-cols-1 gap-2.5 text-left sm:grid-cols-2">
                {STARTER_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.question}
                      type="button"
                      onClick={() => void handleAsk(card.question)}
                      className="group flex cursor-pointer items-start gap-2.5 rounded-xl border border-border bg-elevated p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-border-accent hover:bg-surface hover:shadow-float"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent transition-transform duration-200 group-hover:scale-105">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-accent">
                            {card.tag}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-muted opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent group-hover:opacity-100" />
                        </div>
                        <div className="mt-0.5 text-[13px] font-semibold text-primary">
                          {card.title}
                        </div>
                        <p className="mt-0.5 line-clamp-1 text-[11.5px] text-muted">
                          {card.question}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </motion.div>
        ) : historyLoading ? (
          <div className="grid grid-cols-12 gap-3.5">
            <SkeletonBlock className="col-span-12 h-[440px] rounded-xl lg:col-span-7" />
            <SkeletonBlock className="col-span-12 h-[440px] rounded-xl lg:col-span-5" />
          </div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3.5 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col"
          >
            {/* 当前问数上下文与一键高清图文导出栏 */}
            <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3 shadow-island">
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-[16px] font-semibold tracking-tight text-primary">
                  {currentQuestionTitle || '统计可视化结果'}
                </h1>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
                  <span>{sse.isStreaming ? '正在分析' : snapshotDate ? '历史快照 · ' + snapshotDate : '本次查询'}</span>
                  <span>·</span>
                  <span>{chartPayload ? chartPayload.rows.length + ' 组数据' : sse.isStreaming ? '等待数据' : '暂无数据'}</span>
                  {analyticsResult?.data_as_of && (
                    <>
                      <span>·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock3 className="h-3 w-3" />
                        数据截至 {formatDataAsOf(analyticsResult.data_as_of)}
                      </span>
                    </>
                  )}
                  {snapshotDate && currentQuestionTitle && chartPayload && (
                    <button type="button" className="inline-flex cursor-pointer items-center gap-1 text-accent" onClick={() => void handleAsk(currentQuestionTitle)}>
                      <RefreshCw className="h-3 w-3" />重新查询
                    </button>
                  )}
                </div>
                {activeScopeChips.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {activeScopeChips.map((chip) => (
                      <Badge key={chip} tone="neutral">
                        {chip}
                      </Badge>
                    ))}
                    {analyticsResult && analyticsResult.status === 'ready' && (
                      <>
                        <Badge tone="neutral">
                          合计：{formatMetricCell(analyticsResult.total).text}
                        </Badge>
                        <Badge tone="neutral">
                          分母：{formatMetricCell(analyticsResult.denominator_value).text}
                        </Badge>
                      </>
                    )}
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    sse.isStreaming ||
                    !activeMessageId ||
                    (!chartPayload && !displayedAnalysis) ||
                    analyticsResult?.status === 'clarification_required' ||
                    analyticsResult?.status === 'unavailable'
                  }
                  loading={exportingFormat === 'docx'}
                  onClick={() => void handleExportReport('docx')}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  导出 Word
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={
                    sse.isStreaming ||
                    !activeMessageId ||
                    (!chartPayload && !displayedAnalysis) ||
                    analyticsResult?.status === 'clarification_required' ||
                    analyticsResult?.status === 'unavailable'
                  }
                  loading={exportingFormat === 'pdf'}
                  onClick={() => void handleExportReport('pdf')}
                  className="border-border-accent bg-accent-subtle text-accent hover:bg-accent hover:text-on-accent"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  导出高清 PDF
                </Button>
              </div>
            </div>

            {analyticsResult?.status === 'clarification_required' && (
              <div
                role="status"
                aria-label="口径澄清提示"
                className="shrink-0 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-5 py-3.5"
              >
                <div className="flex items-start gap-2.5">
                  <HelpCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-warning" />
                  <div>
                    <div className="text-xs font-semibold text-status-warning">
                      存在统计口径歧义，请先澄清后再出图
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-primary">
                      {analyticsResult.clarification || '请补充明确部门、人员范围或时间区间，系统不会用默认值代替未知条件。'}
                    </p>
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setScopePanelOpen(true);
                    inputRef.current?.focus();
                  }}
                >
                  补充口径并追问
                </Button>
              </div>
            )}

            {analyticsResult?.limitations && analyticsResult.limitations.length > 0 && (
              <div className="shrink-0 rounded-xl border border-border bg-elevated px-4 py-2 text-xs text-secondary">
                <span className="font-semibold text-primary">统计口径与局限说明：</span>
                {analyticsResult.limitations.join('；')}
              </div>
            )}

            {totals && (
              <div className="grid grid-cols-4 gap-3.5">
                {[
                  ['查询总人数', total], ['内部在职', totals.active], ['外部储备', totals.reserve],
                  ['储备占比', total ? (100 * totals.reserve / total).toFixed(1) + '%' : '—'],
                ].map(([name, value]) => (
                  <div key={name} className="rounded-xl border border-border bg-surface px-5 py-3 shadow-island">
                    <div className="text-sm text-secondary">{name}</div>
                    <div className="mt-1 text-2xl font-semibold text-primary tabular-nums">{value}</div>
                  </div>
                ))}
              </div>
            )}

            {/* 结果两栏分别滚动，避免长解读把图表推离视口。切换会话时重置阅读位置。 */}
            <div key={activeSessionId} className="grid min-w-0 grid-cols-12 gap-3.5 lg:min-h-48 lg:flex-1 lg:grid-rows-1">
              {/* 左 7 列：出版级图表岛 + 关键指标读数带 + 弹簧滑块切换器 + 深色终端 SQL 溯源 */}
              <div role="region" aria-label="统计图表和明细" tabIndex={0}
                className="col-span-12 min-h-0 min-w-0 overflow-y-auto overscroll-y-contain rounded-xl border border-border bg-surface p-5 shadow-island focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                  <span className="text-xs font-semibold text-secondary">
                    {totals ? (activeChartType === 'pie' || activeChartType === 'radar' ? '各部门总人数' : '部门人才分布') : '统计结果'}
                  </span>

                  {/* Framer Motion 弹簧滑动 5 图型切换器 */}
                  {chartPayload && (
                    <div className="inline-flex rounded-lg border border-border bg-subtle p-1">
                      {CHART_SWITCHERS.map((sw) => {
                        const Icon = sw.icon;
                        const active = activeChartType === sw.type;
                        return (
                          <button
                            key={sw.type}
                            type="button"
                            onClick={() => setActiveChartType(sw.type)}
                            className={cn(
                              'relative flex cursor-pointer items-center gap-1 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors',
                              active
                                ? 'text-accent'
                                : 'text-secondary hover:text-primary',
                            )}
                          >
                            {active && (
                              <motion.span
                                layoutId="analytics-chart-tab"
                                transition={{
                                  type: 'spring',
                                  stiffness: 460,
                                  damping: 34,
                                }}
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 rounded-sm bg-surface shadow-xs"
                              />
                            )}
                            <Icon
                              className="relative z-10 h-3.5 w-3.5"
                              aria-hidden="true"
                            />
                            <span className="relative z-10">{sw.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* 高管级三栏核心统计读数带 */}
                {kpiSummary && !totals && (
                  <div className="mb-3.5 grid grid-cols-3 gap-2.5">
                    <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
                      <div className="text-[11px] font-medium text-muted">
                        {kpiSummary.primaryLabel}
                      </div>
                      <div className="mt-0.5 font-mono text-lg font-bold tracking-tight text-primary tabular-nums">
                        {kpiSummary.primaryValue}
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
                      <div className="text-[11px] font-medium text-muted">
                        最高值维度
                      </div>
                      <div className="mt-0.5 flex items-baseline gap-1.5">
                        <span className="truncate text-sm font-semibold text-primary">
                          {kpiSummary.peakLabel}
                        </span>
                        <span className="font-mono text-sm font-bold text-accent tabular-nums">
                          {kpiSummary.peakValue}
                        </span>
                      </div>
                    </div>
                    <div className="rounded-lg border border-border bg-elevated px-3.5 py-2.5">
                      <div className="text-[11px] font-medium text-muted">
                        覆盖维度数
                      </div>
                      <div className="mt-0.5 font-mono text-lg font-bold tracking-tight text-primary tabular-nums">
                        {kpiSummary.dimCount}
                        <span className="ml-1 font-sans text-xs font-normal text-muted">
                          项
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {/* 图表 / 明细表渲染区 */}
                <div
                  className="mt-1"
                >
                  {analyticsResult?.status === 'clarification_required' ? (
                    <div className="flex h-[340px] flex-col items-center justify-center rounded-lg bg-elevated px-6 text-center">
                      <HelpCircle className="h-8 w-8 text-status-warning" />
                      <p className="mt-3 text-sm font-semibold text-primary">等待澄清统计口径</p>
                      <p className="mt-1 max-w-md text-xs text-secondary">
                        {analyticsResult.clarification || '请在下方补充您的统计口径，明确后再生成图表与报告。'}
                      </p>
                    </div>
                  ) : analyticsResult?.status === 'unavailable' ? (
                    <div className="flex h-[340px] flex-col items-center justify-center rounded-lg bg-elevated px-6 text-center">
                      <LumiMascot state="empty" size={64} />
                      <p className="mt-3 text-sm font-semibold text-primary">当前统计暂不可用</p>
                      <p className="mt-1 max-w-md text-xs text-secondary">
                        数据源或口径条件暂不满足，系统不会填充伪 0 值，请调整口径或稍后重试。
                      </p>
                    </div>
                  ) : analyticsResult?.status === 'empty' ? (
                    <div className="flex h-[340px] flex-col items-center justify-center rounded-lg bg-elevated px-6 text-center">
                      <LumiMascot state="empty" size={64} />
                      <p className="mt-3 text-sm font-semibold text-primary">当前筛选条件下暂无符合记录</p>
                      <p className="mt-1 max-w-md text-xs text-secondary">
                        已按您的授权范围完成统计，当前条件下无匹配记录（与数据缺失/未知区分）。
                      </p>
                    </div>
                  ) : !chartPayload || !chartPayload.rows.length ? (
                    <div className="flex h-[340px] flex-col items-center justify-center rounded-lg bg-elevated">
                      <LumiMascot state={sse.isStreaming ? "thinking" : "empty"} size={64} />
                      <p className="mt-3 text-xs font-medium text-secondary">
                        {sse.isStreaming ? '正在汇总查询结果…' : '没有可展示的数据'}
                      </p>
                    </div>
                  ) : (
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={activeChartType}
                        initial={activeChartType === 'table' ? { opacity: 0, y: 6 } : false}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                      >
                        {activeChartType === 'table' ? (
                          <div className="space-y-3.5">
                            {/* 顶部结构占比堆叠分布条（一眼看清各维度权重） */}
                            {!totals && tableStats.segments.length > 1 && (
                              <div className="rounded-lg border border-border bg-elevated px-4 py-3">
                                <div className="mb-2 flex items-center justify-between text-[11.5px]">
                                  <span className="font-semibold text-secondary">
                                    结构占比分布总览
                                  </span>
                                  <span className="font-mono text-muted tabular-nums">
                                    共 {tableStats.segments.length} 项维度
                                  </span>
                                </div>
                                <div className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-subtle p-0.5">
                                  {tableStats.segments.map((seg, sIdx) => (
                                    <motion.div
                                      key={`${seg.label}-${sIdx}`}
                                      initial={{ width: 0 }}
                                      animate={{ width: `${seg.pct}%` }}
                                      transition={{
                                        duration: 0.65,
                                        delay: sIdx * 0.06,
                                        ease: [0.22, 1, 0.36, 1],
                                      }}
                                      title={`${seg.label}：${seg.value}（${seg.pct.toFixed(1)}%）`}
                                      className={cn(
                                        'h-full rounded-full first:rounded-l-full last:rounded-r-full',
                                        STACK_SEGMENT_BG[sIdx % STACK_SEGMENT_BG.length],
                                      )}
                                    />
                                  ))}
                                </div>
                                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px]">
                                  {tableStats.segments.map((seg, sIdx) => (
                                    <span
                                      key={`${seg.label}-leg-${sIdx}`}
                                      className="inline-flex items-center gap-1.5 text-secondary"
                                    >
                                      <span
                                        className={cn(
                                          'h-2 w-2 rounded-full',
                                          STACK_SEGMENT_BG[sIdx % STACK_SEGMENT_BG.length],
                                        )}
                                      />
                                      <span className="font-medium text-primary">
                                        {seg.label}
                                      </span>
                                      <span className="font-mono text-muted tabular-nums">
                                        {seg.pct.toFixed(1)}%
                                      </span>
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {/* 高质感舒展数据明细表（全宽渐变数据条 + 合计行） */}
                            <div className="overflow-x-auto rounded-xl border border-border bg-surface">
                              <table className="w-full border-collapse text-left text-[13px]">
                                <thead>
                                  <tr className="border-b border-border bg-elevated text-xs font-semibold text-secondary">
                                    {chartPayload.columns.map((col, hIdx) => (
                                      <th
                                        key={col}
                                        className={cn(
                                          'px-4 py-3',
                                          hIdx === 0 ? 'w-[28%]' : 'min-w-[160px]',
                                        )}
                                      >
                                        <span>{col}</span>
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-border">
                                  {chartPayload.rows.map((r, rIdx) => (
                                    <motion.tr
                                      key={rIdx}
                                      initial={{ opacity: 0, x: -8 }}
                                      animate={{ opacity: 1, x: 0 }}
                                      transition={{
                                        duration: 0.26,
                                        delay: rIdx * 0.055,
                                        ease: [0.22, 1, 0.36, 1],
                                      }}
                                      className="transition-colors hover:bg-elevated/80"
                                    >
                                      {chartPayload.columns.map((col, cIdx) => {
                                        const rawVal = r[col];
                                        const isPct = isPercentColumn(col);
                                        const cell = formatMetricCell(rawVal, isPct);
                                        const numVal = toKnownNumber(rawVal);
                                        const maxCol = tableStats.maxMap[col];
                                        const barPct =
                                          cIdx > 0 &&
                                          maxCol &&
                                          numVal !== null &&
                                          numVal >= 0
                                            ? isPct
                                              ? Math.min(100, numVal)
                                              : Math.min(100, (numVal / maxCol) * 100)
                                            : null;
                                        const isPeak =
                                          cIdx > 0 &&
                                          maxCol !== undefined &&
                                          numVal !== null &&
                                          numVal === maxCol &&
                                          numVal > 0;

                                        if (cIdx === 0) {
                                          return (
                                            <td
                                              key={col}
                                              className="px-4 py-3.5 font-semibold text-primary"
                                            >
                                              <div className="flex items-center gap-2.5">
                                                <span
                                                  className={cn(
                                                    'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-sm font-mono text-[11px] font-semibold tabular-nums',
                                                    rIdx === 0
                                                      ? 'bg-accent text-on-accent'
                                                      : 'bg-subtle text-secondary',
                                                  )}
                                                >
                                                  {String(rIdx + 1).padStart(2, '0')}
                                                </span>
                                                <span className={cn(cell.isUnknown && 'italic text-muted')}>
                                                  {cell.text}
                                                </span>
                                              </div>
                                            </td>
                                          );
                                        }

                                        return (
                                          <td
                                            key={col}
                                            className="px-4 py-3.5 font-mono text-primary tabular-nums"
                                            title={cell.isUnknown ? '数据缺失或未知，非数值 0' : undefined}
                                          >
                                            <div className="flex items-center gap-3">
                                              <span
                                                className={cn(
                                                  'w-12 shrink-0 text-right text-[13px] font-bold',
                                                  cell.isUnknown
                                                    ? 'font-sans text-xs font-normal italic text-muted'
                                                    : isPeak
                                                      ? 'text-accent'
                                                      : 'text-primary',
                                                )}
                                              >
                                                {cell.text}
                                              </span>
                                              {barPct !== null && (
                                                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
                                                  <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${barPct === 0 ? 0 : Math.max(barPct, 3)}%` }}
                                                    transition={{
                                                      duration: 0.7,
                                                      delay: 0.08 + rIdx * 0.07,
                                                      ease: [0.22, 1, 0.36, 1],
                                                    }}
                                                    className={cn(
                                                      'h-full rounded-full',
                                                      isPeak
                                                        ? 'table-bar-grad-hi'
                                                        : 'table-bar-grad',
                                                    )}
                                                  />
                                                </div>
                                              )}
                                            </div>
                                          </td>
                                        );
                                      })}
                                    </motion.tr>
                                  ))}
                                </tbody>
                                {/* 合计 / 汇总底栏 */}
                                <tfoot>
                                  <tr className="border-t border-border-strong bg-elevated font-semibold text-primary">
                                    {chartPayload.columns.map((col, cIdx) => {
                                      if (cIdx === 0) {
                                        return (
                                          <td key={col} className="px-4 py-3 text-xs text-secondary">
                                            合计 / 汇总（{chartPayload.rows.length} 项）
                                          </td>
                                        );
                                      }
                                      const sumVal = tableStats.sumMap[col];
                                      const isPct = isPercentColumn(col);
                                      const isScore = /分|avg|score|均值/i.test(col);
                                      if (sumVal === undefined || isPct || isScore) {
                                        return (
                                          <td key={col} className="px-4 py-3 text-xs text-muted">
                                            -
                                          </td>
                                        );
                                      }
                                      const displayVal = Number.isInteger(sumVal) ? String(sumVal) : sumVal.toFixed(1);
                                      return (
                                        <td
                                          key={col}
                                          className="px-4 py-3 font-mono text-[13px] font-bold text-primary tabular-nums"
                                        >
                                          <span className="inline-block w-12 text-right">
                                            {displayVal}
                                          </span>
                                        </td>
                                      );
                                    })}
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                          </div>
                        ) : (
                          chartOption && (
                            <EChartBox
                              ref={chartBoxRef}
                              height="clamp(16rem, calc(100vh - 42rem), 28rem)"
                              option={chartOption}
                            />
                          )
                        )}
                      </motion.div>
                    </AnimatePresence>
                  )}
                </div>

                {/* 可折叠 SQL 只读溯源抽屉 */}
                {chartPayload?.generated_sql && (
                  <div className="mt-4 overflow-hidden rounded-lg border border-border bg-elevated">
                    <div className="flex items-center justify-between px-3.5 py-2">
                      <button
                        type="button"
                        onClick={() => setSqlExpanded((v) => !v)}
                        className="flex flex-1 cursor-pointer items-center gap-2 text-left text-xs font-medium text-primary"
                      >
                        <Code2 className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                        <span>数据查询溯源明细</span>
                        <Badge tone="success" className="text-[10.5px]">
                          仅限只读查询
                        </Badge>
                      </button>

                      <div className="flex items-center gap-1.5">
                        {sqlExpanded && (
                          <button
                            type="button"
                            onClick={() => void handleCopySql()}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-[11px] font-medium text-secondary transition-colors hover:bg-surface hover:text-primary"
                          >
                            {sqlCopied ? (
                              <>
                                <Check className="h-3 w-3 text-status-success" />
                                <span className="text-status-success">已复制</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>复制</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setSqlExpanded((v) => !v)}
                          aria-label={sqlExpanded ? '收起查询溯源' : '展开查询溯源'}
                          className="cursor-pointer rounded-sm p-1 text-muted hover:bg-surface hover:text-primary"
                        >
                          <ChevronDown
                            className={cn(
                              'h-3.5 w-3.5 transition-transform duration-200',
                              sqlExpanded && 'rotate-180',
                            )}
                          />
                        </button>
                      </div>
                    </div>

                    <AnimatePresence initial={false}>
                      {sqlExpanded && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                          className="overflow-hidden border-t border-border"
                        >
                          <pre className="sql-terminal overflow-x-auto whitespace-pre-wrap break-words p-4 font-mono text-[11.5px] leading-relaxed">
                            {chartPayload.generated_sql}
                          </pre>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                )}
              </div>

              {/* 右 5 列：链灵 Lumi 伴随式异常研判岛 */}
              <div className="col-span-12 flex min-h-0 min-w-0 flex-col rounded-xl border border-border bg-surface p-5 shadow-island lg:col-span-5">
                <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="lumi-stage flex h-8 w-8 items-center justify-center rounded-md border border-border">
                      <LumiMascot
                        state={lumiState}
                        size={28}
                        showHalo={false}
                      />
                    </div>
                    <div>
                      <div className="text-[13.5px] font-semibold text-primary">
                        小呱分析与建议
                      </div>
                      <div className="text-[11px] text-muted">
                        {totals ? '根据本次查询结果计算' : '由 AI 生成，请结合数据核对'}
                      </div>
                    </div>
                  </div>
                  <Badge
                    tone={
                      sse.isStreaming
                        ? 'accent'
                        : displayedAnalysis
                          ? 'success'
                          : 'neutral'
                    }
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {sse.isStreaming ? '研判中' : '决策建议'}
                  </Badge>
                </div>

                <div role="region" aria-label="小呱分析与建议" tabIndex={0}
                  className="mt-4 min-h-0 flex-1 overflow-y-auto overscroll-y-contain pr-2 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent">
                  {totals && chartPayload && <DepartmentInsights rows={chartPayload.rows} reserve={totals.reserve} />}
                  {sse.isStreaming && (
                    <div className="mb-3">
                      <AiStepLoader
                        currentStep={sse.currentStep}
                        stepHistory={sse.stepHistory}
                        isStreaming={sse.isStreaming}
                        onStop={sse.stopStreaming}
                      />
                    </div>
                  )}
                  {displayedAnalysis ? (
                    <div>
                      {totals && !sse.isStreaming ? (
                        <details>
                          <summary className="cursor-pointer text-sm font-medium text-accent">查看 AI 解读</summary>
                          <p className="my-2 text-xs text-muted">由 AI 生成，涉及数字请以查询明细为准。</p>
                          <FormattedMarkdownText text={displayedAnalysis} />
                        </details>
                      ) : <FormattedMarkdownText text={displayedAnalysis} />}
                      {sse.isStreaming && (
                        <span
                          aria-hidden="true"
                          className="mt-2 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-accent align-middle"
                        />
                      )}
                    </div>
                  ) : !sse.isStreaming ? (
                    <p className="text-sm text-muted">暂无 AI 解读</p>
                  ) : (
                    <div className="space-y-3 py-2">
                      <SkeletonBlock className="h-5 w-2/3 rounded-md" />
                      <SkeletonBlock className="h-4 w-full rounded-md" />
                      <SkeletonBlock className="h-4 w-5/6 rounded-md" />
                      <SkeletonBlock className="h-4 w-4/5 rounded-md" />
                    </div>
                  )}
                  {/* 智能追问推荐胶囊（Hex / Perplexity 延续感） */}
                  {!sse.isStreaming && displayedAnalysis && (
                    <div className="mt-4 border-t border-border pt-3.5">
                      <div className="mb-2 text-[11px] font-semibold text-muted">
                        相关问题
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {followUpSuggestions.map((item) => (
                          <button
                            key={item.question}
                            type="button"
                            onClick={() => void handleAsk(item.question)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-border bg-elevated px-2.5 py-1 text-[11.5px] font-medium text-secondary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent active:scale-95"
                          >
                            <span>{item.title}</span>
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        )}

        </div>
        <div className="shrink-0">
          <AiThinkingOrbInput
            compact
            value={questionInput}
            onChange={setQuestionInput}
            onSubmit={(q) => void handleAsk(q)}
            onStop={sse.stopStreaming}
            loading={sse.isStreaming}
            celebrating={lumiState === 'celebrate'}
            placeholder="向青脉小呱提问，例如：统计各部门 35 岁及以下本科及以上青年骨干人才分布..."
            helperText={LUMI_STATUS_HINT[lumiState]}
            thinkingLabel={
              sse.currentStep?.label ||
              '青脉小呱正在解析口径并生成只读统计分析'
            }
            submitLabel="安全问数"
            examplesLabel="快捷问数："
            shortcutKey="Enter"
            shortcutText="发送提问"
            inputRef={inputRef}
            examples={
              !hasResultSurface
                ? []
                : STARTER_CARDS.map((card) => ({
                    short: card.shortLabel,
                    query: card.question,
                  }))
            }
          />
        </div>
      </section>
    </div>
  );
}
