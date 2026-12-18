const prefetchedRoutes = new Set<string>();

export const routeLoaders = {
  '/login': () => import('@/pages/login/LoginPage'),
  '/dashboard': () => import('@/pages/dashboard/DashboardPage'),
  '/talents': () => import('@/pages/talents/TalentsPage'),
  '/matching': () => import('@/pages/matching/MatchingPage'),
  '/assessments': () => import('@/pages/assessments/AssessmentsPage'),
  '/training': () => import('@/pages/training/TrainingPage'),
  '/analytics': () => import('@/pages/analytics/AnalyticsPage'),
  '/knowledge': () => import('@/pages/knowledge/KnowledgePage'),
  '/graph': () => import('@/pages/graph/GraphPage'),
  '/approvals': () => import('@/pages/approvals/ApprovalsPage'),
  '/approvals-review': () => import('@/pages/approvals/ReviewWorkspace'),
  '/skills': () => import('@/pages/skills/SkillsPage'),
  '/admin': () => import('@/pages/admin/AdminPage'),
  '/operations': () => import('@/pages/operations/OperationsPage'),
  '/operations-audit': () => import('@/pages/operations/VersionAuditWorkspace'),
} as const;

export function prefetchRouteChunk(path: string): void {
  if (prefetchedRoutes.has(path)) return;
  prefetchedRoutes.add(path);
  if (path === '/approvals') {
    void routeLoaders['/approvals']();
    void routeLoaders['/approvals-review']();
    return;
  }
  if (path === '/operations') {
    void routeLoaders['/operations']();
    void routeLoaders['/operations-audit']();
    return;
  }
  const loader = routeLoaders[path as keyof typeof routeLoaders];
  if (loader) {
    void loader();
  }
}
