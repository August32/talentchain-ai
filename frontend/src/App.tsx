import { Suspense, lazy, useEffect, useState } from 'react';
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { AppShell, ForbiddenPage } from '@/components/layout/AppShell';
import { ErrorState, SkeletonBlock } from '@/components/ui';
import { routeLoaders } from '@/services/routePrefetch';
import {
  APP_NAV_ITEMS,
  NAV_FEATURE_BY_PATH,
  ROLE_DISPLAY_META,
  hasExplicitNavCapabilities,
  resolveHomePath,
  useAuthStore,
} from '@/stores/authStore';
import { ACCESS_CONTRACT } from '@/types';

const LoginPage = lazy(() => routeLoaders['/login']().then((m) => ({ default: m.LoginPage })));
const DashboardPage = lazy(() => routeLoaders['/dashboard']().then((m) => ({ default: m.DashboardPage })));
const TalentsPage = lazy(() => routeLoaders['/talents']().then((m) => ({ default: m.TalentsPage })));
const MatchingPage = lazy(() => routeLoaders['/matching']().then((m) => ({ default: m.MatchingPage })));
const AssessmentsPage = lazy(() => routeLoaders['/assessments']().then((m) => ({ default: m.AssessmentsPage })));
const TrainingPage = lazy(() => routeLoaders['/training']().then((m) => ({ default: m.TrainingPage })));
const AnalyticsPage = lazy(() => routeLoaders['/analytics']().then((m) => ({ default: m.AnalyticsPage })));
const KnowledgePage = lazy(() => routeLoaders['/knowledge']().then((m) => ({ default: m.KnowledgePage })));
const GraphPage = lazy(() => routeLoaders['/graph']().then((m) => ({ default: m.GraphPage })));
const ApprovalsPage = lazy(() => routeLoaders['/approvals']().then((m) => ({ default: m.ApprovalsPage })));
const ReviewWorkspace = lazy(() => routeLoaders['/approvals-review']().then((m) => ({ default: m.ReviewWorkspace })));
const SkillsPage = lazy(() => routeLoaders['/skills']().then((m) => ({ default: m.SkillsPage })));
const AdminPage = lazy(() => routeLoaders['/admin']().then((m) => ({ default: m.AdminPage })));
const OperationsPage = lazy(() => routeLoaders['/operations']().then((m) => ({ default: m.OperationsPage })));
const VersionAuditWorkspace = lazy(() =>
  routeLoaders['/operations-audit']().then((m) => ({ default: m.VersionAuditWorkspace })),
);

function LoginRoute() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <LoginPage />
    </Suspense>
  );
}

function RouteFallback() {
  return (
    <div className="space-y-4 py-2" aria-busy="true" aria-label="正在加载工作台模块">
      <div className="flex items-center justify-between gap-4">
        <SkeletonBlock className="h-7 w-56" />
        <SkeletonBlock className="h-9 w-36" />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <SkeletonBlock className="h-28" />
        <SkeletonBlock className="h-28" />
        <SkeletonBlock className="h-28" />
        <SkeletonBlock className="h-28" />
      </div>
      <SkeletonBlock className="h-72" />
    </div>
  );
}

function ProtectedWorkspaceLayout() {
  const location = useLocation();
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  const capabilitiesStatus = useAuthStore((s) => s.capabilitiesStatus);
  const backendMode = useAuthStore((s) => s.backendMode);
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const pending = Boolean(token && user && (backendMode === 'checking' || capabilitiesStatus === 'loading'));
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    setTimedOut(false);
    if (!pending) return;
    const timer = window.setTimeout(() => setTimedOut(true), 10000);
    return () => window.clearTimeout(timer);
  }, [pending, sessionNonce]);

  if (!token || !user || !Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  // React Router also matches encoded and mixed-case URLs. Only allow declared paths.
  const path = location.pathname.replace(/\/+$/, '');
  const item = APP_NAV_ITEMS.find(entry => entry.path === path);
  const modern = capabilities?.features.includes(ACCESS_CONTRACT.capability_marker)
    || hasExplicitNavCapabilities(capabilities);
  const permitted = item && (modern
    ? capabilities?.features.includes(NAV_FEATURE_BY_PATH[item.path])
    : item.roles.includes(user.role_code));

  // Keep the shell mounted to perform discovery, but do not mount a business
  // page (or issue its requests) before the capability handshake completes.
  if (item && (pending || capabilitiesStatus === 'error')) {
    return (
      <AppShell>
        {timedOut || capabilitiesStatus === 'error' ? (
          <ErrorState
            title="暂时无法核验页面权限"
            message="请恢复服务连接后重试，当前页面数据尚未加载。"
            onRetry={() => window.location.reload()}
          />
        ) : <RouteFallback />}
      </AppShell>
    );
  }
  if (!permitted) {
    return (
      <AppShell>
        <ForbiddenPage />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        <Outlet />
      </Suspense>
    </AppShell>
  );
}

function RootRedirect() {
  const token = useAuthStore((s) => s.token);
  const user = useAuthStore((s) => s.user);
  const capabilities = useAuthStore((s) => s.capabilities);
  if (!token || !user || !Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={resolveHomePath(user, capabilities)} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginRoute />} />
        <Route path="/" element={<RootRedirect />} />

        <Route element={<ProtectedWorkspaceLayout />}>
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/talents" element={<TalentsPage />} />
          <Route path="/matching" element={<MatchingPage />} />
          <Route path="/assessments" element={<AssessmentsPage />} />
          <Route path="/training" element={<TrainingPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/knowledge" element={<KnowledgePage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/approvals" element={<ApprovalEntry />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/operations" element={<OperationsEntry />} />
        </Route>

        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}

function ApprovalEntry() {
  const enabled = useAuthStore(s => s.capabilities?.features.includes('reviews:v1'));
  return enabled ? <ReviewWorkspace legacy={<ApprovalsPage />} /> : <ApprovalsPage />;
}

function OperationsEntry() {
  const enabled = useAuthStore(s => s.capabilities?.features.some(f => ['versions:v1', 'audit:v1'].includes(f)));
  return enabled ? <VersionAuditWorkspace legacy={<OperationsPage embedded />} /> : <OperationsPage />;
}
