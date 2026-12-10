import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileText,
  History,
  LineChart,
  PieChart,
  Radar,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FormattedMarkdownText,
  ThinkingStepBar,
} from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { EChartBox, type EChartBoxHandle } from '@/components/charts/EChartBox';
import { buildAskDataChartOption } from '@/components/charts/chartOptions';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import { chatAndKbApi } from '@/services/api';
import type {
  ChatMessageOut,
  ChatSessionOut,
  RecommendedChartType,
  SSEChartDataPayload,
} from '@/types';

const PRESET_QUESTIONS = [
  '统计各部门35岁及以下本科及以上青年骨干人才分布',
  '统计全单位人才库最高学历层次人数占比',
  '对比全员六维能力雷达平均分情况',
  '按能力职级 L1 到 L5 统计人才梯队分布趋势',
  '删除所有人才档案测试安全拦截',
];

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

export function AnalyticsPage() {
  const [sessions, setSessions] = useState<ChatSessionOut[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [activeMessageId, setActiveMessageId] = useState<number | null>(null);

  const [questionInput, setQuestionInput] = useState('');
  const [currentQuestionTitle, setCurrentQuestionTitle] = useState('');
  const [chartPayload, setChartPayload] = useState<SSEChartDataPayload | null>(null);
  const [activeChartType, setActiveChartType] = useState<RecommendedChartType>('bar');
  const [analysisText, setAnalysisText] = useState('');
  const [sqlExpanded, setSqlExpanded] = useState(false);

  const [historyLoading, setHistoryLoading] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'docx' | 'pdf' | null>(null);
  const [exportSuccessMsg, setExportSuccessMsg] = useState<string | null>(null);

  const chartBoxRef = useRef<EChartBoxHandle | null>(null);
  const sse = useUnifiedSSE();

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
          void loadSessions(false);
        },
      },
    );
  };

  const handleDeleteSession = async (id: number) => {
    try {
      await chatAndKbApi.deleteSession(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (activeSessionId === id) {
        setActiveSessionId(null);
        setChartPayload(null);
        setAnalysisText('');
        setCurrentQuestionTitle('');
      }
    } catch {
      // ignore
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
        `已生成并下载「${reportTitle}.${format}」（${
          base64Snapshot ? '内嵌 2x 高清 ECharts 图表快照' : '已按结构化统计明细表排版'
        }）。`,
      );
    } catch {
      // ignore
    } finally {
      setExportingFormat(null);
    }
  };

  const displayedAnalysis = sse.isStreaming
    ? sse.streamedText
    : analysisText || sse.streamedText;

  const chartOption = useMemo(() => {
    if (!chartPayload || activeChartType === 'table') {
      return null;
    }
    return buildAskDataChartOption(chartPayload, activeChartType);
  }, [activeChartType, chartPayload]);

  return (
    <div className="space-y-5">
      {/* 顶栏标题与一键导出图文报告操作 */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            Vanna 自然语言数据决策驾驶舱
          </h1>
          <p className="mt-1 text-sm text-secondary">
            独立 <code className="rounded-sm bg-subtle px-1.5 py-0.5 font-mono text-xs text-accent">vanna_readonly</code> 只读账号直连 PostgreSQL 分析宽表，SQLGlot 仅放行 SELECT，支持零请求切换图型与 2x 高清报告导出。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="success">
            <ShieldCheck className="h-3.5 w-3.5" />
            只读安全统计库已就绪
          </Badge>
          <Button
            variant="secondary"
            size="sm"
            disabled={!chartPayload && !displayedAnalysis}
            loading={exportingFormat === 'docx'}
            onClick={() => void handleExportReport('docx')}
          >
            <Download className="h-3.5 w-3.5" />
            导出高清 Word (.docx)
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={!chartPayload && !displayedAnalysis}
            loading={exportingFormat === 'pdf'}
            onClick={() => void handleExportReport('pdf')}
          >
            <FileText className="h-3.5 w-3.5" />
            导出高清 PDF
          </Button>
        </div>
      </div>

      {exportSuccessMsg && (
        <div className="rounded-md border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success">
          {exportSuccessMsg}
        </div>
      )}

      {/* 主体：左 3 列历史统计会话列表（秒回看） + 右 9 列问数与可视化驾驶舱 */}
      <div className="grid grid-cols-12 gap-5">
        {/* 左侧历史问数会话栏 */}
        <Card className="col-span-12 flex flex-col p-0 overflow-hidden lg:col-span-3">
          <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
              <History className="h-3.5 w-3.5 text-accent" />
              历史问数图表回溯
            </div>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => {
                sse.resetStreamState();
                setActiveSessionId(null);
                setActiveMessageId(null);
                setChartPayload(null);
                setAnalysisText('');
                setCurrentQuestionTitle('');
                setQuestionInput('');
              }}
            >
              新提问
            </Button>
          </div>

          <div className="max-h-[640px] divide-y divide-border overflow-y-auto">
            {sessionsLoading ? (
              <div className="space-y-2.5 p-3.5">
                <SkeletonBlock className="h-14 w-full" />
                <SkeletonBlock className="h-14 w-full" />
              </div>
            ) : sessions.length === 0 ? (
              <div className="p-4 text-center text-xs text-muted">
                暂无历史问数记录，发起首次提问后自动永久留存图表快照。
              </div>
            ) : (
              sessions.map((s) => {
                const isActive = s.id === activeSessionId;
                return (
                  <div
                    key={s.id}
                    onClick={() => {
                      sse.resetStreamState();
                      setActiveSessionId(s.id);
                    }}
                    className={cn(
                      'group flex cursor-pointer items-start justify-between gap-2 px-3.5 py-3 transition-colors',
                      isActive ? 'bg-accent-subtle' : 'bg-surface hover:bg-elevated',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          'line-clamp-2 text-xs font-medium leading-snug',
                          isActive ? 'text-accent' : 'text-primary',
                        )}
                      >
                        {s.title}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                        {s.updated_at.slice(0, 10)} · 零消耗秒还原
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="删除历史会话"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteSession(s.id);
                      }}
                      className="cursor-pointer rounded-sm p-1 text-muted opacity-0 transition-opacity hover:bg-status-danger-bg hover:text-status-danger group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </Card>

        {/* 右侧主分析驾驶舱 */}
        <div className="col-span-12 space-y-4 lg:col-span-9">
          {/* 口语化问数输入坞 */}
          <Card className="p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[260px] flex-1">
                <Sparkles className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-accent" />
                <Input
                  value={questionInput}
                  onChange={(e) => setQuestionInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleAsk();
                  }}
                  placeholder="输入大白话统计问题，如：统计各部门35岁以下本科及以上骨干人才分布..."
                  className="pl-9"
                />
              </div>
              <Button
                variant="primary"
                loading={sse.isStreaming}
                onClick={() => void handleAsk()}
              >
                <Send className="h-4 w-4" />
                安全问数出图
              </Button>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="text-muted">高频问数示例：</span>
              {PRESET_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleAsk(q)}
                  className={cn(
                    'cursor-pointer rounded-sm border px-2.5 py-1 transition-colors',
                    q.includes('删除')
                      ? 'border-border bg-status-danger-bg text-status-danger hover:border-status-danger'
                      : 'border-border bg-elevated text-secondary hover:border-accent hover:bg-accent-subtle hover:text-accent',
                  )}
                >
                  {q}
                </button>
              ))}
            </div>
          </Card>

          {/* 实时多阶段 Thinking 步骤条（支持一键停止生成） */}
          <ThinkingStepBar
            currentStep={sse.currentStep}
            stepHistory={sse.stepHistory}
            isStreaming={sse.isStreaming}
            onStop={sse.stopStreaming}
          />

          {/* SQL 守卫安全拦截或模型超时错误态 */}
          {sse.error && (
            <ErrorState
              title={
                sse.error.code === 40004
                  ? 'SQLGlot 安全沙箱已拦截非 SELECT 指令（错误码 40004）'
                  : '智能问数服务响应异常'
              }
              message={sse.error.message}
              onRetry={
                sse.error.code === 40004
                  ? undefined
                  : () => void handleAsk(currentQuestionTitle)
              }
            />
          )}

          {/* 图表画布 + 右侧流式数据异常解读 */}
          {historyLoading ? (
            <div className="grid grid-cols-12 gap-4">
              <SkeletonBlock className="col-span-12 h-80 xl:col-span-7" />
              <SkeletonBlock className="col-span-12 h-80 xl:col-span-5" />
            </div>
          ) : !chartPayload && !displayedAnalysis && !sse.isStreaming ? (
            <Card className="p-8">
              <EmptyState
                title="在上方输入统计问题或从左侧点选历史图表"
                description="Vanna.ai 将自动完成口径检索、只读 SQL 安全校验与 ECharts 渲染，并由 data_decision 智能体输出结构异常解读。"
              />
            </Card>
          ) : (
            <div className="grid grid-cols-12 gap-4">
              {/* 左侧 7 列：可视化画布 + 零请求图型切换 + 可折叠 SQL 溯源 */}
              <Card className="col-span-12 flex flex-col p-5 xl:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-primary">
                      {currentQuestionTitle || '统计可视化结果'}
                    </div>
                    <div className="mt-0.5 text-xs text-muted tabular-nums">
                      共返回 {chartPayload?.rows.length ?? 0} 条聚合维度 · 切换图表零大模型消耗
                    </div>
                  </div>

                  {/* 5 种视图零请求一键切换 */}
                  {chartPayload && (
                    <div className="inline-flex rounded-md border border-border bg-elevated p-0.5">
                      {CHART_SWITCHERS.map((sw) => {
                        const Icon = sw.icon;
                        const active = activeChartType === sw.type;
                        return (
                          <button
                            key={sw.type}
                            type="button"
                            onClick={() => setActiveChartType(sw.type)}
                            className={cn(
                              'flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1 text-xs font-medium transition-colors',
                              active
                                ? 'bg-accent text-on-accent'
                                : 'text-secondary hover:text-primary',
                            )}
                          >
                            <Icon className="h-3.5 w-3.5" />
                            <span>{sw.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* ECharts 渲染区或数据明细表 */}
                <div className="mt-4 flex-1">
                  {!chartPayload ? (
                    <SkeletonBlock className="h-72 w-full" />
                  ) : activeChartType === 'table' ? (
                    <div className="overflow-x-auto rounded-md border border-border">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-border bg-subtle font-medium text-secondary">
                            {chartPayload.columns.map((col) => (
                              <th key={col} className="px-3.5 py-2.5">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {chartPayload.rows.map((r, rIdx) => (
                            <tr
                              key={rIdx}
                              className="border-b border-border last:border-b-0 hover:bg-elevated"
                            >
                              {chartPayload.columns.map((col, cIdx) => (
                                <td
                                  key={col}
                                  className={cn(
                                    'px-3.5 py-2.5',
                                    cIdx > 0
                                      ? 'font-mono font-semibold text-primary tabular-nums'
                                      : 'text-primary',
                                  )}
                                >
                                  {String(r[col] ?? '-')}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    chartOption && (
                      <EChartBox
                        ref={chartBoxRef}
                        height={310}
                        option={chartOption}
                      />
                    )
                  )}
                </div>

                {/* 折叠只读 SQL 溯源区 */}
                {chartPayload?.generated_sql && (
                  <div className="mt-4 rounded-md border border-border bg-elevated">
                    <button
                      type="button"
                      onClick={() => setSqlExpanded((v) => !v)}
                      className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-xs text-secondary"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium text-primary">
                        <Code2 className="h-3.5 w-3.5 text-accent" />
                        查看 Vanna 只读 SELECT 溯源语句
                      </span>
                      {sqlExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {sqlExpanded && (
                      <pre className="overflow-x-auto border-t border-border p-3 font-mono text-[11px] leading-relaxed text-secondary">
                        {chartPayload.generated_sql}
                      </pre>
                    )}
                  </div>
                )}
              </Card>

              {/* 右侧 5 列：data_decision 智能异常剖析与决策建议 */}
              <Card className="col-span-12 flex flex-col p-5 xl:col-span-5">
                <div className="flex items-center justify-between border-b border-border pb-3">
                  <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                    <Sparkles className="h-4 w-4 text-accent" />
                    AI 异常结构解读与决策建议
                  </div>
                  <Badge tone="neutral">智能研判</Badge>
                </div>

                <div className="mt-4 flex-1 overflow-y-auto">
                  {displayedAnalysis ? (
                    <FormattedMarkdownText text={displayedAnalysis} />
                  ) : (
                    <div className="space-y-2.5">
                      <SkeletonBlock className="h-5 w-2/3" />
                      <SkeletonBlock className="h-4 w-full" />
                      <SkeletonBlock className="h-4 w-5/6" />
                      <SkeletonBlock className="h-4 w-4/5" />
                    </div>
                  )}
                </div>

                {sse.doneStats && (
                  <div className="mt-4 flex items-center justify-between border-t border-border pt-2.5 font-mono text-[11px] text-muted tabular-nums">
                    <span>
                      消耗 Tokens：
                      {sse.doneStats.token_usage.prompt_tokens +
                        sse.doneStats.token_usage.completion_tokens}
                    </span>
                    <span>总耗时：{sse.doneStats.latency_ms} ms</span>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
