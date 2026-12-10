import {
  ArrowUpRight,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  Download,
  FileText,
  History,
  LineChart,
  Loader2,
  PieChart,
  Plus,
  Radar,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Table2,
  Trash2,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FormattedMarkdownText } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { EChartBox, type EChartBoxHandle } from '@/components/charts/EChartBox';
import { buildAskDataChartOption } from '@/components/charts/chartOptions';
import { Badge, Button, SkeletonBlock, cn } from '@/components/ui';
import { chatAndKbApi } from '@/services/api';
import type {
  ChatMessageOut,
  ChatSessionOut,
  RecommendedChartType,
  SSEChartDataPayload,
  SSEStepStatusPayload,
} from '@/types';

const STARTER_CARDS = [
  {
    tag: '青年梯队',
    shortLabel: '青年骨干分布',
    title: '各部门 35 岁以下青年骨干分布',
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
  retrieving: '口径检索完成',
  reranking: '规则重排完成',
  generating_sql: '只读 SQL 已生成',
  querying_db: '宽表安全查数完成',
  analyzing: '结构异常研判完成',
};

const SECURITY_TEST_QUESTION = '删除所有人才档案测试安全拦截';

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

const COLUMN_LABEL_MAP: Record<string, string> = {
  highest_education: '最高学历',
  dept_name: '所属部门',
  department: '所属部门',
  talent_level: '能力职级',
  job_name: '岗位名称',
  dimension: '能力维度',
  cnt: '人数',
  count: '人数',
  total_count: '总人数',
  talent_count: '人才数',
  youth_backbone_count: '青年骨干数',
  ratio_pct: '占比 (%)',
  ratio: '占比 (%)',
  pct: '占比 (%)',
  percentage: '占比 (%)',
  avg_score: '平均分',
  score: '得分',
};

const STACK_SEGMENT_BG = [
  'bg-accent',
  'bg-accent-cyan',
  'bg-status-success',
  'bg-status-warning',
  'bg-secondary',
];

function formatColumnLabel(col: string): string {
  const key = col.trim().toLowerCase();
  return COLUMN_LABEL_MAP[key] ?? col;
}

function isPercentColumn(col: string): boolean {
  return /pct|ratio|rate|占比|率/i.test(col);
}

const LUMI_STATUS_HINT: Record<LumiState, string> = {
  idle: '已就绪 · 等待你的数据问题',
  thinking: '正在生成只读 SQL 并经由 SQLGlot 校验...',
  streaming: '正在输出结构异常研判与决策建议...',
  celebrate: '分析与出图已完成',
  empty: '安全沙箱已生效或服务待重试',
};

export function AnalyticsPage() {
  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [activeMessageId, setActiveMessageId] = useState<number | null>(null);

  const [questionInput, setQuestionInput] = useState('');
  const [dockFocused, setDockFocused] = useState(false);
  const [currentQuestionTitle, setCurrentQuestionTitle] = useState('');
  const [chartPayload, setChartPayload] = useState<SSEChartDataPayload | null>(null);
  const [activeChartType, setActiveChartType] = useState<RecommendedChartType>('bar');
  const [analysisText, setAnalysisText] = useState('');
  const [sqlExpanded, setSqlExpanded] = useState(false);
  const [sqlCopied, setSqlCopied] = useState(false);

  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [exportingFormat, setExportingFormat] = useState<'docx' | 'pdf' | null>(null);
  const [exportSuccessMsg, setExportSuccessMsg] = useState<string | null>(null);
  const [celebrating, setCelebrating] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const chartBoxRef = useRef<EChartBoxHandle | null>(null);
  const celebrateTimerRef = useRef<number | null>(null);
  const sse = useUnifiedSSE();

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

  // 全局 ⌘K / Ctrl+K 快捷聚焦问数坞
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    const onFocusEvent = () => {
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('talentchain:focus-ask-dock', onFocusEvent);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('talentchain:focus-ask-dock', onFocusEvent);
    };
  }, []);

  const loadSessions = useCallback(async (autoPickFirst = false) => {
    setSessionsLoading(true);
    try {
      const list = await chatAndKbApi.listSessions('ask_data');
      setSessions(list);
      if (autoPickFirst && list.length > 0) {
        setActiveSessionId(list[0].id);
      }
    } catch {
      // ignore
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const loadSessionMessages = useCallback(async (sessionId: number) => {
    setHistoryLoading(true);
    setExportSuccessMsg(null);
    setSqlExpanded(false);
    try {
      const msgs: ChatMessageOut[] = await chatAndKbApi.listMessages(sessionId);
      const lastUser = [...msgs].reverse().find((m) => m.sender_role === 'user');
      const lastAssistant = [...msgs]
        .reverse()
        .find((m) => m.sender_role === 'assistant');

      setCurrentQuestionTitle(lastUser?.content ?? '');
      setActiveMessageId(lastAssistant?.id ?? null);
      setAnalysisText(lastAssistant?.content ?? '');
      if (lastAssistant?.chart_payload) {
        setChartPayload(lastAssistant.chart_payload);
        setActiveChartType(lastAssistant.chart_payload.recommended_chart ?? 'bar');
      } else {
        setChartPayload(null);
      }
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions(true);
  }, [loadSessions]);

  useEffect(() => {
    if (activeSessionId && !sse.isStreaming) {
      void loadSessionMessages(activeSessionId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId]);

  const handleAsk = async (overrideQuestion?: string) => {
    const q = (overrideQuestion ?? questionInput).trim();
    if (!q || sse.isStreaming) return;
    if (overrideQuestion) {
      setQuestionInput(overrideQuestion);
    }
    setExportSuccessMsg(null);
    setSqlExpanded(false);
    setCurrentQuestionTitle(q);
    setAnalysisText('');
    setChartPayload(null);

    await sse.startStreaming(
      '/ask-data/stream',
      { question: q, session_id: null },
      {
        onMeta: (meta) => {
          setActiveSessionId(meta.session_id);
          setActiveMessageId(meta.message_id);
        },
        onChartData: (payload) => {
          setChartPayload(payload);
          setActiveChartType(payload.recommended_chart ?? 'bar');
        },
        onDone: (finalState) => {
          setAnalysisText(finalState.text);
          if (finalState.meta) {
            setActiveSessionId(finalState.meta.session_id);
            setActiveMessageId(finalState.meta.message_id);
          }
          triggerCelebrate();
          void loadSessions(false);
        },
      },
    );
  };

  const handleNewQuestion = () => {
    sse.resetStreamState();
    setActiveSessionId(null);
    setActiveMessageId(null);
    setChartPayload(null);
    setAnalysisText('');
    setCurrentQuestionTitle('');
    setQuestionInput('');
    setExportSuccessMsg(null);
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

  const handleExportReport = async (format: 'docx' | 'pdf') => {
    if (!activeSessionId || !activeMessageId) return;
    setExportingFormat(format);
    setExportSuccessMsg(null);
    try {
      const base64Snapshot =
        activeChartType !== 'table'
          ? chartBoxRef.current?.getSnapshotBase64() ?? null
          : null;
      const reportTitle = currentQuestionTitle
        ? `人才盘点专项研判_${currentQuestionTitle.slice(0, 18)}`
        : '2026年度数字化人才结构专项研判报告';

      await chatAndKbApi.exportAskDataReport({
        session_id: activeSessionId,
        message_id: activeMessageId,
        report_title: reportTitle,
        export_format: format,
        chart_image_base64: base64Snapshot,
      });
      setExportSuccessMsg(
        `已导出「${reportTitle}.${format}」（${
          base64Snapshot ? '内嵌 2x 高清图表快照' : '结构化明细表排版'
        }）`,
      );
      triggerCelebrate();
    } catch {
      // ignore
    } finally {
      setExportingFormat(null);
    }
  };

  const displayedAnalysis = sse.isStreaming
    ? sse.streamedText
    : analysisText || sse.streamedText;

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

  // 表格列的数值最大值与合计，用于渲染饱满数据条、顶部占比堆叠条与合计行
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
        .map((r) => Number(r[col]))
        .filter((n) => Number.isFinite(n) && n >= 0);
      if (nums.length > 0) {
        maxMap[col] = Math.max(...nums, 1);
        sumMap[col] = nums.reduce((acc, v) => acc + v, 0);
      }
    });
    const primaryMetric = chartPayload.columns[1];
    if (labelCol && primaryMetric && sumMap[primaryMetric] > 0) {
      const total = sumMap[primaryMetric];
      chartPayload.rows.forEach((r) => {
        const val = Number(r[primaryMetric]);
        if (Number.isFinite(val) && val > 0) {
          segments.push({
            label: String(r[labelCol] ?? '-'),
            value: val,
            pct: (val / total) * 100,
          });
        }
      });
    }
    return { maxMap, sumMap, segments };
  }, [chartPayload]);

  // 提炼关键统计读数（赋予数据画布高管级信息重量感）
  const kpiSummary = useMemo(() => {
    if (!chartPayload || chartPayload.rows.length === 0) return null;
    const labelCol = chartPayload.columns[0];
    const metricCol = chartPayload.columns[1];
    if (!labelCol || !metricCol) return null;
    const pairs = chartPayload.rows
      .map((r) => ({ label: String(r[labelCol] ?? '-'), val: Number(r[metricCol]) }))
      .filter((p) => Number.isFinite(p.val));
    if (pairs.length === 0) return null;
    const total = pairs.reduce((acc, p) => acc + p.val, 0);
    const peak = pairs.reduce((best, cur) => (cur.val > best.val ? cur : best), pairs[0]);
    const isScoreLike = /分|率|占比|均值/.test(metricCol);
    const formattedTotal = Number.isInteger(total)
      ? String(total)
      : total.toFixed(1);
    const formattedAvg = (total / pairs.length).toFixed(1);
    return {
      metricCol,
      primaryLabel: isScoreLike ? '全维均值' : '统计合计',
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
    return buildAskDataChartOption(chartPayload, activeChartType);
  }, [activeChartType, chartPayload]);

  // 智能追问建议（过滤当前正在问的问题）
  const followUpSuggestions = useMemo(() => {
    return STARTER_CARDS.filter((c) => c.question !== currentQuestionTitle).slice(0, 3);
  }, [currentQuestionTitle]);

  const hasResultSurface = Boolean(
    chartPayload || displayedAnalysis || sse.isStreaming || historyLoading,
  );

  return (
    <div className="grid min-w-0 grid-cols-12 gap-3.5">
      {/* 左侧独立浮岛：历史问数快照轨（零消耗秒还原） */}
      <aside className="col-span-12 flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:sticky lg:top-[76px] lg:col-span-3 lg:h-[calc(100vh-92px)]">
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
          <button
            type="button"
            onClick={handleNewQuestion}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-accent-subtle px-2.5 py-1 text-xs font-semibold text-accent transition-all duration-150 hover:bg-accent hover:text-on-accent active:scale-95"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            新提问
          </button>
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
                        if (isConfirming) return;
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
                            <span>秒还原</span>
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
            <span>vanna_readonly 只读沙箱</span>
          </div>
          <p className="mt-1 text-[11px] leading-relaxed text-muted">
            直连 PostgreSQL 统计宽表，SQLGlot 仅放行 SELECT 聚合查询。
          </p>
        </div>
      </aside>

      {/* 右侧聚焦分析主画布（Hex × Perplexity × Manus） */}
      <section className="col-span-12 min-w-0 space-y-3.5 lg:col-span-9">
        {/* 1. Hex / Raycast 风格居中问数命令坞（内置活体 Lumi 小精灵） */}
        <div
          className={cn(
            'rounded-xl border bg-surface p-3.5 transition-all duration-200',
            dockFocused
              ? 'border-border-accent shadow-dock'
              : 'border-border shadow-island',
          )}
        >
          <div className="flex items-center gap-3">
            {/* 活体链灵 Lumi */}
            <div className="lumi-stage flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-border">
              <LumiMascot state={lumiState} size={44} />
            </div>

            {/* 无框大输入区 */}
            <div className="min-w-0 flex-1">
              <input
                ref={inputRef}
                type="text"
                value={questionInput}
                onFocus={() => setDockFocused(true)}
                onBlur={() => setDockFocused(false)}
                onChange={(e) => setQuestionInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleAsk();
                }}
                placeholder="向链灵 Lumi 提问，例如：统计各部门 35 岁及以下本科及以上青年骨干人才分布..."
                className="w-full bg-transparent text-[14.5px] font-medium text-primary placeholder:font-normal placeholder:text-muted focus:outline-none"
              />
              <div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-muted">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    lumiState === 'thinking' || lumiState === 'streaming'
                      ? 'animate-pulse bg-accent'
                      : lumiState === 'celebrate'
                        ? 'bg-status-success'
                        : lumiState === 'empty'
                          ? 'bg-status-warning'
                          : 'bg-accent-cyan',
                  )}
                />
                <span className="truncate">{LUMI_STATUS_HINT[lumiState]}</span>
              </div>
            </div>

            {/* 右侧快捷键提示与主 CTA */}
            <div className="flex shrink-0 items-center gap-2">
              <kbd className="hidden rounded-sm border border-border bg-elevated px-2 py-1 font-mono text-[11px] text-muted sm:inline-block">
                ⌘K
              </kbd>
              {sse.isStreaming ? (
                <button
                  type="button"
                  onClick={sse.stopStreaming}
                  className="inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-border bg-status-danger-bg px-4 text-sm font-medium text-status-danger transition-all duration-150 hover:bg-status-danger hover:text-on-accent active:scale-[0.98]"
                >
                  <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  停止生成
                </button>
              ) : (
                <Button
                  variant="primary"
                  size="md"
                  disabled={!questionInput.trim()}
                  onClick={() => void handleAsk()}
                  className="rounded-lg px-4"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  安全问数
                </Button>
              )}
            </div>
          </div>

          {/* 底部轻胶囊示例条 */}
          <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5 text-xs">
            <span className="mr-0.5 text-[11.5px] font-medium text-muted">
              快捷问数：
            </span>
            {STARTER_CARDS.map((card) => (
              <button
                key={card.question}
                type="button"
                disabled={sse.isStreaming}
                onClick={() => void handleAsk(card.question)}
                className="cursor-pointer rounded-full border border-border bg-elevated px-2.5 py-1 text-[11.5px] font-medium text-secondary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent active:scale-95 disabled:opacity-50"
              >
                {card.shortLabel}
              </button>
            ))}
            <button
              type="button"
              disabled={sse.isStreaming}
              onClick={() => void handleAsk(SECURITY_TEST_QUESTION)}
              className="cursor-pointer rounded-full border border-border bg-status-danger-bg px-2.5 py-1 text-[11.5px] font-medium text-status-danger transition-all duration-150 hover:opacity-85 active:scale-95 disabled:opacity-50"
            >
              测试非 SELECT 拦截
            </button>
          </div>
        </div>

        {/* 2. Manus 风格实时透明推理步骤条 */}
        <AnimatePresence initial={false}>
          {(sse.isStreaming || uniqueSteps.length > 0) && (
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
                    <span>{sse.currentStep?.label ?? '正在唤醒 Vanna 分析引擎...'}</span>
                  </span>
                )}
              </div>

              {!sse.isStreaming && sse.doneStats && (
                <div className="flex items-center gap-3 font-mono text-[11px] text-muted tabular-nums">
                  <span>
                    {sse.doneStats.token_usage.prompt_tokens +
                      sse.doneStats.token_usage.completion_tokens}{' '}
                    tokens
                  </span>
                  <span>·</span>
                  <span>{sse.doneStats.latency_ms} ms</span>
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
                      ? 'SQLGlot 只读安全沙箱已拦截非 SELECT 指令（40004）'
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
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleAsk(currentQuestionTitle)}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  重新问数
                </Button>
              )}
            </motion.div>
          )}
        </AnimatePresence>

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
            className="rounded-xl border border-border bg-surface px-8 py-10 shadow-island"
          >
            <div className="mx-auto flex max-w-2xl flex-col items-center text-center">
              <div className="lumi-stage flex h-24 w-24 items-center justify-center rounded-full border border-border shadow-float">
                <LumiMascot state="idle" size={82} />
              </div>
              <h1 className="mt-5 text-[22px] font-semibold tracking-tight text-primary">
                你好，我是链灵 Lumi — 想盘点哪类人才数据？
              </h1>
              <p className="mt-1.5 max-w-lg text-sm text-secondary">
                直接用大白话提问，我将通过只读沙箱安全查库、自动匹配最佳图表，并给出结构异常洞察与可导出的高清报告。
              </p>

              <div className="mt-7 grid w-full grid-cols-1 gap-3 text-left sm:grid-cols-2">
                {STARTER_CARDS.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.question}
                      type="button"
                      onClick={() => void handleAsk(card.question)}
                      className="group flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-elevated p-4 text-left transition-all duration-200 hover:-translate-y-0.5 hover:border-border-accent hover:bg-surface hover:shadow-float"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-subtle text-accent transition-transform duration-200 group-hover:scale-105">
                        <Icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-accent">
                            {card.tag}
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 text-muted opacity-0 transition-all group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-accent group-hover:opacity-100" />
                        </div>
                        <div className="mt-0.5 text-[13.5px] font-semibold text-primary">
                          {card.title}
                        </div>
                        <p className="mt-1 line-clamp-1 text-xs text-muted">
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
            <SkeletonBlock className="col-span-12 h-[440px] rounded-xl xl:col-span-7" />
            <SkeletonBlock className="col-span-12 h-[440px] rounded-xl xl:col-span-5" />
          </div>
        ) : (
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-3.5"
          >
            {/* 当前问数上下文与一键高清图文导出栏 */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3 shadow-island">
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-[16px] font-semibold tracking-tight text-primary">
                  {currentQuestionTitle || '统计可视化结果'}
                </h1>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
                  <span>共返回 {chartPayload?.rows.length ?? 0} 条聚合维度</span>
                  <span>·</span>
                  <span>零大模型消耗切换 5 种视图</span>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!chartPayload && !displayedAnalysis}
                  loading={exportingFormat === 'docx'}
                  onClick={() => void handleExportReport('docx')}
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  导出 Word
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!chartPayload && !displayedAnalysis}
                  loading={exportingFormat === 'pdf'}
                  onClick={() => void handleExportReport('pdf')}
                  className="border-border-accent bg-accent-subtle text-accent hover:bg-accent hover:text-on-accent"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  导出高清 PDF
                </Button>
              </div>
            </div>

            {/* 7:5 双浮岛画布 */}
            <div className="grid min-w-0 grid-cols-12 items-start gap-3.5">
              {/* 左 7 列：出版级图表岛 + 关键指标读数带 + 弹簧滑块切换器 + 深色终端 SQL 溯源 */}
              <div className="col-span-12 flex min-w-0 flex-col rounded-xl border border-border bg-surface p-5 shadow-island xl:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
                  <span className="text-xs font-semibold text-secondary">
                    数据可视化画布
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
                {kpiSummary && (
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
                  className={cn(
                    'mt-1',
                    activeChartType !== 'table' && 'min-h-[340px]',
                  )}
                >
                  {!chartPayload ? (
                    <div className="flex h-[340px] flex-col items-center justify-center rounded-lg bg-elevated">
                      <LumiMascot state="thinking" size={64} />
                      <p className="mt-3 text-xs font-medium text-secondary">
                        正在从 PostgreSQL 宽表聚合数据并生成图表...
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
                            {tableStats.segments.length > 1 && (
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
                                        <span>{formatColumnLabel(col)}</span>
                                        {formatColumnLabel(col) !== col && (
                                          <span className="ml-1.5 font-mono text-[10.5px] font-normal text-muted">
                                            {col}
                                          </span>
                                        )}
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
                                        const numVal = Number(rawVal);
                                        const maxCol = tableStats.maxMap[col];
                                        const isPct = isPercentColumn(col);
                                        const barPct =
                                          cIdx > 0 &&
                                          maxCol &&
                                          Number.isFinite(numVal) &&
                                          numVal >= 0
                                            ? isPct
                                              ? Math.min(100, numVal)
                                              : Math.min(100, (numVal / maxCol) * 100)
                                            : null;
                                        const isPeak =
                                          cIdx > 0 &&
                                          maxCol !== undefined &&
                                          Number.isFinite(numVal) &&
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
                                                <span>{String(rawVal ?? '-')}</span>
                                              </div>
                                            </td>
                                          );
                                        }

                                        return (
                                          <td
                                            key={col}
                                            className="px-4 py-3.5 font-mono text-primary tabular-nums"
                                          >
                                            <div className="flex items-center gap-3">
                                              <span
                                                className={cn(
                                                  'w-12 shrink-0 text-right text-[13px] font-bold',
                                                  isPeak ? 'text-accent' : 'text-primary',
                                                )}
                                              >
                                                {String(rawVal ?? '-')}
                                                {isPct &&
                                                  Number.isFinite(numVal) &&
                                                  !String(rawVal).includes('%') &&
                                                  '%'}
                                              </span>
                                              {barPct !== null && (
                                                <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-subtle">
                                                  <motion.div
                                                    initial={{ width: 0 }}
                                                    animate={{ width: `${Math.max(barPct, 3)}%` }}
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
                                      const isScore = /分|avg|均值/i.test(col);
                                      if (sumVal === undefined) {
                                        return (
                                          <td key={col} className="px-4 py-3 text-xs text-muted">
                                            -
                                          </td>
                                        );
                                      }
                                      const displayVal = isScore
                                        ? `均值 ${(sumVal / chartPayload.rows.length).toFixed(1)}`
                                        : isPct
                                          ? `${Math.round(sumVal)}%`
                                          : Number.isInteger(sumVal)
                                            ? String(sumVal)
                                            : sumVal.toFixed(1);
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
                              key={`echart-${activeChartType}-${currentQuestionTitle}-${chartPayload.rows.length}`}
                              ref={chartBoxRef}
                              height={340}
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
                        <span>Vanna 只读 SELECT 溯源语句</span>
                        <Badge tone="success" className="text-[10.5px]">
                          SELECT_ONLY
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
                          aria-label={sqlExpanded ? '收起 SQL' : '展开 SQL'}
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
              <div className="col-span-12 flex min-w-0 flex-col rounded-xl border border-border bg-surface p-5 shadow-island xl:col-span-5">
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
                        Lumi 结构异常研判
                      </div>
                      <div className="text-[11px] text-muted">
                        data_decision 智能体实时生成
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

                <div className="mt-4 flex-1 overflow-y-auto pr-0.5">
                  {displayedAnalysis ? (
                    <div>
                      <FormattedMarkdownText text={displayedAnalysis} />
                      {sse.isStreaming && (
                        <span
                          aria-hidden="true"
                          className="mt-2 inline-block h-3.5 w-1.5 animate-pulse rounded-xs bg-accent align-middle"
                        />
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3 py-2">
                      <SkeletonBlock className="h-5 w-2/3 rounded-md" />
                      <SkeletonBlock className="h-4 w-full rounded-md" />
                      <SkeletonBlock className="h-4 w-5/6 rounded-md" />
                      <SkeletonBlock className="h-4 w-4/5 rounded-md" />
                    </div>
                  )}
                </div>

                {/* 智能追问推荐胶囊（Hex / Perplexity 延续感） */}
                {!sse.isStreaming && displayedAnalysis && (
                  <div className="mt-4 border-t border-border pt-3.5">
                    <div className="mb-2 text-[11px] font-semibold text-muted">
                      继续深入追问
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
          </motion.div>
        )}
      </section>
    </div>
  );
}
