import type { EChartsOption } from 'echarts';
import {
  AlertTriangle,
  CheckCircle2,
  GitBranch,
  Info,
  Layers,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { useMemo } from 'react';
import { EChartBox } from '@/components/charts/EChartBox';
import { Badge, Button, readCssToken } from '@/components/ui';
import {
  formatConfidencePercent,
  formatEntityKindLabel,
  formatRelationKindLabel,
  formatSourceTypeLabel,
} from '@/components/graph/graphClient';
import type { GraphEdge, GraphNode, GraphPathsView } from '@/types/knowledge';

export type LayerFilter = 'all' | 'fact' | 'inference';

const NODE_COLOR_TOKENS: Record<string, string> = {
  talent: '--chart-1',
  position: '--chart-2',
  skill: '--chart-3',
  project: '--chart-4',
  department: '--chart-5',
  org: '--chart-5',
  policy: '--chart-6',
};

function resolveNodeToken(kind: string): string {
  if (Object.hasOwn(NODE_COLOR_TOKENS, kind)) {
    return NODE_COLOR_TOKENS[kind];
  }
  return '--chart-1';
}

export function LocalGraphCanvas({
  data,
  layerFilter,
  selectedEdgeKey,
  onSelectEdge,
  onRetry,
}: {
  data: GraphPathsView;
  layerFilter: LayerFilter;
  selectedEdgeKey: string | null;
  onSelectEdge: (edge: GraphEdge) => void;
  onRetry?: () => void;
}) {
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

  const chartOption: EChartsOption = useMemo(() => {
    const surfaceBg = readCssToken('--bg-surface');
    const textPrimary = readCssToken('--text-primary');
    const accentPrimary = readCssToken('--accent-primary');
    const warningColor = readCssToken('--status-warning');

    const graphNodes = visibleNodes.map((node) => ({
      id: node.key,
      name: node.label,
      value: formatEntityKindLabel(node.kind),
      symbolSize: node.kind === 'talent' || node.kind === 'position' ? 42 : 34,
      itemStyle: {
        color: readCssToken(resolveNodeToken(node.kind)),
        borderColor: surfaceBg,
        borderWidth: 2,
      },
      label: {
        show: true,
        color: textPrimary,
        fontSize: 12,
        position: 'bottom' as const,
      },
    }));

    const graphLinks = visibleEdges.map((edge) => {
      const isInference = edge.layer === 'inference';
      const isSelected = edge.key === selectedEdgeKey;
      const conf = formatConfidencePercent(edge.confidence);
      const relationText = formatRelationKindLabel(edge.kind);
      return {
        source: edge.start,
        target: edge.end,
        tooltip: {
          formatter: isInference
            ? `${relationText}（推断参考${conf ? ` · ${conf}` : ''}）`
            : `${relationText}（事实依据）`,
        },
        lineStyle: {
          color: isInference ? warningColor : accentPrimary,
          width: isSelected ? 3 : 2,
          type: isInference ? ('dashed' as const) : ('solid' as const),
          curveness: 0.14,
          opacity: isSelected ? 1 : 0.82,
        },
        label: {
          show: true,
          formatter: relationText,
          fontSize: 11,
          color: isInference ? warningColor : textPrimary,
        },
      };
    });

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    return {
      animation: !reducedMotion,
      animationDuration: reducedMotion ? 0 : 280,
      tooltip: {
        trigger: 'item',
      },
      series: [
        {
          type: 'graph',
          layout: 'circular',
          top: '14%',
          bottom: '18%',
          circular: { rotateLabel: false },
          roam: true,
          draggable: true,
          edgeSymbol: ['circle', 'arrow'],
          edgeSymbolSize: [4, 9],
          data: graphNodes,
          links: graphLinks,
          emphasis: {
            focus: 'adjacency',
          },
        },
      ],
    };
  }, [selectedEdgeKey, visibleEdges, visibleNodes]);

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
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2 text-xs">
            <div className="flex items-center gap-1.5 font-semibold text-primary">
              <GitBranch className="h-3.5 w-3.5 text-accent" />
              <span>局部关系图谱（实线为事实依据，虚线为 AI 推断参考）</span>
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
          <EChartBox option={chartOption} height={310} />
        </div>
      )}

      {/* 3. 逐边关系与原始依据核验清单（每条边必含来源，事实与推断严格分层） */}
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

          <div className="space-y-2">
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
}
