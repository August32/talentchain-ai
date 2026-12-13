import { create } from 'zustand';
import type { UserProfileOut, UserRole } from '@/types';

export type BackendConnectionMode = 'checking' | 'live' | 'mock';

export interface NavItemConfig {
  path: string;
  label: string;
  shortLabel: string;
  iconName:
    | 'layout-dashboard'
    | 'users'
    | 'git-compare'
    | 'clipboard-check'
    | 'graduation-cap'
    | 'bar-chart-3'
    | 'book-open-check'
    | 'shield-check'
    | 'blocks'
    | 'activity'
    | 'settings-2';
  roles: UserRole[];
  badgeKey?: 'approvals';
}

export const ROLE_DISPLAY_META: Record<
  UserRole,
  { label: string; description: string; homePath: string }
> = {
  employee: {
    label: '普通员工',
    description: '在线限时测评、短板课件打卡、成长台账与公开制度问答',
    homePath: '/dashboard',
  },
  hr: {
    label: 'HR 专员',
    description: '简历解析画像、人岗双向匹配、测训调配与人工审批把关',
    homePath: '/dashboard',
  },
  executive: {
    label: '管理决策层',
    description: '智能口语化问数、缺口断层预警、高阶调级复核审批与决策制度',
    homePath: '/dashboard',
  },
  admin: {
    label: '系统管理员',
    description: '组织架构权限、分级知识库维护、AI 技能管理与安全审计',
    homePath: '/dashboard',
  },
};

export const APP_NAV_ITEMS: NavItemConfig[] = [
  {
    path: '/dashboard',
    label: '我的工作台',
    shortLabel: '首页',
    iconName: 'layout-dashboard',
    roles: ['hr', 'executive', 'employee', 'admin'],
  },
  {
    path: '/talents',
    label: '人才档案与画像',
    shortLabel: '识才',
    iconName: 'users',
    roles: ['hr', 'executive', 'admin'],
  },
  {
    path: '/matching',
    label: '人岗匹配与预警',
    shortLabel: '配才',
    iconName: 'git-compare',
    roles: ['hr', 'executive', 'admin'],
  },
  {
    path: '/assessments',
    label: '智能测评与研判',
    shortLabel: '测才',
    iconName: 'clipboard-check',
    roles: ['employee', 'hr', 'admin'],
  },
  {
    path: '/training',
    label: '个性化培养台账',
    shortLabel: '育才',
    iconName: 'graduation-cap',
    roles: ['employee', 'hr', 'admin'],
  },
  {
    path: '/analytics',
    label: '智能分析',
    shortLabel: '析才',
    iconName: 'bar-chart-3',
    roles: ['executive', 'hr', 'admin'],
  },
  {
    path: '/knowledge',
    label: '制度知识库问答',
    shortLabel: '问策',
    iconName: 'book-open-check',
    roles: ['employee', 'hr', 'executive', 'admin'],
  },
  {
    path: '/approvals',
    label: 'AI 待办审批中心',
    shortLabel: '审批',
    iconName: 'shield-check',
    roles: ['hr', 'executive', 'admin'],
    badgeKey: 'approvals',
  },
  {
    path: '/skills',
    label: 'AI 技能中心',
    shortLabel: '编排',
    iconName: 'blocks',
    roles: ['hr', 'admin'],
  },
  {
    path: '/operations',
    label: '任务中心',
    shortLabel: '任务',
    iconName: 'activity',
    roles: ['admin', 'employee', 'hr', 'executive'],
  },
  {
    path: '/admin',
    label: '组织与安全审计',
    shortLabel: '系统',
    iconName: 'settings-2',
    roles: ['admin'],
  },
];

export function canRoleAccessPath(role: UserRole, pathname: string): boolean {
  const clean = pathname.split('?')[0];
  const matched = APP_NAV_ITEMS.find(
    (item) => clean === item.path || clean.startsWith(`${item.path}/`),
  );
  if (!matched) {
    return true;
  }
  return matched.roles.includes(role);
}

const STORAGE_KEY = 'tc_auth_session_v1';

interface PersistedAuth {
  token: string | null;
  user: UserProfileOut | null;
  sidebarCollapsed: boolean;
}

function loadPersistedAuth(): PersistedAuth {
  if (typeof window === 'undefined') {
    return { token: null, user: null, sidebarCollapsed: false };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return { token: null, user: null, sidebarCollapsed: false };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedAuth>;
    return {
      token: typeof parsed.token === 'string' ? parsed.token : null,
      user: parsed.user ?? null,
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
    };
  } catch {
    return { token: null, user: null, sidebarCollapsed: false };
  }
}

function savePersistedAuth(next: PersistedAuth): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

interface AuthStoreState {
  token: string | null;
  user: UserProfileOut | null;
  sidebarCollapsed: boolean;
  unreadCount: number;
  pendingApprovalCount: number;
  backendMode: BackendConnectionMode;
  setSession: (token: string, user: UserProfileOut) => void;
  updateUser: (user: UserProfileOut) => void;
  clearSession: () => void;
  toggleSidebar: () => void;
  setUnreadCount: (count: number) => void;
  setPendingApprovalCount: (count: number) => void;
  setBackendMode: (mode: BackendConnectionMode) => void;
}

const initial = loadPersistedAuth();

export const useAuthStore = create<AuthStoreState>((set, get) => ({
  token: initial.token,
  user: initial.user,
  sidebarCollapsed: initial.sidebarCollapsed,
  unreadCount: initial.user?.unread_notification_count ?? 0,
  pendingApprovalCount: 2,
  backendMode: 'checking',

  setSession: (token, user) => {
    savePersistedAuth({
      token,
      user,
      sidebarCollapsed: get().sidebarCollapsed,
    });
    set({
      token,
      user,
      unreadCount: user.unread_notification_count ?? 0,
    });
  },

  updateUser: (user) => {
    savePersistedAuth({
      token: get().token,
      user,
      sidebarCollapsed: get().sidebarCollapsed,
    });
    set({
      user,
      unreadCount: user.unread_notification_count ?? get().unreadCount,
    });
  },

  clearSession: () => {
    savePersistedAuth({
      token: null,
      user: null,
      sidebarCollapsed: get().sidebarCollapsed,
    });
    set({ token: null, user: null, unreadCount: 0 });
  },

  toggleSidebar: () => {
    const nextCollapsed = !get().sidebarCollapsed;
    savePersistedAuth({
      token: get().token,
      user: get().user,
      sidebarCollapsed: nextCollapsed,
    });
    set({ sidebarCollapsed: nextCollapsed });
  },

  setUnreadCount: (count) => set({ unreadCount: Math.max(0, count) }),

  setPendingApprovalCount: (count) =>
    set({ pendingApprovalCount: Math.max(0, count) }),

  setBackendMode: (mode) => set({ backendMode: mode }),
}));
