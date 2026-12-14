import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  FlaskConical,
  Lock,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog, SlideOverDrawer } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';
import type { StandardScope } from '@/types';
import {
  SIX_SCOPE_OPTIONS,
  SYNTHETIC_SENSITIVE_TARGETS,
  accessGovernanceApi,
  formatScopeLabel,
  isForbiddenAccessError,
  isUnavailableAccessError,
  resetIsolatedAccessMockStore,
  type AccessDataMode,
  type AccessGrantAction,
  type AccessGrantItem,
  type AccessGrantStatus,
  type SensitiveDetailPreview,
} from './accessContracts';

const GRANT_STATUS_META: Record<
  AccessGrantStatus,
  {
    label: string;
    tone: 'warning' | 'success' | 'neutral' | 'danger';
    barClass: string;
  }
> = {
  pending: {
    label: '待审批',
    tone: 'warning',
    barClass: 'bg-status-warning',
  },
  approved: {
    label: '生效中',
    tone: 'success',
    barClass: 'bg-status-success',
  },
  expired: {
    label: '已到期',
    tone: 'neutral',
    barClass: 'bg-border-strong',
  },
  rejected: {
    label: '已驳回',
    tone: 'danger',
    barClass: 'bg-status-danger',
  },
  revoked: {
    label: '已撤销',
    tone: 'danger',
    barClass: 'bg-status-danger',
  },
};

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return iso;
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : '限时授权服务暂不可用，请稍后重试';
}

function toInputDateTime(offsetMinutes: number): string {
  const dt = new Date(Date.now() + offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

/**
 * 模块 2（选款 A：Tremor Callout + Tracker 时效条 Apache-2.0 + 项目 SlideOverDrawer 审批抽屉）
 * 覆盖：管理员默认敏感详情不可见、限时访问申请、HR 负责人/管理层审批与禁自审、
 * 有效期内受控只读核查、到期与撤权后立即清空敏感详情缓存。
 */
export function TemporaryAccessGrantsPanel({
  canApply,
  canApprove,
  canRevoke,
  compact = false,
}: {
  canApply: boolean;
  canApprove: boolean;
  canRevoke: boolean;
  compact?: boolean;
}) {
  const user = useAuthStore((s) => s.user);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const [searchParams, setSearchParams] = useSearchParams();
  const initialMode: AccessDataMode =
    searchParams.get('access_mock') === '1' ? 'mock' : 'live';

  const [dataMode, setDataMode] = useState<AccessDataMode>(initialMode);
  const [grants, setGrants] = useState<AccessGrantItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<AccessGrantStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revocationBanner, setRevocationBanner] = useState<string | null>(null);

  // Selected grant drawer
  const [selectedGrant, setSelectedGrant] = useState<AccessGrantItem | null>(null);
  const [reviewComment, setReviewComment] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Create request modal
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyTargetId, setApplyTargetId] = useState<number>(
    SYNTHETIC_SENSITIVE_TARGETS[0].id,
  );
  const [applyScope, setApplyScope] = useState<StandardScope>('project');
  const [applyPurpose, setApplyPurpose] = useState('');
  const [applyStartsAt, setApplyStartsAt] = useState(() => toInputDateTime(0));
  const [applyExpiresAt, setApplyExpiresAt] = useState(() => toInputDateTime(120));
  const [submittingApply, setSubmittingApply] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  // Controlled sensitive detail preview (strictly cleared on expiry / revocation / account switch)
  const [sensitiveDetail, setSensitiveDetail] =
    useState<SensitiveDetailPreview | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  const syncModeUrl = useCallback(
    (nextMode: AccessDataMode) => {
      if (compact) return;
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', 'grants');
          if (nextMode === 'mock') {
            next.set('access_mock', '1');
          } else {
            next.delete('access_mock');
          }
          return next;
        },
        { replace: true },
      );
    },
    [compact, setSearchParams],
  );

  // Immediately clear sensitive details on account switch
  useEffect(() => {
    setSensitiveDetail(null);
    setSelectedGrant(null);
    setDetailError(null);
    setRevocationBanner(null);
  }, [sessionNonce, user?.id]);

  const loadGrants = useCallback(
    async (modeOverride?: AccessDataMode) => {
      const targetMode = modeOverride ?? dataMode;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setErrorObj(null);
      try {
        const list = await accessGovernanceApi.listGrants({
          signal: controller.signal,
          mode: targetMode,
        });
        if (controller.signal.aborted) return;
        setGrants(list);

        // If previously loaded sensitive detail is no longer backed by an active approved grant, wipe it immediately!
        setSensitiveDetail((prev) => {
          if (!prev) return null;
          const matching = list.find((g) => g.id === prev.grant_id);
          const stillValid = Boolean(
            matching &&
              matching.status === 'approved' &&
              matching.is_currently_active,
          );
          if (!stillValid) {
            setRevocationBanner(
              `限时访问授权 #${prev.grant_id} 已到期或已被撤销，先前查看的敏感详情已立即清空。`,
            );
            return null;
          }
          return prev;
        });

        setSelectedGrant((prev) =>
          prev ? list.find((g) => g.id === prev.id) ?? null : null,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        if (isForbiddenAccessError(err)) {
          setGrants([]);
          setSensitiveDetail(null);
          setSelectedGrant(null);
        }
        setErrorObj(err);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [dataMode],
  );

  useEffect(() => {
    void loadGrants();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadGrants, sessionNonce]);

  const myActiveGrant = useMemo(
    () =>
      grants.find(
        (g) =>
          g.status === 'approved' &&
          g.is_currently_active &&
          (!user || g.applicant_id === user.id || user.role_code === 'admin'),
      ) ?? null,
    [grants, user],
  );

  const hasExpiredOrRevoked = useMemo(
    () => grants.some((g) => g.status === 'expired' || g.status === 'revoked'),
    [grants],
  );

  const filteredGrants = useMemo(
    () =>
      statusFilter ? grants.filter((g) => g.status === statusFilter) : grants,
    [grants, statusFilter],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<AccessGrantStatus, number> = {
      pending: 0,
      approved: 0,
      expired: 0,
      rejected: 0,
      revoked: 0,
    };
    for (const item of grants) {
      counts[item.status] += 1;
    }
    return counts;
  }, [grants]);

  const handleEnterMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('mock');
    setNotice('已显式切换至本地隔离测试 Mock 沙箱（仅用于契约与状态验证）。');
    syncModeUrl('mock');
    void loadGrants('mock');
  };

  const handleExitMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('live');
    setSensitiveDetail(null);
    setNotice('已退出 Mock 沙箱，恢复连接真实限时授权接口。');
    syncModeUrl('live');
    void loadGrants('live');
  };

  const handleSubmitApply = async () => {
    if (!user) return;
    setApplyError(null);
    if (!applyPurpose.trim()) {
      setApplyError('请填写清晰的业务核查用途');
      return;
    }
    const startIso = new Date(applyStartsAt).toISOString();
    const endIso = new Date(applyExpiresAt).toISOString();
    if (Date.parse(startIso) >= Date.parse(endIso)) {
      setApplyError('失效时间必须晚于生效开始时间');
      return;
    }
    const target =
      SYNTHETIC_SENSITIVE_TARGETS.find((t) => t.id === applyTargetId) ??
      SYNTHETIC_SENSITIVE_TARGETS[0];
    setSubmittingApply(true);
    try {
      const created = await accessGovernanceApi.createGrant(
        {
          purpose: applyPurpose.trim(),
          scope_snapshot: {
            scope_type: applyScope,
            resource: 'talent_archive',
            target_ids: [target.id],
            target_labels: [target.label],
            actions: ['read_sensitive_detail'],
          },
          starts_at: startIso,
          expires_at: endIso,
        },
        { id: user.id, name: `${user.display_name}（系统管理员）` },
        crypto.randomUUID(),
        dataMode,
      );
      setGrants((prev) => [created, ...prev]);
      setApplyOpen(false);
      setApplyPurpose('');
      setNotice(
        `已提交限时访问申请 #${created.id}，待 HR 负责人或管理层审批通过后方可在有效期内只读查看。`,
      );
    } catch (err) {
      setApplyError(errorMessageOf(err));
    } finally {
      setSubmittingApply(false);
    }
  };

  const handleGrantAction = async (
    grant: AccessGrantItem,
    action: AccessGrantAction,
  ) => {
    if (!user) return;
    setActionError(null);
    if (action === 'reject' && !reviewComment.trim()) {
      setActionError('驳回限时访问申请时必须填写说明理由');
      return;
    }
    setActing(true);
    try {
      const updated = await accessGovernanceApi.actOnGrant(
        grant.id,
        grant.row_version,
        action,
        { id: user.id, name: user.display_name },
        reviewComment,
        crypto.randomUUID(),
        dataMode,
      );
      setGrants((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      setSelectedGrant(updated);
      setReviewComment('');
      setConfirmRevokeId(null);

      if (action === 'revoke') {
        setSensitiveDetail((prev) => (prev?.grant_id === updated.id ? null : prev));
        setRevocationBanner(
          `限时访问授权 #${updated.id} 已立即撤销，受控敏感详情已清空，后续读取将被拒绝。`,
        );
      } else if (action === 'approve') {
        setRevocationBanner(null);
        setNotice(
          `已批准限时访问授权 #${updated.id}（审批人：${user.display_name}），仅在批准时间窗内允许只读核查指定对象。`,
        );
      } else {
        setNotice(`已驳回限时访问申请 #${updated.id}。`);
      }
    } catch (err) {
      setActionError(errorMessageOf(err));
    } finally {
      setActing(false);
    }
  };

  const handleInspectSensitiveDetail = async (grant: AccessGrantItem, talentId: number) => {
    setDetailLoading(true);
    setDetailError(null);
    setRevocationBanner(null);
    try {
      const detail = await accessGovernanceApi.fetchScopedSensitiveDetail(
        grant.id,
        talentId,
        { mode: dataMode },
      );
      setSensitiveDetail(detail);
    } catch (err) {
      setSensitiveDetail(null);
      setDetailError(errorMessageOf(err));
    } finally {
      setDetailLoading(false);
    }
  };

  const isSelfApplicant = Boolean(
    selectedGrant && user && selectedGrant.applicant_id === user.id,
  );

  return (
    <div className="min-w-0 space-y-4">
      {/* 顶部控制栏 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold text-primary">
              限时访问授权与敏感详情边界控制
            </h2>
            {dataMode === 'mock' ? (
              <Badge tone="warning">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                隔离测试 Mock 沙箱（仅本地验证）
              </Badge>
            ) : (
              <Badge tone="success">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                真实接口契约模式
              </Badge>
            )}
            <Badge tone="neutral">非流式审批页（思考/流式态不适用）</Badge>
          </div>
          <p className="mt-1 text-xs text-secondary">
            运维管理员默认不可查看敏感档案详情；须按对象、用途、范围与期限提交申请，由 HR 负责人或管理层批准（严禁自审）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {dataMode === 'mock' && (
            <Button variant="secondary" size="sm" onClick={handleExitMock}>
              退出 Mock 返回真实接口
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void loadGrants()}
          >
            {!loading && <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            刷新授权状态
          </Button>
          {canApply && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                setApplyError(null);
                setApplyStartsAt(toInputDateTime(0));
                setApplyExpiresAt(toInputDateTime(120));
                setApplyOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              发起限时访问申请
            </Button>
          )}
        </div>
      </div>

      {/* Tremor Callout 适配：安全态势顶条（清晰区分 默认受限 / 生效中 / 已到期或撤销） */}
      <div
        role="region"
        aria-label="当前账号敏感访问安全态势"
        className={cn(
          'rounded-xl border px-4 py-3.5 shadow-island',
          myActiveGrant
            ? 'border-border bg-status-success-bg text-status-success'
            : 'border-border bg-status-warning-bg text-status-warning',
        )}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            {myActiveGrant ? (
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <div className="min-w-0 text-xs leading-relaxed">
              <div className="font-semibold">
                {myActiveGrant
                  ? `限时访问授权生效中（授权单 #${myActiveGrant.id} · 截止 ${formatDateTime(myActiveGrant.expires_at)}）`
                  : !canApply && canApprove
                    ? '授权审批视角：核查管理员限时访问申请并把关范围与期限'
                    : '默认受限状态：系统管理员敏感详情默认不可见'}
              </div>
              <p className="mt-0.5 opacity-90">
                {myActiveGrant
                  ? `已获 ${myActiveGrant.approver_name ?? '授权审批人'} 批准，仅允许只读查看「${myActiveGrant.scope_snapshot.target_labels.join('、')}」，禁止下载或访问范围外对象。`
                  : !canApply && canApprove
                    ? '请核对申请人的核查用途、目标对象范围及有效时间窗；批准后可随时撤销，且系统严格禁止申请人自审。'
                    : hasExpiredOrRevoked
                      ? '当前无生效中的限时访问授权（历史授权已到期或被撤销），所有敏感联系方式与附件已自动隐藏。'
                      : '未获得 HR 负责人或管理层批准前，管理员不可查看任何敏感人才详情与联系方式。'}
              </p>
            </div>
          </div>

          {myActiveGrant && myActiveGrant.scope_snapshot.target_ids[0] && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={detailLoading}
                onClick={() =>
                  void handleInspectSensitiveDetail(
                    myActiveGrant,
                    myActiveGrant.scope_snapshot.target_ids[0],
                  )
                }
              >
                {!detailLoading && <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                查看已授权敏感详情
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* 撤权/到期后清空敏感详情的即时反馈横幅 */}
      <AnimatePresence>
        {revocationBanner && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            role="alert"
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs font-medium text-status-danger"
          >
            <div className="flex items-center gap-2">
              <ShieldOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{revocationBanner}</span>
            </div>
            <button
              type="button"
              aria-label="关闭撤权提示"
              onClick={() => setRevocationBanner(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {notice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            role="status"
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{notice}</span>
            </div>
            <button
              type="button"
              aria-label="关闭通知"
              onClick={() => setNotice(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* 受控敏感详情核查卡片：未授权时不渲染任何敏感明文；到期/撤权即刻清空 */}
      {sensitiveDetail ? (
        <section
          aria-label="已授权敏感详情只读视图"
          className="rounded-xl border border-border-accent bg-surface p-4 shadow-island"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
              <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>已授权敏感详情（受控只读） · {sensitiveDetail.full_name}</span>
              <Badge tone="success">授权单 #{sensitiveDetail.grant_id}</Badge>
            </div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[11px] text-muted tabular-nums">
                {sensitiveDetail.watermark}
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSensitiveDetail(null)}
              >
                收起敏感视图
              </Button>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 text-xs lg:grid-cols-4">
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="text-muted">姓名与部门</div>
              <div className="mt-1 font-semibold text-primary">
                {sensitiveDetail.full_name} · {sensitiveDetail.dept_name}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="text-muted">授权核查电话</div>
              <div className="mt-1 font-mono font-semibold text-primary tabular-nums">
                {sensitiveDetail.phone}
              </div>
            </div>
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="text-muted">电子邮箱</div>
              <div className="mt-1 font-mono text-primary">{sensitiveDetail.email}</div>
            </div>
            <div className="rounded-lg border border-border bg-elevated p-3">
              <div className="text-muted">授权失效时间</div>
              <div className="mt-1 font-mono font-semibold text-status-warning tabular-nums">
                {formatDateTime(sensitiveDetail.expires_at)}
              </div>
            </div>
          </div>
        </section>
      ) : (
        detailError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs font-medium text-status-danger"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{detailError}</span>
          </div>
        )
      )}

      {/* 服务异常提示（绝不静默伪造） */}
      {Boolean(errorObj) && (
        <div className="space-y-2.5">
          <ErrorState
            title={
              isForbiddenAccessError(errorObj)
                ? '无权查看或操作限时访问授权（40301）'
                : '限时访问授权列表加载失败'
            }
            message={errorMessageOf(errorObj)}
            onRetry={() => void loadGrants()}
          />
          {dataMode === 'live' && isUnavailableAccessError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning">
              <span>
                限时授权后端接口尚未汇合。系统已拦截空结果伪造；如需验证申请、审批、禁自审及撤权清空链路，可显式开启隔离测试 Mock。
              </span>
              <Button variant="secondary" size="sm" onClick={handleEnterMock}>
                <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                启用隔离测试 Mock
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Tremor Tracker 适配：授权生命周期色块状态条与筛选器 */}
      <section className="rounded-xl border border-border bg-surface p-4 shadow-island">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-primary">
            <Clock className="h-4 w-4 text-accent" aria-hidden="true" />
            <span>限时授权生命周期态势（共 {grants.length} 条）</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="按授权状态筛选">
            <button
              type="button"
              onClick={() => setStatusFilter('')}
              className={cn(
                'cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
                statusFilter === ''
                  ? 'border-border-accent bg-accent-subtle text-accent'
                  : 'border-border bg-elevated text-secondary hover:text-primary',
              )}
            >
              全部 ({grants.length})
            </button>
            {(
              ['pending', 'approved', 'expired', 'revoked', 'rejected'] as AccessGrantStatus[]
            ).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(statusFilter === st ? '' : st)}
                className={cn(
                  'cursor-pointer rounded-full border px-2.5 py-0.5 text-xs font-medium transition-colors',
                  statusFilter === st
                    ? 'border-border-accent bg-accent-subtle text-accent'
                    : 'border-border bg-elevated text-secondary hover:text-primary',
                )}
              >
                {GRANT_STATUS_META[st].label} ({statusCounts[st]})
              </button>
            ))}
          </div>
        </div>

        {/* Tremor Tracker 风格紧凑块状状态条（配合下方完整文字表格） */}
        <div
          aria-hidden="true"
          className="mt-3 flex h-3 w-full items-center gap-1 overflow-hidden rounded-md bg-subtle p-0.5"
        >
          {grants.length === 0 ? (
            <span className="h-full w-full rounded-sm bg-elevated" />
          ) : (
            grants.map((grant) => (
              <span
                key={grant.id}
                title={`#${grant.id} ${GRANT_STATUS_META[grant.status].label}`}
                className={cn(
                  'h-full flex-1 rounded-sm transition-opacity',
                  GRANT_STATUS_META[grant.status].barClass,
                )}
              />
            ))
          )}
        </div>
      </section>

      {/* 授权申请与审批清单表 */}
      <section className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
        {loading && grants.length === 0 ? (
          <div aria-label="正在加载限时访问授权列表" className="space-y-2.5 p-5">
            <SkeletonBlock className="h-12 w-full rounded-lg" />
            <SkeletonBlock className="h-12 w-full rounded-lg" />
          </div>
        ) : filteredGrants.length === 0 ? (
          <div className="p-8">
            <EmptyState
              title="暂无匹配的限时访问授权记录"
              description="当管理员因安全核查发起限时访问申请后，将在此集中展示审批状态、生效时间窗与撤权留痕。"
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                  <th className="px-4 py-3 whitespace-nowrap">单号与申请人</th>
                  <th className="px-4 py-3 whitespace-nowrap">授权范围与目标对象</th>
                  <th className="px-4 py-3">申请用途</th>
                  <th className="px-4 py-3 whitespace-nowrap">生效时间窗</th>
                  <th className="px-4 py-3 whitespace-nowrap">当前状态</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredGrants.map((grant) => {
                  const stMeta = GRANT_STATUS_META[grant.status];
                  return (
                    <tr key={grant.id} className="align-top transition-colors hover:bg-elevated">
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-primary tabular-nums">
                          #{grant.id}
                        </div>
                        <div className="mt-0.5 text-secondary">{grant.applicant_name}</div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="neutral">
                          {formatScopeLabel(grant.scope_snapshot.scope_type)}
                        </Badge>
                        <div className="mt-1 max-w-xs break-words font-medium text-primary">
                          {grant.scope_snapshot.target_labels.join('、') || '未指定对象'}
                        </div>
                      </td>
                      <td className="max-w-sm px-4 py-3 break-words leading-relaxed text-secondary">
                        {grant.purpose}
                      </td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                        <div>起：{formatDateTime(grant.starts_at)}</div>
                        <div className="mt-0.5">止：{formatDateTime(grant.expires_at)}</div>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge tone={stMeta.tone}>{stMeta.label}</Badge>
                        {grant.approver_name && (
                          <div className="mt-1 text-[11px] text-muted">
                            审批人：{grant.approver_name}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => {
                            setSelectedGrant(grant);
                            setReviewComment('');
                            setConfirmRevokeId(null);
                            setActionError(null);
                          }}
                        >
                          查看与处理 #{grant.id}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* 右侧审批与撤权滑出抽屉（含严格禁自审与内联确认条，禁 window.confirm） */}
      <SlideOverDrawer
        open={Boolean(selectedGrant)}
        onClose={() => {
          if (!acting) {
            setSelectedGrant(null);
            setConfirmRevokeId(null);
            setActionError(null);
          }
        }}
        title={selectedGrant ? `限时访问授权详情 · #${selectedGrant.id}` : '授权详情'}
        subtitle={
          selectedGrant
            ? `${selectedGrant.applicant_name} · 版本 v${selectedGrant.row_version}`
            : undefined
        }
        widthClass="max-w-xl"
      >
        {selectedGrant && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-border bg-elevated p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge tone={GRANT_STATUS_META[selectedGrant.status].tone}>
                  {GRANT_STATUS_META[selectedGrant.status].label}
                </Badge>
                <span className="font-mono text-muted tabular-nums">
                  {formatDateTime(selectedGrant.starts_at)} ～{' '}
                  {formatDateTime(selectedGrant.expires_at)}
                </span>
              </div>
              <div className="mt-3 font-semibold text-primary">业务核查用途</div>
              <p className="mt-1 break-words leading-relaxed text-secondary">
                {selectedGrant.purpose}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Badge tone="accent">
                  范围：{formatScopeLabel(selectedGrant.scope_snapshot.scope_type)}
                </Badge>
                {selectedGrant.scope_snapshot.target_labels.map((label) => (
                  <Badge key={label} tone="neutral">
                    {label}
                  </Badge>
                ))}
              </div>
              {selectedGrant.review_comment && (
                <div className="mt-3 rounded-lg border border-border bg-surface p-2.5 text-secondary">
                  <span className="font-semibold text-primary">审批意见：</span>
                  {selectedGrant.review_comment}
                </div>
              )}
              {selectedGrant.revoked_at && (
                <div className="mt-2 font-mono text-status-danger tabular-nums">
                  已于 {formatDateTime(selectedGrant.revoked_at)} 撤销失效
                </div>
              )}
            </div>

            {actionError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-border bg-status-danger-bg px-3.5 py-2.5 text-status-danger"
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{actionError}</span>
              </div>
            )}

            {/* 待审批动作区（含严格禁自审护栏） */}
            {selectedGrant.status === 'pending' && (
              <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="font-semibold text-primary">授权审批决策</div>
                {isSelfApplicant ? (
                  <div
                    role="status"
                    className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3.5 py-3 text-status-warning"
                  >
                    <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      禁止自审：申请人不可审批本人发起的限时访问申请，请切换至 HR 负责人或管理层账号审批。
                    </span>
                  </div>
                ) : !canApprove || !selectedGrant.available_actions.includes('approve') ? (
                  <div className="rounded-lg border border-border bg-elevated px-3.5 py-3 text-secondary">
                    当前账号无限时授权审批权限，仅可查看审批进度。
                  </div>
                ) : (
                  <>
                    <label className="block">
                      <span className="mb-1 block font-medium text-secondary">
                        审批说明（驳回时必填）
                      </span>
                      <Textarea
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="填写批准边界条件或驳回原因..."
                        className="min-h-20 text-xs"
                      />
                    </label>
                    <div className="flex items-center justify-end gap-2">
                      <Button
                        variant="destructive"
                        size="sm"
                        loading={acting}
                        onClick={() => void handleGrantAction(selectedGrant, 'reject')}
                      >
                        驳回申请
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={acting}
                        onClick={() => void handleGrantAction(selectedGrant, 'approve')}
                      >
                        批准限时授权
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* 生效中：查看受控只读详情 + 内联撤销确认条 */}
            {selectedGrant.status === 'approved' && selectedGrant.is_currently_active && (
              <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-primary">生效中授权控制</div>
                  {selectedGrant.scope_snapshot.target_ids[0] && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={detailLoading}
                      onClick={() =>
                        void handleInspectSensitiveDetail(
                          selectedGrant,
                          selectedGrant.scope_snapshot.target_ids[0],
                        )
                      }
                    >
                      {!detailLoading && <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                      受控读取敏感详情
                    </Button>
                  )}
                </div>

                {(canRevoke || selectedGrant.available_actions.includes('revoke')) && (
                  confirmRevokeId === selectedGrant.id ? (
                    <div className="space-y-2.5 rounded-lg border border-border bg-status-danger-bg p-3 text-status-danger">
                      <p className="font-medium">
                        确认立即撤销授权 #{selectedGrant.id}？撤销后敏感详情缓存将立即清空且不可继续读取。
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={acting}
                          onClick={() => setConfirmRevokeId(null)}
                        >
                          取消
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          loading={acting}
                          onClick={() => void handleGrantAction(selectedGrant, 'revoke')}
                        >
                          确认立即撤销
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() => setConfirmRevokeId(selectedGrant.id)}
                    >
                      <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                      立即撤销授权
                    </Button>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      {/* 发起限时访问申请弹窗 */}
      <ModalDialog
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="发起限时访问授权申请"
        subtitle="申请须明确对象、用途、范围与有效期限，经 HR 负责人或管理层审批通过后方可在有效期内只读查看"
        maxWidthClass="max-w-lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApplyOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submittingApply}
              onClick={() => void handleSubmitApply()}
            >
              提交限时访问申请
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {applyError && (
            <div
              role="alert"
              className="rounded-lg border border-border bg-status-danger-bg px-3 py-2 text-status-danger"
            >
              {applyError}
            </div>
          )}

          <label className="block">
            <span className="mb-1 block font-medium text-secondary">访问目标对象</span>
            <Select
              className="w-full text-xs"
              value={String(applyTargetId)}
              onChange={(e) => setApplyTargetId(Number(e.target.value))}
            >
              {SYNTHETIC_SENSITIVE_TARGETS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </Select>
          </label>

          <label className="block">
            <span className="mb-1 block font-medium text-secondary">申请范围类型</span>
            <Select
              className="w-full text-xs"
              value={applyScope}
              onChange={(e) => setApplyScope(e.target.value as StandardScope)}
            >
              {SIX_SCOPE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </Select>
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">生效开始时间</span>
              <Input
                type="datetime-local"
                value={applyStartsAt}
                onChange={(e) => setApplyStartsAt(e.target.value)}
                className="font-mono text-xs"
              />
            </label>
            <label className="block">
              <span className="mb-1 block font-medium text-secondary">授权到期时间</span>
              <Input
                type="datetime-local"
                value={applyExpiresAt}
                onChange={(e) => setApplyExpiresAt(e.target.value)}
                className="font-mono text-xs"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block font-medium text-secondary">
              核查用途说明（必填）
            </span>
            <Textarea
              value={applyPurpose}
              onChange={(e) => setApplyPurpose(e.target.value)}
              placeholder="例如：核查异常档案同步差异，仅需只读比对脱敏联系方式，不做导出或修改。"
              className="min-h-20 text-xs"
            />
          </label>
        </div>
      </ModalDialog>
    </div>
  );
}
