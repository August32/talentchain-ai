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
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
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
  UserProfileOut,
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

function checkManualSeparationLock(
  item: HITLApprovalOut | null,
  currentUser: UserProfileOut | null,
): { isManualLevel: boolean; blockedReason: string | null } {
  if (!item) {
    return { isManualLevel: false, blockedReason: null };
  }
  const reason = item.ai_reason ?? '';
  const isManualLevel =
    item.approval_type === 'level_change' &&
    (/uid=\d+/.test(reason) ||
      reason.includes('人工修订等级') ||
      reason.includes('人工发起职级'));
  if (!isManualLevel || item.status !== 'pending' || !currentUser) {
    return { isManualLevel, blockedReason: null };
  }
  const uidMatch = reason.match(/uid=(\d+)/);
  if (uidMatch && Number(uidMatch[1]) === currentUser.id) {
    return {
      isManualLevel: true,
      blockedReason:
        '经办复核分离限制：该职级调整单由当前账号发起，禁止自审自批；请点击右上角「切换账号」使用【管理层领导】或另一复核权限账号完成终审。',
    };
  }
  if (
    currentUser.role_code !== 'executive' &&
    currentUser.role_code !== 'admin'
  ) {
    return {
      isManualLevel: true,
      blockedReason:
        '政企内控分权规范：人工发起的职级晋升/调整须由【管理决策层（exec_demo）】或【系统管理员（admin_demo）】复核审批，HR 专员仅可跟进进度。',
    };
  }
  return { isManualLevel: true, blockedReason: null };
}

export function ApprovalsPage() {
  const currentUser = useAuthStore((s) => s.user);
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
  const activeSeparation = checkManualSeparationLock(activeItem, currentUser);

  return (
    <div className="space-y-6">
      <PageHeader
        trace="agent :: hitl_gate · pg_checkpointer · separation_of_duties"
        title="人机协同与经办复核审批中心"
        subtitle="AI 智能体提议事项由 HR/管理员人工把关；人工提报的职级调整实行“经办与复核分离”，须由管理决策层或系统管理员异人终审。"
        actions={
          <>
            <Select
              aria-label="按审批状态筛选"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as ApprovalStatus | '')}
            >
              <option value="pending">仅看待核准</option>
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
          </>
        }
      />

      {toastMsg && (
        <div className="flex items-center gap-2 rounded-sm border border-border border-l-2 border-l-status-success bg-surface px-4 py-3 text-xs text-primary">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-status-success" />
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
        <div className="rounded-lg border border-border bg-surface">
          <EmptyState
            title="当前筛选条件下暂无审批事项"
            description="当智能体检测到疑似重复简历、测评达标调级或生成定制培训计划时，将自动挂起并推送至此处等待把关。"
            icon={<ShieldCheck className="h-4 w-4" />}
          />
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((item) => {
            const tm = TYPE_META[item.approval_type];
            const sm = STATUS_META[item.status];
            const { beforeObj, afterObj } = extractApprovalDiff(item);
            const sep = checkManualSeparationLock(item, currentUser);
            return (
              <div
                key={item.id}
                className="overflow-hidden rounded-lg border border-border bg-surface"
              >
                <div className="flex flex-wrap items-start justify-between gap-4 px-6 py-4">
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={tm.tone}>{tm.label}</Badge>
                      <Badge tone={sm.tone}>{sm.label}</Badge>
                      {sep.isManualLevel && (
                        <Badge tone="spectrum-done">FOUR-EYES · 异人高阶复核</Badge>
                      )}
                      <span className="font-mono text-[11px] text-muted">
                        thread: {item.thread_id}
                      </span>
                    </div>
                    <h2 className="text-[15px] font-medium tracking-[-0.01em] text-primary">
                      {item.title}
                    </h2>
                    <p className="max-w-4xl text-xs leading-relaxed text-secondary">
                      <span className="font-mono text-[11px] text-muted">
                        {sep.isManualLevel ? 'audit_note :: ' : 'agent_reason :: '}
                      </span>
                      {item.ai_reason}
                    </p>
                    {sep.blockedReason && (
                      <p className="border-l-2 border-l-status-warning bg-elevated px-2.5 py-1 text-xs text-status-warning">
                        {sep.blockedReason}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {item.status === 'pending' ? (
                      <Button
                        variant={sep.blockedReason ? 'secondary' : 'primary'}
                        onClick={() => openReviewModal(item)}
                      >
                        <GitCompareArrows className="h-3.5 w-3.5" />
                        {sep.blockedReason
                          ? '查看详情（需管理层/管理员复核）'
                          : '核对差异并审批'}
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

                {/* Cursor Git-Diff 风格贴边左右分窗格（零卡片套娃） */}
                <div className="grid grid-cols-1 divide-y divide-border border-t border-border md:grid-cols-2 md:divide-x md:divide-y-0">
                  <div className="bg-elevated px-6 py-3.5">
                    <div className="mb-1.5 font-mono text-[11px] text-muted">
                      --- BEFORE · 当前在库快照
                    </div>
                    {renderKVEntries(beforeObj)}
                  </div>
                  <div className="bg-surface px-6 py-3.5">
                    <div className="mb-1.5 font-mono text-[11px] text-status-success">
                      +++ AFTER · 拟生效草稿载荷
                    </div>
                    {renderKVEntries(afterObj)}
                  </div>
                </div>

                {item.review_comment && (
                  <div className="border-t border-border-soft bg-elevated px-6 py-2 font-mono text-[11px] text-muted">
                    review_comment :: {item.review_comment}
                  </div>
                )}
              </div>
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
                disabled={Boolean(activeSeparation.blockedReason)}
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
                  disabled={Boolean(activeSeparation.blockedReason)}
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
            {activeSeparation.blockedReason && (
              <div className="rounded-md border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs font-medium text-status-warning">
                {activeSeparation.blockedReason}
              </div>
            )}

            <div className="rounded-md border border-border bg-elevated p-3.5 text-xs leading-relaxed text-secondary">
              <span className="font-semibold text-primary">
                {activeSeparation.isManualLevel ? '提报与内控说明：' : 'AI 推理说明：'}
              </span>
              {activeItem.ai_reason}
            </div>

            {activeItem.status === 'pending' && !activeSeparation.blockedReason && (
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
