import {
  BarChart3,
  Bell,
  Blocks,
  BookOpenCheck,
  CheckCheck,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  GitCompare,
  GraduationCap,
  LogOut,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { Badge, Button, cn, EmptyState, SkeletonBlock } from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import { probeBackendHealth } from '@/services/apiClient';
import {
  APP_NAV_ITEMS,
  ROLE_DISPLAY_META,
  type NavItemConfig,
  useAuthStore,
} from '@/stores/authStore';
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

const NOTIFY_META: Record<NotifyType, { label: string; tone: 'accent' | 'warning' | 'danger' | 'neutral' }> = {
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
  if (content.startsWith('[已批准')) {
    return { label: '已批准办结', tone: 'success' };
  }
  if (content.startsWith('[已驳回')) {
    return { label: '已驳回办结', tone: 'neutral' };
  }
  if (content.startsWith('[已被新')) {
    return { label: '已被新单替代', tone: 'neutral' };
  }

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
    if (sameTitle.some((a) => a.status === 'pending')) {
      return { label: '待审批', tone: 'warning' };
    }
    if (sameTitle.some((a) => a.status === 'approved')) {
      return { label: '已批准办结', tone: 'success' };
    }
    if (sameTitle.some((a) => a.status === 'rejected')) {
      return { label: '已驳回办结', tone: 'neutral' };
    }
    if (sameTitle.some((a) => a.status === 'superseded')) {
      return { label: '已被新单替代', tone: 'neutral' };
    }
    if (item.is_read === 1 && !approvals.some((a) => a.status === 'pending')) {
      return { label: '已处理归档', tone: 'neutral' };
    }
  }

  return NOTIFY_META.hitl_pending;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) {
    return iso;
  }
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
    clearSession();
    navigate('/login', { replace: true });
  };

  if (!user) {
    return null;
  }

  const roleMeta = ROLE_DISPLAY_META[user.role_code];

  return (
    <div className="flex min-h-screen w-full bg-canvas text-primary">
      {/* 左侧暖白固定导航栏：展开 232px / 折叠 64px */}
      <aside
        className={cn(
          'sticky top-0 flex h-screen shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 ease-out',
          sidebarCollapsed ? 'w-16' : 'w-[232px]',
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-border px-3.5">
          <Link
            to={roleMeta.homePath}
            className="flex min-w-0 items-center gap-2.5 overflow-hidden"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-accent text-xs font-semibold text-on-accent tracking-tight">
              TC
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold tracking-tight text-primary">
                  数字化人才平台
                </div>
                <div className="truncate text-[11px] text-muted">
                  TalentChain AI 2026
                </div>
              </div>
            )}
          </Link>
        </div>

        <nav
          aria-label="主业务导航"
          className="flex-1 space-y-1 overflow-y-auto px-2.5 py-3"
        >
          {visibleNavItems.map((item) => {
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
                className={cn(
                  'relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-sm font-medium transition-colors duration-150',
                  isActive
                    ? 'bg-accent-subtle text-accent'
                    : 'text-secondary hover:bg-subtle hover:text-primary',
                  sidebarCollapsed && 'justify-center px-0',
                )}
              >
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r-sm bg-accent"
                  />
                )}
                {renderNavIcon(item.iconName)}
                {!sidebarCollapsed && (
                  <>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {showApprovalBadge && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-sm bg-status-warning-bg px-1.5 font-mono text-[11px] font-semibold text-status-warning tabular-nums">
                        {pendingApprovalCount}
                      </span>
                    )}
                  </>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-2.5">
          {!sidebarCollapsed && (
            <div className="mb-2 rounded-md border border-border bg-elevated px-2.5 py-2">
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="truncate font-medium text-primary">
                  {user.display_name}
                </span>
                <Badge tone="accent" className="shrink-0">
                  {roleMeta.label}
                </Badge>
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                @{user.username} · scope:{user.data_scope}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={toggleSidebar}
            className={cn(
              'flex h-8 w-full cursor-pointer items-center justify-center gap-1.5 rounded-md border border-border bg-surface text-xs text-secondary transition-colors duration-150 hover:bg-subtle hover:text-primary',
            )}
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

      {/* 右侧主内容列 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 顶部 56px 状态顶栏 */}
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border bg-surface px-6">
          <div className="flex min-w-0 items-center gap-2.5 text-sm">
            <span className="text-muted">工作台</span>
            <span className="text-border-strong">/</span>
            <span className="truncate font-semibold text-primary">
              {activeNav?.label ?? '业务总览'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            {/* 运行连接态指示 */}
            <Badge
              tone={backendMode === 'live' ? 'success' : 'neutral'}
              title={
                backendMode === 'live'
                  ? '已连接 FastAPI 真实后端服务 (/api/v1)'
                  : '后端 :8000 未启动，已自动切换高保真种子仿真服务，启动后端即自动恢复真实联调'
              }
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  backendMode === 'live'
                    ? 'bg-status-success'
                    : 'bg-status-warning',
                )}
              />
              <span>
                {backendMode === 'live'
                  ? '实时接口已就绪'
                  : '仿真预览态（自动切换）'}
              </span>
            </Badge>

            {/* 站内消息小铃铛 */}
            <button
              type="button"
              onClick={handleOpenBell}
              aria-label="打开站内消息中心"
              className="relative inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-md border border-border bg-surface text-secondary transition-colors duration-150 hover:border-border-strong hover:bg-subtle hover:text-primary"
            >
              <Bell className="h-4 w-4" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-sm bg-status-danger px-1 font-mono text-[10px] font-semibold text-on-accent tabular-nums">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>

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

        {/* 页面主工作区：最大宽度 1440px 居中，min-w-0 杜绝 1280px 横向溢出 */}
        <main className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-6 py-5 xl:px-8 xl:py-6">
          {children}
        </main>
      </div>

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
                    'w-full cursor-pointer rounded-md border p-3.5 text-left transition-colors duration-150',
                    isUnread
                      ? 'border-border-strong bg-elevated hover:bg-subtle'
                      : 'border-border bg-surface opacity-75 hover:bg-subtle',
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
      <div className="rounded-lg border border-border bg-surface p-8 text-center">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-md bg-status-danger-bg text-status-danger">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-primary">
          当前账号角色无权访问该业务模块
        </h2>
        <p className="mt-1.5 text-sm text-secondary">
          系统严格执行四角色 RBAC 菜单与数据范围隔离，如需跨角色体验请通过右上角「切换账号」登录对应演示身份。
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
