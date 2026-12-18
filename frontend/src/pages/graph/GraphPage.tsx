import {
  Activity,
  Calendar,
  Compass,
  GitBranch,
  Layers,
  Lock,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AiStepLoader } from '@/components/ai/AiComposerDock';
import { FormattedMarkdownText } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { LumiMascot, type LumiState } from '@/components/brand/LumiMascot';
import { EdgeEvidenceDrawer } from '@/components/graph/EdgeEvidenceDrawer';
import { GraphSyncDrawer } from '@/components/graph/GraphSyncDrawer';
import {
  LocalGraphCanvas,
  type LayerFilter,
} from '@/components/graph/LocalGraphCanvas';
import {
  ENTITY_KIND_FILTER_OPTIONS,
  RELATION_FILTER_OPTIONS,
  buildGraphPathsRequest,
  buildGraphQuestion,
  classifyGraphError,
  formatEntityKindLabel,
  graphApi,
  isGraphAuthRevoked,
} from '@/components/graph/graphClient';
import {
  Badge,
  Button,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import {
  hasCapabilityAction,
  hasCapabilityFeature,
  useAuthStore,
} from '@/stores/authStore';
import type { CitationItem } from '@/types';
import type {
  GraphEdge,
  GraphNode,
  GraphPathsView,
} from '@/types/knowledge';

interface GraphAnswerItem {
  id: number;
  question: string;
  answer: string;
  citations: CitationItem[];
  interrupted?: boolean;
}

export function GraphPage({ embedded = false }: { embedded?: boolean }) {
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);

  const canRebuild =
    hasCapabilityAction(capabilities, 'graph:rebuild') ||
    hasCapabilityAction(capabilities, 'operations:manage') ||
    hasCapabilityAction(capabilities, 'backups:manage') ||
    (!hasCapabilityFeature(capabilities, 'access:v1') &&
      user?.role_code === 'admin');

  const canViewSync =
    canRebuild ||
    hasCapabilityFeature(capabilities, 'graph:sync') ||
    (!hasCapabilityFeature(capabilities, 'access:v1') &&
      user?.role_code === 'admin');

  // Entity search state
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState('');
  const [entities, setEntities] = useState<GraphNode[]>([]);
  const [loadingEntities, setLoadingEntities] = useState(true);
  const [entitiesError, setEntitiesError] = useState<string | null>(null);

  // Path exploration controls
  const [selectedEntity, setSelectedEntity] = useState<GraphNode | null>(null);
  const [hops, setHops] = useState<1 | 2 | 3>(2);
  const [relationTypes, setRelationTypes] = useState<string[]>([]);
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('all');
  const [asOfDate, setAsOfDate] = useState('');

  // Local graph state
  const [graphView, setGraphView] = useState<GraphPathsView | null>(null);
  const [loadingGraph, setLoadingGraph] = useState(false);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);

  // Edge inspection & sync drawers
  const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null);
  const [syncDrawerOpen, setSyncDrawerOpen] = useState(false);

  // Graph Q&A stream state
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<GraphAnswerItem[]>([]);
  const lastQuestionRef = useRef('');
  const activeNonceRef = useRef(sessionNonce);
  const stateEpochRef = useRef(0);
  const entityRequestRef = useRef(0);
  const pathRequestRef = useRef(0);
  const sse = useUnifiedSSE();
  const stopGraphStream = sse.stopStreaming;
  const resetGraphStream = sse.resetStreamState;

  // Immediately clear all graph nodes, edges, paths, titles, snippets, and counts
  const purgeAllGraphState = useCallback(
    (notice?: string) => {
      stateEpochRef.current += 1;
      sse.stopStreaming();
      sse.resetStreamState();
      setEntities([]);
      setLoadingEntities(false);
      setLoadingGraph(false);
      setSelectedEntity(null);
      setGraphView(null);
      setSelectedEdgeKey(null);
      setQaHistory([]);
      setGraphError(null);
      setEntitiesError(null);
      setSyncDrawerOpen(false);
      if (notice) {
        setRevokedNotice(notice);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const loadEntities = useCallback(
    async (q = searchQuery, kind = kindFilter) => {
      const nonce = activeNonceRef.current;
      const epoch = stateEpochRef.current;
      const requestId = ++entityRequestRef.current;
      const current = () => activeNonceRef.current === nonce && stateEpochRef.current === epoch
        && entityRequestRef.current === requestId;
      setLoadingEntities(true);
      setEntitiesError(null);
      try {
        const list = await graphApi.searchEntities(q, kind);
        if (!current()) return;
        setEntities(list);
      } catch (err) {
        if (!current()) return;
        const classified = classifyGraphError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          purgeAllGraphState(classified.message);
        } else {
          setEntities([]);
          setEntitiesError(classified.message);
        }
      } finally {
        if (current()) {
          setLoadingEntities(false);
        }
      }
    },
    [kindFilter, purgeAllGraphState, searchQuery],
  );

  // Reset all state on account switch
  useEffect(() => {
    activeNonceRef.current = sessionNonce;
    purgeAllGraphState();
    setRevokedNotice(null);
    setSearchQuery('');
    setKindFilter('');
    setAsOfDate('');
    setRelationTypes([]);
    setLayerFilter('all');
    void loadEntities('', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionNonce]);

  const exploreEntityPaths = useCallback(
    async (targetEntity: GraphNode | null = selectedEntity) => {
      if (!targetEntity) return;
      const nonce = activeNonceRef.current;
      const epoch = ++stateEpochRef.current;
      const requestId = ++pathRequestRef.current;
      const current = () => activeNonceRef.current === nonce && stateEpochRef.current === epoch
        && pathRequestRef.current === requestId;
      setLoadingGraph(true);
      setLoadingEntities(false);
      setGraphError(null);
      setRevokedNotice(null);
      setGraphView(null);
      setQaHistory([]);
      stopGraphStream();
      resetGraphStream();
      try {
        const payload = buildGraphPathsRequest({
          entityKey: targetEntity.key,
          hops,
          relationTypes,
          asOfDate: asOfDate || null,
        });
        const view = await graphApi.queryPaths(payload);
        if (!current()) return;
        setGraphView(view);
        if (view.status !== 'unavailable' && !view.nodes.some(n => n.key === targetEntity.key)) {
          setSelectedEntity(null);
        }
        void loadEntities(searchQuery, kindFilter);
        // If previously inspected edge is no longer authorized/present, close drawer immediately
        setSelectedEdgeKey((prevKey) => {
          if (!prevKey) return null;
          return view.edges.some((e) => e.key === prevKey) ? prevKey : null;
        });
      } catch (err) {
        if (!current()) return;
        const classified = classifyGraphError(err);
        if (
          classified.kind === 'forbidden' ||
          classified.kind === 'unauthorized'
        ) {
          purgeAllGraphState(classified.message);
        } else {
          // Clear previous graph view on error so stale paths never linger
          setGraphView(null);
          setSelectedEdgeKey(null);
          setGraphError(classified.message);
        }
      } finally {
        if (current()) {
          setLoadingGraph(false);
        }
      }
    },
    [asOfDate, hops, purgeAllGraphState, relationTypes, selectedEntity,
      stopGraphStream, resetGraphStream, loadEntities, searchQuery, kindFilter],
  );

  const handleSelectEntity = (node: GraphNode) => {
    stateEpochRef.current += 1;
    setLoadingEntities(false);
    setGraphView(null);
    setSelectedEdgeKey(null);
    setSelectedEntity(node);
    setQaHistory([]);
    sse.resetStreamState();
    void exploreEntityPaths(node);
  };

  const toggleRelationType = (rel: string) => {
    setRelationTypes((prev) =>
      prev.includes(rel) ? prev.filter((r) => r !== rel) : [...prev, rel],
    );
  };

  const handleAskGraph = async (overrideQ?: string) => {
    const q = (overrideQ ?? question).trim();
    if (!q || !selectedEntity || sse.isStreaming) return;
    const epoch = stateEpochRef.current;
    const nonce = activeNonceRef.current;
    const current = () => stateEpochRef.current === epoch && activeNonceRef.current === nonce;
    lastQuestionRef.current = q;
    setQuestion('');
    setRevokedNotice(null);
    let streamCitations: CitationItem[] = [];

    const payload = buildGraphQuestion({
      entityKey: selectedEntity.key,
      hops,
      relationTypes,
      asOfDate: asOfDate || null,
      question: q,
    });

    await sse.startStreaming('/graph/stream', payload, {
      onCitations: (c) => {
        if (!current()) return;
        streamCitations = c;
      },
      onDone: (finalState) => {
        if (!current()) return;
        setQaHistory((prev) => [
          ...prev,
          {
            id: finalState.meta?.message_id ?? Date.now(),
            question: q,
            answer: finalState.text,
            citations: finalState.citations,
          },
        ]);
        sse.resetStreamState();
      },
      onAborted: (partial) => {
        if (!current()) return;
        if (partial) {
          setQaHistory((prev) => [
            ...prev,
            {
              id: Date.now() + 1,
              question: q,
              answer: partial,
              citations: streamCitations,
              interrupted: true,
            },
          ]);
        }
        sse.resetStreamState();
      },
    });
  };

  // If SSE stream returns 403/401, purge all graph state immediately
  useEffect(() => {
    if (sse.error && isGraphAuthRevoked(sse.error.code)) {
      purgeAllGraphState(
        sse.error.message || '当前权限已变更，已立即清理受限图谱与路径内容。',
      );
    }
  }, [purgeAllGraphState, sse.error]);

  const selectedEdge: GraphEdge | null = useMemo(() => {
    if (!graphView || !selectedEdgeKey) return null;
    return graphView.edges.find((e) => e.key === selectedEdgeKey) ?? null;
  }, [graphView, selectedEdgeKey]);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    if (graphView) {
      for (const n of graphView.nodes) {
        map.set(n.key, n);
      }
    }
    return map;
  }, [graphView]);

  const lumiState: LumiState = useMemo(() => {
    if (sse.error || graphError) return 'empty';
    if (sse.isStreaming) return sse.streamedText ? 'streaming' : 'thinking';
    if (graphView && graphView.edges.length > 0) return 'celebrate';
    return 'idle';
  }, [graphError, graphView, sse.error, sse.isStreaming, sse.streamedText]);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部命令条（独立页显示完整标题；嵌入模式显示精简工具条） */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          {embedded ? (
            <h2 className="text-base font-semibold tracking-tight text-primary">
              人才与制度关系图谱探索
            </h2>
          ) : (
            <h1 className="text-[18px] font-semibold tracking-tight text-primary">
              人才与制度关系图谱探索
            </h1>
          )}
          <p className="mt-0.5 text-xs text-secondary">
            逐点逐边权限过滤，支持 1～3 跳局部关系探索、事实与推断分层核验及纠错待核验提交
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {graphView && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setGraphView(null);
                setSelectedEdgeKey(null);
                setQaHistory([]);
                sse.resetStreamState();
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              清空当前图谱
            </Button>
          )}
          {canViewSync && (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setSyncDrawerOpen(true)}
            >
              <Activity className="h-3.5 w-3.5" />
              同步水位与重建
            </Button>
          )}
        </div>
      </div>

      {/* 撤权/删源清理提示 */}
      {revokedNotice && (
        <div
          role="status"
          className="flex items-start justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
        >
          <div className="flex items-start gap-2">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-semibold text-primary">受限图谱内容已清理</div>
              <p>{revokedNotice}</p>
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              setRevokedNotice(null);
              void loadEntities();
            }}
          >
            <RefreshCw className="h-3 w-3" />
            重新加载授权实体
          </Button>
        </div>
      )}

      {/* 2. 3:9 实体检索锚点 × 局部图谱与问答画布 */}
      <div className="grid grid-cols-12 items-start gap-4">
        {/* 左 3 列：瓷白光学实体检索 + 探索参数控制（消除双深蓝夹击与底栏截断） */}
        <aside className="col-span-12 min-w-0 space-y-3.5 lg:sticky lg:top-0 lg:col-span-3">
          {/* 实体检索卡 */}
          <div className="rounded-xl border border-border border-t-2 border-t-accent bg-surface p-4 shadow-island">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-primary">
                <Compass className="h-3.5 w-3.5 text-accent" />
                <span>授权实体检索</span>
              </div>
              <Badge tone="accent" className="font-mono text-[10.5px] tabular-nums">
                {loadingEntities ? '加载中…' : `${entities.length} 项`}
              </Badge>
            </div>

            <div className="mt-3 space-y-2">
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label="检索图谱实体名称"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      void loadEntities(searchQuery, kindFilter);
                    }
                  }}
                  placeholder="输入人才、岗位、技能或制度名..."
                  className="h-8 text-xs"
                />
                <Button
                  variant="primary"
                  size="sm"
                  aria-label="搜索实体"
                  className="h-8 shrink-0 px-2.5"
                  onClick={() => void loadEntities(searchQuery, kindFilter)}
                >
                  <Search className="h-3.5 w-3.5" />
                </Button>
              </div>

              <Select
                aria-label="按实体类型筛选"
                value={kindFilter}
                onChange={(e) => {
                  const next = e.target.value;
                  setKindFilter(next);
                  void loadEntities(searchQuery, next);
                }}
                className="h-8 w-full text-xs"
              >
                {ENTITY_KIND_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>

            <div className="mt-3 max-h-64 space-y-1.5 overflow-y-auto pr-0.5">
              {loadingEntities ? (
                <div aria-label="正在加载授权实体" className="space-y-2">
                  <div className="flex items-center gap-1.5 px-1 text-[11px] text-secondary">
                    <RefreshCw className="h-3 w-3 animate-spin text-accent" />
                    <span>正在加载授权实体…</span>
                  </div>
                  <SkeletonBlock className="h-10 w-full rounded-lg" />
                  <SkeletonBlock className="h-10 w-full rounded-lg" />
                </div>
              ) : entitiesError ? (
                <div className="space-y-2 rounded-lg border border-border bg-elevated p-3 text-xs text-secondary">
                  <div className="leading-snug">{entitiesError}</div>
                  <Button
                    variant="secondary"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    onClick={() => void loadEntities()}
                  >
                    <RefreshCw className="h-3 w-3" />
                    重新尝试
                  </Button>
                </div>
              ) : entities.length === 0 ? (
                <div className="rounded-lg border border-border bg-elevated p-3 text-center text-[11px] text-muted">
                  当前条件下暂无可访问实体
                </div>
              ) : (
                entities.map((node) => {
                  const active = selectedEntity?.key === node.key;
                  return (
                    <button
                      key={node.key}
                      type="button"
                      onClick={() => handleSelectEntity(node)}
                      className={cn(
                        'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs transition-colors',
                        active
                          ? 'border-border-accent bg-accent-subtle text-accent'
                          : 'border-border bg-elevated/60 text-primary hover:border-border-accent hover:bg-surface',
                      )}
                    >
                      <span className="truncate font-medium">
                        {node.label}
                      </span>
                      <Badge tone={active ? 'accent' : 'neutral'} className="shrink-0 text-[10px]">
                        {formatEntityKindLabel(node.kind)}
                      </Badge>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* 探索范围与分层筛选卡 */}
          <div className="space-y-3 rounded-xl border border-border bg-surface p-4 text-xs shadow-island">
            <div className="flex items-center gap-1.5 font-semibold text-primary">
              <Layers className="h-3.5 w-3.5 text-accent" />
              <span>探索跳数与分层筛选</span>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-secondary">
                关系探索跳数（1～3 跳）
              </span>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="选择探索跳数">
                {([1, 2, 3] as const).map((h) => (
                  <Button
                    key={h}
                    variant={hops === h ? 'primary' : 'secondary'}
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setHops(h)}
                  >
                    {h} 跳
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-secondary">
                关系分层显示
              </span>
              <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="按关系分层筛选">
                {(
                  [
                    { value: 'all', label: '全部' },
                    { value: 'fact', label: '仅事实' },
                    { value: 'inference', label: '仅推断' },
                  ] as const
                ).map((opt) => (
                  <Button
                    key={opt.value}
                    variant={layerFilter === opt.value ? 'primary' : 'secondary'}
                    size="sm"
                    className="h-7 px-2 text-xs"
                    onClick={() => setLayerFilter(opt.value)}
                  >
                    {opt.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="block text-[11px] font-medium text-secondary">
                关系类型过滤（不选表示全部）
              </span>
              <div className="flex flex-wrap gap-1.5">
                {RELATION_FILTER_OPTIONS.map((opt) => {
                  const checked = relationTypes.includes(opt.value);
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => toggleRelationType(opt.value)}
                      className={cn(
                        'cursor-pointer rounded-full border px-2.5 py-0.5 text-[11px] transition-colors',
                        checked
                          ? 'border-border-accent bg-accent-subtle font-medium text-accent'
                          : 'border-border bg-elevated text-secondary hover:border-border-strong',
                      )}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-secondary">
                <Calendar className="h-3 w-3 text-accent" />
                适用日期（可选）
              </span>
              <div className="flex items-center gap-1.5">
                <Input
                  type="date"
                  aria-label="图谱探索适用日期"
                  value={asOfDate}
                  onChange={(e) => setAsOfDate(e.target.value)}
                  className="h-8 text-xs"
                />
                {asOfDate && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="清除图谱适用日期"
                    className="h-8 px-2"
                    onClick={() => setAsOfDate('')}
                  >
                    <X className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            </label>

            <Button
              variant={selectedEntity ? 'primary' : 'secondary'}
              size="sm"
              className="w-full"
              disabled={!selectedEntity}
              loading={loadingGraph}
              onClick={() => void exploreEntityPaths(selectedEntity)}
            >
              <GitBranch className="h-3.5 w-3.5" />
              探索局部图谱
            </Button>
          </div>
        </aside>

        {/* 右 9 列：局部图谱画布 + 多跳证据问答 */}
        <section className="col-span-12 min-w-0 space-y-4 lg:col-span-9">
          {/* 局部图谱区域 */}
          <div className="rounded-xl border border-border bg-surface p-5 shadow-island">
            {loadingGraph ? (
              <div aria-label="正在加载局部关系图谱" className="space-y-3">
                <SkeletonBlock className="h-10 w-full rounded-lg" />
                <SkeletonBlock className="h-64 w-full rounded-xl" />
                <SkeletonBlock className="h-16 w-full rounded-lg" />
              </div>
            ) : graphError ? (
              <ErrorState
                title="图谱查询未能完成"
                message={graphError}
                onRetry={
                  selectedEntity
                    ? () => void exploreEntityPaths(selectedEntity)
                    : undefined
                }
              />
            ) : !selectedEntity || !graphView ? (
              <div className="mx-auto flex min-h-[380px] max-w-xl flex-col items-center justify-center py-8 text-center">
                <div className="lumi-stage flex h-16 w-16 items-center justify-center rounded-2xl border border-border shadow-island">
                  <LumiMascot state={lumiState} size={52} />
                </div>
                <h3 className="mt-3 text-sm font-semibold text-primary">
                  请先在左侧选择授权实体开始探索
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-secondary">
                  选择人才、岗位、技能、项目或制度后，可展开 1～3 跳局部关系图谱，逐边回查原始台账或制度依据，并对异常关系提交待核验纠错。
                </p>
              </div>
            ) : (
              <LocalGraphCanvas
                data={graphView}
                layerFilter={layerFilter}
                selectedEdgeKey={selectedEdgeKey}
                onSelectEdge={(edge) => setSelectedEdgeKey(edge.key)}
                onRetry={() => void exploreEntityPaths(selectedEntity)}
                focusKey={selectedEntity.key}
              />
            )}
          </div>

          {/* 图谱多跳证据问答区 */}
          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-2.5 text-xs">
              <span className="font-semibold text-primary">
                基于当前局部图谱的证据问答
                {selectedEntity ? ` · ${selectedEntity.label}（${hops} 跳）` : ''}
              </span>
              <span className="text-[11px] text-secondary">
                仅汇总当前授权可见路径与原始依据
              </span>
            </div>

            <div className="space-y-3 p-4">
              {qaHistory.map((item) => (
                <div
                  key={item.id}
                  className="space-y-2 rounded-xl border border-border bg-elevated/50 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-primary">
                      问：{item.question}
                    </span>
                    {item.interrupted && (
                      <Badge tone="warning">已停止生成</Badge>
                    )}
                  </div>
                  <FormattedMarkdownText
                    text={item.answer}
                    citations={item.citations}
                  />
                </div>
              ))}

              {sse.isStreaming && (
                <div className="space-y-2.5 rounded-xl border border-border-accent bg-elevated/60 p-3.5">
                  <AiStepLoader
                    currentStep={sse.currentStep}
                    stepHistory={sse.stepHistory}
                    isStreaming={sse.isStreaming}
                    onStop={sse.stopStreaming}
                  />
                  {sse.streamedText && (
                    <FormattedMarkdownText
                      text={sse.streamedText}
                      citations={sse.citations}
                    />
                  )}
                </div>
              )}

              {sse.error && !isGraphAuthRevoked(sse.error.code) && (
                <ErrorState
                  title="图谱问答未能完成"
                  message={sse.error.message || '图谱服务暂不可用，请稍后重试。'}
                  onRetry={
                    lastQuestionRef.current
                      ? () => {
                          sse.resetStreamState();
                          void handleAskGraph(lastQuestionRef.current);
                        }
                      : undefined
                  }
                />
              )}

              <div className="flex items-center gap-2 rounded-xl border border-border bg-surface p-2">
                <input
                  type="text"
                  aria-label="输入图谱关系问答问题"
                  value={question}
                  disabled={!selectedEntity || sse.isStreaming}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      void handleAskGraph();
                    }
                  }}
                  placeholder={
                    selectedEntity
                      ? `围绕「${selectedEntity.label}」提问多跳技能、项目或适用制度依据...`
                      : '请先在左侧选择一个实体后再发起图谱问答...'
                  }
                  className="min-w-0 flex-1 bg-transparent px-2 text-xs text-primary placeholder:text-muted focus:outline-none disabled:opacity-50"
                />
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!selectedEntity || !question.trim()}
                  loading={sse.isStreaming}
                  onClick={() => void handleAskGraph()}
                >
                  <Send className="h-3.5 w-3.5" />
                  发送追问
                </Button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* 逐边原始依据与纠错抽屉 */}
      <EdgeEvidenceDrawer
        edge={selectedEdge}
        startNode={selectedEdge ? (nodeMap.get(selectedEdge.start) ?? null) : null}
        endNode={selectedEdge ? (nodeMap.get(selectedEdge.end) ?? null) : null}
        onClose={() => setSelectedEdgeKey(null)}
        onReverifyGraph={() => exploreEntityPaths(selectedEntity)}
        onAuthRevoked={(msg) => purgeAllGraphState(msg)}
      />

      {/* 图谱同步水位与重建抽屉 */}
      <GraphSyncDrawer
        open={syncDrawerOpen}
        onClose={() => setSyncDrawerOpen(false)}
        canRebuild={canRebuild}
      />
    </div>
  );
}
