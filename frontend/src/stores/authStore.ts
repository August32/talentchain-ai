import { create } from 'zustand';
import type {
  Capabilities,
  StandardScope,
  UserProfileOut,
  UserRole,
} from '@/types';

export type BackendConnectionMode = 'checking' | 'live' | 'mock';
export type CapabilitiesLoadStatus = 'idle' | 'loading' | 'ready' | 'error';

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
    path: '/graph',
    label: '关系图谱探索',
    shortLabel: '图谱',
    iconName: 'git-compare',
    roles: ['employee', 'hr', 'executive', 'admin'],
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

export const NAV_FEATURE_BY_PATH: Record<string, string> = {
  '/dashboard': 'nav:dashboard',
  '/talents': 'nav:talents',
  '/matching': 'nav:matching',
  '/assessments': 'nav:assessments',
  '/training': 'nav:training',
  '/analytics': 'nav:analytics',
  '/knowledge': 'nav:knowledge',
  '/graph': 'nav:graph',
  '/approvals': 'nav:approvals',
  '/skills': 'nav:skills',
  '/operations': 'nav:operations',
  '/admin': 'nav:admin',
};

export const SCOPE_LABELS: Record<StandardScope, string> = {
  self: '个人视角',
  dept: '本部门视角',
  dept_tree: '本部门及下级视角',
  selected_depts: '指定部门视角',
  project: '指定项目视角',
  all: '全单位视角',
};

const CUSTOM_ROLE_PREFIX = 'role_label:';
export const ACCESS_CAPABILITY_MARKER = 'access:v1';

export function resolveScopeLabel(scope: string | null | undefined): string {
  if (!scope) return '个人视角';
  if (Object.hasOwn(SCOPE_LABELS, scope)) {
    return SCOPE_LABELS[scope as StandardScope];
  }
  return scope;
}

export function resolveRoleDisplayLabel(
  roleCode: string,
  capabilities?: Capabilities | null,
): string {
  const customFeature = capabilities?.features.find((f) =>
    f.startsWith(CUSTOM_ROLE_PREFIX),
  );
  if (customFeature) {
    const label = customFeature.slice(CUSTOM_ROLE_PREFIX.length).trim();
    if (label) return label;
  }
  if (Object.hasOwn(ROLE_DISPLAY_META, roleCode)) {
    return ROLE_DISPLAY_META[roleCode as UserRole].label;
  }
  return roleCode;
}

export function hasExplicitNavCapabilities(
  capabilities: Capabilities | null | undefined,
): boolean {
  return Boolean(
    capabilities && capabilities.features.some((f) => f.startsWith('nav:')),
  );
}

export function isModernAccessCapabilities(
  capabilities: Capabilities | null | undefined,
): boolean {
  return Boolean(
    capabilities &&
      (capabilities.features.includes(ACCESS_CAPABILITY_MARKER) ||
        hasExplicitNavCapabilities(capabilities)),
  );
}

export function hasCapabilityFeature(
  capabilities: Capabilities | null | undefined,
  feature: string,
): boolean {
  return Boolean(capabilities?.features.includes(feature));
}

export function hasCapabilityAction(
  capabilities: Capabilities | null | undefined,
  action: string,
): boolean {
  return Boolean(capabilities?.actions.includes(action));
}

export function resolveVisibleNavItems(
  user: UserProfileOut | null,
  capabilities: Capabilities | null | undefined,
  capabilitiesStatus: CapabilitiesLoadStatus = 'idle',
  backendMode: BackendConnectionMode = 'live',
): NavItemConfig[] {
  if (!user) return [];
  if (
    backendMode === 'checking' ||
    capabilitiesStatus === 'loading' ||
    capabilitiesStatus === 'error'
  ) {
    return [];
  }
  if (isModernAccessCapabilities(capabilities)) {
    return APP_NAV_ITEMS.filter((item) => {
      const feature = NAV_FEATURE_BY_PATH[item.path];
      return Boolean(feature && capabilities?.features.includes(feature));
    });
  }
  if (!Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return [];
  }
  return APP_NAV_ITEMS.filter((item) => item.roles.includes(user.role_code));
}

export function resolveHomePath(
  user: UserProfileOut | null,
  capabilities?: Capabilities | null,
  capabilitiesStatus: CapabilitiesLoadStatus = 'idle',
  backendMode: BackendConnectionMode = 'live',
): string {
  if (!user) return '/login';
  const visible = resolveVisibleNavItems(
    user,
    capabilities,
    capabilitiesStatus,
    backendMode,
  );
  if (visible.some((item) => item.path === '/dashboard')) {
    return '/dashboard';
  }
  if (visible.length > 0) {
    return visible[0].path;
  }
  if (isModernAccessCapabilities(capabilities)) {
    return '/dashboard';
  }
  if (Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return ROLE_DISPLAY_META[user.role_code].homePath;
  }
  return '/dashboard';
}

export function canAccessRouteWithCapabilities(
  user: UserProfileOut | null,
  capabilities: Capabilities | null | undefined,
  pathname: string,
  capabilitiesStatus: CapabilitiesLoadStatus = 'idle',
  backendMode: BackendConnectionMode = 'live',
): boolean {
  if (!user) return false;
  const clean = pathname.split('?')[0].replace(/\/+$/, '') || '/';
  const matched = APP_NAV_ITEMS.find((item) => item.path === clean);
  if (!matched) {
    return false;
  }
  return resolveVisibleNavItems(
    user,
    capabilities,
    capabilitiesStatus,
    backendMode,
  ).some((item) => item.path === matched.path);
}

export function isAdminSensitiveDetailBlocked(
  user: UserProfileOut | null,
  capabilities: Capabilities | null | undefined,
): boolean {
  if (!user || user.role_code !== 'admin') return false;
  if (!isModernAccessCapabilities(capabilities)) return false;
  return !hasCapabilityAction(capabilities, 'talents:sensitive_detail');
}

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

const SESSION_BUSINESS_KEYS = [
  'tc_active_resume_upload_v1',
  'tc_admin_simulation_isolated_mock_v1',
  'tc_admin_quality_isolated_mock_v1',
  'tc_admin_access_isolated_mock_v1',
];

const LOCAL_BUSINESS_PREFIXES = ['tc_exam_draft_'];

export function clearStaleBusinessStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of SESSION_BUSINESS_KEYS) {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && LOCAL_BUSINESS_PREFIXES.some((prefix) => key.startsWith(prefix))) {
        toRemove.push(key);
      }
    }
    for (const key of toRemove) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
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
  capabilities: Capabilities | null;
  capabilitiesStatus: CapabilitiesLoadStatus;
  capabilitiesError: string | null;
  sessionNonce: number;
  sidebarCollapsed: boolean;
  unreadCount: number;
  pendingApprovalCount: number;
  backendMode: BackendConnectionMode;
  hasModelRuntime: boolean;
  setSession: (token: string, user: UserProfileOut) => void;
  updateUser: (user: UserProfileOut) => void;
  setCapabilities: (capabilities: Capabilities | null) => void;
  setCapabilitiesStatus: (
    status: CapabilitiesLoadStatus,
    error?: string | null,
  ) => void;
  clearSession: () => void;
  toggleSidebar: () => void;
  setUnreadCount: (count: number) => void;
  setPendingApprovalCount: (count: number) => void;
  setBackendMode: (mode: BackendConnectionMode) => void;
  setHasModelRuntime: (enabled: boolean) => void;
}

const initial = loadPersistedAuth();

export const useAuthStore = create<AuthStoreState>((set, get) => ({
  token: initial.token,
  user: initial.user,
  capabilities: null,
  capabilitiesStatus: 'idle',
  capabilitiesError: null,
  sessionNonce: 1,
  sidebarCollapsed: initial.sidebarCollapsed,
  unreadCount: initial.user?.unread_notification_count ?? 0,
  pendingApprovalCount: 0,
  backendMode: 'checking',
  hasModelRuntime: false,

  setSession: (token, user) => {
    const prevUser = get().user;
    if (
      prevUser &&
      (prevUser.id !== user.id || prevUser.username !== user.username)
    ) {
      clearStaleBusinessStorage();
    }
    savePersistedAuth({
      token,
      user,
      sidebarCollapsed: get().sidebarCollapsed,
    });
    set((state) => ({
      token,
      user,
      capabilities: null,
      capabilitiesStatus: 'idle',
      capabilitiesError: null,
      sessionNonce: state.sessionNonce + 1,
      unreadCount: user.unread_notification_count ?? 0,
      pendingApprovalCount: 0,
    }));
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

  setCapabilities: (capabilities) =>
    set({
      capabilities,
      capabilitiesStatus: capabilities ? 'ready' : 'idle',
      capabilitiesError: null,
    }),

  setCapabilitiesStatus: (status, error = null) =>
    set({
      capabilitiesStatus: status,
      capabilitiesError: error,
    }),

  clearSession: () => {
    clearStaleBusinessStorage();
    savePersistedAuth({
      token: null,
      user: null,
      sidebarCollapsed: get().sidebarCollapsed,
    });
    set((state) => ({
      token: null,
      user: null,
      capabilities: null,
      capabilitiesStatus: 'idle',
      capabilitiesError: null,
      backendMode: 'checking',
      sessionNonce: state.sessionNonce + 1,
      unreadCount: 0,
      pendingApprovalCount: 0,
    }));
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

  setHasModelRuntime: (enabled) => set({ hasModelRuntime: enabled }),
}));
