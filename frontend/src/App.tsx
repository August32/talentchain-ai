import { type ReactNode } from 'react';
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
} from 'react-router-dom';
import { AppShell, ForbiddenPage } from '@/components/layout/AppShell';
import { AdminPage } from '@/pages/admin/AdminPage';
import { AnalyticsPage } from '@/pages/analytics/AnalyticsPage';
import { ApprovalsPage } from '@/pages/approvals/ApprovalsPage';
import { AssessmentsPage } from '@/pages/assessments/AssessmentsPage';
import { KnowledgePage } from '@/pages/knowledge/KnowledgePage';
import { LoginPage } from '@/pages/login/LoginPage';
import { MatchingPage } from '@/pages/matching/MatchingPage';
import { SkillsPage } from '@/pages/skills/SkillsPage';
import { TalentsPage } from '@/pages/talents/TalentsPage';
import { TrainingPage } from '@/pages/training/TrainingPage';
import {
  ROLE_DISPLAY_META,
  canRoleAccessPath,
  useAuthStore,
} from '@/stores/authStore';

function ProtectedWorkspace({ children }: { children: ReactNode }) {
  const location = useLocation();
  const { token, user } = useAuthStore();

  if (!token || !user) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (!canRoleAccessPath(user.role_code, location.pathname)) {
    return (
      <AppShell>
        <ForbiddenPage />
      </AppShell>
    );
  }

  return <AppShell>{children}</AppShell>;
}

function RootRedirect() {
  const { token, user } = useAuthStore();
  if (!token || !user) {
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

        <Route
          path="/talents"
          element={
            <ProtectedWorkspace>
              <TalentsPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/matching"
          element={
            <ProtectedWorkspace>
              <MatchingPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/assessments"
          element={
            <ProtectedWorkspace>
              <AssessmentsPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/training"
          element={
            <ProtectedWorkspace>
              <TrainingPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/analytics"
          element={
            <ProtectedWorkspace>
              <AnalyticsPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/knowledge"
          element={
            <ProtectedWorkspace>
              <KnowledgePage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/approvals"
          element={
            <ProtectedWorkspace>
              <ApprovalsPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/skills"
          element={
            <ProtectedWorkspace>
              <SkillsPage />
            </ProtectedWorkspace>
          }
        />
        <Route
          path="/admin"
          element={
            <ProtectedWorkspace>
              <AdminPage />
            </ProtectedWorkspace>
          }
        />

        <Route path="*" element={<RootRedirect />} />
      </Routes>
    </BrowserRouter>
  );
}
