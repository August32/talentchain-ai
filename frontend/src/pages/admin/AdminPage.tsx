import {
  Building2,
  CheckCircle2,
  Cpu,
  Edit2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ModalDialog } from '@/components/ai/SSEComponents';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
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
      setErrorMsg(err instanceof Error ? err.message : '加载组织架构与账号失败');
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
      setErrorMsg(err instanceof Error ? err.message : '加载安全审计日志失败');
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
      setOrgNotice(`已创建系统账号 @${newUsername.trim()}（角色：${newRole}）。`);
      void loadOrg();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '新增账号失败');
    } finally {
      setSavingUser(false);
    }
  };

  const summary = aiPageData?.summary;
  const normalizedErrorPct = summary
    ? summary.error_rate > 0 && summary.error_rate <= 1
      ? summary.error_rate * 100
      : summary.error_rate
    : null;

  return (
    <div className="space-y-6">
      <PageHeader
        trace="system :: rbac_org · security_audit · llm_token_telemetry"
        title="组织权限、安全审计与大模型可观测台"
        subtitle="统一管理部门树（改名事务联动刷写 PostgreSQL 宽表快照）、四角色数据范围，并实时审计全链路 AI Token 消耗与敏感操作。"
        actions={
          <div className="inline-flex rounded-sm border border-border bg-surface p-0.5">
            {[
              { id: 'ai_monitor' as const, label: 'AI 调用与 Token 监控', icon: Cpu },
              { id: 'audit' as const, label: '业务安全审计日志', icon: ShieldCheck },
              { id: 'org' as const, label: '部门组织与角色账号', icon: Building2 },
            ].map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTab(t.id)}
                  className={cn(
                    'flex cursor-pointer items-center gap-1.5 rounded-xs px-3 py-1.5 text-xs font-medium transition-colors',
                    active
                      ? 'bg-ink-solid text-canvas'
                      : 'text-secondary hover:text-primary',
                  )}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        }
      />

      {orgNotice && (
        <div className="flex items-center gap-2 rounded-sm border border-border bg-status-success-bg px-4 py-2.5 text-xs font-medium text-status-success">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{orgNotice}</span>
        </div>
      )}

      {errorMsg && <ErrorState message={errorMsg} />}

      {/* Tab 1: AI 调用与 Token 可观测一体化纸页（贴边四栏等宽读数带 + 明细台账） */}
      {tab === 'ai_monitor' && (
        <section className="overflow-hidden rounded-lg border border-border bg-surface">
          {/* 顶部 4 栏贴边等宽读数带（替代四个笨重独立统计卡） */}
          <div className="grid grid-cols-2 divide-x divide-y divide-border border-b border-border bg-elevated lg:grid-cols-4 lg:divide-y-0">
            <div className="px-5 py-4">
              <div className="font-mono text-[11px] tracking-[0.03em] text-muted">
                TOTAL_CALLS · 累计调用
              </div>
              <div className="mt-1.5 font-mono text-[26px] font-normal tracking-[-0.02em] text-primary tabular-nums">
                {summary ? summary.total_calls.toLocaleString() : '-'}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="font-mono text-[11px] tracking-[0.03em] text-muted">
                TOKEN_USAGE · 累计消耗
              </div>
              <div className="mt-1.5 font-mono text-[26px] font-normal tracking-[-0.02em] text-primary tabular-nums">
                {summary ? summary.total_tokens.toLocaleString() : '-'}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="font-mono text-[11px] tracking-[0.03em] text-muted">
                AVG_LATENCY · 平均推理耗时
              </div>
              <div className="mt-1.5 font-mono text-[26px] font-normal tracking-[-0.02em] text-primary tabular-nums">
                {summary ? `${summary.avg_latency_ms} ms` : '-'}
              </div>
            </div>
            <div className="px-5 py-4">
              <div className="font-mono text-[11px] tracking-[0.03em] text-muted">
                ERROR_RATE · 异常错误率
              </div>
              <div
                className={cn(
                  'mt-1.5 font-mono text-[26px] font-normal tracking-[-0.02em] tabular-nums',
                  normalizedErrorPct !== null && normalizedErrorPct > 5
                    ? 'text-status-warning'
                    : 'text-status-success',
                )}
              >
                {normalizedErrorPct !== null ? `${normalizedErrorPct.toFixed(2)}%` : '-'}
              </div>
            </div>
          </div>

          {/* 过滤控制条 */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border bg-surface px-5 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={aiAgentFilter}
                onChange={(e) => setAiAgentFilter(e.target.value)}
              >
                <option value="">全部五大智能体 / RAG</option>
                <option value="archive_parser">archive_parser（档案解析）</option>
                <option value="job_matcher">job_matcher（人岗匹配）</option>
                <option value="assessment_analyst">assessment_analyst（测评分析）</option>
                <option value="training_coach">training_coach（培训赋能）</option>
                <option value="data_decision">data_decision（问数决策）</option>
                <option value="policy_rag">policy_rag（制度问答）</option>
              </Select>
              <Select
                value={aiStatusFilter}
                onChange={(e) => setAiStatusFilter(e.target.value)}
              >
                <option value="">全部调用状态</option>
                <option value="success">success（成功）</option>
                <option value="fallback">fallback（降级）</option>
                <option value="error">error（失败）</option>
              </Select>
            </div>
            <Button variant="secondary" size="sm" onClick={() => void loadAiMonitor()}>
              <RefreshCw className="h-3.5 w-3.5" />
              刷新监控数据
            </Button>
          </div>

          {aiLoading ? (
            <div className="space-y-2.5 p-5">
              <SkeletonBlock className="h-10 w-full" />
              <SkeletonBlock className="h-10 w-full" />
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
                  <tr className="border-b border-border bg-subtle font-mono text-[11px] font-medium text-secondary">
                    <th className="px-5 py-2.5">TIMESTAMP</th>
                    <th className="px-4 py-2.5">AGENT / SKILL</th>
                    <th className="px-4 py-2.5">MODEL</th>
                    <th className="px-4 py-2.5">PROMPT / COMPLETION</th>
                    <th className="px-4 py-2.5">LATENCY</th>
                    <th className="px-5 py-2.5">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {aiPageData.items.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors hover:bg-elevated"
                    >
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-muted tabular-nums">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-medium text-primary">
                          {log.agent_type}
                        </div>
                        <div className="font-mono text-[11px] text-muted">
                          {log.skill_code}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="spectrum-read">{log.model_name}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-primary tabular-nums">
                        {log.prompt_tokens} / {log.completion_tokens}
                      </td>
                      <td className="px-4 py-3 font-mono text-primary tabular-nums">
                        {log.latency_ms} ms
                      </td>
                      <td className="px-5 py-3">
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
        </section>
      )}

      {/* Tab 2: 业务安全审计日志 */}
      {tab === 'audit' && (
        <section className="overflow-hidden rounded-lg border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-2.5 border-b border-border bg-elevated px-5 py-3">
            <Input
              value={auditUserFilter}
              onChange={(e) => setAuditUserFilter(e.target.value)}
              placeholder="按操作人账号筛选..."
              className="w-56"
            />
            <Select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
            >
              <option value="">全部敏感操作动作</option>
              <option value="login">login（账号登录）</option>
              <option value="approve_hitl">approve_hitl（HITL 批准）</option>
              <option value="reject_hitl">reject_hitl（HITL 驳回）</option>
              <option value="export_report">export_report（报告导出）</option>
              <option value="toggle_skill">toggle_skill（技能配置变更）</option>
              <option value="delete_archive">delete_archive（档案软删除）</option>
            </Select>
            <Button variant="ink" size="sm" onClick={() => void loadAudit()}>
              查询审计轨迹
            </Button>
          </div>

          {auditLoading ? (
            <div className="space-y-2.5 p-5">
              <SkeletonBlock className="h-10 w-full" />
              <SkeletonBlock className="h-10 w-full" />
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
                  <tr className="border-b border-border bg-subtle font-mono text-[11px] font-medium text-secondary">
                    <th className="px-5 py-2.5">TIMESTAMP</th>
                    <th className="px-4 py-2.5">ACTOR / ROLE</th>
                    <th className="px-4 py-2.5">ACTION</th>
                    <th className="px-4 py-2.5">RESOURCE</th>
                    <th className="px-4 py-2.5">DETAIL_PAYLOAD</th>
                    <th className="px-5 py-2.5">CLIENT_IP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {auditLogs.map((log) => (
                    <tr
                      key={log.id}
                      className="transition-colors hover:bg-elevated"
                    >
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-muted tabular-nums">
                        {log.created_at.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-primary">
                          {log.username}
                        </span>{' '}
                        <Badge tone="neutral">{log.role_code}</Badge>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="accent">{log.action}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-secondary">
                        {log.resource_type}#{log.resource_id ?? '-'}
                      </td>
                      <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-secondary">
                        {JSON.stringify(log.detail_json ?? {})}
                      </td>
                      <td className="px-5 py-3 font-mono text-muted tabular-nums">
                        {log.ip_address ?? '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Tab 3: 一体化贴边分栏组织部门与 RBAC 账号工作纸页 */}
      {tab === 'org' && (
        <section className="grid grid-cols-12 overflow-hidden rounded-lg border border-border bg-surface">
          {/* 左 5 列：组织部门树（软纸底色） */}
          <div className="col-span-12 border-b border-border bg-elevated lg:col-span-5 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Building2 className="h-3.5 w-3.5 text-secondary" />
                <span>单位组织部门</span>
                <span className="font-mono text-muted tabular-nums">
                  ({departments.length})
                </span>
              </div>
              <Button
                variant="secondary"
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
              <div className="space-y-2.5 p-5">
                <SkeletonBlock className="h-12 w-full" />
                <SkeletonBlock className="h-12 w-full" />
              </div>
            ) : (
              <div className="divide-y divide-border-soft">
                {departments.map((d) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-5 py-3.5 text-sm transition-colors hover:bg-subtle/60"
                  >
                    <div>
                      <div className="font-medium text-primary">{d.dept_name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-muted tabular-nums">
                        {d.dept_code} · ID #{d.id}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setEditingDept(d);
                        setDeptCode(d.dept_code);
                        setDeptName(d.dept_name);
                        setDeptModalOpen(true);
                      }}
                    >
                      <Edit2 className="h-3.5 w-3.5" />
                      改名同步
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 右 7 列：四角色 RBAC 账号表 */}
          <div className="col-span-12 bg-surface lg:col-span-7">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-primary">
                <Users className="h-3.5 w-3.5 text-secondary" />
                <span>四角色 RBAC 账号与数据范围</span>
                <span className="font-mono text-muted tabular-nums">
                  ({users.length})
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
                  <tr className="border-b border-border bg-subtle font-mono text-[11px] font-medium text-secondary">
                    <th className="px-5 py-2.5">ACCOUNT / NAME</th>
                    <th className="px-4 py-2.5">ROLE</th>
                    <th className="px-4 py-2.5">DATA_SCOPE</th>
                    <th className="px-5 py-2.5">STATUS</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {users.map((u) => (
                    <tr
                      key={u.id}
                      className="transition-colors hover:bg-elevated"
                    >
                      <td className="px-5 py-3">
                        <div className="font-semibold text-primary">
                          {u.display_name}
                        </div>
                        <div className="font-mono text-[11px] text-muted">
                          @{u.username}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone="accent">{u.role_code}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-secondary">
                        {u.data_scope}
                      </td>
                      <td className="px-5 py-3">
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
        </section>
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
