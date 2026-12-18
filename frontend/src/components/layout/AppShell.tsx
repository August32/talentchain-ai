import {
  Activity,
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
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { BrandLogo } from '@/components/brand/BrandLogo';
import {
  FlowingStatusPill,
  TactileBellButton,
} from '@/components/brand/OpticalHeaderWidgets';
import {
  Badge,
  Button,
  CommandMenu,
  EmptyState,
  SkeletonBlock,
  cn,
  type CommandActionItem,
} from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import { prefetchRouteChunk } from '@/services/routePrefetch';
import {
  canAccessRouteWithCapabilities,
  hasCapabilityAction,
  isAdminSensitiveDetailBlocked,
  isModernAccessCapabilities,
  resolveHomePath,
  resolveRoleDisplayLabel,
  resolveScopeLabel,
  resolveVisibleNavItems,
  type NavItemConfig,
  useAuthStore,
} from '@/stores/authStore';
import { useResumeUploadStore } from '@/stores/resumeUploadStore';
import type { HITLApprovalOut, NotificationOut, NotifyType } from '@/types';

const LazyAssistantPanel = lazy(() =>
  import('@/components/assistant/AssistantPanel').then((m) => ({
    default: m.AssistantPanel,
  })),
);

const LazyTemporaryAccessGrantsPanel = lazy(() =>
  import('@/pages/admin/TemporaryAccessGrantsPanel').then((m) => ({
    default: m.TemporaryAccessGrantsPanel,
  })),
);

const NAV_ICON_MAP: Record<NavItemConfig['iconName'], typeof LayoutDashboard> = {
  'layout-dashboard': LayoutDashboard,
  users: Users,
  'git-compare': GitCompare,
  'clipboard-check': ClipboardCheck,
  'graduation-cap': GraduationCap,
  'bar-chart-3': BarChart3,
  'book-open-check': BookOpenCheck,
  'shield-check': ShieldCheck,
  blocks: Blocks,
  'settings-2': Settings2,
  activity: Activity,
};

function renderNavIcon(name: NavItemConfig['iconName']) {
  const cls = 'h-4 w-4 shrink-0';
  switch (name) {
    case 'layout-dashboard':
      return <LayoutDashboard className={cls} aria-hidden="true" />;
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
    case 'activity':
      return <Activity className={cls} aria-hidden="true" />;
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
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const capabilitiesStatus = useAuthStore((s) => s.capabilitiesStatus);
  const capabilitiesError = useAuthStore((s) => s.capabilitiesError);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const sidebarCollapsed = useAuthStore((s) => s.sidebarCollapsed);
  const unreadCount = useAuthStore((s) => s.unreadCount);
  const pendingApprovalCount = useAuthStore((s) => s.pendingApprovalCount);
  const backendMode = useAuthStore((s) => s.backendMode);
  const toggleSidebar = useAuthStore((s) => s.toggleSidebar);
  const clearSession = useAuthStore((s) => s.clearSession);
  const setCapabilities = useAuthStore((s) => s.setCapabilities);
  const setCapabilitiesStatus = useAuthStore((s) => s.setCapabilitiesStatus);
  const setUnreadCount = useAuthStore((s) => s.setUnreadCount);
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);
  const setBackendMode = useAuthStore((s) => s.setBackendMode);

  const mainRef = useRef<HTMLElement | null>(null);
  const unreadOnlyRef = useRef(false);

  const [aiLabel, setAiLabel] = useState('');
  useEffect(() => {
    const update = (event: Event) => {
      const value = (event as CustomEvent<{mode:string;configured:boolean;budget?:{status:string}|null}>).detail;
      setAiLabel(value.mode==='demo'?'模拟演示':!value.configured?'模型未就绪':value.budget?.status==='approved'?'真实模型':'待预算批准');
    };
    window.addEventListener('model-runtime-changed', update);
    return () => window.removeEventListener('model-runtime-changed', update);
  }, []);
  const [bellOpen, setBellOpen] = useState(false);
  const [grantDrawerOpen, setGrantDrawerOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  unreadOnlyRef.current = unreadOnly;
  const [notifications, setNotifications] = useState<NotificationOut[]>([]);
  const [recentApprovals, setRecentApprovals] = useState<HITLApprovalOut[]>([]);
  const [notifLoading, setNotifLoading] = useState(false);

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0 });
  }, [location.pathname]);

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

  const handshakeReady =
    backendMode !== 'checking' &&
    capabilitiesStatus !== 'loading' &&
    capabilitiesStatus !== 'error';

  useEffect(() => {
    if (user && handshakeReady) {
      resumeUploadIfActive();
    }
  }, [handshakeReady, resumeUploadIfActive, user]);

  const visibleNavItems = useMemo(() => {
    return resolveVisibleNavItems(
      user,
      capabilities,
      capabilitiesStatus,
      backendMode,
    );
  }, [backendMode, capabilities, capabilitiesStatus, user]);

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

  const canAccessApprovals = useMemo(
    () => visibleNavItems.some((item) => item.path === '/approvals'),
    [visibleNavItems],
  );

  const canAccessAdmin = useMemo(
    () => visibleNavItems.some((item) => item.path === '/admin'),
    [visibleNavItems],
  );

  const showHeaderGrantApprover = useMemo(
    () =>
      handshakeReady &&
      !canAccessAdmin &&
      hasCapabilityAction(capabilities, 'access_grants:approve'),
    [canAccessAdmin, capabilities, handshakeReady],
  );

  const assistantAllowed =
    capabilitiesStatus === 'ready' &&
    Boolean(capabilities?.features.includes('assistant:v1'));

  // Clear local transient UI caches whenever account or session changes
  useEffect(() => {
    setBellOpen(false);
    setGrantDrawerOpen(false);
    setAssistantOpen(false);
    setUnreadOnly(false);
    setNotifications([]);
    setRecentApprovals([]);
  }, [sessionNonce, user?.id]);

  // Probe health and load Standard capabilities once per session (avoid resetting already-ready caps after LoginPage)
  useEffect(() => {
    if (!token || !user) return;
    let cancelled = false;
    const alreadyReady =
      useAuthStore.getState().capabilitiesStatus === 'ready' &&
      useAuthStore.getState().backendMode === 'live';

    const syncHealthAndCapabilities = async () => {
      let supportsStandardCapabilities = false;
      try {
        const res = await fetch('/api/v1/health', { method: 'GET' });
        if (res.ok) {
          const ct = res.headers.get('content-type') ?? '';
          if (ct.includes('application/json')) {
            const parsed = (await res.json()) as {
              data?: { infrastructure?: unknown; ai_mode?: string; ai_runtime?: {mode?:string;configured?:boolean;budget_status?:string} };
            };
            if (parsed?.data && 'infrastructure' in parsed.data) {
              supportsStandardCapabilities = true;
            }
            if (!cancelled) {
              if (supportsStandardCapabilities && !alreadyReady) {
                setCapabilitiesStatus('loading', null);
              }
              const runtime = parsed.data?.ai_runtime;
              useAuthStore.getState().setHasModelRuntime(Boolean(runtime));
              setAiLabel(
                runtime?.mode === 'real'
                  ? runtime.configured
                    ? runtime.budget_status === 'approved'
                      ? '真实模型'
                      : '待预算批准'
                    : '模型未就绪'
                  : '本地合成演示 · AI为离线规则输出',
              );
              setBackendMode('live');
            }
          }
        } else if (!cancelled && !alreadyReady) {
          setBackendMode('checking');
        }
      } catch {
        if (!cancelled && !alreadyReady) setBackendMode('checking');
      }

      if (!supportsStandardCapabilities || alreadyReady || cancelled) return;
      try {
        const nextCaps = await authOrgApi.capabilities();
        if (!cancelled) {
          setCapabilities(nextCaps);
        }
      } catch (err) {
        if (!cancelled) {
          setCapabilities(null);
          setCapabilitiesStatus(
            'error',
            err instanceof Error ? err.message : '能力授权信息拉取失败',
          );
        }
      }
    };
    void syncHealthAndCapabilities();
    return () => {
      cancelled = true;
    };
  }, [setBackendMode, setCapabilities, setCapabilitiesStatus, sessionNonce, token, user]);

  const fetchNotifications = useCallback(
    async (onlyUnread: boolean, silent = false) => {
      if (!user) return;
      if (!silent) setNotifLoading(true);
      try {
        const res = await authOrgApi.listNotifications(onlyUnread);
        if (!silent) {
          setNotifications(res.items);
        }
        if (res.unread_count !== useAuthStore.getState().unreadCount) {
          setUnreadCount(res.unread_count);
        }
      } catch {
        // ignore transient poll error
      } finally {
        if (!silent) setNotifLoading(false);
      }
    },
    [setUnreadCount, user],
  );

  const fetchPendingApprovals = useCallback(
    async (withDetails = false) => {
      if (!user || !handshakeReady || !canAccessApprovals) {
        return;
      }
      try {
        if (withDetails) {
          const [pendingRes, allRes] = await Promise.all([
            skillsHitlAdminApi.listApprovals({ status: 'pending' }),
            skillsHitlAdminApi.listApprovals({}),
          ]);
          if (pendingRes.total !== useAuthStore.getState().pendingApprovalCount) {
            setPendingApprovalCount(pendingRes.total);
          }
          setRecentApprovals(allRes.items);
        } else {
          const pendingRes = await skillsHitlAdminApi.listApprovals({
            status: 'pending',
          });
          if (pendingRes.total !== useAuthStore.getState().pendingApprovalCount) {
            setPendingApprovalCount(pendingRes.total);
          }
        }
      } catch {
        // ignore
      }
    },
    [canAccessApprovals, handshakeReady, setPendingApprovalCount, user],
  );

  useEffect(() => {
    if (!handshakeReady) return;
    void fetchNotifications(unreadOnlyRef.current, true);
    void fetchPendingApprovals(false);

    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void fetchNotifications(unreadOnlyRef.current, true);
      void fetchPendingApprovals(false);
    }, 30000);

    return () => window.clearInterval(timer);
  }, [fetchNotifications, fetchPendingApprovals, handshakeReady]);

  const handleOpenBell = () => {
    setBellOpen(true);
    void fetchNotifications(unreadOnly, false);
    void fetchPendingApprovals(true);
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

  const commandItems = useMemo<CommandActionItem[]>(() => {
    const navActions: CommandActionItem[] = visibleNavItems.map((item) => ({
      id: `nav:${item.path}`,
      group: '功能模块直达',
      label: item.label,
      subtitle: `进入 ${item.shortLabel} 工作区`,
      keywords: [item.shortLabel, item.path.slice(1)],
      icon: NAV_ICON_MAP[item.iconName],
      badge:
        item.badgeKey === 'approvals' && pendingApprovalCount > 0
          ? `${pendingApprovalCount} 待办`
          : undefined,
      onPrefetch: () => prefetchRouteChunk(item.path),
      onSelect: () => navigate(item.path),
    }));

    const quickActions: CommandActionItem[] = [];
    if (assistantAllowed) {
      quickActions.push({
        id: 'action:assistant',
        group: '快捷动作',
        label: assistantOpen ? '收起全局 AI 助手' : '展开全局 AI 助手',
        subtitle: '查看当前页面摘要与风险提醒',
        keywords: ['助手', '小呱', 'ai', 'summary'],
        icon: Sparkles,
        onSelect: () => setAssistantOpen((prev) => !prev),
      });
    }
    if (canAccessAnalytics) {
      quickActions.push({
        id: 'action:ask-data',
        group: '快捷动作',
        label: '向青脉小呱口语化问数',
        subtitle: '自动生成统计图表与权威口径明细',
        keywords: ['问数', '统计', 'analytics', '图表'],
        icon: Search,
        onPrefetch: () => prefetchRouteChunk('/analytics'),
        onSelect: () => {
          navigate('/analytics');
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent('talentchain:focus-ask-dock'));
          }, 120);
        },
      });
    }
    return [...navActions, ...quickActions];
  }, [
    assistantAllowed,
    assistantOpen,
    canAccessAnalytics,
    navigate,
    pendingApprovalCount,
    visibleNavItems,
  ]);

  const handleCommandAskAi = useCallback(
    (query: string) => {
      if (canAccessAnalytics) {
        navigate(`/analytics?q=${encodeURIComponent(query)}`);
        return;
      }
      navigate(`/knowledge?q=${encodeURIComponent(query)}`);
    },
    [canAccessAnalytics, navigate],
  );

  if (!user) {
    return null;
  }

  const roleLabel = resolveRoleDisplayLabel(user.role_code, capabilities);
  const homePath = resolveHomePath(
    user,
    capabilities,
    capabilitiesStatus,
    backendMode,
  );
  const scopeLabel = resolveScopeLabel(user.data_scope);
  const avatarInitial = (user.display_name || user.username || '启').slice(-1);

  const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';
  const adminSensitiveBlocked =
    handshakeReady &&
    normalizedPath === '/talents' &&
    isAdminSensitiveDetailBlocked(user, capabilities);
  const capabilityRouteDenied =
    handshakeReady &&
    isModernAccessCapabilities(capabilities) &&
    !canAccessRouteWithCapabilities(
      user,
      capabilities,
      location.pathname,
      capabilitiesStatus,
      backendMode,
    );

  return (
    <div className="flex h-screen w-full gap-2.5 overflow-hidden bg-canvas p-2.5 text-primary">
      {/* 左侧 Liquid Glass Expandable Sidebar：展开 204px / 折叠 66px 浮岛图标轨，锁定视口高度 */}
      <aside
        data-expanded={sidebarCollapsed ? 'false' : 'true'}
        className={cn(
          'lg-sidebar z-30 flex h-full shrink-0 flex-col transition-[width,border-radius] duration-250 ease-out',
          sidebarCollapsed ? 'w-[66px] rounded-2xl' : 'w-[204px] rounded-2xl',
        )}
      >
        {/* 内部极淡静态折射光晕层（零 filter: blur 与零无限动画，100% 保留玻璃光泽且丝滑省电） */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
        >
          <span className="lg-sidebar-glow-top absolute -top-16 -left-14 h-44 w-44 rounded-full" />
          <span className="lg-sidebar-glow-bottom absolute -right-14 bottom-12 h-44 w-44 rounded-full" />
        </div>

        {/* 顶部品牌锁组 + 原位展开/折叠按钮 */}
        <div
          className={cn(
            'lg-sidebar-divider relative z-10 flex shrink-0 border-b',
            sidebarCollapsed
              ? 'flex-col items-center gap-2 px-2 py-2.5'
              : 'h-14 items-center justify-between gap-2 px-3',
          )}
        >
          <Link
            to={homePath}
            className="group flex min-w-0 items-center gap-2.5 overflow-hidden"
          >
            <BrandLogo size={32} />
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <div className="lg-sidebar-text truncate text-[15px] font-bold tracking-tight">
                  启脉
                </div>
                <div className="lg-sidebar-muted truncate text-[10.5px] font-medium">
                  AI 数智人才工作台
                </div>
              </div>
            )}
          </Link>

          <button
            type="button"
            onClick={toggleSidebar}
            title={sidebarCollapsed ? '展开导航栏' : '收起导航栏'}
            aria-label={sidebarCollapsed ? '展开导航栏' : '收起导航栏'}
            className="lg-sidebar-chip flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg transition-all duration-150 hover:scale-105 active:scale-95"
          >
            {sidebarCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronLeft className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* 主业务导航分组（共享弹簧液态玻璃选中胶囊 + 折叠悬浮 Tooltip） */}
        <nav
          aria-label="主业务导航"
          className={cn(
            'sidebar-scroll relative z-10 flex-1 py-2.5',
            sidebarCollapsed ? 'overflow-visible px-2' : 'overflow-y-auto px-2.5',
          )}
        >
          {[
            {
              key: 'talent',
              label: '人才全周期',
              paths: ['/dashboard', '/talents', '/matching', '/assessments', '/training'],
            },
            {
              key: 'insight',
              label: '智能决策',
              paths: ['/analytics', '/knowledge', '/graph'],
            },
            {
              key: 'govern',
              label: '协同治理',
              paths: ['/approvals', '/skills', '/operations', '/admin'],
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
              <div
                key={group.key}
                className={cn(
                  groupIdx > 0 && 'lg-sidebar-divider mt-2.5 border-t pt-2.5',
                )}
              >
                {!sidebarCollapsed && (
                  <div className="lg-sidebar-muted mb-1 px-2.5 text-[10.5px] font-semibold tracking-wider opacity-75">
                    {group.label}
                  </div>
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
                        onMouseEnter={() => prefetchRouteChunk(item.path)}
                        onFocus={() => prefetchRouteChunk(item.path)}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                          'group relative flex h-9 items-center gap-2.5 rounded-xl px-2.5 text-[13px] transition-colors duration-150',
                          isActive
                            ? 'lg-sidebar-text font-semibold'
                            : 'lg-sidebar-item font-medium',
                          sidebarCollapsed && 'justify-center px-0',
                        )}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="liquid-sidebar-pill"
                            transition={{
                              type: 'spring',
                              stiffness: 400,
                              damping: 32,
                            }}
                            aria-hidden="true"
                            className="lg-sidebar-selection pointer-events-none absolute inset-0 rounded-xl"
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
                            {showApprovalBadge ? (
                              <span className="relative z-10 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-status-warning-bg px-1.5 font-mono text-[11px] font-semibold text-status-warning tabular-nums">
                                {pendingApprovalCount}
                              </span>
                            ) : (
                              isActive && (
                                <span
                                  aria-hidden="true"
                                  className="lg-sidebar-dot relative z-10 h-1.5 w-1.5 shrink-0 rounded-full"
                                />
                              )
                            )}
                          </>
                        )}

                        {/* 折叠态：待办微点 + 右侧玻璃悬浮标签 Tooltip */}
                        {sidebarCollapsed && showApprovalBadge && (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 right-1.5 z-10 h-1.5 w-1.5 rounded-full bg-status-warning"
                          />
                        )}
                        {sidebarCollapsed && (
                          <span className="lg-sidebar-tooltip pointer-events-none absolute left-[calc(100%+10px)] z-50 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                            {item.label}
                            {showApprovalBadge ? ` (${pendingApprovalCount})` : ''}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
        </nav>

        {/* 底部晶透账号区（圆形首字高光头像 + 姓名/视角） */}
        <div className="lg-sidebar-divider relative z-10 shrink-0 border-t p-2.5">
          <div
            className={cn(
              'lg-sidebar-account flex items-center rounded-xl transition-all duration-150',
              sidebarCollapsed
                ? 'justify-center p-1.5'
                : 'gap-2.5 px-2.5 py-2',
            )}
            title={
              sidebarCollapsed
                ? `${user.display_name} · ${roleLabel}`
                : undefined
            }
          >
            <span className="lg-sidebar-avatar flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold">
              {avatarInitial}
            </span>
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <div className="lg-sidebar-text truncate text-xs font-semibold">
                  {user.display_name}
                </div>
                <div className="mt-0.5 flex items-center gap-1.5">
                  <span className="lg-sidebar-chip inline-flex shrink-0 rounded-full px-1.5 py-px text-[10px] font-semibold">
                    {roleLabel}
                  </span>
                  <span className="lg-sidebar-muted truncate text-[10px]">
                    {scopeLabel}
                  </span>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* 右侧主空间列：顶部状态岛固定，仅主画布区独立滚动 */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2.5">
        {/* 顶部悬浮状态岛 */}
        <header className="z-30 flex h-12 shrink-0 items-center justify-between gap-3 rounded-xl border border-border bg-surface/95 px-4 shadow-island backdrop-blur-md">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Link to="/dashboard" className="shrink-0 font-medium text-muted hover:text-accent">
              启脉智才
            </Link>
            <span className="text-border-strong">/</span>
            <span className="truncate font-semibold text-primary">
              {activeNav?.label ?? '业务总览'}
            </span>
            {aiLabel && (
              <Badge tone="neutral" className="hidden xl:inline-flex">
                {aiLabel}
              </Badge>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <CommandMenu
              items={commandItems}
              triggerPlaceholder={
                canAccessAnalytics
                  ? '向小呱问数 · 搜索页面或功能...'
                  : '搜索页面、功能或快速跳转...'
              }
              onAskAi={handleCommandAskAi}
              className="hidden md:inline-flex"
            />

            {assistantAllowed && (
              <button
                type="button"
                aria-expanded={assistantOpen}
                onClick={() => setAssistantOpen((prev) => !prev)}
                className={cn(
                  'inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-all duration-150',
                  assistantOpen
                    ? 'border-border-accent bg-accent-subtle text-accent'
                    : 'border-border bg-elevated text-secondary hover:border-border-accent hover:bg-accent-subtle hover:text-accent',
                )}
                title={assistantOpen ? '收起全局助手' : '展开全局助手（含当前页提醒与摘要）'}
              >
                <Sparkles className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                <span>{assistantOpen ? '收起助手' : '全局助手'}</span>
              </button>
            )}

            <FlowingStatusPill mode={backendMode} />

            {showHeaderGrantApprover && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setGrantDrawerOpen(true)}
                title="审批系统管理员提交的限时访问申请"
              >
                <KeyRound className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                临时授权审批
              </Button>
            )}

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

        {/* 主画布区：独立视口滚动容器，仅按 sessionNonce 隔离跨账号状态，路由切换零整树卸载 */}
        <main
          ref={mainRef}
          key={sessionNonce}
          className="min-h-0 min-w-0 flex-1 overflow-y-auto px-1 pb-4"
        >
          <div className={cn('mx-auto w-full max-w-[1680px] min-w-0', (location.pathname === '/analytics' || location.pathname === '/graph') && 'lg:h-full')}>
            {capabilitiesStatus === 'error' && capabilitiesError && (
              <div
                role="alert"
                className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-border bg-status-danger-bg px-4 py-2.5 text-xs font-medium text-status-danger"
              >
                <span>
                  有效能力核验失败（{capabilitiesError}），系统未放行额外权限，请稍后刷新重试。
                </span>
              </div>
            )}
            {capabilitiesStatus === 'loading' && !capabilities ? (
              <div aria-label="正在核验有效权限" className="space-y-3 py-4">
                <SkeletonBlock className="h-20 w-full rounded-xl" />
                <SkeletonBlock className="h-44 w-full rounded-xl" />
              </div>
            ) : adminSensitiveBlocked ? (
              <ForbiddenPage
                title="管理员默认不可查看敏感人才详情"
                description="运维管理身份不默认授予敏感业务档案详情查看权。如需核查，请先前往「限时访问授权」按对象与用途提交申请，经 HR 负责人或管理层批准后在有效期内只读查看。"
                ctaPath="/admin?tab=grants"
                ctaLabel="前往限时访问授权"
              />
            ) : capabilityRouteDenied ? (
              <ForbiddenPage
                title="当前账号角色无权访问该业务模块"
                description="系统已按服务端有效能力裁剪导航并阻断受限深链。如需调整权限，请联系权限管理员或切换至授权账号。"
              />
            ) : (
              children
            )}
          </div>
        </main>
      </div>

      {assistantAllowed && (
        <Suspense fallback={null}>
          <LazyAssistantPanel
            open={assistantOpen}
            onOpenChange={setAssistantOpen}
            hideFloatingTrigger
          />
        </Suspense>
      )}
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

      {/* HR 负责人 / 管理层临时访问授权审批抽屉 */}
      {showHeaderGrantApprover && grantDrawerOpen && (
        <SlideOverDrawer
          open={grantDrawerOpen}
          onClose={() => setGrantDrawerOpen(false)}
          title="临时访问授权审批"
          subtitle="仅批准明确用途、范围与有效期限的只读核查申请，严禁自审"
          widthClass="max-w-4xl"
        >
          <Suspense fallback={<SkeletonBlock className="h-64 w-full" />}>
            <LazyTemporaryAccessGrantsPanel
              compact
              canApply={hasCapabilityAction(capabilities, 'access_grants:apply')}
              canApprove={hasCapabilityAction(capabilities, 'access_grants:approve')}
              canRevoke={hasCapabilityAction(capabilities, 'access_grants:revoke')}
            />
          </Suspense>
        </SlideOverDrawer>
      )}

      {/* 站内消息小铃铛抽屉 */}
      <SlideOverDrawer
        open={bellOpen}
        onClose={() => setBellOpen(false)}
        title="站内消息与待办提醒"
        subtitle={`当前未读 ${unreadCount} 条 · 每 30 秒自动同步`}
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

export function ForbiddenPage({
  title = '当前账号角色无权访问该业务模块',
  description = '系统严格执行分角色权限与数据范围隔离，如需跨角色体验请通过右上角「切换账号」登录对应演示身份。',
  ctaPath,
  ctaLabel = '返回我的工作台首页',
}: {
  title?: string;
  description?: string;
  ctaPath?: string;
  ctaLabel?: string;
} = {}) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const capabilitiesStatus = useAuthStore((s) => s.capabilitiesStatus);
  const backendMode = useAuthStore((s) => s.backendMode);
  const homePath =
    ctaPath ?? resolveHomePath(user, capabilities, capabilitiesStatus, backendMode);

  return (
    <div className="mx-auto max-w-lg py-16">
      <div className="rounded-xl border border-border bg-surface p-8 text-center shadow-island">
        <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-lg bg-status-danger-bg text-status-danger">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <h2 className="text-base font-semibold text-primary">{title}</h2>
        <p className="mt-1.5 text-sm text-secondary">{description}</p>
        <Button
          variant="primary"
          size="md"
          className="mt-5"
          onClick={() => navigate(homePath, { replace: true })}
        >
          {ctaLabel}
        </Button>
      </div>
    </div>
  );
}
