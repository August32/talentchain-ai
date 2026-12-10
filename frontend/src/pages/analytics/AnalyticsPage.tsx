import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  Code2,
  Download,
  FileText,
  LineChart,
  PieChart,
  Plus,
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
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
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
    <div className="space-y-6">
      <PageHeader
        trace="agent :: data_decision · vanna_nl2sql -> pg_readonly (sqlglot_guard)"
        title="自然语言安全问数与图表决策台"
        subtitle={
          <>
            独立{' '}
            <code className="rounded-xs border border-border bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-primary">
              vanna_readonly
            </code>{' '}
            只读账号直连 PostgreSQL 分析宽表，SQLGlot 语法树仅放行 SELECT，支持零请求切换图型与 2x 高清报告导出。
          </>
        }
        actions={
          <>
            <Badge tone="spectrum-grep">
              <ShieldCheck className="h-3 w-3" />
              PG_READONLY · SELECT
            </Badge>
            <Button
              variant="secondary"
              size="sm"
              disabled={!chartPayload && !displayedAnalysis}
              loading={exportingFormat === 'docx'}
              onClick={() => void handleExportReport('docx')}
            >
              <Download className="h-3.5 w-3.5" />
              导出 Word (.docx)
            </Button>
            <Button
              variant="ink"
              size="sm"
              disabled={!chartPayload && !displayedAnalysis}
              loading={exportingFormat === 'pdf'}
              onClick={() => void handleExportReport('pdf')}
            >
              <FileText className="h-3.5 w-3.5" />
              导出高清 PDF
            </Button>
          </>
        }
      />

      {exportSuccessMsg && (
        <div className="rounded-sm border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success">
          {exportSuccessMsg}
        </div>
      )}

      {/* 一体化贴边分栏 IDE 问数工作纸页（零卡片套娃） */}
      <section className="grid min-h-[620px] grid-cols-12 overflow-hidden rounded-lg border border-border bg-surface">
        {/* 左 3 列：历史问数快照侧栏（#fafaf7 Soft IDE Sub-Pane） */}
        <aside className="col-span-12 flex flex-col border-b border-border bg-elevated lg:col-span-3 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between border-b border-border-soft px-4 py-3">
            <span className="font-mono text-[11px] font-medium tracking-[0.04em] text-muted">
              HISTORY · 图表快照
            </span>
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
              <Plus className="h-3.5 w-3.5" />
              新提问
            </Button>
          </div>

          <div className="max-h-[620px] flex-1 divide-y divide-border-soft overflow-y-auto">
            {sessionsLoading ? (
              <div className="space-y-2.5 p-4">
                <SkeletonBlock className="h-12 w-full" />
                <SkeletonBlock className="h-12 w-full" />
              </div>
            ) : sessions.length === 0 ? (
              <div className="p-5 text-xs leading-relaxed text-muted">
                暂无历史问数记录，发起首次统计提问后自动留存图表快照。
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
                      'group flex cursor-pointer items-start justify-between gap-2 border-l-2 px-3.5 py-3 transition-colors',
                      isActive
                        ? 'border-l-accent bg-surface'
                        : 'border-l-transparent hover:bg-subtle/60',
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className={cn(
                          'line-clamp-2 text-xs leading-snug',
                          isActive
                            ? 'font-semibold text-primary'
                            : 'font-medium text-secondary group-hover:text-primary',
                        )}
                      >
                        {s.title}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-muted tabular-nums">
                        {s.updated_at.slice(0, 10)} · SNAPSHOT
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label="删除历史会话"
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleDeleteSession(s.id);
                      }}
                      className="cursor-pointer rounded-xs p-1 text-muted opacity-0 transition-opacity hover:bg-status-danger-bg hover:text-status-danger group-hover:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* 右 9 列：输入坞 + 五色 AI 光谱条 + 贴边双栏图表与研判画布 */}
        <div className="col-span-12 flex flex-col bg-surface lg:col-span-9">
          {/* 顶部口语化问数 Composer Dock */}
          <div className="border-b border-border px-5 py-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative min-w-[260px] flex-1">
                <Sparkles className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted" />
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
                <Send className="h-3.5 w-3.5" />
                安全问数出图
              </Button>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-mono text-[11px] text-muted">PRESETS ::</span>
              {PRESET_QUESTIONS.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => void handleAsk(q)}
                  className={cn(
                    'cursor-pointer rounded-xs border px-2.5 py-1 text-xs transition-colors',
                    q.includes('删除')
                      ? 'border-status-danger/30 bg-status-danger-bg text-status-danger hover:border-status-danger'
                      : 'border-border bg-elevated text-secondary hover:border-border-strong hover:text-primary',
                  )}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          {/* 实时多阶段 AI 光谱步骤条 */}
          <ThinkingStepBar
            currentStep={sse.currentStep}
            stepHistory={sse.stepHistory}
            isStreaming={sse.isStreaming}
            onStop={sse.stopStreaming}
          />

          {/* SQLGlot 安全沙箱拦截或异常提示 */}
          {sse.error && (
            <div className="border-b border-border px-5 py-3.5">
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
            </div>
          )}

          {/* 下方图表与智能解读分栏区 */}
          {historyLoading ? (
            <div className="grid flex-1 grid-cols-12 divide-y divide-border xl:divide-x xl:divide-y-0">
              <div className="col-span-12 p-6 xl:col-span-7">
                <SkeletonBlock className="h-72 w-full" />
              </div>
              <div className="col-span-12 p-6 xl:col-span-5">
                <SkeletonBlock className="h-72 w-full" />
              </div>
            </div>
          ) : !chartPayload && !displayedAnalysis && !sse.isStreaming ? (
            <div className="flex flex-1 items-center justify-center p-10">
              <EmptyState
                title="在上方输入统计问题或从左侧点选历史快照"
                description="Vanna.ai 将自动完成口径检索、只读 SQL 安全校验与 ECharts 渲染，并由 data_decision 智能体输出结构异常解读。"
              />
            </div>
          ) : (
            <div className="grid flex-1 grid-cols-12 divide-y divide-border xl:divide-x xl:divide-y-0">
              {/* 左 7 列：可视化画布 + 零请求图型切换 + 只读 SQL 溯源 */}
              <div className="col-span-12 flex flex-col p-5 xl:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border-soft pb-3.5">
                  <div className="min-w-0">
                    <h2 className="truncate text-[15px] font-medium tracking-[-0.01em] text-primary">
                      {currentQuestionTitle || '统计可视化结果'}
                    </h2>
                    <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                      ROWS: {chartPayload?.rows.length ?? 0} · ZERO_TOKEN_CHART_SWITCH
                    </div>
                  </div>

                  {/* 5 种视图零请求切换（使用暖炭墨激活态，拒绝橙色泛滥） */}
                  {chartPayload && (
                    <div className="inline-flex rounded-sm border border-border bg-elevated p-0.5">
                      {CHART_SWITCHERS.map((sw) => {
                        const Icon = sw.icon;
                        const active = activeChartType === sw.type;
                        return (
                          <button
                            key={sw.type}
                            type="button"
                            onClick={() => setActiveChartType(sw.type)}
                            className={cn(
                              'flex cursor-pointer items-center gap-1 rounded-xs px-2 py-1 text-xs font-medium transition-colors',
                              active
                                ? 'bg-ink-solid text-canvas'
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
                    <div className="overflow-x-auto border border-border">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-border bg-subtle font-mono text-[11px] font-medium text-secondary">
                            {chartPayload.columns.map((col) => (
                              <th key={col} className="px-3.5 py-2.5">
                                {col}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border-soft">
                          {chartPayload.rows.map((r, rIdx) => (
                            <tr
                              key={rIdx}
                              className="transition-colors hover:bg-elevated"
                            >
                              {chartPayload.columns.map((col, cIdx) => (
                                <td
                                  key={col}
                                  className={cn(
                                    'px-3.5 py-2.5',
                                    cIdx > 0
                                      ? 'font-mono font-medium text-primary tabular-nums'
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

                {/* 可折叠只读 SQL 溯源条 */}
                {chartPayload?.generated_sql && (
                  <div className="mt-4 border-t border-border-soft pt-3">
                    <button
                      type="button"
                      onClick={() => setSqlExpanded((v) => !v)}
                      className="flex w-full cursor-pointer items-center justify-between rounded-sm border border-border-soft bg-elevated px-3 py-2 text-xs text-secondary transition-colors hover:border-border-strong hover:text-primary"
                    >
                      <span className="inline-flex items-center gap-2 font-medium text-primary">
                        <Code2 className="h-3.5 w-3.5 text-secondary" />
                        <span>查看 Vanna 生成只读 SQL 溯源</span>
                        <Badge tone="spectrum-grep">SELECT_ONLY</Badge>
                      </span>
                      {sqlExpanded ? (
                        <ChevronDown className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronRight className="h-3.5 w-3.5" />
                      )}
                    </button>
                    {sqlExpanded && (
                      <pre className="mt-2 overflow-x-auto rounded-sm border border-border-soft bg-elevated p-3 font-mono text-[11px] leading-relaxed text-primary">
                        {chartPayload.generated_sql}
                      </pre>
                    )}
                  </div>
                )}
              </div>

              {/* 右 5 列：data_decision 结构异常解读与决策建议（软纸底色区分） */}
              <div className="col-span-12 flex flex-col bg-elevated/60 p-5 xl:col-span-5">
                <div className="flex items-center justify-between border-b border-border-soft pb-3.5">
                  <span className="text-[15px] font-medium tracking-[-0.01em] text-primary">
                    AI 结构异常解读与决策建议
                  </span>
                  <Badge tone="spectrum-thinking">INSIGHT</Badge>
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
                  <div className="mt-4 flex items-center justify-between border-t border-border-soft pt-2.5 font-mono text-[11px] text-muted tabular-nums">
                    <span>
                      TOKENS:{' '}
                      {sse.doneStats.token_usage.prompt_tokens +
                        sse.doneStats.token_usage.completion_tokens}
                    </span>
                    <span>LATENCY: {sse.doneStats.latency_ms} ms</span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
