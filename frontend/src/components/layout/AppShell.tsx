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
import {
  Badge,
  type BadgeTone,
  Button,
  cn,
  EmptyState,
  SkeletonBlock,
} from '@/components/ui';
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
  const cls = 'h-4 w-4 shrink-0 stroke-[1.75]';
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

const NOTIFY_META: Record<NotifyType, { label: string; tone: BadgeTone }> = {
  hitl_pending: { label: '待审批', tone: 'warning' },
  exam_assigned: { label: '新测评', tone: 'spectrum-read' },
  training_assigned: { label: '新培训', tone: 'spectrum-grep' },
  overdue_alert: { label: '预警提醒', tone: 'danger' },
};

function resolveNotificationBadge(
  item: NotificationOut,
  approvals: HITLApprovalOut[],
): { label: string; tone: BadgeTone } {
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
      if (matchedById.status === 'approved')
        return { label: '已批准办结', tone: 'success' };
      if (matchedById.status === 'rejected')
        return { label: '已驳回办结', tone: 'neutral' };
      if (matchedById.status === 'superseded')
        return { label: '已被新单替代', tone: 'neutral' };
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
      {/* 极静暖纸无框左侧导航轨：直接融于 #f7f7f4 画布，仅靠 1px 细线分隔 */}
      <aside
        className={cn(
          'sticky top-0 flex h-screen shrink-0 flex-col border-r border-border bg-canvas transition-[width] duration-200 ease-out',
          sidebarCollapsed ? 'w-[60px]' : 'w-[224px]',
        )}
      >
        <div className="flex h-12 items-center justify-between border-b border-border px-3.5">
          <Link
            to={roleMeta.homePath}
            className="flex min-w-0 items-center gap-2.5 overflow-hidden"
          >
            <div className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-xs bg-ink-solid font-mono text-[11px] font-medium text-canvas">
              T
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-accent"
              />
            </div>
            {!sidebarCollapsed && (
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate text-[14px] font-medium tracking-[-0.02em] text-primary">
                  TalentChain
                </span>
                <span className="font-mono text-[10px] text-muted">2026</span>
              </div>
            )}
          </Link>
        </div>

        <nav
          aria-label="主业务导航"
          className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3"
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
                  'relative flex items-center gap-2.5 rounded-sm border px-2.5 py-1.5 text-[13px] transition-colors duration-150',
                  isActive
                    ? 'border-border bg-surface font-medium text-primary'
                    : 'border-transparent text-secondary hover:bg-subtle hover:text-primary',
                  sidebarCollapsed && 'justify-center px-0',
                )}
              >
                {renderNavIcon(item.iconName)}
                {!sidebarCollapsed && (
                  <>
                    <span className="min-w-0 flex-1 truncate">{item.label}</span>
                    {showApprovalBadge ? (
                      <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1.5 font-mono text-[10px] font-medium text-on-accent tabular-nums">
                        {pendingApprovalCount}
                      </span>
                    ) : (
                      isActive && (
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
                        />
                      )
                    )}
                  </>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-border p-2.5 space-y-2">
          {!sidebarCollapsed && (
            <div className="px-1.5 py-1">
              <div className="flex items-center justify-between gap-1 text-xs">
                <span className="truncate font-medium text-primary">
                  {user.display_name}
                </span>
                <span className="shrink-0 font-mono text-[10px] text-muted">
                  {roleMeta.label}
                </span>
              </div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-muted">
                @{user.username} · {user.data_scope}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={toggleSidebar}
            className="flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-sm border border-border bg-elevated text-xs text-secondary transition-colors duration-150 hover:border-border-strong hover:bg-surface hover:text-primary"
            aria-label={sidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <>
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>收起导航轨</span>
              </>
            )}
          </button>
        </div>
      </aside>

      {/* 右侧主内容列 */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* 顶部 48px 通透编辑台状态栏 */}
        <header className="sticky top-0 z-30 flex h-12 shrink-0 items-center justify-between gap-4 border-b border-border bg-canvas/95 px-6 backdrop-blur-xs xl:px-8">
          <div className="flex min-w-0 items-center gap-2 font-mono text-xs">
            <span className="text-muted">talentchain</span>
            <span className="text-border-strong">/</span>
            <span className="truncate text-secondary">
              {activeNav?.path.replace('/', '') ?? 'workspace'}
            </span>
            <span className="hidden text-border-strong sm:inline">·</span>
            <span className="hidden truncate font-sans text-xs font-medium text-primary sm:inline">
              {activeNav?.label ?? '工作台'}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* 运行连接态光谱胶囊 */}
            <Badge
              tone={backendMode === 'live' ? 'spectrum-grep' : 'spectrum-done'}
              title={
                backendMode === 'live'
                  ? '已连接 FastAPI 真实后端服务 (/api/v1) 与阿里云百炼'
                  : '后端 :8000 未启动，已自动切换高保真种子仿真服务'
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
                  : '仿真预览态'}
              </span>
            </Badge>

            {/* 站内消息小铃铛 */}
            <button
              type="button"
              onClick={handleOpenBell}
              aria-label="打开站内消息中心"
              className="relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-sm border border-border-strong bg-surface text-secondary transition-colors duration-150 hover:bg-subtle hover:text-primary"
            >
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-accent px-1 font-mono text-[10px] font-medium text-on-accent tabular-nums">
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

        {/* 页面主工作区：最大宽度 1400px 居中，min-w-0 杜绝 1280px 横向溢出 */}
        <main className="mx-auto w-full max-w-[1400px] min-w-0 flex-1 px-6 py-6 xl:px-8">
          {children}
        </main>
      </div>

      {/* 站内消息小铃铛抽屉（去卡片套娃：采用 1px 细线信息流） */}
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
                className="h-3.5 w-3.5 rounded-xs border-border accent-accent"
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
            <SkeletonBlock className="h-16 w-full" />
            <SkeletonBlock className="h-16 w-full" />
            <SkeletonBlock className="h-16 w-full" />
          </div>
        ) : notifications.length === 0 ? (
          <EmptyState
            title="暂无站内消息通知"
            description="当有新的测评派发、短板培训任务或待审批草稿时，系统将在此实时提醒。"
          />
        ) : (
          <div className="divide-y divide-border-soft overflow-hidden rounded-md border border-border bg-surface">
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
                    'w-full cursor-pointer px-4 py-3.5 text-left transition-colors duration-150 hover:bg-elevated',
                    isUnread ? 'bg-surface' : 'bg-elevated/60 opacity-80',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge tone={meta.tone}>{meta.label}</Badge>
                      {isUnread && (
                        <span className="h-1.5 w-1.5 rounded-full bg-accent" />
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-muted tabular-nums">
                      {formatShortTime(item.created_at)}
                    </span>
                  </div>
                  <div className="mt-1.5 text-[13px] font-medium text-primary">
                    {item.title}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-secondary">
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
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-sm border border-border bg-status-danger-bg text-status-danger">
          <ShieldAlert className="h-4 w-4" />
        </div>
        <h2 className="text-lg font-normal tracking-[-0.02em] text-primary">
          当前角色无权访问该工作区
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-secondary">
          系统执行四角色 RBAC 菜单与数据范围隔离，如需跨角色体验请通过右上角「切换账号」登录对应身份。
        </p>
        <Button
          variant="ink"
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
