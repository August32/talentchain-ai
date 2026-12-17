import { GitBranch, RefreshCw, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { EdgeEvidenceDrawer } from '@/components/graph/EdgeEvidenceDrawer';
import {
  LocalGraphCanvas,
  type LayerFilter,
} from '@/components/graph/LocalGraphCanvas';
import {
  buildGraphPathsRequest,
  classifyGraphError,
  graphApi,
} from '@/components/graph/graphClient';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Select,
  SkeletonBlock,
} from '@/components/ui';
import type { GraphEdge, GraphPathsView } from '@/types/knowledge';

export interface LocalGraphTarget {
  id: number;
  name: string;
}

export function TalentLocalGraphPanel({
  targets,
}: {
  targets: LocalGraphTarget[];
}) {
  const [selectedTargetId, setSelectedTargetId] = useState<number>(
    targets[0]?.id ?? 0,
  );
  const [hops, setHops] = useState<number>(2);
  const [layerFilter, setLayerFilter] = useState<LayerFilter>('all');
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<GraphPathsView | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);
  const [selectedEdge, setSelectedEdge] = useState<GraphEdge | null>(null);

  useEffect(() => {
    if (!targets.some((t) => t.id === selectedTargetId) && targets[0]) {
      setSelectedTargetId(targets[0].id);
    }
  }, [selectedTargetId, targets]);

  const activeTarget = useMemo(
    () => targets.find((t) => t.id === selectedTargetId) ?? targets[0] ?? null,
    [selectedTargetId, targets],
  );

  const loadGraph = useCallback(async () => {
    if (!activeTarget) return;
    setLoading(true);
    setErrorMsg(null);
    setAuthRevokedMsg(null);
    setSelectedEdge(null);
    try {
      const req = buildGraphPathsRequest({
        entityKey: `talent:${activeTarget.id}`,
        hops,
        relationTypes: [],
      });
      const view = await graphApi.queryPaths(req);
      setData(view);
    } catch (err) {
      const classified = classifyGraphError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setData(null);
        setSelectedEdge(null);
        setAuthRevokedMsg(classified.message);
      } else {
        setData(null);
        setErrorMsg(classified.message);
      }
    } finally {
      setLoading(false);
    }
  }, [activeTarget, hops]);

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  const edgeNodes = useMemo(() => {
    if (!selectedEdge || !data) return { start: null, end: null };
    return {
      start: data.nodes.find((n) => n.key === selectedEdge.start) ?? null,
      end: data.nodes.find((n) => n.key === selectedEdge.end) ?? null,
    };
  }, [data, selectedEdge]);

  if (!activeTarget) {
    return (
      <EmptyState
        title="未选择人才对象"
        description="请选择人才档案后查看局部关系图谱。"
      />
    );
  }

  return (
    <div className="space-y-3.5 text-xs">
      {/* 控制栏：多人切换 + 跳数 + 分层筛选 + 重验 */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border bg-elevated px-3.5 py-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
            <GitBranch className="h-3.5 w-3.5 text-accent" />
            局部关系图谱
          </span>
          {targets.length > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {targets.map((target) => {
                const active = target.id === activeTarget.id;
                return (
                  <button
                    key={target.id}
                    type="button"
                    onClick={() => setSelectedTargetId(target.id)}
                    className={
                      active
                        ? 'cursor-pointer rounded-md border border-border-accent bg-accent-subtle px-2.5 py-1 font-medium text-accent'
                        : 'cursor-pointer rounded-md border border-border bg-surface px-2.5 py-1 text-secondary hover:text-primary'
                    }
                  >
                    {target.name}
                  </button>
                );
              })}
            </div>
          ) : (
            <Badge tone="accent">{activeTarget.name}</Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select
            aria-label="图谱探索跳数"
            value={hops}
            onChange={(e) => setHops(Number(e.target.value))}
            className="h-8 text-xs"
          >
            <option value={1}>1 跳直接关系</option>
            <option value={2}>2 跳扩展路径</option>
            <option value={3}>3 跳深度路径</option>
          </Select>

          <Select
            aria-label="关系分层筛选"
            value={layerFilter}
            onChange={(e) => setLayerFilter(e.target.value as LayerFilter)}
            className="h-8 text-xs"
          >
            <option value="all">全部关系（事实 + 推断）</option>
            <option value="fact">仅事实依据</option>
            <option value="inference">仅 AI 推断参考</option>
          </Select>

          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void loadGraph()}
          >
            <RefreshCw className="h-3 w-3" />
            重新鉴权查询
          </Button>
        </div>
      </div>

      {authRevokedMsg ? (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-status-danger"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">权限重验未通过 · 局部图已隐藏</div>
            <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
          </div>
        </div>
      ) : loading ? (
        <div className="space-y-3" aria-label="正在加载局部关系图">
          <SkeletonBlock className="h-12 w-full rounded-xl" />
          <SkeletonBlock className="h-72 w-full rounded-xl" />
        </div>
      ) : errorMsg ? (
        <ErrorState
          title="局部关系图加载失败"
          message={errorMsg}
          onRetry={() => void loadGraph()}
        />
      ) : data ? (
        <LocalGraphCanvas
          data={data}
          layerFilter={layerFilter}
          selectedEdgeKey={selectedEdge?.key ?? null}
          onSelectEdge={setSelectedEdge}
          onRetry={() => void loadGraph()}
          focusKey={`talent:${activeTarget.id}`}
          compact
        />
      ) : null}

      <EdgeEvidenceDrawer
        edge={selectedEdge}
        startNode={edgeNodes.start}
        endNode={edgeNodes.end}
        onClose={() => setSelectedEdge(null)}
        onReverifyGraph={loadGraph}
        onAuthRevoked={(msg) => {
          setData(null);
          setSelectedEdge(null);
          setAuthRevokedMsg(msg);
        }}
      />
    </div>
  );
}
