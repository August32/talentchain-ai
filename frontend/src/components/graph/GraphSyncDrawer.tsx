import {
  Activity,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { Badge, Button, ErrorState, SkeletonBlock } from '@/components/ui';
import {
  classifyGraphError,
  createGraphIdempotencyKey,
  formatSyncStatusLabel,
  graphApi,
} from '@/components/graph/graphClient';
import type { TaskReceipt } from '@/types';
import type { GraphSyncStateView } from '@/types/knowledge';

export function GraphSyncDrawer({
  open,
  onClose,
  canRebuild,
}: {
  open: boolean;
  onClose: () => void;
  canRebuild: boolean;
}) {
  const [items, setItems] = useState<GraphSyncStateView[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [confirmMode, setConfirmMode] = useState<'incremental' | 'rebuild' | null>(
    null,
  );
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [rebuildError, setRebuildError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<TaskReceipt | null>(null);

  const loadSync = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await graphApi.getSyncStatus();
      setItems(Array.isArray(res.items) ? res.items : []);
    } catch (err) {
      setItems([]);
      const classified = classifyGraphError(err);
      setErrorMsg(
        classified.kind === 'forbidden'
          ? '当前账号缺少运维读取权限，请切换系统管理员账号查看图谱同步水位。'
          : classified.message,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (open) {
      setConfirmMode(null);
      setIdempotencyKey(null);
      setRebuildError(null);
      setReceipt(null);
      void loadSync();
    }
  }, [open, loadSync]);

  const handleConfirmRebuild = async () => {
    if (!confirmMode) return;
    setRebuildError(null);
    setReceipt(null);
    const key = idempotencyKey ?? createGraphIdempotencyKey(`graph-${confirmMode}`);
    if (!idempotencyKey) setIdempotencyKey(key);

    setSubmitting(true);
    try {
      const res = await graphApi.triggerRebuild(
        { mode: confirmMode, generation: 1, relation_ids: [] },
        key,
      );
      setIdempotencyKey(null);
      setConfirmMode(null);
      setReceipt(res);
      void loadSync();
    } catch (err) {
      setRebuildError(classifyGraphError(err).message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SlideOverDrawer
      open={open}
      onClose={onClose}
      title="图谱同步水位与补偿重建"
      subtitle="查看关系派生索引同步进度；运维管理员可发起增量补偿或全量重建任务"
      widthClass="max-w-xl"
    >
      <div className="space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-primary">
            <Activity className="h-4 w-4 text-accent" />
            <span>
              当前同步记录（<span className="font-mono tabular-nums">{items.length}</span> 条）
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => void loadSync()}
            >
              <RefreshCw className="h-3 w-3" />
              刷新水位
            </Button>
            {canRebuild && (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    setRebuildError(null);
                    setIdempotencyKey(null);
                    setConfirmMode(
                      confirmMode === 'incremental' ? null : 'incremental',
                    );
                  }}
                >
                  增量补偿
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => {
                    setRebuildError(null);
                    setIdempotencyKey(null);
                    setConfirmMode(confirmMode === 'rebuild' ? null : 'rebuild');
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  发起重建任务
                </Button>
              </>
            )}
          </div>
        </div>

        <AnimatePresence>
          {canRebuild && confirmMode && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              className="overflow-hidden"
            >
              <div className="space-y-2.5 rounded-xl border border-border-accent bg-elevated p-3.5">
                <div className="font-semibold text-primary">
                  {confirmMode === 'rebuild'
                    ? '确认发起图谱全量重建任务？'
                    : '确认发起图谱增量补偿同步？'}
                </div>
                <p className="leading-relaxed text-secondary">
                  任务将在后台异步执行并返回任务回执，不会影响现有业务原库数据。
                </p>
                {rebuildError && <ErrorState message={rebuildError} />}
                <div className="flex items-center justify-end gap-1.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setConfirmMode(null);
                      setIdempotencyKey(null);
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={submitting}
                    onClick={() => void handleConfirmRebuild()}
                  >
                    {rebuildError ? '重试提交任务' : '确认提交任务'}
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {receipt && (
          <div
            role="status"
            className="flex items-start gap-2 rounded-xl border border-border bg-status-success-bg px-3.5 py-2.5 text-status-success"
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-0.5">
              <div className="font-semibold">
                图谱任务已受理（任务编号 #{receipt.task_id}）
              </div>
              <div className="text-[11px] text-secondary">
                当前状态：{receipt.status} · 进度 {receipt.progress}%（可在任务中心跟踪后续执行）
              </div>
            </div>
          </div>
        )}

        {loading ? (
          <div aria-label="正在加载图谱同步水位" className="space-y-2">
            <SkeletonBlock className="h-12 w-full rounded-lg" />
            <SkeletonBlock className="h-12 w-full rounded-lg" />
          </div>
        ) : errorMsg ? (
          <ErrorState message={errorMsg} onRetry={() => void loadSync()} />
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-border bg-elevated/60 p-6 text-center text-muted">
            当前暂无待处理的图谱同步记录。
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const st = formatSyncStatusLabel(item.status);
              return (
                <div
                  key={`${item.relation_id}-${item.source_version}`}
                  className="rounded-xl border border-border bg-surface p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-semibold text-primary tabular-nums">
                        关系记录 #{item.relation_id}
                      </span>
                      <Badge tone={st.tone}>{st.label}</Badge>
                      <Badge tone="neutral" className="font-mono tabular-nums">
                        v{item.source_version}
                      </Badge>
                    </div>
                    <span className="font-mono text-[11px] text-secondary tabular-nums">
                      失败次数 {item.failures}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                    <span>同步水位：{item.watermark || '尚未记录'}</span>
                    {item.task_id !== null && item.task_id !== undefined && (
                      <span className="font-mono tabular-nums">
                        关联任务 #{item.task_id}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </SlideOverDrawer>
  );
}
