import {
  CheckCircle2,
  Edit3,
  GitCompareArrows,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { skillsHitlAdminApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  ApprovalStatus,
  ApprovalType,
  HITLApprovalOut,
  TalentLevel,
} from '@/types';

const TYPE_META: Record<
  ApprovalType,
  { label: string; tone: 'warning' | 'accent' | 'neutral' }
> = {
  archive_merge: { label: '重复档案合并', tone: 'warning' },
  level_change: { label: '能力等级调整', tone: 'accent' },
  task_dispatch: { label: '测评/培训派发', tone: 'neutral' },
};

const STATUS_META: Record<
  ApprovalStatus,
  { label: string; tone: 'warning' | 'success' | 'danger' | 'neutral' }
> = {
  pending: { label: '待 HR 核准', tone: 'warning' },
  approved: { label: '已批准生效', tone: 'success' },
  rejected: { label: '已驳回取消', tone: 'danger' },
  superseded: { label: '已被新草稿替代作废', tone: 'neutral' },
};

const IMMUTABLE_DRAFT_KEYS = new Set([
  'talent_id',
  'primary_talent_id',
  'duplicate_talent_id',
  'assessment_id',
  'plan_id',
  'dispatch_kind',
  'source_assessment_id',
]);

function extractApprovalDiff(item: HITLApprovalOut | null): {
  beforeObj: Record<string, unknown>;
  afterObj: Record<string, unknown>;
} {
  if (!item) {
    return { beforeObj: {}, afterObj: {} };
  }
  const dp = item.draft_payload ?? {};
  if (
    item.approval_type === 'archive_merge' ||
    ('after' in dp && typeof dp.after === 'object' && dp.after !== null)
  ) {
    return {
      beforeObj: ((dp.before ?? {}) as Record<string, unknown>),
      afterObj: ((dp.after ?? {}) as Record<string, unknown>),
    };
  }
  const beforeObj: Record<string, unknown> = {};
  const afterObj: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(dp)) {
    if (IMMUTABLE_DRAFT_KEYS.has(k)) {
      beforeObj[k] = v;
    } else if (v !== null && v !== undefined) {
      afterObj[k] = v;
    }
  }
  return { beforeObj, afterObj };
}

function renderKVEntries(obj: Record<string, unknown> | undefined) {
  if (!obj || Object.keys(obj).length === 0) {
    return <div className="text-xs text-muted">暂无前置记录</div>;
  }
  return (
    <dl className="space-y-2 text-xs">
      {Object.entries(obj).map(([k, v]) => (
        <div key={k} className="flex flex-col gap-0.5">
          <dt className="font-mono text-[11px] text-muted">{k}</dt>
          <dd className="leading-relaxed text-primary">
            {Array.isArray(v) ? v.join('、') : String(v ?? '-')}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function ApprovalsPage() {
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);

  const [items, setItems] = useState<HITLApprovalOut[]>([]);
  const [statusFilter, setStatusFilter] = useState<ApprovalStatus | ''>('pending');
  const [typeFilter, setTypeFilter] = useState<ApprovalType | ''>('');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Review Modal (Left/Right Diff + Inline Edit before Approve)
  const [activeItem, setActiveItem] = useState<HITLApprovalOut | null>(null);
  const [enableInlineEdit, setEnableInlineEdit] = useState(false);
  const [editedAfter, setEditedAfter] = useState<Record<string, unknown>>({});
  const [reviewComment, setReviewComment] = useState('核对无误，同意唤醒工作流正式生效');
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const loadApprovals = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [listRes, pendingRes] = await Promise.all([
        skillsHitlAdminApi.listApprovals({
          status: statusFilter,
          approval_type: typeFilter,
        }),
        skillsHitlAdminApi.listApprovals({ status: 'pending' }),
      ]);
      setItems(listRes.items);
      setPendingApprovalCount(pendingRes.total);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 HITL 待办审批列表失败');
    } finally {
      setLoading(false);
    }
  }, [setPendingApprovalCount, statusFilter, typeFilter]);

  useEffect(() => {
    void loadApprovals();
  }, [loadApprovals]);

  const openReviewModal = (item: HITLApprovalOut) => {
    setActiveItem(item);
    setEnableInlineEdit(false);
    setModalError(null);
    setReviewComment('核对无误，同意唤醒工作流正式生效');
    const { afterObj } = extractApprovalDiff(item);
    setEditedAfter(structuredClone(afterObj));
  };

  const handleApprove = async () => {
    if (!activeItem) return;
    setSubmitting(true);
    setModalError(null);
    try {
      let modifiedPayload: Record<string, unknown> | null = null;
      if (enableInlineEdit) {
        if (activeItem.approval_type === 'archive_merge') {
          modifiedPayload = {
            ...activeItem.draft_payload,
            after: editedAfter,
          };
        } else if (activeItem.approval_type === 'level_change') {
          const nextLvl =
            editedAfter.new_level ??
            editedAfter.talent_level ??
            activeItem.draft_payload.new_level;
          modifiedPayload = {
            ...activeItem.draft_payload,
            ...(typeof nextLvl === 'string' ? { new_level: nextLvl } : {}),
          };
        } else {
          modifiedPayload = {
            ...activeItem.draft_payload,
            ...editedAfter,
          };
        }
      }

      await skillsHitlAdminApi.approveHitl(activeItem.id, {
        modified_payload: modifiedPayload,
        review_comment: reviewComment.trim() || '同意执行',
      });
      setActiveItem(null);
      setToastMsg(
        `已批准「${activeItem.title}」${
          modifiedPayload ? '（含 HR 微调载荷）' : ''
        }，LangGraph 挂起线程已恢复落库并推送站内通知。`,
      );
      void loadApprovals();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '审批操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!activeItem) return;
    if (!reviewComment.trim()) {
      setModalError('驳回取消时请填写具体复核意见');
      return;
    }
    setSubmitting(true);
    setModalError(null);
    try {
      await skillsHitlAdminApi.rejectHitl(activeItem.id, {
        review_comment: reviewComment.trim(),
      });
      setActiveItem(null);
      setToastMsg(`已驳回「${activeItem.title}」，目标原数据保持不变。`);
      void loadApprovals();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : '驳回操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  const { beforeObj: activeBefore, afterObj: activeAfter } =
    extractApprovalDiff(activeItem);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight text-primary">
            HR 人工介入待办审批中心（HITL）
          </h1>
          <p className="mt-1 text-sm text-secondary">
            集中把关重复档案合并、人才等级正式调整、测评/培训任务派发三类敏感变更；支持查看左右差异对比及「边改边批」唤醒 LangGraph 挂起线程。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            aria-label="按审批状态筛选"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ApprovalStatus | '')}
          >
            <option value="pending">仅看待 HR 核准</option>
            <option value="">全部状态</option>
            <option value="approved">已批准生效</option>
            <option value="rejected">已驳回取消</option>
            <option value="superseded">已自动替代作废</option>
          </Select>
          <Select
            aria-label="按审批事项类型筛选"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as ApprovalType | '')}
          >
            <option value="">全部三类事项</option>
            <option value="archive_merge">重复档案合并</option>
            <option value="level_change">能力等级调整</option>
            <option value="task_dispatch">测评/培训派发</option>
          </Select>
        </div>
      </div>

      {toastMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-4 py-3 text-xs font-medium text-status-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toastMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          <SkeletonBlock className="h-36 w-full" />
          <SkeletonBlock className="h-36 w-full" />
        </div>
      ) : errorMsg ? (
        <ErrorState message={errorMsg} onRetry={() => void loadApprovals()} />
      ) : items.length === 0 ? (
        <EmptyState
          title="当前筛选条件下暂无审批事项"
          description="当智能体检测到疑似重复简历、测评达标调级或生成定制培训计划时，将自动挂起并推送至此处等待把关。"
          icon={<ShieldCheck className="h-5 w-5" />}
        />
      ) : (
        <div className="space-y-3.5">
          {items.map((item) => {
            const tm = TYPE_META[item.approval_type];
            const sm = STATUS_META[item.status];
            const { beforeObj, afterObj } = extractApprovalDiff(item);
            return (
              <Card key={item.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={tm.tone}>{tm.label}</Badge>
                      <Badge tone={sm.tone}>{sm.label}</Badge>
                      <span className="font-mono text-[11px] text-muted">
                        thread: {item.thread_id}
                      </span>
                    </div>
                    <h2 className="text-base font-semibold text-primary">
                      {item.title}
                    </h2>
                    <p className="max-w-4xl text-xs leading-relaxed text-secondary">
                      <span className="font-medium text-primary">AI 判断依据：</span>
                      {item.ai_reason}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {item.status === 'pending' ? (
                      <Button
                        variant="primary"
                        onClick={() => openReviewModal(item)}
                      >
                        <GitCompareArrows className="h-4 w-4" />
                        核对差异并审批
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => openReviewModal(item)}
                      >
                        查看归档详情
                      </Button>
                    )}
                  </div>
                </div>

                {/* 内联摘要前后差异双栏预览 */}
                <div className="mt-4 grid grid-cols-1 gap-3 border-t border-border pt-3.5 md:grid-cols-2">
                  <div className="rounded-md border border-border bg-elevated p-3">
                    <div className="mb-1.5 text-[11px] font-semibold text-secondary">
                      变更前（当前在库状态）
                    </div>
                    {renderKVEntries(beforeObj)}
                  </div>
                  <div className="rounded-md border border-accent bg-accent-subtle p-3">
                    <div className="mb-1.5 text-[11px] font-semibold text-accent">
                      变更后（AI 提议生效草稿）
                    </div>
                    {renderKVEntries(afterObj)}
                  </div>
                </div>

                {item.review_comment && (
                  <div className="mt-3 text-xs text-muted">
                    HR 复核意见：{item.review_comment}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* 左右差异对比 + 边改边批弹窗 */}
      <ModalDialog
        open={Boolean(activeItem)}
        onClose={() => setActiveItem(null)}
        title={activeItem?.title ?? 'HITL 审批核对'}
        subtitle={
          activeItem
            ? `工作流挂起线程：${activeItem.thread_id} · 支持直接批准或开启「原位微调」后唤醒落库`
            : undefined
        }
        maxWidthClass="max-w-3xl"
        footer={
          activeItem?.status === 'pending' ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <Button
                variant="destructive"
                size="sm"
                loading={submitting}
                onClick={() => void handleReject()}
              >
                <XCircle className="h-4 w-4" />
                驳回并取消变更
              </Button>
              <div className="flex items-center gap-2">
                <Button variant="secondary" onClick={() => setActiveItem(null)}>
                  暂存关闭
                </Button>
                <Button
                  variant="primary"
                  loading={submitting}
                  onClick={() => void handleApprove()}
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {enableInlineEdit
                    ? '保存微调并批准生效'
                    : '一键批准唤醒落库'}
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="secondary" onClick={() => setActiveItem(null)}>
              关闭
            </Button>
          )
        }
      >
        {activeItem && (
          <div className="space-y-4">
            <div className="rounded-md border border-border bg-elevated p-3.5 text-xs leading-relaxed text-secondary">
              <span className="font-semibold text-primary">AI 推理说明：</span>
              {activeItem.ai_reason}
            </div>

            {activeItem.status === 'pending' && (
              <div className="flex items-center justify-between rounded-md border border-border bg-surface px-3.5 py-2.5">
                <div className="flex items-center gap-2 text-xs font-medium text-primary">
                  <Edit3 className="h-3.5 w-3.5 text-accent" />
                  <span>边改边批模式（传入 modified_payload 覆盖 AI 草稿参数）</span>
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-accent">
                  <input
                    type="checkbox"
                    checked={enableInlineEdit}
                    onChange={(e) => setEnableInlineEdit(e.target.checked)}
                    className="h-3.5 w-3.5 accent-accent"
                  />
                  启用原位微调
                </label>
              </div>
            )}

            {/* 左右双栏对比 */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-lg border border-border bg-elevated p-4">
                <div className="mb-2 text-xs font-semibold text-secondary">
                  变更前（原始在库快照）
                </div>
                {renderKVEntries(activeBefore)}
              </div>

              <div
                className={cn(
                  'rounded-lg border p-4',
                  enableInlineEdit
                    ? 'border-accent bg-surface'
                    : 'border-accent bg-accent-subtle',
                )}
              >
                <div className="mb-2 flex items-center justify-between text-xs font-semibold text-accent">
                  <span>
                    {enableInlineEdit ? '变更后（HR 原位微调态）' : '变更后（AI 建议草稿）'}
                  </span>
                </div>

                {!enableInlineEdit ? (
                  renderKVEntries(activeAfter)
                ) : (
                  <div className="space-y-3">
                    {Object.entries(editedAfter).map(([k, v]) => {
                      if (k === 'talent_level' || k === 'new_level') {
                        return (
                          <div key={k}>
                            <label className="mb-1 block font-mono text-[11px] text-secondary">
                              {k}（目标职级微调）
                            </label>
                            <Select
                              className="w-full"
                              value={String(v)}
                              onChange={(e) =>
                                setEditedAfter((prev) => ({
                                  ...prev,
                                  [k]: e.target.value as TalentLevel,
                                }))
                              }
                            >
                              {(['L1', 'L2', 'L3', 'L4', 'L5'] as TalentLevel[]).map(
                                (lvl) => (
                                  <option key={lvl} value={lvl}>
                                    {lvl}
                                  </option>
                                ),
                              )}
                            </Select>
                          </div>
                        );
                      }

                      if (Array.isArray(v)) {
                        const isNumericArr = v.every((el) => typeof el === 'number');
                        return (
                          <div key={k}>
                            <label className="mb-1 block font-mono text-[11px] text-secondary">
                              {k}（逗号分隔编辑列表）
                            </label>
                            <Textarea
                              rows={2}
                              value={v.join('，')}
                              onChange={(e) =>
                                setEditedAfter((prev) => ({
                                  ...prev,
                                  [k]: e.target.value
                                    .split(/[，,]/)
                                    .map((s) => s.trim())
                                    .filter(Boolean)
                                    .map((s) =>
                                      isNumericArr ? Number(s) : s,
                                    )
                                    .filter((el) =>
                                      isNumericArr
                                        ? !Number.isNaN(el as number)
                                        : true,
                                    ),
                                }))
                              }
                            />
                          </div>
                        );
                      }

                      return (
                        <div key={k}>
                          <label className="mb-1 block font-mono text-[11px] text-secondary">
                            {k}
                          </label>
                          <Input
                            value={String(v ?? '')}
                            onChange={(e) =>
                              setEditedAfter((prev) => ({
                                ...prev,
                                [k]:
                                  typeof v === 'number'
                                    ? Number(e.target.value) || 0
                                    : e.target.value,
                              }))
                            }
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {activeItem.status === 'pending' && (
              <div>
                <label className="mb-1 block text-xs font-medium text-secondary">
                  HR 复核意见（批准或驳回均计入安全审计日志）
                </label>
                <Input
                  value={reviewComment}
                  onChange={(e) => setReviewComment(e.target.value)}
                />
              </div>
            )}

            {modalError && <ErrorState message={modalError} />}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
