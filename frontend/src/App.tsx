import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { AppShell, ForbiddenPage } from '@/components/layout/AppShell';
import { DashboardPage } from '@/pages/dashboard/DashboardPage';
import { AdminPage } from '@/pages/admin/AdminPage';
import { AnalyticsPage } from '@/pages/analytics/AnalyticsPage';
import { ApprovalsPage } from '@/pages/approvals/ApprovalsPage';
import { AssessmentsPage } from '@/pages/assessments/AssessmentsPage';
import { KnowledgePage } from '@/pages/knowledge/KnowledgePage';
import { LoginPage } from '@/pages/login/LoginPage';
import { MatchingPage } from '@/pages/matching/MatchingPage';
import { OperationsPage } from '@/pages/operations/OperationsPage';
import { SkillsPage } from '@/pages/skills/SkillsPage';
import { TalentsPage } from '@/pages/talents/TalentsPage';
import { TrainingPage } from '@/pages/training/TrainingPage';
import {
  APP_NAV_ITEMS,
  ROLE_DISPLAY_META,
  useAuthStore,
} from '@/stores/authStore';

function ProtectedWorkspaceLayout() {
  const location = useLocation();
  const { token, user } = useAuthStore();

  if (!token || !user || !Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  // React Router also matches encoded and mixed-case URLs. Only allow declared paths.
  const path = location.pathname.replace(/\/+$/, '');
  const item = APP_NAV_ITEMS.find(entry => entry.path === path);
  if (!item?.roles.includes(user.role_code)) {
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
  const { token, user } = useAuthStore();
  if (!token || !user || !Object.hasOwn(ROLE_DISPLAY_META, user.role_code)) {
    return <Navigate to="/login" replace />;
  }
  return <Navigate to={ROLE_DISPLAY_META[user.role_code].homePath} replace />;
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
          <Route path="/approvals" element={<ApprovalsPage />} />
          <Route path="/skills" element={<SkillsPage />} />
          <Route path="/admin" element={<AdminPage />} />
          <Route path="/operations" element={<OperationsPage />} />
        </Route>

        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}
