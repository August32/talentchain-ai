import {
  Activity,
  Building2,
  CheckCircle2,
  Clock,
  Cpu,
  Edit2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { AnimatePresence, LayoutGroup, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { PersonaAvatar } from '@/components/brand/PersonaAvatar';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
  cn,
} from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi } from '@/services/api';
import type {
  AICallLogPageData,
  AuditLogOut,
  DataScope,
  DepartmentOut,
  UserOut,
  UserRole,
} from '@/types';

type AdminTab = 'org' | 'audit' | 'ai_monitor';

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
  const [tab, setTab] = useState<AdminTab>('ai_monitor');

  // Org & Users
  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [users, setUsers] = useState<UserOut[]>([]);
  const [orgLoading, setOrgLoading] = useState(true);
  const [orgNotice, setOrgNotice] = useState<string | null>(null);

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
    void loadOrg();
    void loadAiMonitor();
    void loadAudit();
  }, [loadAiMonitor, loadAudit, loadOrg]);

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
          `部门名称已更新为「${deptName.trim()}」，并同步刷写 PostgreSQL 人才分析宽表部门名称快照。`,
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
  const formattedErrorRate = summary
    ? `${(summary.error_rate > 0 && summary.error_rate <= 1
        ? summary.error_rate * 100
        : summary.error_rate
      ).toFixed(2)}%`
    : '-';

  return (
    <div className="min-w-0 space-y-3.5">
      {/* 1. 顶部控制岛 + 高对比光学钴蓝弹簧视图切换 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-5 py-3.5 shadow-island">
        <div className="min-w-0">
          <h1 className="text-[18px] font-semibold tracking-tight text-primary">
            组织架构、RBAC 权限与 AI 安全审计看板
          </h1>
          <p className="mt-0.5 text-xs text-secondary">
            统一管理部门树（改名事务联动刷写 PostgreSQL 宽表快照）、四角色数据范围，并实时监控全链路 AI Token 消耗与操作审计。
          </p>
        </div>

        <LayoutGroup id="admin-section-tabs">
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-subtle p-1">
            {[
              {
                id: 'ai_monitor' as const,
                label: 'AI 调用与 Token 监控',
                icon: Cpu,
              },
              {
                id: 'audit' as const,
                label: '业务安全审计日志',
                icon: ShieldCheck,
              },
              {
                id: 'org' as const,
                label: '部门组织与角色账号',
                icon: Building2,
              },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'relative flex cursor-pointer items-center gap-1.5 rounded-sm px-3 py-1.5 text-xs font-medium transition-colors duration-150',
                    active
                      ? 'text-on-accent'
                      : 'text-secondary hover:text-primary',
                  )}
                >
                  {active && (
                    <motion.span
                      layoutId="admin-section-pill"
                      transition={{
                        type: 'spring',
                        stiffness: 320,
                        damping: 23,
                        mass: 0.9,
                      }}
                      aria-hidden="true"
                      className="btn-optical-primary pointer-events-none absolute inset-0 rounded-sm"
                    />
                  )}
                  <Icon className="relative z-10 h-3.5 w-3.5" />
                  <span className="relative z-10">{t.label}</span>
                </button>
              );
            })}
          </div>
        </LayoutGroup>
      </div>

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

      {errorMsg && <ErrorState message={errorMsg} />}

      {/* Tab 1: AI 调用与 Token 审计监控看板 */}
      {tab === 'ai_monitor' && (
        <div className="space-y-3.5">
          {/* 顶部 4 栏高管遥测读数带 */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[
              {
                label: 'AI 累计调用次数',
                value: summary ? summary.total_calls.toLocaleString() : '-',
                unit: '次',
                sub: '覆盖五大业务智能体与 RAG',
                icon: Activity,
                tone: 'accent' as const,
              },
              {
                label: '累计消耗 Token 总量',
                value: summary ? summary.total_tokens.toLocaleString() : '-',
                unit: 'tok',
                sub: 'Prompt + Completion 精准计量',
                icon: Sparkles,
                tone: 'neutral' as const,
              },
              {
                label: '平均推理响应耗时',
                value: summary ? String(summary.avg_latency_ms) : '-',
                unit: 'ms',
                sub: '端到端模型推理延迟均值',
                icon: Clock,
                tone: 'warning' as const,
              },
              {
                label: '异常错误率',
                value: formattedErrorRate,
                unit: '',
                sub: '含超时重试与安全降级监测',
                icon: ShieldAlert,
                tone: 'success' as const,
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="kpi-card-hover group relative flex items-start justify-between gap-3 overflow-hidden rounded-xl border border-border bg-surface px-4 py-3.5 shadow-island"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'pointer-events-none absolute inset-x-4 top-0 h-[2.5px] origin-center scale-x-0 rounded-b-full opacity-0 transition-all duration-300 ease-out group-hover:scale-x-100 group-hover:opacity-80',
                      item.tone === 'accent' && 'bg-accent',
                      item.tone === 'success' && 'bg-status-success',
                      item.tone === 'warning' && 'bg-status-warning',
                      item.tone === 'neutral' && 'bg-inverse',
                    )}
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-muted">
                      {item.label}
                    </div>
                    <div className="mt-1 flex items-baseline gap-1 font-mono text-2xl font-bold tracking-tight text-primary tabular-nums">
                      <span>{item.value}</span>
                      {item.unit && (
                        <span className="font-sans text-xs font-normal text-muted">
                          {item.unit}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[11.5px] text-secondary">
                      {item.sub}
                    </div>
                  </div>
                  <span
                    className={cn(
                      'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-transform duration-300 ease-out group-hover:scale-110 group-hover:-rotate-6',
                      item.tone === 'accent' && 'bg-accent-subtle text-accent',
                      item.tone === 'success' &&
                        'bg-status-success-bg text-status-success',
                      item.tone === 'warning' &&
                        'bg-status-warning-bg text-status-warning',
                      item.tone === 'neutral' && 'bg-subtle text-secondary',
                    )}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                </div>
              );
            })}
          </div>

          <div className="overflow-hidden rounded-xl border border-border bg-surface shadow-island">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-elevated px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Select
                  value={aiAgentFilter}
                  onChange={(e) => setAiAgentFilter(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="">全部五大智能体 / RAG</option>
                  <option value="archive_parser">archive_parser（档案解析）</option>
                  <option value="job_matcher">job_matcher（人岗匹配）</option>
                  <option value="assessment_analyst">
                    assessment_analyst（测评分析）
                  </option>
                  <option value="training_coach">training_coach（培训赋能）</option>
                  <option value="data_decision">data_decision（问数决策）</option>
                  <option value="policy_rag">policy_rag（制度问答）</option>
                </Select>
                <Select
                  value={aiStatusFilter}
                  onChange={(e) => setAiStatusFilter(e.target.value)}
                  className="h-8 text-xs"
                >
                  <option value="">全部调用状态</option>
                  <option value="success">success（成功）</option>
                  <option value="fallback">fallback（降级）</option>
                  <option value="error">error（失败）</option>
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
                  title="暂无符合条件的 AI 调用日志"
                  description="触发简历解析、语义搜人、自然语言问数或制度问答后，系统自动记录模型耗时与 Token 用量。"
                />
              </div>
            ) : (
              <div className="w-full overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                      <th className="px-4 py-3 whitespace-nowrap">调用时间</th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        智能体 / 技能编码
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">模型引擎</th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        Prompt / Completion
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">响应耗时</th>
                      <th className="px-4 py-3 whitespace-nowrap">状态</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {aiPageData.items.map((log) => (
                      <tr
                        key={log.id}
                        className="transition-colors hover:bg-elevated"
                      >
                        <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                          {log.created_at.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-primary">
                            {log.agent_type}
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
                          <Badge
                            tone={
                              log.status === 'success'
                                ? 'success'
                                : log.status === 'fallback'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {log.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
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
                <option value="login">login（账号登录）</option>
                <option value="approve_hitl">approve_hitl（HITL 批准）</option>
                <option value="reject_hitl">reject_hitl（HITL 驳回）</option>
                <option value="export_report">export_report（报告导出）</option>
                <option value="toggle_skill">toggle_skill（技能配置变更）</option>
                <option value="delete_archive">delete_archive（档案软删除）</option>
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
            <div className="w-full overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-border bg-elevated/60 font-semibold text-secondary">
                    <th className="px-4 py-3 whitespace-nowrap">审计时间</th>
                    <th className="px-4 py-3 whitespace-nowrap">操作人 / 角色</th>
                    <th className="px-4 py-3 whitespace-nowrap">动作类型</th>
                    <th className="px-4 py-3 whitespace-nowrap">目标资源</th>
                    <th className="px-4 py-3 whitespace-nowrap">变更明细</th>
                    <th className="px-4 py-3 whitespace-nowrap">来源 IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors hover:bg-elevated"
                    >
                      <td className="px-4 py-3 font-mono whitespace-nowrap text-muted tabular-nums">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-primary">
                          {log.username}
                        </span>{' '}
                        <Badge tone="neutral" className="text-[10.5px]">
                          {log.role_code}
                        </Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="accent" className="font-mono text-[11px]">
                          {log.action}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-secondary">
                        {log.resource_type}#{log.resource_id ?? '-'}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-secondary">
                        {JSON.stringify(log.detail_json ?? {})}
                      </td>
                      <td className="px-4 py-3 font-mono text-muted tabular-nums">
                        {log.ip_address ?? '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
                  四角色 RBAC 账号与数据范围（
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
                        <span className="rounded-md bg-elevated px-2 py-0.5 font-mono text-[11px] font-semibold text-secondary">
                          {u.data_scope}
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
        title={editingDept ? '修改部门名称（双库快照同步）' : '新增组织部门'}
        subtitle={
          editingDept
            ? '保存后将在事务内自动同步刷写 PostgreSQL 人才宽表中的 dept_name 快照'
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
    </div>
  );
}
