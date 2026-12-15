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
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { useAuthStore } from '@/stores/authStore';
import type {
  AccessChoice,
  AccessGrantOut,
  GrantStatus,
  JsonValue,
  SensitiveAccessView,
} from '@/types';
import { AccessChoicePicker } from './AccessChoicePicker';
import {
  ACCESS_GRANT_REVOKED_STORAGE_KEY,
  GRANT_FIELD_OPTIONS,
  accessGovernanceApi,
  broadcastGrantInvalidation,
  computeServerClockOffsetMs,
  deriveDisplayGrantStatus,
  formatMaskFieldLabel,
  isForbiddenAccessError,
  isGrantEffectivelyActive,
  isNotImplementedAccessError,
  isVersionConflictError,
  resetIsolatedAccessMockStore,
  type AccessDataMode,
  type GrantAction,
} from './accessContracts';

const GRANT_STATUS_META: Record<
  GrantStatus,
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

const REVALIDATE_INTERVAL_MS = 15_000;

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

function formatSensitiveFieldValue(value: JsonValue): string {
  if (value === null || value === undefined) return '已隐藏（无明文）';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return '已隐藏（空列表）';
    return value
      .map((item) =>
        typeof item === 'object' && item !== null
          ? Object.values(item as Record<string, unknown>).join(' · ')
          : String(item),
      )
      .join('；');
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '已隐藏';
    return entries.map(([k, v]) => `${k}: ${String(v)}`).join('；');
  }
  return String(value);
}

/**
 * 模块 2（选款 A：Tremor Callout + Tracker Apache-2.0 + 项目 SlideOverDrawer）
 * - A02：完全使用 `frontend/src/types/access.ts`，专用 `POST /access-grants/{id}/read`
 * - A03：服务端时间偏移 + 自动到期清理 + 跨会话/跨标签有界重验 + 失焦恢复隐藏重验 + 迟到响应隔离
 * - A05：申请弹窗通过 `/admin/access-choices?kind=talent` 动态分页/搜索加载当前空间人员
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
  const [grants, setGrants] = useState<AccessGrantOut[]>([]);
  const [grantsTotal, setGrantsTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState<GrantStatus | ''>('');
  const [loading, setLoading] = useState(true);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [revocationBanner, setRevocationBanner] = useState<string | null>(null);

  // Resolved talent labels from /admin/access-choices (never hardcoded in live mode)
  const [talentLabels, setTalentLabels] = useState<Record<number, string>>({});

  // Selected grant drawer
  const [selectedGrant, setSelectedGrant] = useState<AccessGrantOut | null>(null);
  const [reviewComment, setReviewComment] = useState('');
  const [confirmRevokeId, setConfirmRevokeId] = useState<number | null>(null);
  const [acting, setActing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Create request modal (strict AccessGrantCreate, zero hardcoded fallback object)
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyObjectIds, setApplyObjectIds] = useState<number[]>([]);
  const [applyFields, setApplyFields] = useState<string[]>(['phone', 'email']);
  const [applyPurpose, setApplyPurpose] = useState('');
  const [applyStartsAt, setApplyStartsAt] = useState(() => toInputDateTime(0));
  const [applyExpiresAt, setApplyExpiresAt] = useState(() => toInputDateTime(120));
  const [submittingApply, setSubmittingApply] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);

  // Controlled sensitive detail view + revalidation masking state (A03)
  const [sensitiveDetail, setSensitiveDetail] =
    useState<SensitiveAccessView | null>(null);
  const [revalidatingDetail, setRevalidatingDetail] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  // Authoritative server clock offset (server_time - Date.now()) and race guards
  const serverClockOffsetRef = useRef(0);
  const listAbortRef = useRef<AbortController | null>(null);
  const detailAbortRef = useRef<AbortController | null>(null);
  const revalidateAbortRef = useRef<AbortController | null>(null);
  const detailEpochRef = useRef(0);
  const sensitiveDetailRef = useRef<SensitiveAccessView | null>(null);
  const grantsRef = useRef<AccessGrantOut[]>([]);

  sensitiveDetailRef.current = sensitiveDetail;
  grantsRef.current = grants;

  const getServerNowMs = useCallback(
    () => Date.now() + serverClockOffsetRef.current,
    [],
  );

  const syncServerClock = useCallback((serverTimeIso: string | null | undefined) => {
    if (!serverTimeIso) return;
    serverClockOffsetRef.current = computeServerClockOffsetMs(serverTimeIso);
  }, []);

  const invalidateSensitiveReads = useCallback(() => {
    detailEpochRef.current += 1;
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    revalidateAbortRef.current?.abort();
    revalidateAbortRef.current = null;
    setDetailLoading(false);
    setRevalidatingDetail(false);
  }, []);

  const clearSensitiveDetail = useCallback(
    (bannerMessage?: string) => {
      invalidateSensitiveReads();
      setSensitiveDetail(null);
      if (bannerMessage) {
        setRevocationBanner(bannerMessage);
      }
    },
    [invalidateSensitiveReads],
  );

  const discardUnverifiedGrants = useCallback(() => {
    listAbortRef.current?.abort();
    clearSensitiveDetail();
    setLoading(false);
    setGrants([]);
    setGrantsTotal(0);
    setSelectedGrant(null);
    setConfirmRevokeId(null);
    setNotice(null);
    setRevocationBanner(null);
  }, [clearSensitiveDetail]);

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

  // Immediately clear sensitive details, abort in-flight requests, and clear stale choices on account/mode switch
  useEffect(() => {
    clearSensitiveDetail();
    setSelectedGrant(null);
    setDetailError(null);
    setRevocationBanner(null);
    setApplyObjectIds([]);
    setTalentLabels({});
    return () => {
      invalidateSensitiveReads();
      listAbortRef.current?.abort();
    };
  }, [clearSensitiveDetail, dataMode, invalidateSensitiveReads, sessionNonce, user?.id]);

  const loadGrants = useCallback(
    async (modeOverride?: AccessDataMode, silent = false) => {
      const targetMode = modeOverride ?? dataMode;
      listAbortRef.current?.abort();
      const controller = new AbortController();
      listAbortRef.current = controller;
      const boundSession = sessionNonce;
      const boundUserId = user?.id ?? null;

      if (!silent) setLoading(true);
      setErrorObj(null);
      try {
        const page = await accessGovernanceApi.listGrants(
          { page: 1, page_size: 20 },
          { signal: controller.signal, mode: targetMode },
        );
        if (
          controller.signal.aborted ||
          useAuthStore.getState().sessionNonce !== boundSession ||
          (useAuthStore.getState().user?.id ?? null) !== boundUserId
        ) {
          return;
        }
        syncServerClock(page.server_time);
        const nowMs = Date.parse(page.server_time) || getServerNowMs();
        setDetailError(null);
        setGrants(page.items);
        setGrantsTotal(page.total);

        const openDetail = sensitiveDetailRef.current;
        if (openDetail) {
          const matching = page.items.find((g) => g.id === openDetail.grant_id);
          const stillValid = Boolean(
            matching &&
              isGrantEffectivelyActive(matching, nowMs) &&
              nowMs < Date.parse(openDetail.expires_at),
          );
          if (!stillValid) {
            clearSensitiveDetail(
              `限时访问授权 #${openDetail.grant_id} 已到期或已被撤销，敏感详情已自动清除。`,
            );
          }
        }

        setSelectedGrant((prev) =>
          prev ? page.items.find((g) => g.id === prev.id) ?? null : null,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        discardUnverifiedGrants();
        setDetailError(null);
        setErrorObj(err);
      } finally {
        if (!controller.signal.aborted && !silent) {
          setLoading(false);
        }
      }
    },
    [
      clearSensitiveDetail,
      discardUnverifiedGrants,
      dataMode,
      getServerNowMs,
      sessionNonce,
      syncServerClock,
      user?.id,
    ],
  );

  useEffect(() => {
    void loadGrants();
    return () => {
      listAbortRef.current?.abort();
    };
  }, [loadGrants, sessionNonce]);

  // A03: Revalidate currently open sensitive detail against GET /access-grants/{id}
  const revalidateOpenDetail = useCallback(
    async (maskWhileChecking: boolean, reasonLabel?: string) => {
      const openDetail = sensitiveDetailRef.current;
      if (!openDetail) return;

      const boundEpoch = detailEpochRef.current;
      const boundSession = sessionNonce;
      const boundUserId = user?.id ?? null;

      if (maskWhileChecking) {
        setRevalidatingDetail(true);
      }
      revalidateAbortRef.current?.abort();
      const controller = new AbortController();
      revalidateAbortRef.current = controller;

      try {
        const freshGrant = await accessGovernanceApi.getGrant(openDetail.grant_id, {
          signal: controller.signal,
          mode: dataMode,
        });
        if (
          controller.signal.aborted ||
          detailEpochRef.current !== boundEpoch ||
          useAuthStore.getState().sessionNonce !== boundSession ||
          (useAuthStore.getState().user?.id ?? null) !== boundUserId
        ) {
          return;
        }
        syncServerClock(freshGrant.server_time);
        const nowMs = Date.parse(freshGrant.server_time) || getServerNowMs();
        setGrants((prev) =>
          prev.map((g) => (g.id === freshGrant.id ? freshGrant : g)),
        );
        setSelectedGrant((prev) =>
          prev?.id === freshGrant.id ? freshGrant : prev,
        );

        const stillValid =
          isGrantEffectivelyActive(freshGrant, nowMs) &&
          nowMs < Date.parse(openDetail.expires_at);
        if (!stillValid) {
          clearSensitiveDetail(
            freshGrant.status === 'revoked'
              ? `限时访问授权 #${freshGrant.id} 已在其他会话被撤销，敏感详情已立即清空。`
              : `限时访问授权 #${freshGrant.id} 已到期失效，敏感详情已自动清除。`,
          );
          return;
        }
        setRevalidatingDetail(false);
      } catch (err) {
        if (controller.signal.aborted || detailEpochRef.current !== boundEpoch) {
          return;
        }
        discardUnverifiedGrants();
        setDetailError(
          isForbiddenAccessError(err)
            ? '授权已变化，敏感详情和原授权状态已清空。请重新登录后核对最新权限。'
            : (reasonLabel || '授权核验') + '失败（' + errorMessageOf(err) + '），已清空旧数据。请恢复连接后重试。',
        );
      }
    },
    [
      clearSensitiveDetail,
      discardUnverifiedGrants,
      dataMode,
      getServerNowMs,
      sessionNonce,
      syncServerClock,
      user?.id,
    ],
  );

  // A03: Automatic expiration timer based on server_time & expires_at (no manual click required!)
  useEffect(() => {
    const nowMs = getServerNowMs();
    let earliestExpiryMs: number | null = null;
    let earliestGrantId: number | null = null;

    if (sensitiveDetail) {
      const exp = Date.parse(sensitiveDetail.expires_at);
      if (!Number.isNaN(exp)) {
        earliestExpiryMs = exp;
        earliestGrantId = sensitiveDetail.grant_id;
      }
    }
    for (const grant of grants) {
      if (grant.status === 'approved' && grant.is_currently_active) {
        const exp = Date.parse(grant.expires_at);
        if (
          !Number.isNaN(exp) &&
          (earliestExpiryMs === null || exp < earliestExpiryMs)
        ) {
          earliestExpiryMs = exp;
          earliestGrantId = grant.id;
        }
      }
    }

    if (earliestExpiryMs === null || earliestGrantId === null) {
      return;
    }

    const triggerExpiryCleanup = () => {
      const checkNow = getServerNowMs();
      const hadDetail = sensitiveDetailRef.current !== null;
      const expiredIds: number[] = [];

      setGrants((prev) =>
        prev.map((g) => {
          if (
            g.status === 'approved' &&
            g.is_currently_active &&
            checkNow >= Date.parse(g.expires_at)
          ) {
            expiredIds.push(g.id);
            return {
              ...g,
              status: 'expired',
              is_currently_active: false,
              available_actions: [],
            };
          }
          return g;
        }),
      );

      if (
        hadDetail &&
        sensitiveDetailRef.current &&
        checkNow >= Date.parse(sensitiveDetailRef.current.expires_at)
      ) {
        clearSensitiveDetail(
          `限时访问授权 #${sensitiveDetailRef.current.grant_id} 已自然到期，敏感详情已自动清除。`,
        );
      } else if (expiredIds.length > 0) {
        setRevocationBanner(
          `限时访问授权 #${expiredIds[0]} 已自然到期，授权状态已自动更新为已到期。`,
        );
      }

      void loadGrants(dataMode, true);
    };

    const delayMs = earliestExpiryMs - nowMs;
    if (delayMs <= 0) {
      triggerExpiryCleanup();
      return;
    }

    const cappedDelay = Math.min(delayMs, 2_147_483_000);
    const timerId = window.setTimeout(triggerExpiryCleanup, cappedDelay);
    return () => window.clearTimeout(timerId);
  }, [clearSensitiveDetail, dataMode, getServerNowMs, grants, loadGrants, sensitiveDetail]);

  // A03: Bounded cross-session revocation polling + visibility/focus resume hide-and-revalidate + cross-tab storage event
  useEffect(() => {
    if (!sensitiveDetail) return;

    const handleResume = () => {
      if (document.visibilityState === 'hidden') return;
      if (!sensitiveDetailRef.current) return;
      void revalidateOpenDetail(true, '页面恢复核验');
    };

    const handleStorage = (evt: StorageEvent) => {
      if (evt.key === ACCESS_GRANT_REVOKED_STORAGE_KEY && sensitiveDetailRef.current) {
        void revalidateOpenDetail(true, '跨窗口撤权同步');
      }
    };

    document.addEventListener('visibilitychange', handleResume);
    window.addEventListener('focus', handleResume);
    window.addEventListener('storage', handleStorage);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible' && sensitiveDetailRef.current) {
        void revalidateOpenDetail(false, '定时状态核验');
      }
    }, REVALIDATE_INTERVAL_MS);

    return () => {
      document.removeEventListener('visibilitychange', handleResume);
      window.removeEventListener('focus', handleResume);
      window.removeEventListener('storage', handleStorage);
      window.clearInterval(intervalId);
    };
  }, [revalidateOpenDetail, sensitiveDetail]);

  const serverNowSnapshot = getServerNowMs();

  const myActiveGrant = useMemo(
    () =>
      grants.find(
        (g) =>
          isGrantEffectivelyActive(g, serverNowSnapshot) &&
          g.applicant_id === user?.id,
      ) ?? null,
    [grants, serverNowSnapshot, user],
  );

  const hasExpiredOrRevoked = useMemo(
    () =>
      grants.some((g) => {
        const displayStatus = deriveDisplayGrantStatus(g, serverNowSnapshot);
        return displayStatus === 'expired' || displayStatus === 'revoked';
      }),
    [grants, serverNowSnapshot],
  );

  const filteredGrants = useMemo(
    () =>
      statusFilter
        ? grants.filter(
            (g) => deriveDisplayGrantStatus(g, serverNowSnapshot) === statusFilter,
          )
        : grants,
    [grants, serverNowSnapshot, statusFilter],
  );

  const statusCounts = useMemo(() => {
    const counts: Record<GrantStatus, number> = {
      pending: 0,
      approved: 0,
      expired: 0,
      rejected: 0,
      revoked: 0,
    };
    for (const item of grants) {
      counts[deriveDisplayGrantStatus(item, serverNowSnapshot)] += 1;
    }
    return counts;
  }, [grants, serverNowSnapshot]);

  const mergeTalentLabels = useCallback((choices: AccessChoice[]) => {
    setTalentLabels((prev) => {
      const next = { ...prev };
      for (const item of choices) {
        next[item.object_id] = item.label;
      }
      return next;
    });
  }, []);

  const formatTalentTarget = (objectId: number) =>
    talentLabels[objectId] ?? `人才档案 #${objectId}`;

  const formatActorLabel = (actorId: number | null) => {
    if (actorId === null) return '-';
    if (user && actorId === user.id) return `${user.display_name}（当前账号）`;
    return `账号 #${actorId}`;
  };

  const handleEnterMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('mock');
    setNotice('已显式切换至本地隔离测试 Mock 沙箱（仅用于本地契约验证）。');
    syncModeUrl('mock');
    void loadGrants('mock');
  };

  const handleExitMock = () => {
    resetIsolatedAccessMockStore();
    setDataMode('live');
    clearSensitiveDetail();
    setNotice('已退出 Mock 沙箱，恢复连接真实限时授权接口。');
    syncModeUrl('live');
    void loadGrants('live');
  };

  const handleToggleApplyField = (field: string) => {
    setApplyFields((prev) =>
      prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field],
    );
  };

  const handleSubmitApply = async () => {
    if (!user) return;
    setApplyError(null);
    if (applyObjectIds.length === 0) {
      setApplyError('请先从当前空间授权范围选择至少一个目标人员档案');
      return;
    }
    if (applyFields.length === 0) {
      setApplyError('请至少勾选一项拟核查的敏感字段');
      return;
    }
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
    setSubmittingApply(true);
    try {
      const created = await accessGovernanceApi.createGrant(
        {
          purpose: applyPurpose.trim(),
          scope_snapshot: {
            resource: 'talent_archive',
            object_ids: applyObjectIds,
            actions: ['read'],
            scenarios: ['page'],
            fields: applyFields,
          },
          starts_at: startIso,
          expires_at: endIso,
        },
        crypto.randomUUID(),
        dataMode,
        user.id,
      );
      syncServerClock(created.server_time);
      setGrants((prev) => [created, ...prev]);
      setGrantsTotal((t) => t + 1);
      setApplyOpen(false);
      setApplyObjectIds([]);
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

  const handleGrantAction = async (grant: AccessGrantOut, action: GrantAction) => {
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
        {
          action,
          review_comment: reviewComment.trim() || null,
        },
        crypto.randomUUID(),
        dataMode,
        user.id,
      );
      syncServerClock(updated.server_time);
      setGrants((prev) => prev.map((g) => (g.id === updated.id ? updated : g)));
      setSelectedGrant(updated);
      setReviewComment('');
      setConfirmRevokeId(null);

      if (action === 'revoke') {
        broadcastGrantInvalidation(updated.id, 'revoked');
        clearSensitiveDetail(
          `限时访问授权 #${updated.id} 已立即撤销，受控敏感详情已清空，后续读取将被拒绝。`,
        );
      } else if (action === 'approve') {
        setRevocationBanner(null);
        setNotice(
          `已批准限时访问授权 #${updated.id}，仅在批准时间窗内允许按原申请用途只读核查指定字段。`,
        );
      } else {
        setNotice(`已驳回限时访问申请 #${updated.id}。`);
      }
    } catch (err) {
      if (isVersionConflictError(err)) {
        void loadGrants(dataMode, true);
        setActionError(
          '该授权记录已被其他审批人处理（40902），系统已刷新最新状态，请核对后再操作。',
        );
      } else {
        setActionError(errorMessageOf(err));
      }
    } finally {
      setActing(false);
    }
  };

  // A02 & A03: Dedicated POST /access-grants/{id}/read with strict session/epoch/grant/version guard
  const handleInspectSensitiveDetail = async (
    grant: AccessGrantOut,
    objectId: number,
  ) => {
    const nowMs = getServerNowMs();
    if (!isGrantEffectivelyActive(grant, nowMs)) {
      clearSensitiveDetail(
        `限时访问授权 #${grant.id} 未生效或已到期，无法读取敏感详情。`,
      );
      return;
    }

    invalidateSensitiveReads();
    const controller = new AbortController();
    detailAbortRef.current = controller;
    const requestEpoch = detailEpochRef.current;
    const requestSessionNonce = sessionNonce;
    const requestUserId = user?.id ?? null;
    const requestGrantId = grant.id;
    const requestGrantVersion = grant.row_version;

    setDetailLoading(true);
    setDetailError(null);
    setRevocationBanner(null);

    try {
      const detail = await accessGovernanceApi.readSensitiveGrant(
        grant.id,
        {
          object_id: objectId,
          purpose: grant.purpose,
        },
        { signal: controller.signal, mode: dataMode },
      );

      // Strict late-response protection even if abort did not cancel network promise
      if (
        controller.signal.aborted ||
        detailEpochRef.current !== requestEpoch ||
        useAuthStore.getState().sessionNonce !== requestSessionNonce ||
        (useAuthStore.getState().user?.id ?? null) !== requestUserId
      ) {
        return;
      }

      syncServerClock(detail.server_time);
      const responseNowMs = Date.parse(detail.server_time) || getServerNowMs();
      const latestGrant = grantsRef.current.find((g) => g.id === requestGrantId);

      if (
        !latestGrant ||
        latestGrant.row_version !== requestGrantVersion ||
        !isGrantEffectivelyActive(latestGrant, responseNowMs) ||
        responseNowMs >= Date.parse(detail.expires_at)
      ) {
        clearSensitiveDetail(
          `限时访问授权 #${requestGrantId} 在读取期间已失效或变更，已丢弃延迟返回的敏感数据。`,
        );
        return;
      }

      setSensitiveDetail(detail);
      setRevalidatingDetail(false);
    } catch (err) {
      if (controller.signal.aborted || detailEpochRef.current !== requestEpoch) {
        return;
      }
      discardUnverifiedGrants();
      setDetailError(isForbiddenAccessError(err)
        ? '当前授权无法核验，请重新登录后核对最新权限。'
        : errorMessageOf(err));
    } finally {
      if (detailEpochRef.current === requestEpoch) {
        setDetailLoading(false);
      }
    }
  };

  const isSelfApplicant = Boolean(
    selectedGrant && user && selectedGrant.applicant_id === user.id,
  );
  const selectedGrantEffectiveActive = Boolean(
    selectedGrant && isGrantEffectivelyActive(selectedGrant, serverNowSnapshot),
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
            {dataMode === 'mock' && (
              <Badge tone="warning">
                <FlaskConical className="h-3 w-3" aria-hidden="true" />
                隔离测试 Mock 沙箱（仅本地验证）
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-secondary">
            运维管理员默认不可查看敏感档案详情；须按当前空间对象、字段、用途与期限提交申请，经 HR 负责人或管理层批准后方可在有效期内只读核查。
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
                setApplyObjectIds([]);
                setApplyFields(['phone', 'email']);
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

      {/* Tremor Callout 适配：安全态势顶条 */}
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
                  ? `仅允许在有效期内按原申请用途只读查看「${myActiveGrant.scope_snapshot.object_ids.map(formatTalentTarget).join('、')}」的已获准字段（${myActiveGrant.scope_snapshot.fields.map(formatMaskFieldLabel).join('、')}），到期或撤权将自动清除视图。`
                  : !canApply && canApprove
                    ? '请核对申请人的核查用途、目标档案对象、申请字段与有效时间窗；批准后可随时撤销，且系统严格禁止申请人自审。'
                    : hasExpiredOrRevoked
                      ? '当前无生效中的限时访问授权（历史授权已到期或被撤销），所有敏感联系方式与明细字段已自动隐藏。'
                      : '未获得 HR 负责人或管理层批准前，管理员不可查看任何敏感人才详情与联系方式。'}
              </p>
            </div>
          </div>

          {myActiveGrant && myActiveGrant.scope_snapshot.object_ids[0] !== undefined && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                loading={detailLoading}
                onClick={() =>
                  void handleInspectSensitiveDetail(
                    myActiveGrant,
                    myActiveGrant.scope_snapshot.object_ids[0],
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

      {/* 到期 / 撤权清除横幅 */}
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

      {/* 受控敏感详情只读视图（后台恢复重验时立即隐藏旧内容，到期/撤权自动清空） */}
      {sensitiveDetail ? (
        revalidatingDetail ? (
          <section
            aria-label="正在重新核验限时授权有效性"
            className="rounded-xl border border-border bg-surface p-4 shadow-island"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-secondary">
              <Lock className="h-4 w-4 text-accent" aria-hidden="true" />
              <span>页面已恢复，正在向服务端重新核验授权 #{sensitiveDetail.grant_id} 有效性，已暂时隐藏敏感内容…</span>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <SkeletonBlock className="h-14 w-full rounded-lg" />
              <SkeletonBlock className="h-14 w-full rounded-lg" />
            </div>
          </section>
        ) : (
          <section
            aria-label="已授权敏感详情只读视图"
            className="rounded-xl border border-border-accent bg-surface p-4 shadow-island"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-primary">
                <Eye className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>
                  已授权敏感详情（受控只读） · {formatTalentTarget(sensitiveDetail.object_id)}
                </span>
                <Badge tone="success">授权单 #{sensitiveDetail.grant_id}</Badge>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-status-warning tabular-nums">
                  截止 {formatDateTime(sensitiveDetail.expires_at)}（到期自动清空）
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => clearSensitiveDetail()}
                >
                  收起敏感视图
                </Button>
              </div>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-xs lg:grid-cols-3">
              {Object.entries(sensitiveDetail.values).map(([fieldKey, val]) => (
                <div
                  key={fieldKey}
                  className="rounded-lg border border-border bg-elevated p-3"
                >
                  <div className="text-muted">{formatMaskFieldLabel(fieldKey)}</div>
                  <div className="mt-1 break-words font-mono font-semibold text-primary tabular-nums">
                    {formatSensitiveFieldValue(val)}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5 text-[11px] text-muted">
              <span className="break-words">核查用途：{sensitiveDetail.purpose}</span>
              <span className="font-mono tabular-nums">
                服务端核验时间：{formatDateTime(sensitiveDetail.server_time)}
              </span>
            </div>
          </section>
        )
      ) : (
        detailError && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs font-medium text-status-danger"
          >
            <div className="flex min-w-0 items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="break-words">{detailError}</span>
            </div>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setDetailError(null);
                void loadGrants();
              }}
            >
              刷新授权状态
            </Button>
          </div>
        )
      )}

      {/* 服务异常 / 未开放提示（live 模式绝不静默伪造） */}
      {Boolean(errorObj) && (
        <div className="space-y-2.5">
          <ErrorState
            title={
              isForbiddenAccessError(errorObj)
                ? '无权查看或操作限时访问授权（40301）'
                : isNotImplementedAccessError(errorObj)
                  ? '限时访问授权接口尚未开放'
                  : '限时访问授权列表加载失败'
            }
            message={errorMessageOf(errorObj)}
            onRetry={() => void loadGrants()}
          />
          {dataMode === 'live' && isNotImplementedAccessError(errorObj) && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-status-warning-bg px-4 py-3 text-xs text-status-warning">
              <span>
                限时授权后端接口尚未开放。正式模式不会静默伪造数据；如需验证申请、审批、禁自审及撤权清空链路，可显式开启隔离测试 Mock。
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
            <span>限时授权生命周期态势（共 {grantsTotal} 条）</span>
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
            {(['pending', 'approved', 'expired', 'revoked', 'rejected'] as GrantStatus[]).map(
              (st) => (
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
              ),
            )}
          </div>
        </div>

        <div
          aria-hidden="true"
          className="mt-3 flex h-3 w-full items-center gap-1 overflow-hidden rounded-md bg-subtle p-0.5"
        >
          {grants.length === 0 ? (
            <span className="h-full w-full rounded-sm bg-elevated" />
          ) : (
            grants.map((grant) => {
              const displayStatus = deriveDisplayGrantStatus(grant, serverNowSnapshot);
              return (
                <span
                  key={grant.id}
                  title={`#${grant.id} ${GRANT_STATUS_META[displayStatus].label}`}
                  className={cn(
                    'h-full flex-1 rounded-sm transition-opacity',
                    GRANT_STATUS_META[displayStatus].barClass,
                  )}
                />
              );
            })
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
                  <th className="px-4 py-3 whitespace-nowrap">授权对象与字段快照</th>
                  <th className="px-4 py-3">申请用途</th>
                  <th className="px-4 py-3 whitespace-nowrap">生效时间窗</th>
                  <th className="px-4 py-3 whitespace-nowrap">当前状态</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredGrants.map((grant) => {
                  const displayStatus = deriveDisplayGrantStatus(grant, serverNowSnapshot);
                  const stMeta = GRANT_STATUS_META[displayStatus];
                  return (
                    <tr
                      key={grant.id}
                      className="align-top transition-colors hover:bg-elevated"
                    >
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-mono font-semibold text-primary tabular-nums">
                          #{grant.id}
                        </div>
                        <div className="mt-0.5 text-secondary">
                          {formatActorLabel(grant.applicant_id)}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="max-w-xs break-words font-medium text-primary">
                          {grant.scope_snapshot.object_ids
                            .map(formatTalentTarget)
                            .join('、') || '未指定对象'}
                        </div>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {grant.scope_snapshot.fields.map((field) => (
                            <Badge key={field} tone="neutral">
                              {formatMaskFieldLabel(field)}
                            </Badge>
                          ))}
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
                        {grant.approver_id !== null && (
                          <div className="mt-1 text-[11px] text-muted">
                            审批人：{formatActorLabel(grant.approver_id)}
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

      {/* 右侧审批与撤权滑出抽屉 */}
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
            ? `${formatActorLabel(selectedGrant.applicant_id)} · 版本 v${selectedGrant.row_version}`
            : undefined
        }
        widthClass="max-w-xl"
      >
        {selectedGrant && (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-border bg-elevated p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge
                  tone={
                    GRANT_STATUS_META[
                      deriveDisplayGrantStatus(selectedGrant, serverNowSnapshot)
                    ].tone
                  }
                >
                  {
                    GRANT_STATUS_META[
                      deriveDisplayGrantStatus(selectedGrant, serverNowSnapshot)
                    ].label
                  }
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
              <div className="mt-3 space-y-1.5">
                <div className="text-[11px] font-medium text-muted">
                  授权快照（仅限页面只读，不含附件下载、导出与模型输入）
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedGrant.scope_snapshot.object_ids.map((objId) => (
                    <Badge key={objId} tone="accent">
                      {formatTalentTarget(objId)}
                    </Badge>
                  ))}
                  {selectedGrant.scope_snapshot.fields.map((field) => (
                    <Badge key={field} tone="neutral">
                      字段：{formatMaskFieldLabel(field)}
                    </Badge>
                  ))}
                </div>
              </div>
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

            {/* 待审批决策区（含禁自审） */}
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

            {/* 生效中：专用受控只读接口 + 内联撤销确认条 */}
            {selectedGrantEffectiveActive && (
              <div className="space-y-3 rounded-xl border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold text-primary">生效中授权控制</div>
                  {selectedGrant.scope_snapshot.object_ids[0] !== undefined && (
                    <Button
                      variant="secondary"
                      size="sm"
                      loading={detailLoading}
                      onClick={() =>
                        void handleInspectSensitiveDetail(
                          selectedGrant,
                          selectedGrant.scope_snapshot.object_ids[0],
                        )
                      }
                    >
                      {!detailLoading && <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                      受控读取敏感详情
                    </Button>
                  )}
                </div>

                {(canRevoke || selectedGrant.available_actions.includes('revoke')) &&
                  (confirmRevokeId === selectedGrant.id ? (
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
                  ))}
              </div>
            )}
          </div>
        )}
      </SlideOverDrawer>

      {/* 发起限时访问申请弹窗（A05：/admin/access-choices?kind=talent 真实分页选择，零固定合成兜底） */}
      <ModalDialog
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        title="发起限时访问授权申请"
        subtitle="从当前空间受控对象清单中选择目标人才档案与拟核查字段（仅限页面只读，不含原始附件下载与导出）"
        maxWidthClass="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApplyOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submittingApply}
              disabled={applyObjectIds.length === 0 || applyFields.length === 0}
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

          <div>
            <span className="mb-1 block font-medium text-secondary">
              目标人才档案（来自当前空间授权清单）
            </span>
            <AccessChoicePicker
              kind="talent"
              mode={dataMode}
              selectedIds={applyObjectIds}
              labelMap={talentLabels}
              onLabelsLoaded={mergeTalentLabels}
              onChange={(nextIds) => setApplyObjectIds(nextIds)}
              ariaLabel="选择限时访问目标人员档案"
            />
          </div>

          <div>
            <span className="mb-1.5 block font-medium text-secondary">
              申请查看的敏感字段（不含原始附件路径）
            </span>
            <div className="flex flex-wrap gap-2">
              {GRANT_FIELD_OPTIONS.map((opt) => {
                const checked = applyFields.includes(opt.value);
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 transition-colors',
                      checked
                        ? 'border-border-accent bg-accent-subtle font-medium text-accent'
                        : 'border-border bg-surface text-secondary',
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleApplyField(opt.value)}
                    />
                    <span>{opt.label}</span>
                  </label>
                );
              })}
            </div>
          </div>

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
              核查用途说明（必填，读取时须严格一致）
            </span>
            <Textarea
              value={applyPurpose}
              onChange={(e) => setApplyPurpose(e.target.value)}
              placeholder="例如：核查异常档案联系方式同步差异，仅执行页面只读核对。"
              className="min-h-20 text-xs"
            />
          </label>
        </div>
      </ModalDialog>
    </div>
  );
}
