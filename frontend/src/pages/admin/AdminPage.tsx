import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  Building2,
  CheckCircle2,
  Clock,
  Cpu,
  Database,
  Edit2,
  FlaskConical,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { ApprovalTemplatesPanel } from '@/pages/approvals/ReviewWorkspace';
import { OrgReviewDrawer } from '@/pages/talents/OrgReviewWorkspace';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import {
  Badge,
  BentoStatsCard,
  Button,
  EmptyState,
  ErrorState,
  GroupedSideRail,
  Input,
  Select,
  SkeletonBlock,
  StickyTableWrap,
  type GroupedSideRailSection,
} from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  AICallLogPageData,
  AuditLogOut,
  DataScope,
  DepartmentOut,
  UserOut,
  UserRole,
} from '@/types';
import { DataQualityPanel } from './DataQualityPanel';
import { RolesAndMaskingPanel } from './RolesAndMaskingPanel';
import { SimulationManagementPanel } from './SimulationManagementPanel';
import { TemporaryAccessGrantsPanel } from './TemporaryAccessGrantsPanel';

type AdminTab =
  | 'org'
  | 'audit'
  | 'ai_monitor'
  | 'roles_mask'
  | 'grants'
  | 'templates'
  | 'simulations'
  | 'quality';

const VALID_ADMIN_TABS = new Set<AdminTab>([
  'ai_monitor',
  'audit',
  'org',
  'roles_mask',
  'grants',
  'templates',
  'simulations',
  'quality',
]);

const AI_AGENT_LABELS: Record<string, string> = {
  archive_parser: '简历解析与画像',
  job_matcher: '智能人岗匹配',
  assessment_analyst: '能力测评与研判',
  training_coach: '个性化培训推荐',
  data_decision: '自然语言问数',
  policy_rag: '企业制度问答',
  assistant: '全局智能助手',
};

const AI_STATUS_META: Record<string, { label: string; tone: 'success' | 'warning' | 'danger' }> = {
  success: { label: '正常完成', tone: 'success' },
  fallback: { label: '备用切换', tone: 'warning' },
  error: { label: '执行异常', tone: 'danger' },
};

const AUDIT_ACTION_META: Record<string, { label: string; tone: 'accent' | 'success' | 'warning' | 'danger' | 'neutral' }> = {
  login: { label: '账号登录', tone: 'success' },
  logout: { label: '退出登录', tone: 'neutral' },
  access_denied: { label: '越权访问拒绝', tone: 'danger' },
  approve_hitl: { label: '审批通过', tone: 'success' },
  reject_hitl: { label: '审批驳回', tone: 'danger' },
  export_report: { label: '导出分析报告', tone: 'accent' },
  toggle_skill: { label: '技能配置变更', tone: 'warning' },
  delete_archive: { label: '删除人才档案', tone: 'danger' },
  quality_scan: { label: '数据质量扫描', tone: 'accent' },
  quality_draft: { label: '质量修复草稿', tone: 'warning' },
};

const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  user: '系统账号',
  talent: '人才档案',
  talent_archive: '人才档案',
  department: '组织部门',
  approval: '审批单',
  skill: 'AI 技能',
  policy: '制度文档',
  quality: '数据质量',
  quality_issue: '质量异常',
  role: '角色权限',
  access_grant: '限时授权',
  http_access: '受控业务接口',
};

function formatAuditDetail(detail: Record<string, unknown> | null | undefined): string {
  if (!detail || Object.keys(detail).length === 0) return '—';
  const entries = Object.entries(detail)
    .filter(([, v]) => v !== null && v !== undefined && v !== '')
    .slice(0, 4)
    .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
  return entries.length > 0 ? entries.join(' · ') : '—';
}

const ROLE_LABELS: Record<UserRole, string> = {
  admin: '系统管理员',
  hr: 'HR 专员',
  executive: '管理决策层',
  employee: '普通员工',
};

const ROLE_BADGE_TONES: Record<
  UserRole,
  'neutral' | 'accent' | 'warning' | 'success'
> = {
  admin: 'neutral',
  executive: 'warning',
  hr: 'accent',
  employee: 'success',
};

export function AdminPage() {
  const sessionNonce = useAuthStore((s) => s.sessionNonce);
  const storeCapabilities = useAuthStore((s) => s.capabilities);
  const setStoreCapabilities = useAuthStore((s) => s.setCapabilities);
  const caps = useQuery({
    queryKey: ['admin-capabilities', sessionNonce],
    queryFn: async () => {
      const result = await authOrgApi.capabilities();
      setStoreCapabilities(result);
      return result;
    },
    retry: false,
    staleTime: 30_000,
  });
  const effectiveCaps = caps.data ?? storeCapabilities;
  const qualityEnabled = Boolean(
    effectiveCaps?.features.includes('quality') &&
      effectiveCaps.actions.includes('quality:scan'),
  );
  const simulationsEnabled = Boolean(
    effectiveCaps?.features.includes('simulations') &&
      effectiveCaps.actions.includes('simulations:manage'),
  );
  const canManageRoles = Boolean(
    effectiveCaps?.features.includes('access:roles') ||
      effectiveCaps?.actions.includes('roles:manage'),
  );
  const canManageMaskRules = Boolean(
    effectiveCaps?.features.includes('access:mask_rules') ||
      effectiveCaps?.actions.includes('mask_rules:manage'),
  );
  const rolesMaskEnabled = !caps.isError && (canManageRoles || canManageMaskRules);
  const grantsEnabled = !caps.isError && Boolean(effectiveCaps?.features.includes('access:grants'));
  const canApplyGrants = Boolean(
    effectiveCaps?.actions.includes('access_grants:apply'),
  );
  const canApproveGrants = Boolean(
    effectiveCaps?.actions.includes('access_grants:approve'),
  );
  const canRevokeGrants = Boolean(
    effectiveCaps?.actions.includes('access_grants:revoke'),
  );
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get('tab') as AdminTab | null;
  const operationsEnabled = Boolean(
    effectiveCaps && (!effectiveCaps.features.includes('access:v1') ||
      effectiveCaps.features.includes('admin:operations')),
  );
  const restrictedTabs = ['ai_monitor', 'audit', 'org'];
  const preferredTab = requestedTab && VALID_ADMIN_TABS.has(requestedTab) ? requestedTab : 'ai_monitor';
  const tab: AdminTab | null = !operationsEnabled && restrictedTabs.includes(preferredTab)
    ? rolesMaskEnabled ? 'roles_mask' : grantsEnabled ? 'grants' : null
    : preferredTab;

  const setTab = useCallback(
    (nextTab: AdminTab) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (nextTab === 'ai_monitor') {
            next.delete('tab');
          } else {
            next.set('tab', nextTab);
          }
          if (nextTab !== 'simulations' && nextTab !== 'quality') {
            next.delete('run');
            next.delete('space');
            next.delete('sim_mock');
            next.delete('quality_mock');
          } else if (nextTab === 'quality') {
            next.delete('run');
            next.delete('sim_mock');
          } else if (nextTab === 'simulations') {
            next.delete('quality_mock');
          }
          if (nextTab !== 'roles_mask' && nextTab !== 'grants') {
            next.delete('access_mock');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Org & Users
  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [users, setUsers] = useState<UserOut[]>([]);
  const [orgLoading, setOrgLoading] = useState(true);
  const [orgNotice, setOrgNotice] = useState<string | null>(null);
  const [orgReviewOpen, setOrgReviewOpen] = useState(false);

  // Dept modal
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<DepartmentOut | null>(null);
  const [deptCode, setDeptCode] = useState('');
  const [deptName, setDeptName] = useState('');
  const [savingDept, setSavingDept] = useState(false);

  // User modal
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('Talent@2026');
  const [newRole, setNewRole] = useState<UserRole>('employee');
  const [newScope, setNewScope] = useState<DataScope>('self');
  const [newDeptId, setNewDeptId] = useState('1');
  const [savingUser, setSavingUser] = useState(false);

  // Audit logs
  const [auditLogs, setAuditLogs] = useState<AuditLogOut[]>([]);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [auditUserFilter, setAuditUserFilter] = useState('');
  const [auditLoading, setAuditLoading] = useState(false);

  // AI call logs & metrics
  const [aiPageData, setAiPageData] = useState<AICallLogPageData | null>(null);
  const [aiAgentFilter, setAiAgentFilter] = useState('');
  const [aiStatusFilter, setAiStatusFilter] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadOrg = useCallback(async () => {
    setOrgLoading(true);
    setErrorMsg(null);
    try {
      const [dList, uList] = await Promise.all([
        authOrgApi.listDepartments(),
        authOrgApi.listUsers(),
      ]);
      setDepartments(dList);
      setUsers(uList);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载组织架构与账号失败',
      );
    } finally {
      setOrgLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    setErrorMsg(null);
    try {
      const res = await skillsHitlAdminApi.listAuditLogs({
        action: auditActionFilter || undefined,
        username: auditUserFilter.trim() || undefined,
      });
      setAuditLogs(res.items);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '加载安全审计日志失败',
      );
    } finally {
      setAuditLoading(false);
    }
  }, [auditActionFilter, auditUserFilter]);

  const loadAiMonitor = useCallback(async () => {
    setAiLoading(true);
    setErrorMsg(null);
    try {
      const res = await skillsHitlAdminApi.listAiCallLogs({
        agent_type: aiAgentFilter || undefined,
        status: aiStatusFilter || undefined,
      });
      setAiPageData(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载 AI 调用监控失败');
    } finally {
      setAiLoading(false);
    }
  }, [aiAgentFilter, aiStatusFilter]);

  useEffect(() => {
    if (tab === 'org') {
      void loadOrg();
    } else if (tab === 'ai_monitor') {
      void loadAiMonitor();
    } else if (tab === 'audit') {
      void loadAudit();
    }
  }, [loadAiMonitor, loadAudit, loadOrg, tab]);

  const handleSaveDept = async () => {
    if (!deptName.trim()) return;
    setSavingDept(true);
    setOrgNotice(null);
    try {
      if (editingDept) {
        await authOrgApi.updateDepartment(editingDept.id, {
          dept_name: deptName.trim(),
          sort_order: editingDept.sort_order,
        });
        setOrgNotice(
          `部门名称已更新为「${deptName.trim()}」，全站关联人才档案的部门名称已自动同步刷新。`,
        );
      } else {
        await authOrgApi.createDepartment({
          dept_code: deptCode.trim() || `DEPT_${Date.now()}`,
          dept_name: deptName.trim(),
          sort_order: 60,
        });
        setOrgNotice(`已新增部门「${deptName.trim()}」。`);
      }
      setDeptModalOpen(false);
      void loadOrg();
    } finally {
      setSavingDept(false);
    }
  };

  const handleCreateUser = async () => {
    if (!newUsername.trim() || !newDisplayName.trim()) return;
    setSavingUser(true);
    setOrgNotice(null);
    try {
      await authOrgApi.createUser({
        username: newUsername.trim(),
        password: newPassword,
        display_name: newDisplayName.trim(),
        role_code: newRole,
        data_scope: newScope,
        dept_id: Number(newDeptId) || null,
      });
      setUserModalOpen(false);
      setNewUsername('');
      setNewDisplayName('');
      setOrgNotice(
        `已创建系统账号 @${newUsername.trim()}（角色：${newRole}）。`,
      );
      void loadOrg();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新增账号失败');
    } finally {
      setSavingUser(false);
    }
  };

  const summary = aiPageData?.summary;
  const errorRatePercent = summary
    ? summary.error_rate > 0 && summary.error_rate <= 1
      ? summary.error_rate * 100
      : summary.error_rate
    : 0;
  const formattedErrorRate = summary ? `${errorRatePercent.toFixed(2)}%` : '-';
  const errorRateTone: 'success' | 'warning' | 'danger' =
    errorRatePercent > 3 ? 'danger' : errorRatePercent > 0 ? 'warning' : 'success';
  const templatesEnabled = Boolean(effectiveCaps?.features.includes('reviews:templates'));

  const railSections = useMemo<GroupedSideRailSection<AdminTab>[]>(() => {
    const sections: GroupedSideRailSection<AdminTab>[] = [];
    if (operationsEnabled) {
      sections.push({
        group: '运行监控与审计',
        items: [
          { id: 'ai_monitor', label: 'AI 运行与用量监控', description: '调用量、耗时与错误率', icon: Cpu },
          { id: 'audit', label: '业务安全审计日志', description: '敏感操作与越权拦截', icon: ShieldCheck },
        ],
      });
    }
    const authItems: GroupedSideRailSection<AdminTab>['items'] = [];
    if (operationsEnabled) {
      authItems.push({ id: 'org', label: '部门组织与角色账号', description: '部门维护与账号管理', icon: Building2 });
    }
    if (rolesMaskEnabled) {
      authItems.push({ id: 'roles_mask', label: '角色与字段脱敏', description: '六类范围与脱敏矩阵', icon: KeyRound });
    }
    if (grantsEnabled) {
      authItems.push({ id: 'grants', label: '限时访问授权', description: '敏感详情临时审批', icon: Clock });
    }
    if (templatesEnabled) {
      authItems.push({ id: 'templates', label: '审批模板配置', description: '顺序节点与会签策略', icon: Workflow });
    }
    if (authItems.length > 0) {
      sections.push({ group: '组织与权限治理', items: authItems });
    }
    const dataItems: GroupedSideRailSection<AdminTab>['items'] = [];
    if (simulationsEnabled) {
      dataItems.push({ id: 'simulations', label: '模拟数据管理', description: '空间隔离与时间游标', icon: FlaskConical });
    }
    if (qualityEnabled) {
      dataItems.push({ id: 'quality', label: '数据质量中心', description: '六类异常与修复草稿', icon: Database });
    }
    if (dataItems.length > 0) {
      sections.push({ group: '数据与演练沙箱', items: dataItems });
    }
    return sections;
  }, [grantsEnabled, operationsEnabled, qualityEnabled, rolesMaskEnabled, simulationsEnabled, templatesEnabled]);

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部精简页头岛 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-primary">
            {operationsEnabled ? '组织架构、角色权限与安全审计看板' : '授权管理'}
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            {operationsEnabled
              ? '统一管理组织部门架构、细粒度角色脱敏权限、多级审批模板、AI 运行遥测与业务安全审计。'
              : '查看当前账号可处理的授权事项。'}
          </p>
        </div>
      </div>

      <div className="grid min-w-0 grid-cols-1 items-start gap-4 lg:grid-cols-[224px_minmax(0,1fr)]">
        {railSections.length > 0 && (
          <GroupedSideRail
            sections={railSections}
            value={(tab ?? railSections[0]?.items[0]?.id ?? 'ai_monitor') as AdminTab}
            onChange={setTab}
            ariaLabel="系统治理分组导航"
            className="lg:sticky lg:top-0"
          />
        )}

        <div className="min-w-0 space-y-3.5">

      <AnimatePresence>
        {orgNotice && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="flex items-center justify-between gap-2 rounded-xl border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success shadow-xs"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{orgNotice}</span>
            </div>
            <button
              type="button"
              onClick={() => setOrgNotice(null)}
              className="cursor-pointer opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {errorMsg &&
        tab !== 'simulations' &&
        tab !== 'quality' &&
        tab !== 'roles_mask' &&
        tab !== 'grants' && <ErrorState message={errorMsg} />}

      {/* Tab 6: 角色、六类范围与动态字段脱敏 */}
      {tab === 'roles_mask' &&
        (caps.isPending && !effectiveCaps ? (
          <SkeletonBlock className="h-32" />
        ) : rolesMaskEnabled ? (
          <RolesAndMaskingPanel
            key={`${sessionNonce}:${searchParams.get('access_mock') ?? 'live'}`}
            canManageRoles={canManageRoles}
            canManageMaskRules={canManageMaskRules}
          />
        ) : (
          <ErrorState
            title="角色与脱敏配置不可用"
            message="当前账号有效能力未开放角色范围或字段脱敏维护权限，深链访问已被拦截。"
            onRetry={() => void caps.refetch()}
          />
        ))}

      {/* Tab 7: 限时访问授权管理 */}
      {tab === 'grants' &&
        (caps.isPending && !effectiveCaps ? (
          <SkeletonBlock className="h-32" />
        ) : grantsEnabled ? (
          <TemporaryAccessGrantsPanel
            key={`${sessionNonce}:${searchParams.get('access_mock') ?? 'live'}`}
            canApply={canApplyGrants}
            canApprove={canApproveGrants}
            canRevoke={canRevokeGrants}
          />
        ) : (
          <ErrorState
            title="限时访问授权不可用"
            message="当前账号有效能力未开放限时访问授权入口，深链访问已被拦截。"
            onRetry={() => void caps.refetch()}
          />
        ))}

      {/* Tab 8: 多级审批模板 */}
      {tab === 'templates' && (templatesEnabled ? <ApprovalTemplatesPanel standalone /> : <ErrorState message="当前账号未开放审批模板维护权限" />)}

      {/* Tab 5: 数据质量中心 */}
      {tab === 'quality' && (qualityEnabled ? <DataQualityPanel onNavigateSimulations={simulationsEnabled ? () => setTab('simulations') : undefined} /> : <ErrorState message="当前环境或账号未开放质量中心" />)}

      {/* Tab 4: 合成数据与模拟运行管理 */}
      {tab === 'simulations' && (caps.isPending ? <SkeletonBlock className="h-32" /> :
        simulationsEnabled ? <SimulationManagementPanel key={searchParams.get('sim_mock') ?? 'live'} /> :
        <ErrorState title="模拟数据管理不可用" message="请检查当前环境及管理权限。" onRetry={() => void caps.refetch()} />)}

      {/* Tab 1: AI 调用与 Token 审计监控看板 */}
      {tab === 'ai_monitor' && (
        <div className="space-y-3.5">
          {/* 顶部 4 栏 C3 Bento 遥测读数带 */}
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <BentoStatsCard
              label="AI 累计调用次数"
              value={summary ? summary.total_calls.toLocaleString() : '-'}
              unit="次"
              hint="覆盖全站五大智能助手与制度问答"
              icon={Activity}
              tone="accent"
            />
            <BentoStatsCard
              label="累计智能计算用量"
              value={summary ? summary.total_tokens.toLocaleString() : '-'}
              unit="字词"
              hint="输入与输出综合计量统计"
              icon={Sparkles}
              tone="neutral"
            />
            <BentoStatsCard
              label="平均响应耗时"
              value={summary ? String(summary.avg_latency_ms) : '-'}
              unit="ms"
              hint="AI 分析处理平均响应时间"
              icon={Clock}
              tone="warning"
            />
            <BentoStatsCard
              label="异常错误率"
              value={formattedErrorRate}
              hint={
                errorRatePercent > 3
                  ? '超出 3% 健康阈值，建议核查异常明细'
                  : '含超时重试与安全降级监测'
              }
              badge={errorRatePercent > 3 ? '需关注' : errorRatePercent > 0 ? '轻微波动' : '健康'}
              icon={ShieldAlert}
              tone={errorRateTone}
            />
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={aiAgentFilter}
                  onChange={(e) => setAiAgentFilter(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="">全部 AI 业务模块</option>
                  <option value="archive_parser">简历解析与画像</option>
                  <option value="job_matcher">智能人岗匹配</option>
                  <option value="assessment_analyst">能力测评与研判</option>
                  <option value="training_coach">个性化培训推荐</option>
                  <option value="data_decision">自然语言问数</option>
                  <option value="policy_rag">企业制度问答</option>
                </Select>
                <Select
                  value={aiStatusFilter}
                  onChange={(e) => setAiStatusFilter(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="">全部执行状态</option>
                  <option value="success">正常完成</option>
                  <option value="fallback">备用切换</option>
                  <option value="error">执行异常</option>
                </Select>
              </div>
              <Button
                variant="secondary"
                size="sm"
                loading={aiLoading}
                onClick={() => void loadAiMonitor()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                刷新监控数据
              </Button>
            </div>

            {aiLoading && !aiPageData ? (
              <div className="space-y-2.5 p-5">
                <SkeletonBlock className="h-10 w-full rounded-lg" />
                <SkeletonBlock className="h-10 w-full rounded-lg" />
              </div>
            ) : !aiPageData || aiPageData.items.length === 0 ? (
              <div className="p-8">
                <EmptyState
                  title="暂无符合条件的 AI 运行记录"
                  description="触发简历解析、语义搜人、自然语言问数或制度问答后，系统自动记录响应耗时与使用量。"
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                      <th className="px-4 py-3 whitespace-nowrap">调用时间</th>
                      <th className="px-4 py-3 whitespace-nowrap">业务模块</th>
                      <th className="px-4 py-3 whitespace-nowrap">AI 服务引擎</th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        输入 / 输出用量
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">响应耗时</th>
                      <th className="px-4 py-3 whitespace-nowrap">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {aiPageData.items.map((log) => {
                      const stMeta = AI_STATUS_META[log.status] ?? {
                        label: log.status,
                        tone: 'danger' as const,
                      };
                      return (
                        <tr
                          key={log.id}
                          className="transition-colors hover:bg-elevated"
                        >
                          <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                            {log.created_at.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-primary">
                              {AI_AGENT_LABELS[log.agent_type] ?? log.agent_type}
                            </div>
                            <div className="font-mono text-[11px] text-muted">
                              {log.skill_code}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <span className="rounded-md bg-elevated px-2 py-0.5 font-mono text-[11px] text-secondary">
                              {log.model_name}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-primary tabular-nums">
                            {log.prompt_tokens}{' '}
                            <span className="text-muted">/</span>{' '}
                            {log.completion_tokens}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-primary tabular-nums">
                            {log.latency_ms} ms
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={stMeta.tone}>{stMeta.label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tab 2: 业务安全审计日志 */}
      {tab === 'audit' && (
        <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Input
                value={auditUserFilter}
                onChange={(e) => setAuditUserFilter(e.target.value)}
                placeholder="按操作人账号筛选..."
                className="h-8 w-52 text-xs"
              />
              <Select
                value={auditActionFilter}
                onChange={(e) => setAuditActionFilter(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="">全部敏感操作动作</option>
                <option value="login">账号登录</option>
                <option value="approve_hitl">审批通过</option>
                <option value="reject_hitl">审批驳回</option>
                <option value="export_report">导出分析报告</option>
                <option value="toggle_skill">调整 AI 技能开关</option>
                <option value="delete_archive">删除人才档案</option>
              </Select>
            </div>
            <Button
              variant="secondary"
              size="sm"
              loading={auditLoading}
              onClick={() => void loadAudit()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              查询审计轨迹
            </Button>
          </div>

          {auditLoading && auditLogs.length === 0 ? (
            <div className="space-y-2.5 p-5">
              <SkeletonBlock className="h-10 w-full rounded-lg" />
              <SkeletonBlock className="h-10 w-full rounded-lg" />
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title="暂无匹配的业务审计记录"
                description="可清空操作人或动作筛选条件查看全部审计轨迹。"
              />
            </div>
          ) : (
            <StickyTableWrap maxHeightClass="max-h-[560px]" className="rounded-none border-0 shadow-none">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 z-10 bg-elevated/95 backdrop-blur-xs">
                  <tr className="border-b border-border font-semibold text-secondary">
                    <th className="px-4 py-3 whitespace-nowrap">审计时间</th>
                    <th className="px-4 py-3 whitespace-nowrap">操作人 / 角色</th>
                    <th className="px-4 py-3 whitespace-nowrap">动作类型</th>
                    <th className="px-4 py-3 whitespace-nowrap">目标资源</th>
                    <th className="px-4 py-3 whitespace-nowrap">变更明细</th>
                    <th className="px-4 py-3 whitespace-nowrap">来源 IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLogs.map((log) => {
                    const actionMeta = AUDIT_ACTION_META[log.action] ?? {
                      label: log.action,
                      tone: log.action.includes('deny') || log.action.includes('delete')
                        ? ('danger' as const)
                        : ('accent' as const),
                    };
                    const resLabel =
                      AUDIT_RESOURCE_LABELS[log.resource_type] ?? log.resource_type;
                    return (
                      <tr
                        key={log.id}
                        className="transition-colors hover:bg-elevated"
                      >
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                          {log.created_at.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <span className="font-semibold text-primary">
                            {log.username}
                          </span>{' '}
                          <Badge
                            tone={ROLE_BADGE_TONES[log.role_code as UserRole] ?? 'neutral'}
                            className="text-[10.5px]"
                          >
                            {ROLE_LABELS[log.role_code as UserRole] ?? log.role_code}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          <Badge tone={actionMeta.tone} className="text-[11px]">
                            {actionMeta.label}
                          </Badge>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-secondary">
                          <span>{resLabel}</span>
                          {log.resource_id != null && (
                            <span className="ml-1 font-mono text-muted tabular-nums">
                              #{log.resource_id}
                            </span>
                          )}
                        </td>
                        <td
                          title={JSON.stringify(log.detail_json ?? {})}
                          className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-secondary"
                        >
                          {formatAuditDetail(log.detail_json)}
                        </td>
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                          {log.ip_address || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </StickyTableWrap>
          )}
        </div>
      )}

      {/* Tab 3: 组织部门与 RBAC 账号 */}
      {tab === 'org' && (
        <div className="grid grid-cols-12 items-start gap-4">
          {/* 左 5 列：单位组织部门树 */}
          <div className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-5">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Building2 className="h-4 w-4 text-accent" />
                <span>
                  单位组织部门（
                  <span className="font-mono tabular-nums">
                    {departments.length}
                  </span>
                  ）
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setOrgReviewOpen(true)}
                >
                  组织编制与盘点
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    setEditingDept(null);
                    setDeptCode('');
                    setDeptName('');
                    setDeptModalOpen(true);
                  }}
                >
                  <Plus className="h-3.5 w-3.5" />
                  新增部门
                </Button>
              </div>
            </div>

            {orgLoading ? (
              <div className="space-y-2.5 p-4">
                <SkeletonBlock className="h-12 w-full rounded-lg" />
                <SkeletonBlock className="h-12 w-full rounded-lg" />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {departments.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-4 py-3.5 text-sm transition-colors hover:bg-elevated"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-primary">
                        {d.dept_name}
                      </div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                        编码 {d.dept_code} · ID {d.id}
                      </div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setEditingDept(d);
                        setDeptCode(d.dept_code);
                        setDeptName(d.dept_name);
                        setDeptModalOpen(true);
                      }}
                    >
                      <Edit2 className="h-3.5 w-3.5 text-accent" />
                      改名同步
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 右 7 列：四角色 RBAC 账号表 */}
          <div className="col-span-12 min-w-0 overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-7">
            <div className="flex items-center justify-between border-b border-border bg-elevated px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Users className="h-4 w-4 text-accent" />
                <span>
                  系统角色账号与可见范围（
                  <span className="font-mono tabular-nums">{users.length}</span>
                  ）
                </span>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={() => setUserModalOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                新增系统账号
              </Button>
            </div>

            <div className="w-full overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                    <th className="px-4 py-3">账号 / 姓名</th>
                    <th className="px-4 py-3">系统角色</th>
                    <th className="px-4 py-3">数据可见范围</th>
                    <th className="px-4 py-3">状态</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {users.map((u) => (
                    <tr
                      key={u.id}
                      className="transition-colors hover:bg-elevated"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <PersonaAvatar
                            name={u.display_name}
                            role={u.role_code}
                            size="sm"
                          />
                          <div>
                            <div className="font-semibold text-primary">
                              {u.display_name}
                            </div>
                            <div className="font-mono text-[11px] text-muted">
                              @{u.username}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={ROLE_BADGE_TONES[u.role_code] ?? 'accent'}>
                          {ROLE_LABELS[u.role_code] ?? u.role_code}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <span className="rounded-md bg-elevated px-2 py-0.5 text-[11px] font-semibold text-secondary">
                          {u.data_scope === 'all'
                            ? '全单位'
                            : u.data_scope === 'dept'
                              ? '本部门'
                              : '仅本人'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={u.is_active === 1 ? 'success' : 'danger'}>
                          {u.is_active === 1 ? '正常启用' : '已停用'}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 部门新增/改名弹窗 */}
      <ModalDialog
        open={deptModalOpen}
        onClose={() => setDeptModalOpen(false)}
        title={editingDept ? '修改部门名称' : '新增组织部门'}
        subtitle={
          editingDept
            ? '保存后全站关联人才档案中的所属部门名称将自动同步更新'
            : '创建新的业务部门节点'
        }
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeptModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingDept}
              onClick={() => void handleSaveDept()}
            >
              保存部门
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {!editingDept && (
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                部门唯一编码
              </label>
              <Input
                value={deptCode}
                onChange={(e) => setDeptCode(e.target.value)}
                placeholder="如：DEPT_SEC"
                className="font-mono text-xs"
              />
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              部门名称
            </label>
            <Input
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              placeholder="输入部门全称"
            />
          </div>
        </div>
      </ModalDialog>

      {/* 新增用户弹窗 */}
      <ModalDialog
        open={userModalOpen}
        onClose={() => setUserModalOpen(false)}
        title="新增系统登录账号"
        subtitle="按四角色体系分配菜单权限与数据可见范围（all / dept / self）"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUserModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={savingUser}
              onClick={() => void handleCreateUser()}
            >
              创建账号
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              登录账号名
            </label>
            <Input
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="如：emp_chenyuhang"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              显示姓名
            </label>
            <Input
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="如：陈宇航"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              初始密码
            </label>
            <Input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                系统角色
              </label>
              <Select
                className="w-full"
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
              >
                <option value="employee">employee（员工）</option>
                <option value="hr">hr（HR专员）</option>
                <option value="executive">executive（管理层）</option>
                <option value="admin">admin（管理员）</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                数据范围
              </label>
              <Select
                className="w-full"
                value={newScope}
                onChange={(e) => setNewScope(e.target.value as DataScope)}
              >
                <option value="self">self（仅本人）</option>
                <option value="dept">dept（本部门）</option>
                <option value="all">all（全单位）</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-secondary">
              归属部门
            </label>
            <Select
              className="w-full"
              value={newDeptId}
              onChange={(e) => setNewDeptId(e.target.value)}
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.dept_name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      </ModalDialog>
      <OrgReviewDrawer
        open={orgReviewOpen}
        onClose={() => setOrgReviewOpen(false)}
      />
        </div>
      </div>
    </div>
  );
}
