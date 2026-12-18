import type { EChartsOption } from 'echarts';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Info,
  Layers,
  Orbit,
  Radar,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Tag,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EChartBox, type EChartBoxHandle } from '@/components/charts/EChartBox';
import { Badge, Button, cn, readCssToken } from '@/components/ui';
import {
  formatConfidencePercent,
  formatEntityKindLabel,
  formatRelationKindLabel,
  formatSourceTypeLabel,
} from '@/components/graph/graphClient';
import type { GraphEdge, GraphNode, GraphPathsView } from '@/types/knowledge';

export type LayerFilter = 'all' | 'fact' | 'inference';
type GraphLayoutMode = 'force' | 'radial';

const NODE_COLOR_TOKENS: Record<string, string> = {
  talent: '--chart-1',
  position: '--chart-2',
  training: '--chart-3',
  assessment: '--chart-4',
  department: '--chart-5',
  org: '--chart-5',
  skill: '--chart-6',
  policy: '--chart-6',
  project: '--avatar-frontend-fg',
  certificate: '--accent-cyan',
  experience: '--accent-cyan',
  level: '--accent-cyan',
};

function resolveNodeToken(kind: string): string {
  if (Object.hasOwn(NODE_COLOR_TOKENS, kind)) {
    return NODE_COLOR_TOKENS[kind];
  }
  return '--chart-1';
}

function truncateNodeLabel(label: string, maxLen = 10): string {
  if (label.length <= maxLen) return label;
  return `${label.slice(0, maxLen - 1)}…`;
}

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function computeRadialPositions(
  nodes: GraphNode[],
  edges: GraphEdge[],
  focusKey: string | null,
): Map<string, { x: number; y: number; depth: number }> {
  const positions = new Map<string, { x: number; y: number; depth: number }>();
  if (nodes.length === 0) return positions;

  const adj = new Map<string, Set<string>>();
  for (const n of nodes) adj.set(n.key, new Set());
  for (const e of edges) {
    adj.get(e.start)?.add(e.end);
    adj.get(e.end)?.add(e.start);
  }

  // Pick focal node: explicit focusKey > highest-degree node > first node
  let rootKey = focusKey && adj.has(focusKey) ? focusKey : null;
  if (!rootKey) {
    let bestDegree = -1;
    for (const n of nodes) {
      const deg = adj.get(n.key)?.size ?? 0;
      if (deg > bestDegree) {
        bestDegree = deg;
        rootKey = n.key;
      }
    }
  }
  const resolvedRoot = rootKey ?? nodes[0].key;

  // BFS rings from focal node
  const depthMap = new Map<string, number>([[resolvedRoot, 0]]);
  const queue: string[] = [resolvedRoot];
  while (queue.length > 0) {
    const cur = queue.shift()!;
    const nextDepth = (depthMap.get(cur) ?? 0) + 1;
    for (const nbr of adj.get(cur) ?? []) {
      if (!depthMap.has(nbr)) {
        depthMap.set(nbr, nextDepth);
        queue.push(nbr);
      }
    }
  }
  const maxReached = Math.max(1, ...depthMap.values());
  for (const n of nodes) {
    if (!depthMap.has(n.key)) {
      depthMap.set(n.key, maxReached + 1);
    }
  }

  // Group nodes by depth ring and cluster same entity kind together
  const rings = new Map<number, GraphNode[]>();
  for (const n of nodes) {
    const d = depthMap.get(n.key) ?? 1;
    const list = rings.get(d) ?? [];
    list.push(n);
    rings.set(d, list);
  }

  for (const [depth, ringNodes] of rings.entries()) {
    if (depth === 0) {
      for (const n of ringNodes) {
        positions.set(n.key, { x: 0, y: 0, depth: 0 });
      }
      continue;
    }
    ringNodes.sort((a, b) =>
      a.kind === b.kind
        ? a.label.localeCompare(b.label, 'zh-CN')
        : a.kind.localeCompare(b.kind),
    );
    const radius = depth === 1 ? 180 : depth === 2 ? 320 : 430;
    const phaseOffset = depth % 2 === 0 ? Math.PI / Math.max(ringNodes.length, 4) : -Math.PI / 2;
    const step = (Math.PI * 2) / ringNodes.length;
    ringNodes.forEach((n, idx) => {
      const angle = phaseOffset + idx * step;
      positions.set(n.key, {
        x: Math.round(Math.cos(angle) * radius),
        y: Math.round(Math.sin(angle) * radius),
        depth,
      });
    });
  }

  return positions;
}

export const LocalGraphCanvas = memo(function LocalGraphCanvas({
  data,
  layerFilter,
  selectedEdgeKey,
  onSelectEdge,
  onRetry,
  focusKey,
  compact = false,
}: {
  data: GraphPathsView;
  layerFilter: LayerFilter;
  selectedEdgeKey: string | null;
  onSelectEdge: (edge: GraphEdge) => void;
  onRetry?: () => void;
  focusKey?: string | null;
  compact?: boolean;
}) {
  const chartBoxRef = useRef<EChartBoxHandle | null>(null);
  const [layoutMode, setLayoutMode] = useState<GraphLayoutMode>('force');
  const [showEdgeLabels, setShowEdgeLabels] = useState(false);
  const [viewResetSeed, setViewResetSeed] = useState(0);

  const nodeMap = useMemo(() => {
    const map = new Map<string, GraphNode>();
    for (const node of data.nodes) {
      map.set(node.key, node);
    }
    return map;
  }, [data.nodes]);

  const visibleEdges = useMemo(() => {
    if (layerFilter === 'all') return data.edges;
    return data.edges.filter((edge) => edge.layer === layerFilter);
  }, [data.edges, layerFilter]);

  const visibleNodes = useMemo(() => {
    if (layerFilter === 'all') return data.nodes;
    const activeKeys = new Set<string>();
    for (const edge of visibleEdges) {
      activeKeys.add(edge.start);
      activeKeys.add(edge.end);
    }
    return data.nodes.filter((n) => activeKeys.has(n.key));
  }, [data.nodes, layerFilter, visibleEdges]);

  const edgeByKey = useMemo(() => {
    const map = new Map<string, GraphEdge>();
    for (const e of visibleEdges) map.set(e.key, e);
    return map;
  }, [visibleEdges]);

  // Resolve focal entity key (matches explicit focusKey, suffix match, first path start, or hub)
  const resolvedFocusKey = useMemo(() => {
    if (visibleNodes.length === 0) return null;
    if (focusKey) {
      const exact = visibleNodes.find((n) => n.key === focusKey);
      if (exact) return exact.key;
      const suffix = visibleNodes.find((n) => n.key.endsWith(`:${focusKey}`));
      if (suffix) return suffix.key;
    }
    const firstPathStart = data.paths[0]?.[0];
    if (firstPathStart && visibleNodes.some((n) => n.key === firstPathStart)) {
      return firstPathStart;
    }
    return null;
  }, [data.paths, focusKey, visibleNodes]);

  // Distinct entity types present for legend strip
  const legendItems = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of visibleNodes) {
      counts.set(node.kind, (counts.get(node.kind) ?? 0) + 1);
    }
    return Array.from(counts.entries()).map(([kind, count]) => ({
      kind,
      label: formatEntityKindLabel(kind),
      token: resolveNodeToken(kind),
      count,
    }));
  }, [visibleNodes]);

  const handleZoom = useCallback((factor: number) => {
    const inst = chartBoxRef.current?.getInstance();
    if (!inst) return;
    const opt = inst.getOption() as {
      series?: Array<{ zoom?: number }>;
    };
    const currentZoom = opt.series?.[0]?.zoom ?? 1;
    const nextZoom = Math.min(2.6, Math.max(0.45, Number((currentZoom * factor).toFixed(2))));
    inst.setOption({ series: [{ zoom: nextZoom }] });
  }, []);

  const handleResetView = useCallback(() => {
    setViewResetSeed((v) => v + 1);
  }, []);

  const handleChartClick = useCallback(
    (params: Record<string, unknown>) => {
      if (params.dataType === 'edge' && params.data && typeof params.data === 'object') {
        const edgeKey = (params.data as { edgeKey?: string }).edgeKey;
        if (edgeKey) {
          const found = edgeByKey.get(edgeKey);
          if (found) onSelectEdge(found);
        }
      }
    },
    [edgeByKey, onSelectEdge],
  );

  const chartOption: EChartsOption = useMemo(() => {
    // Include viewResetSeed so clicking "复位" resets roam pan/zoom cleanly.
    void viewResetSeed;
    const surfaceBg = readCssToken('--bg-surface');
    const textPrimary = readCssToken('--text-primary');
    const textSecondary = readCssToken('--text-secondary');
    const accentPrimary = readCssToken('--accent-primary');
    const warningColor = readCssToken('--status-warning');
    const borderDefault = readCssToken('--border-default');
    const borderAccent = readCssToken('--border-accent');
    const focusRing = readCssToken('--focus-ring');
    const tooltipBg = readCssToken('--chart-tooltip-bg');
    const tooltipBorder = readCssToken('--chart-tooltip-border');
    const tooltipText = readCssToken('--chart-tooltip-text');

    const degrees = new Map<string, number>();
    for (const edge of visibleEdges) {
      degrees.set(edge.start, (degrees.get(edge.start) ?? 0) + 1);
      degrees.set(edge.end, (degrees.get(edge.end) ?? 0) + 1);
    }

    const radialPos = computeRadialPositions(
      visibleNodes,
      visibleEdges,
      resolvedFocusKey,
    );

    const graphNodes = visibleNodes.map((node) => {
      const deg = degrees.get(node.key) ?? 0;
      const pos = radialPos.get(node.key);
      const isCenter = pos?.depth === 0;
      const color = readCssToken(resolveNodeToken(node.kind));
      const kindLabel = formatEntityKindLabel(node.kind);
      const symbolSize = isCenter
        ? compact
          ? 34
          : 40
        : compact
          ? Math.min(26, Math.max(18, 16 + deg * 1.6))
          : Math.min(32, Math.max(22, 20 + deg * 2));

      return {
        id: node.key,
        name: node.label,
        value: deg,
        x: pos?.x,
        y: pos?.y,
        fixed: layoutMode === 'radial',
        symbolSize,
        tooltip: {
          formatter: () =>
            `<div style="line-height:1.6">` +
            `<div style="font-weight:600;margin-bottom:2px">${escapeHtml(node.label)}</div>` +
            `<div style="opacity:0.85">类型：${escapeHtml(kindLabel)}${isCenter ? ' · 中心实体' : ''}</div>` +
            `<div style="opacity:0.85">当前可见关联：${deg} 条</div>` +
            `</div>`,
        },
        itemStyle: {
          color,
          borderColor: surfaceBg,
          borderWidth: isCenter ? 3 : 2,
          shadowBlur: isCenter ? 18 : 8,
          shadowColor: isCenter ? focusRing : borderDefault,
        },
        label: {
          show: true,
          formatter: () => truncateNodeLabel(node.label, 14),
          color: textPrimary,
          fontSize: isCenter ? 12 : 11,
          fontWeight: isCenter ? 600 : 500,
          position: 'bottom' as const,
          distance: isCenter ? 8 : 6,
          backgroundColor: surfaceBg,
          borderColor: isCenter ? borderAccent : borderDefault,
          borderWidth: 1,
          borderRadius: 6,
          padding: [3, 6],
        },
      };
    });

    // Compute distinct curvature when multiple edges connect the same node pair
    const pairTotals = new Map<string, number>();
    const pairSeen = new Map<string, number>();
    for (const edge of visibleEdges) {
      const pairKey =
        edge.start < edge.end
          ? `${edge.start}|${edge.end}`
          : `${edge.end}|${edge.start}`;
      pairTotals.set(pairKey, (pairTotals.get(pairKey) ?? 0) + 1);
    }

    const graphLinks = visibleEdges.map((edge) => {
      const isInference = edge.layer === 'inference';
      const conf = formatConfidencePercent(edge.confidence);
      const relationText = formatRelationKindLabel(edge.kind);
      const startLabel = nodeMap.get(edge.start)?.label ?? edge.start;
      const endLabel = nodeMap.get(edge.end)?.label ?? edge.end;

      const pairKey =
        edge.start < edge.end
          ? `${edge.start}|${edge.end}`
          : `${edge.end}|${edge.start}`;
      const total = pairTotals.get(pairKey) ?? 1;
      const idx = pairSeen.get(pairKey) ?? 0;
      pairSeen.set(pairKey, idx + 1);
      const curveness =
        total === 1
          ? 0.14
          : Number((0.12 + (idx - (total - 1) / 2) * 0.16).toFixed(2));

      return {
        source: edge.start,
        target: edge.end,
        edgeKey: edge.key,
        tooltip: {
          formatter: () =>
            `<div style="line-height:1.6">` +
            `<div style="font-weight:600;margin-bottom:2px">${escapeHtml(startLabel)} → ${escapeHtml(endLabel)}</div>` +
            `<div>关系：${escapeHtml(relationText)}（${isInference ? `AI 推断参考${conf ? ` · ${conf}` : ''}` : '事实依据'}）</div>` +
            `<div style="opacity:0.8">来源：${escapeHtml(formatSourceTypeLabel(edge.source_type))} v${edge.source_version} · 点击连线核验</div>` +
            `</div>`,
        },
        lineStyle: {
          color: isInference ? warningColor : accentPrimary,
          width: 1.6,
          type: isInference ? ('dashed' as const) : ('solid' as const),
          curveness,
          opacity: 0.48,
        },
        label: {
          show: showEdgeLabels,
          position: 'middle' as const,
          distance: 3,
          formatter: relationText,
          fontSize: 10,
          fontWeight: 500,
          color: isInference ? warningColor : textSecondary,
          textBorderColor: surfaceBg,
          textBorderWidth: 3.5,
        },
      };
    });

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    return {
      animation: !reducedMotion,
      animationDuration: reducedMotion ? 0 : 320,
      animationEasingUpdate: 'cubicOut',
      tooltip: {
        trigger: 'item',
        confine: true,
        backgroundColor: tooltipBg,
        borderColor: tooltipBorder,
        borderWidth: 1,
        textStyle: {
          color: tooltipText,
          fontSize: 12,
        },
        padding: [8, 12],
      },
      series: [
        {
          type: 'graph',
          layout: layoutMode === 'force' ? 'force' : 'none',
          roam: true,
          draggable: true,
          zoom: compact ? 0.72 : 0.92,
          scaleLimit: { min: 0.45, max: 2.6 },
          force:
            layoutMode === 'force'
              ? {
                  repulsion: compact ? 920 : 820,
                  gravity: compact ? 0.04 : 0.05,
                  edgeLength: compact ? [125, 195] : [125, 195],
                  friction: 0.35,
                  layoutAnimation: !reducedMotion,
                }
              : undefined,
          edgeSymbol: ['none', 'arrow'],
          edgeSymbolSize: [0, 8],
          edgeLabel: {
            show: showEdgeLabels,
            position: 'middle',
            distance: 3,
            fontSize: 10,
            fontWeight: 500,
            color: textSecondary,
            textBorderColor: surfaceBg,
            textBorderWidth: 3.5,
          },
          data: graphNodes,
          links: graphLinks,
          emphasis: {
            focus: 'adjacency',
            scale: 1.16,
            lineStyle: {
              width: 2.8,
              opacity: 1,
            },
            edgeLabel: {
              show: true,
              fontSize: 11,
              fontWeight: 600,
              color: accentPrimary,
              textBorderColor: surfaceBg,
              textBorderWidth: 4,
            },
          },
          blur: {
            itemStyle: {
              opacity: 0.16,
            },
            lineStyle: {
              opacity: 0.08,
            },
            label: {
              opacity: 0.28,
            },
            edgeLabel: {
              opacity: 0.12,
            },
          },
        },
      ],
    };
  }, [
    compact,
    layoutMode,
    nodeMap,
    resolvedFocusKey,
    showEdgeLabels,
    viewResetSeed,
    visibleEdges,
    visibleNodes,
  ]);

  // 点击连线时仅用 dispatchAction 高亮，不重建 chartOption、不打断力导向与缩放视角
  useEffect(() => {
    const inst = chartBoxRef.current?.getInstance();
    if (!inst) return;
    inst.dispatchAction({ type: 'downplay', seriesIndex: 0 });
    if (!selectedEdgeKey) return;
    const edgeIdx = visibleEdges.findIndex((e) => e.key === selectedEdgeKey);
    if (edgeIdx >= 0) {
      inst.dispatchAction({
        type: 'highlight',
        seriesIndex: 0,
        dataType: 'edge',
        dataIndex: edgeIdx,
      });
    }
  }, [selectedEdgeKey, visibleEdges]);

  const factCount = useMemo(
    () => data.edges.filter((e) => e.layer === 'fact').length,
    [data.edges],
  );
  const inferenceCount = useMemo(
    () => data.edges.filter((e) => e.layer === 'inference').length,
    [data.edges],
  );

  return (
    <div className="space-y-3.5">
      {/* 1. 图谱验证状态与限制说明（verified / partial / unavailable） */}
      {data.status === 'unavailable' ? (
        <div
          role="alert"
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-primary">
                  图谱服务离线 · 多跳关系未验证
                </span>
                <Badge tone="danger">服务离线</Badge>
              </div>
              <p className="leading-relaxed">
                {data.limitation ||
                  '图谱服务当前不可用，系统未编造多跳路径或关联结论，请稍后重试或改查原始台账。'}
              </p>
            </div>
          </div>
          {onRetry && (
            <Button variant="secondary" size="sm" onClick={onRetry}>
              重新尝试连接
            </Button>
          )}
        </div>
      ) : data.status === 'partial' ? (
        <div
          role="status"
          className="flex flex-wrap items-start gap-2.5 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold text-primary">
                局部关系已核验 · 多跳路径存在限制
              </span>
              <Badge tone="warning">部分受限</Badge>
            </div>
            <p className="leading-relaxed">
              {data.limitation ||
                '当前仅返回经关系库或授权原文核验的局部路径，其余多跳结论未验证。'}
            </p>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs text-status-success">
          <div className="flex flex-wrap items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-semibold">多跳路径已完成逐点逐边权限与来源核验</span>
            {data.limitation && (
              <span className="text-secondary">（{data.limitation}）</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
            <Badge tone="accent">事实关系 {factCount} 条</Badge>
            <Badge tone="warning">AI 推断参考 {inferenceCount} 条</Badge>
          </div>
        </div>
      )}

      {/* 2. 局部图谱画布（unavailable 或无可见节点时不编造图） */}
      {data.status === 'unavailable' ? (
        <div className="rounded-xl border border-border bg-elevated/60 p-8 text-center text-xs text-secondary">
          当前无法展示多跳关系图谱。为保证决策严谨，离线状态下不自动补全或推断隐藏路径。
        </div>
      ) : visibleNodes.length === 0 || visibleEdges.length === 0 ? (
        <div className="rounded-xl border border-border bg-elevated/60 p-8 text-center text-xs text-secondary">
          当前筛选条件与授权范围内暂无可展示的关系路径，可切换关系分层或放宽跳数重新探索。
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-surface p-3.5 shadow-xs">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-primary">
                <GitBranch className="h-3.5 w-3.5 text-accent" />
                <span>关系图谱画布</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-secondary">
                <span className="inline-flex items-center gap-1">
                  <Layers className="h-3 w-3 text-accent" />
                  可见节点 <span className="font-mono tabular-nums">{visibleNodes.length}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  可见关系 <span className="font-mono tabular-nums">{visibleEdges.length}</span>
                </span>
                <span className="inline-flex items-center gap-1">
                  完整路径 <span className="font-mono tabular-nums">{data.paths.length}</span>
                </span>
              </div>
            </div>

            {/* 21st.dev 风格画布微交互工具栏：布局切换 / 关系词开关 / 缩放复位 */}
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="图谱布局切换"
                className="inline-flex items-center rounded-lg border border-border bg-elevated p-0.5"
              >
                <button
                  type="button"
                  onClick={() => setLayoutMode('force')}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                    layoutMode === 'force'
                      ? 'bg-surface text-accent shadow-xs'
                      : 'text-secondary hover:text-primary',
                  )}
                >
                  <Orbit className="h-3 w-3" />
                  力导向
                </button>
                <button
                  type="button"
                  onClick={() => setLayoutMode('radial')}
                  className={cn(
                    'inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                    layoutMode === 'radial'
                      ? 'bg-surface text-accent shadow-xs'
                      : 'text-secondary hover:text-primary',
                  )}
                >
                  <Radar className="h-3 w-3" />
                  分层放射
                </button>
              </div>

              <button
                type="button"
                aria-pressed={showEdgeLabels}
                onClick={() => setShowEdgeLabels((v) => !v)}
                className={cn(
                  'inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors',
                  showEdgeLabels
                    ? 'border-border-accent bg-accent-subtle text-accent'
                    : 'border-border bg-elevated text-secondary hover:text-primary',
                )}
                title="默认悬停节点或连线时显示关系词，开启后常驻展示"
              >
                <Tag className="h-3 w-3" />
                关系词
              </button>

              <div className="inline-flex items-center rounded-lg border border-border bg-elevated p-0.5">
                <button
                  type="button"
                  aria-label="放大图谱"
                  onClick={() => handleZoom(1.2)}
                  className="cursor-pointer rounded-md p-1 text-secondary transition-colors hover:bg-surface hover:text-primary"
                >
                  <ZoomIn className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="缩小图谱"
                  onClick={() => handleZoom(0.84)}
                  className="cursor-pointer rounded-md p-1 text-secondary transition-colors hover:bg-surface hover:text-primary"
                >
                  <ZoomOut className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="重置图谱视角"
                  onClick={handleResetView}
                  className="cursor-pointer rounded-md p-1 text-secondary transition-colors hover:bg-surface hover:text-primary"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* 实体分色图例与交互提示 */}
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-secondary">
            <div className="flex flex-wrap items-center gap-1.5">
              {legendItems.map((item) => (
                <span
                  key={item.kind}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-elevated/80 px-2 py-0.5 font-medium text-primary"
                >
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: `var(${item.token})` }}
                    aria-hidden="true"
                  />
                  <span>{item.label}</span>
                  <span className="font-mono text-muted tabular-nums">
                    {item.count}
                  </span>
                </span>
              ))}
            </div>
            <span className="text-muted">
              实线为事实、虚线为推断 · 悬停高亮邻接关系 · 点击连线查依据
            </span>
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-elevated/40">
            <EChartBox
              ref={chartBoxRef}
              option={chartOption}
              height={compact ? 420 : 520}
              onChartClick={handleChartClick}
            />
          </div>
        </div>
      )}

      {/* 3. 逐边关系与原始依据核验清单（限制视口高度可滚，避免 2200px+ 长页堆叠） */}
      {visibleEdges.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-primary">
              逐边关系核验清单（点击任意关系查看原始依据或提交纠错）
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] text-secondary">
              <Info className="h-3.5 w-3.5 text-status-warning" />
              AI 推断关系仅作线索参考，严禁作为硬性门槛或正式审批事实
            </span>
          </div>

          <div className="max-h-80 space-y-2 overflow-y-auto pr-1">
            {visibleEdges.map((edge) => {
              const startNode = nodeMap.get(edge.start);
              const endNode = nodeMap.get(edge.end);
              const isInference = edge.layer === 'inference';
              const confText = formatConfidencePercent(edge.confidence);
              const isSelected = edge.key === selectedEdgeKey;

              return (
                <div
                  key={edge.key}
                  className={
                    isSelected
                      ? 'rounded-xl border border-border-accent bg-accent-subtle/40 p-3 text-xs transition-colors'
                      : 'rounded-xl border border-border bg-surface p-3 text-xs transition-colors hover:border-border-strong'
                  }
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <Badge tone={isInference ? 'warning' : 'success'}>
                        {isInference ? 'AI 推断参考' : '事实依据'}
                      </Badge>
                      <span className="font-semibold text-primary">
                        {startNode?.label ?? edge.start}
                      </span>
                      <span className="rounded-sm bg-elevated px-1.5 py-0.5 font-medium text-accent">
                        {formatRelationKindLabel(edge.kind)}
                      </span>
                      <span className="font-semibold text-primary">
                        {endNode?.label ?? edge.end}
                      </span>
                      {isInference && confText && (
                        <Badge tone="neutral" className="font-mono tabular-nums">
                          <Sparkles className="h-3 w-3 text-status-warning" />
                          参考置信度 {confText}
                        </Badge>
                      )}
                    </div>

                    <Button
                      variant={isSelected ? 'primary' : 'secondary'}
                      size="sm"
                      className="h-7 px-2.5 text-xs"
                      onClick={() => onSelectEdge(edge)}
                    >
                      核验原依据 / 纠错
                    </Button>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-secondary">
                    <span>
                      来源类型：{formatSourceTypeLabel(edge.source_type)}
                    </span>
                    <span className="font-mono tabular-nums">
                      来源版本 v{edge.source_version}
                    </span>
                    <span className="font-mono tabular-nums">
                      可回查依据 {edge.evidence.length} 条
                    </span>
                    {isInference && (
                      <span className="font-medium text-status-warning">
                        非硬性门槛 · 不可直接用于审批
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
