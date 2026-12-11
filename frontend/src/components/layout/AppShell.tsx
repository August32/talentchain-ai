import {
  AlertTriangle,
  BarChart3,
  Blocks,
  BookOpenCheck,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  GitCompare,
  GraduationCap,
  Loader2,
  LogOut,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { BrandLogo } from '@/components/brand/BrandLogo';
import {
  FlowingStatusPill,
  TactileBellButton,
} from '@/components/brand/OpticalHeaderWidgets';
import { Badge, Button, cn, EmptyState, SkeletonBlock } from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import {
  APP_NAV_ITEMS,
  ROLE_DISPLAY_META,
  type NavItemConfig,
  useAuthStore,
} from '@/stores/authStore';
import { useResumeUploadStore } from '@/stores/resumeUploadStore';
import type { HITLApprovalOut, NotificationOut, NotifyType } from '@/types';

function renderNavIcon(name: NavItemConfig['iconName']) {
  const cls = 'h-4 w-4 shrink-0';
  switch (name) {
    case 'users':
      return <Users className={cls} aria-hidden="true" />;
    case 'git-compare':
      return <GitCompare className={cls} aria-hidden="true" />;
    case 'clipboard-check':
      return <ClipboardCheck className={cls} aria-hidden="true" />;
    case 'graduation-cap':
      return <GraduationCap className={cls} aria-hidden="true" />;
    case 'bar-chart-3':
      return <BarChart3 className={cls} aria-hidden="true" />;
    case 'book-open-check':
      return <BookOpenCheck className={cls} aria-hidden="true" />;
    case 'shield-check':
      return <ShieldCheck className={cls} aria-hidden="true" />;
    case 'blocks':
      return <Blocks className={cls} aria-hidden="true" />;
    case 'settings-2':
      return <Settings2 className={cls} aria-hidden="true" />;
  }
}

const NOTIFY_META: Record<
  NotifyType,
  { label: string; tone: 'accent' | 'warning' | 'danger' | 'neutral' }
> = {
  hitl_pending: { label: '待审批', tone: 'warning' },
  exam_assigned: { label: '新测评', tone: 'accent' },
  training_assigned: { label: '新培训', tone: 'accent' },
  overdue_alert: { label: '预警提醒', tone: 'danger' },
};

function resolveNotificationBadge(
  item: NotificationOut,
  approvals: HITLApprovalOut[],
): { label: string; tone: 'accent' | 'warning' | 'danger' | 'neutral' | 'success' } {
  if (item.notify_type !== 'hitl_pending') {
    return (
      NOTIFY_META[item.notify_type] ?? {
        label: '系统通知',
        tone: 'neutral',
      }
    );
  }

  const content = item.content ?? '';
  if (content.startsWith('[已批准')) return { label: '已批准办结', tone: 'success' };
  if (content.startsWith('[已驳回')) return { label: '已驳回办结', tone: 'neutral' };
  if (content.startsWith('[已被新')) return { label: '已被新单替代', tone: 'neutral' };

  const idMatch = item.link_path?.match(/approval_id=(\d+)/);
  if (idMatch) {
    const matchedById = approvals.find((a) => a.id === Number(idMatch[1]));
    if (matchedById) {
      if (matchedById.status === 'approved') return { label: '已批准办结', tone: 'success' };
      if (matchedById.status === 'rejected') return { label: '已驳回办结', tone: 'neutral' };
      if (matchedById.status === 'superseded') return { label: '已被新单替代', tone: 'neutral' };
      return { label: '待审批', tone: 'warning' };
    }
  }

  if (approvals.length > 0) {
    const sameTitle = approvals.filter(
      (a) =>
        a.title === item.title ||
        item.title.includes(a.title) ||
        a.title.startsWith(item.title) ||
        (a.target_talent_name && item.title.includes(a.target_talent_name)),
    );
    if (sameTitle.some((a) => a.status === 'pending')) return { label: '待审批', tone: 'warning' };
    if (sameTitle.some((a) => a.status === 'approved')) return { label: '已批准办结', tone: 'success' };
    if (sameTitle.some((a) => a.status === 'rejected')) return { label: '已驳回办结', tone: 'neutral' };
    if (sameTitle.some((a) => a.status === 'superseded')) return { label: '已被新单替代', tone: 'neutral' };
    if (item.is_read === 1 && !approvals.some((a) => a.status === 'pending')) {
      return { label: '已处理归档', tone: 'neutral' };
    }
  }

  return NOTIFY_META.hitl_pending;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${mi}`;
}

export function AppShell({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    user,
    sidebarCollapsed,
    unreadCount,
    pendingApprovalCount,
    backendMode,
    toggleSidebar,
    clearSession,
    setUnreadCount,
    setPendingApprovalCount,
  } = useAuthStore();

  const [bellOpen, setBellOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [notifications, setNotifications] = useState<NotificationOut[]>([]);
  const [recentApprovals, setRecentApprovals] = useState<HITLApprovalOut[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);

  const uploadUploading = useResumeUploadStore((s) => s.uploading);
  const uploadProgress = useResumeUploadStore((s) => s.progress);
  const uploadQueueNames = useResumeUploadStore((s) => s.queueNames);
  const uploadBanner = useResumeUploadStore((s) => s.banner);
  const resumeUploadIfActive = useResumeUploadStore((s) => s.resumeIfActive);
  const dismissUploadBanner = useResumeUploadStore((s) => s.dismissBanner);
  const requestOpenUploadDrawer = useResumeUploadStore(
    (s) => s.requestOpenDrawer,
  );
  const resetResumeUpload = useResumeUploadStore((s) => s.reset);

  useEffect(() => {
    if (user) {
      resumeUploadIfActive();
    }
  }, [resumeUploadIfActive, user]);

  const visibleNavItems = useMemo(() => {
    if (!user) return [];
    return APP_NAV_ITEMS.filter((item) => item.roles.includes(user.role_code));
  }, [user]);

  const activeNav = useMemo(() => {
    return (
      visibleNavItems.find(
        (item) =>
          location.pathname === item.path ||
          location.pathname.startsWith(`${item.path}/`),
      ) ?? visibleNavItems[0]
    );
  }, [location.pathname, visibleNavItems]);

  const canAccessAnalytics = useMemo(
    () => visibleNavItems.some((item) => item.path === '/analytics'),
    [visibleNavItems],
  );

  const fetchNotifications = useCallback(
    async (onlyUnread: boolean, silent = false) => {
      if (!user) return;
      if (!silent) setNotifLoading(true);
      try {
        const res = await authOrgApi.listNotifications(onlyUnread);
        setNotifications(res.items);
        setUnreadCount(res.unread_count);
      } catch {
        // ignore transient poll error
      } finally {
        if (!silent) setNotifLoading(false);
      }
    },
    [setUnreadCount, user],
  );

  const fetchPendingApprovals = useCallback(async () => {
    if (
      !user ||
      (user.role_code !== 'hr' &&
        user.role_code !== 'executive' &&
        user.role_code !== 'admin')
    ) {
      return;
    }
    try {
      const [pendingRes, allRes] = await Promise.all([
        skillsHitlAdminApi.listApprovals({ status: 'pending' }),
        skillsHitlAdminApi.listApprovals({}),
      ]);
      setPendingApprovalCount(pendingRes.total);
      setRecentApprovals(allRes.items);
    } catch {
      // ignore
    }
  }, [setPendingApprovalCount, user]);

  useEffect(() => {
    void probeBackendHealth();
    void fetchNotifications(unreadOnly, true);
    void fetchPendingApprovals();

    const timer = window.setInterval(() => {
      void fetchNotifications(unreadOnly, true);
      void fetchPendingApprovals();
    }, 20000);

    return () => window.clearInterval(timer);
  }, [fetchNotifications, fetchPendingApprovals, unreadOnly]);

  const handleOpenBell = () => {
    setBellOpen(true);
    void fetchNotifications(unreadOnly, false);
    void fetchPendingApprovals();
  };

  const handleClickNotification = async (item: NotificationOut) => {
    if (item.is_read === 0) {
      try {
        await authOrgApi.markNotificationRead(item.id);
        setNotifications((prev) =>
          prev.map((n) => (n.id === item.id ? { ...n, is_read: 1 } : n)),
        );
        setUnreadCount(Math.max(0, unreadCount - 1));
      } catch {
        // ignore
      }
    }
    setBellOpen(false);
    if (item.link_path) {
      navigate(item.link_path);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await authOrgApi.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: 1 })));
      setUnreadCount(0);
    } catch {
      // ignore
    }
  };

  const handleLogout = async () => {
    try {
      await authOrgApi.logout();
    } catch {
      // ignore
    }
    resetResumeUpload();
    clearSession();
    navigate('/login', { replace: true });
  };

  const handleQuickAskTrigger = () => {
    if (location.pathname === '/analytics') {
      window.dispatchEvent(new CustomEvent('talentchain:focus-ask-dock'));
    } else if (canAccessAnalytics) {
      navigate('/analytics');
      window.setTimeout(() => {
        window.dispatchEvent(new CustomEvent('talentchain:focus-ask-dock'));
      }, 120);
    }
  };

  if (!user) {
    return null;
  }

  const roleMeta = ROLE_DISPLAY_META[user.role_code];

  return (
    <div className="flex min-h-screen w-full gap-2.5 bg-canvas p-2.5 text-primary">
      {/* 左侧轻岩蓝浮岛导航栏：展开 196px / 折叠 64px，为右侧画布留出充足呼吸空间 */}
      <aside
        className={cn(
          'sidebar-obsidian sticky top-2.5 flex h-[calc(100vh-20px)] shrink-0 flex-col rounded-xl border transition-[width] duration-200 ease-out',
          sidebarCollapsed ? 'w-[64px]' : 'w-[196px]',
        )}
      >
        <div
          className="flex h-13 shrink-0 items-center justify-between border-b px-3"
          style={{ borderColor: 'var(--sidebar-border)' }}
        >
          <Link
            to={roleMeta.homePath}
            className="group flex min-w-0 items-center gap-2 overflow-hidden"
          >
            <BrandLogo size={32} />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div
                  className="truncate text-[15px] font-semibold tracking-tight"
                  style={{ color: 'var(--sidebar-text)' }}
                >
                  启脉
                </div>
                <div
                  className="truncate text-[10.5px]"
                  style={{ color: 'var(--sidebar-text-muted)' }}
                >
                  AI 数智人才工作台
                </div>
              </div>
            )}
          </Link>
        </div>

        <nav
          aria-label="主业务导航"
          className="sidebar-scroll flex-1 space-y-2.5 overflow-y-auto px-2 py-2.5"
        >
          {[
            {
              key: 'talent',
              label: '人才全周期',
              paths: ['/talents', '/matching', '/assessments', '/training'],
            },
            {
              key: 'insight',
              label: '智能决策',
              paths: ['/analytics', '/knowledge'],
            },
            {
              key: 'govern',
              label: '协同治理',
              paths: ['/approvals', '/skills', '/admin'],
            },
          ]
            .map((group) => ({
              ...group,
              items: visibleNavItems.filter((item) =>
                group.paths.includes(item.path),
              ),
            }))
            .filter((group) => group.items.length > 0)
            .map((group, groupIdx) => (
              <div key={group.key}>
                {!sidebarCollapsed ? (
                  <div
                    className="mb-1 px-2.5 text-[10px] font-semibold tracking-wider opacity-70"
                    style={{ color: 'var(--sidebar-text-muted)' }}
                  >
                    {group.label}
                  </div>
                ) : (
                  groupIdx > 0 && (
                    <div
                      className="mx-auto mb-2 h-px w-6"
                      style={{ backgroundColor: 'var(--sidebar-border)' }}
                    />
                  )
                )}
                <div className="space-y-1">
                  {group.items.map((item) => {
                    const isActive =
                      location.pathname === item.path ||
                      location.pathname.startsWith(`${item.path}/`);
                    const showApprovalBadge =
                      item.badgeKey === 'approvals' && pendingApprovalCount > 0;

                    return (
                      <Link
                        key={item.path}
                        to={item.path}
                        title={sidebarCollapsed ? item.label : undefined}
                        style={{
                          color: isActive
                            ? 'var(--sidebar-active-text)'
                            : undefined,
                        }}
                        className={cn(
                          'relative flex h-8.5 items-center gap-2.5 rounded-md px-2.5 text-[13px] font-medium transition-colors duration-150',
                          !isActive && 'sidebar-btn-subtle',
                          sidebarCollapsed && 'justify-center px-0',
                        )}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="sidebar-active-pill"
                            transition={{
                              type: 'spring',
                              stiffness: 420,
                              damping: 32,
                            }}
                            aria-hidden="true"
                            className="sidebar-nav-pill pointer-events-none absolute inset-0 rounded-md"
                          />
                        )}
                        <span className="relative z-10 flex items-center justify-center">
                          {renderNavIcon(item.iconName)}
                        </span>
                        {!sidebarCollapsed && (
                          <>
                            <span className="relative z-10 min-w-0 flex-1 truncate">
                              {item.label}
                            </span>
                            {showApprovalBadge && (
                              <span className="relative z-10 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-status-warning-bg px-1.5 font-mono text-[11px] font-semibold text-status-warning tabular-nums">
                                {pendingApprovalCount}
                              </span>
                            )}
                          </>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
        </nav>

        <div
          className="shrink-0 border-t p-2"
          style={{ borderColor: 'var(--sidebar-border)' }}
        >
          {!sidebarCollapsed && (
            <div className="sidebar-user-card mb-1.5 rounded-lg px-2.5 py-2">
              <div className="flex items-center justify-between gap-1.5 text-xs">
                <span
                  className="truncate font-semibold"
                  style={{ color: 'var(--sidebar-text)' }}
                >
                  {user.display_name}
                </span>
                <span
                  className="shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium"
                  style={{
                    backgroundColor: 'var(--sidebar-active-bg)',
                    color: 'var(--sidebar-active-text)',
                  }}
                >
                  {roleMeta.label}
                </span>
              </div>
              <div
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--sidebar-text-muted)' }}
              >
                {user.username} ·{' '}
                {user.data_scope === 'all'
                  ? '全单位视角'
                  : user.data_scope === 'dept'
                    ? '本部门视角'
                    : '个人视角'}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={toggleSidebar}
            className="sidebar-btn-subtle flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md text-xs transition-colors duration-150"
            aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <>
                <ChevronLeft className="h-4 w-4" />
                <span>收起导航栏</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* 右侧主空间列 */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        {/* 顶部悬浮状态岛 */}
        <header className="sticky top-2.5 z-30 flex h-12 shrink-0 items-center justify-between gap-3 rounded-xl border border-border bg-surface/92 px-4 shadow-island backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="text-muted">工作台</span>
            <span className="text-border-strong">/</span>
            <span className="truncate font-semibold text-primary">
              {activeNav?.label ?? '业务总览'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {canAccessAnalytics && (
              <button
                type="button"
                onClick={handleQuickAskTrigger}
                className="hidden cursor-pointer items-center gap-2 rounded-md border border-border bg-elevated px-2.5 py-1.5 text-xs text-secondary transition-all duration-150 hover:border-border-accent hover:bg-accent-subtle hover:text-accent sm:inline-flex"
                title="快速聚焦智能问数 (Ctrl+K / ⌘K)"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>向小枭问数</span>
                <kbd className="rounded-sm border border-border bg-surface px-1.5 py-0.5 font-mono text-[10px] text-muted">
                  ⌘K
                </kbd>
              </button>
            )}

            <FlowingStatusPill mode={backendMode} />

            <TactileBellButton
              unreadCount={unreadCount}
              onClick={handleOpenBell}
            />

            <Button
              variant="secondary"
              size="sm"
              onClick={handleLogout}
              title="切换角色或退出登录"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              切换账号
            </Button>
          </div>
        </header>

        {/* 主画布区：最大宽度 1440px 居中，min-w-0 杜绝 1280px 横向溢出 */}
        <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-1 pb-4">
          {children}
        </main>
      </div>

      {/* 跨页面全局简历解析进度 / 完成通知浮窗（切走左侧菜单后不丢失进度） */}
      {location.pathname !== '/talents' &&
        uploadUploading &&
        uploadProgress && (() => {
          const processed = uploadProgress.done + uploadProgress.failed;
          const total = Math.max(1, uploadProgress.total);
          const pct = Math.min(100, Math.round((processed / total) * 100));
          const currentFile =
            uploadQueueNames[uploadProgress.items.length] ?? null;
          return (
            <div className="fixed right-5 bottom-5 z-40 w-80 rounded-xl border border-border-accent bg-surface p-3.5 shadow-float">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-accent">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  后台解析简历中…
                </span>
                <span className="font-mono text-[11px] font-semibold text-primary tabular-nums">
                  {processed}/{uploadProgress.total} · {pct}%
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-subtle">
                <motion.div
                  className="h-full rounded-full bg-accent"
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(4, pct)}%` }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="truncate text-[11px] text-secondary">
                  {currentFile
                    ? `当前：${currentFile}`
                    : '正在上传并初始化解析任务…'}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    requestOpenUploadDrawer();
                    navigate('/talents');
                  }}
                >
                  查看进度
                </Button>
              </div>
            </div>
          );
        })()}

      {location.pathname !== '/talents' && !uploadUploading && uploadBanner && (
        <div
          className={cn(
            'fixed right-5 bottom-5 z-40 w-84 rounded-xl border p-3.5 text-xs shadow-float',
            uploadBanner.tone === 'success' &&
              'border-border bg-status-success-bg text-status-success',
            uploadBanner.tone === 'warning' &&
              'border-border bg-status-warning-bg text-status-warning',
            uploadBanner.tone === 'danger' &&
              'border-border bg-status-danger-bg text-status-danger',
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-start gap-2">
              {uploadBanner.tone === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-semibold">{uploadBanner.title}</div>
                <p className="mt-0.5 leading-relaxed opacity-90">
                  {uploadBanner.detail}
                </p>
              </div>
            </div>
            <button
              type="button"
              aria-label="关闭全局通知"
              onClick={dismissUploadBanner}
              className="cursor-pointer rounded-md p-0.5 opacity-70 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mt-2.5 flex items-center justify-end gap-1.5">
            {uploadBanner.hitlCount > 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  dismissUploadBanner();
                  navigate('/approvals');
                }}
              >
                前往审批中心
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                requestOpenUploadDrawer();
                navigate('/talents');
              }}
            >
              查看解析结果
            </Button>
          </div>
        </div>
      )}

      {/* 站内消息小铃铛抽屉 */}
      <SlideOverDrawer
        open={bellOpen}
        onClose={() => setBellOpen(false)}
        title="站内消息与待办提醒"
        subtitle={`当前未读 ${unreadCount} 条 · 每 20 秒轻量轮询同步`}
        widthClass="max-w-md"
        footer={
          <div className="flex w-full items-center justify-between">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-secondary">
              <input
                type="checkbox"
                checked={unreadOnly}
                onChange={(e) => {
                  const next = e.target.checked;
                  setUnreadOnly(next);
                  void fetchNotifications(next, false);
                }}
                className="h-3.5 w-3.5 rounded-sm border-border accent-accent"
              />
              仅查看未读消息
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={unreadCount === 0}
              onClick={handleMarkAllRead}
            >
              <CheckCheck className="h-3.5 w-3.5" />
              全部标为已读
            </Button>
          </div>
        }
      >
        {notifLoading ? (
          <div className="space-y-3">
            <SkeletonBlock className="h-20 w-full" />
            <SkeletonBlock className="h-20 w-full" />
            <SkeletonBlock className="h-20 w-full" />
          </div>
        ) : notifications.length === 0 ? (
          <EmptyState
            title="暂无站内消息通知"
            description="当有新的测评派发、短板培训任务或待 HR 审批草稿时，系统将第一时间在此提醒。"
          />
        ) : (
          <div className="space-y-2.5">
            {notifications.map((item) => {
              const meta = resolveNotificationBadge(item, recentApprovals);
              const isUnread = item.is_read === 0;
              const cleanedContent = (item.content ?? '').replace(
                /^\[已[^\]]+\]\s*/,
                '',
              );
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleClickNotification(item)}
                  className={cn(
                    'w-full cursor-pointer rounded-lg border p-3.5 text-left transition-all duration-150',
                    isUnread
                      ? 'border-border-strong bg-elevated hover:bg-subtle'
                      : 'border-border bg-surface opacity-75 hover:bg-elevated',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {isUnread && (
                        <span className="h-2 w-2 rounded-full bg-accent" />
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {formatShortTime(item.created_at)}
                    </span>
                  </div>
                  <div className="mt-2 text-sm font-medium text-primary">
                    {item.title}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-secondary">
                    {cleanedContent}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}

export function ForbiddenPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const homePath = user ? ROLE_DISPLAY_META[user.role_code].homePath : '/login';

  return (
    <div className="mx-auto max-w-lg py-16">
      <div className="rounded-xl border border-border bg-surface p-8 text-center shadow-island">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-status-danger-bg text-status-danger">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-primary">
          当前账号角色无权访问该业务模块
        </h2>
        <p className="mt-1.5 text-sm text-secondary">
          系统严格执行分角色权限与数据范围隔离，如需跨角色体验请通过右上角「切换账号」登录对应演示身份。
        </p>
        <Button
          variant="primary"
          size="md"
          className="mt-5"
          onClick={() => navigate(homePath, { replace: true })}
        >
          返回我的工作台首页
        </Button>
      </div>
    </div>
  );
}
