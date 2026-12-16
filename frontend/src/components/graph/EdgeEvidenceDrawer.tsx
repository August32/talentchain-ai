import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  FileWarning,
  MapPin,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { Badge, Button, ErrorState } from '@/components/ui';
import {
  classifyGraphError,
  createGraphIdempotencyKey,
  formatConfidencePercent,
  formatEvidenceLocator,
  formatRelationKindLabel,
  formatSourceTypeLabel,
  getEvidenceKey,
  graphApi,
} from '@/components/graph/graphClient';
import type {
  GraphCorrectionReceipt,
  GraphEdge,
  GraphNode,
} from '@/types/knowledge';

export function EdgeEvidenceDrawer({
  edge,
  startNode,
  endNode,
  onClose,
  onReverifyGraph,
  onAuthRevoked,
}: {
  edge: GraphEdge | null;
  startNode: GraphNode | null;
  endNode: GraphNode | null;
  onClose: () => void;
  onReverifyGraph: () => Promise<void>;
  onAuthRevoked: (message: string) => void;
}) {
  const [selectedEvidenceIds, setSelectedEvidenceIds] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [reverifying, setReverifying] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<GraphCorrectionReceipt | null>(null);

  useEffect(() => {
    if (!edge) {
      setSelectedEvidenceIds([]);
      setReason('');
      setIdempotencyKey(null);
      setErrorMsg(null);
      setConflictMsg(null);
      setReceipt(null);
      return;
    }
    setSelectedEvidenceIds(edge.evidence.map((ev) => ev.evidence_id));
    setReason('');
    setIdempotencyKey(null);
    setErrorMsg(null);
    setConflictMsg(null);
    setReceipt(null);
  }, [edge]);

  if (!edge) {
    return null;
  }

  const isInference = edge.layer === 'inference';
  const confText = formatConfidencePercent(edge.confidence);

  const toggleEvidenceId = (id: string) => {
    setIdempotencyKey(null);
    setSelectedEvidenceIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleReverify = async () => {
    setReverifying(true);
    setErrorMsg(null);
    try {
      await onReverifyGraph();
    } finally {
      setReverifying(false);
    }
  };

  const handleSubmitCorrection = async () => {
    setErrorMsg(null);
    setConflictMsg(null);
    setReceipt(null);

    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setErrorMsg('请填写具体的纠错理由，说明原关系与原始依据的差异。');
      return;
    }
    if (selectedEvidenceIds.length === 0) {
      setErrorMsg('请至少勾选一条原始依据作为纠错核验支撑。');
      return;
    }

    const key = idempotencyKey ?? createGraphIdempotencyKey('graph-corr');
    if (!idempotencyKey) setIdempotencyKey(key);

    setSubmitting(true);
    try {
      const res = await graphApi.submitCorrection(
        {
          relation_key: edge.key,
          expected_version: edge.relation_version ?? 1,
          reason: trimmedReason,
          evidence_ids: selectedEvidenceIds,
        },
        key,
      );
      setIdempotencyKey(null);
      setReceipt(res);
      setReason('');
    } catch (err) {
      const classified = classifyGraphError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        onAuthRevoked(classified.message);
        onClose();
        return;
      }
      if (classified.kind === 'conflict') {
        setIdempotencyKey(null);
        setConflictMsg(classified.message);
        await onReverifyGraph();
        return;
      }
      setErrorMsg(classified.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SlideOverDrawer
      open={Boolean(edge)}
      onClose={onClose}
      title="关系原始依据核验与纠错提交"
      subtitle="逐边核对原始业务来源与版本；纠错提交后进入待核验队列，不会立即覆盖现有图谱"
      widthClass="max-w-xl"
    >
      <div className="space-y-5 text-xs">
        {/* 1. 关系概览与事实/推断声明 */}
        <div className="space-y-2.5 rounded-xl border border-border bg-elevated p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={isInference ? 'warning' : 'success'}>
                {isInference ? 'AI 推断参考' : '事实依据'}
              </Badge>
              <Badge tone="neutral" className="font-mono tabular-nums">
                来源版本 v{edge.source_version}
              </Badge>
              <Badge tone="accent">
                {formatSourceTypeLabel(edge.source_type)}
              </Badge>
            </div>
            <Button
              variant="secondary"
              size="sm"
              className="h-7 px-2.5 text-xs"
              loading={reverifying}
              onClick={() => void handleReverify()}
            >
              <RefreshCw className="h-3 w-3" />
              重新鉴权核验
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-primary">
            <span>{startNode?.label ?? edge.start}</span>
            <span className="rounded-md bg-accent-subtle px-2 py-0.5 text-xs text-accent">
              {formatRelationKindLabel(edge.kind)}
            </span>
            <span>{endNode?.label ?? edge.end}</span>
          </div>

          {isInference ? (
            <div className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="leading-relaxed">
                <span className="font-semibold">
                  AI 推断参考{confText ? `（参考置信度 ${confText}）` : ''}：
                </span>
                该关系为模型基于业务记录推导的辅助线索，置信度仅作辅助参考，
                <strong>禁止作为硬性筛选门槛或正式人事审批事实</strong>。
              </div>
            </div>
          ) : (
            <div className="flex items-start gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="leading-relaxed">
                该关系直接来源于已授权的业务台账或制度原文，已绑定来源类型与版本号。
              </div>
            </div>
          )}
        </div>

        {/* 2. 逐条原始依据列表（通用来源，不伪装制度） */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-1.5 font-semibold text-primary">
            <BookOpen className="h-3.5 w-3.5 text-accent" />
            <span>
              关联原始依据（共{' '}
              <span className="font-mono tabular-nums">{edge.evidence.length}</span>{' '}
              条）
            </span>
          </div>

          <div className="space-y-2">
            {edge.evidence.map((ev, idx) => {
              const locText = formatEvidenceLocator(ev.locator);
              const checked = selectedEvidenceIds.includes(ev.evidence_id);
              return (
                <div
                  key={getEvidenceKey(ev, idx)}
                  className="rounded-xl border border-border bg-surface p-3.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="accent">
                        {formatSourceTypeLabel(ev.source_type)}
                      </Badge>
                      <span className="font-semibold text-primary">
                        {ev.label}
                      </span>
                      <Badge tone="neutral" className="font-mono tabular-nums">
                        v{ev.source_version}
                      </Badge>
                      {locText && (
                        <span className="inline-flex items-center gap-1 rounded-sm bg-elevated px-1.5 py-0.5 text-[11px] text-secondary">
                          <MapPin className="h-3 w-3 text-accent" />
                          <span>{locText}</span>
                        </span>
                      )}
                    </div>
                    <label className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-secondary">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleEvidenceId(ev.evidence_id)}
                        className="rounded-sm"
                      />
                      <span>作为纠错依据</span>
                    </label>
                  </div>
                  <p className="mt-2 rounded-lg bg-elevated/60 p-2.5 leading-relaxed text-secondary">
                    {ev.snippet}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* 3. 纠错待核验提交表单 */}
        <div className="space-y-3 rounded-xl border border-border bg-elevated p-4">
          <div className="flex items-center gap-1.5 font-semibold text-primary">
            <FileWarning className="h-3.5 w-3.5 text-status-warning" />
            <span>提交关系纠错（进入待核验队列）</span>
          </div>
          <p className="leading-relaxed text-secondary">
            如发现该关系与最新原始台账或制度原文不符，请说明纠错理由。服务端将重新校验所选依据与版本，提交后记录状态为“待核验”，经审核后生效。
          </p>

          {conflictMsg && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning"
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{conflictMsg}（已刷新最新关系数据，未自动覆盖）</span>
            </div>
          )}

          {errorMsg && <ErrorState message={errorMsg} />}

          {receipt && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2.5 text-status-success"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  纠错申请已提交（当前状态：待核验，尚未生效）
                </div>
                <div className="text-[11px] text-secondary">
                  已登记纠错核验单（校验版本号 v{receipt.version_no}），请等待业务审核人员复核确认。
                </div>
              </div>
            </div>
          )}

          <label className="block space-y-1">
            <span className="block font-medium text-primary">纠错原因说明</span>
            <textarea
              aria-label="关系纠错原因说明"
              rows={3}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setIdempotencyKey(null);
              }}
              placeholder="例如：该员工已于 2026 年 3 月调离该项目，最新项目履历中不再担任架构负责人。"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-primary placeholder:text-muted focus:border-border-accent focus:outline-none"
            />
          </label>

          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onClose}>
              关闭
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={submitting}
              onClick={() => void handleSubmitCorrection()}
            >
              提交待核验纠错
            </Button>
          </div>
        </div>
      </div>
    </SlideOverDrawer>
  );
}
