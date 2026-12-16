import { useEffect, useState } from 'react';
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
import { DashboardPage } from '@/pages/dashboard/DashboardPage';
import { AdminPage } from '@/pages/admin/AdminPage';
import { AnalyticsPage } from '@/pages/analytics/AnalyticsPage';
import { ApprovalsPage } from '@/pages/approvals/ApprovalsPage';
import { ReviewWorkspace } from '@/pages/approvals/ReviewWorkspace';
import { AssessmentsPage } from '@/pages/assessments/AssessmentsPage';
import { KnowledgePage } from '@/pages/knowledge/KnowledgePage';
import { GraphPage } from '@/pages/graph/GraphPage';
import { LoginPage } from '@/pages/login/LoginPage';
import { MatchingPage } from '@/pages/matching/MatchingPage';
import { OperationsPage } from '@/pages/operations/OperationsPage';
import { VersionAuditWorkspace } from '@/pages/operations/VersionAuditWorkspace';
import { SkillsPage } from '@/pages/skills/SkillsPage';
import { TalentsPage } from '@/pages/talents/TalentsPage';
import { TrainingPage } from '@/pages/training/TrainingPage';
import {
  APP_NAV_ITEMS,
  NAV_FEATURE_BY_PATH,
  ROLE_DISPLAY_META,
  hasExplicitNavCapabilities,
  resolveHomePath,
  useAuthStore,
} from '@/stores/authStore';
import { ACCESS_CONTRACT } from '@/types';

function ProtectedWorkspaceLayout() {
  const location = useLocation();
  const { token, user, capabilities, capabilitiesStatus, backendMode, sessionNonce } = useAuthStore();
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
        ) : <SkeletonBlock className="h-32" />}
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
      <Outlet />
    </AppShell>
  );
}

function RootRedirect() {
  const { token, user, capabilities } = useAuthStore();
  if (!token || !user || !Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={resolveHomePath(user, capabilities)} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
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
  return enabled ? <VersionAuditWorkspace legacy={<OperationsPage />} /> : <OperationsPage />;
}
