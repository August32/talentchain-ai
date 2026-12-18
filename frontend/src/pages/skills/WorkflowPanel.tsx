import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Input, SkeletonBlock } from '@/components/ui';
import { workflows } from '@/services/skills';
import { useAuthStore } from '@/stores/authStore';
import type { SkillComponentOut } from '@/types';
import type { WorkflowAction, WorkflowCreate, WorkflowRunView, WorkflowView } from '@/types/workflowsM8';

const LABELS = { talent_monthly: '人才月报', department_training: '部门培养草稿', policy_impact: '制度变更影响' };
const STATES: Record<string, string> = { pending: '未测试', untested: '未测试', draft: '草稿', published: '已发布', disabled: '已停用', passed: '测试通过', succeeded: '已完成', failed: '失败', queued: '排队中', running: '运行中', dispatching: '已发送，等待对账', unknown: '结果未知，请对账' };
export function WorkflowPanel({ skills }: { skills: SkillComponentOut[] }) {
  const user = useAuthStore(s => s.user);
  const caps = useAuthStore(s => s.capabilities);
  const nonce = useAuthStore(s => s.sessionNonce);
  const canManage = user?.role_code === 'admin' || Boolean(caps?.actions.some(a => a === 'skills:manage' || a === 'skills.manage'));
  const [rows, setRows] = useState<WorkflowView[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState<WorkflowView | null>(null);
  const [action, setAction] = useState<WorkflowAction['action']>('test');
  const [target, setTarget] = useState('');
  const [talents, setTalents] = useState('');
  const [policies, setPolicies] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [runId, setRunId] = useState('');
  const [run, setRun] = useState<WorkflowRunView | null>(null);
  const [code, setCode] = useState<WorkflowCreate['code']>('talent_monthly');
  const [skill, setSkill] = useState('');
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const epoch = useRef(0);
  const available = skills.filter(s => s.provider_type === 'dify');
  const load = useCallback(async () => {
    const version = epoch.current;
    setLoading(true); setError('');
    try { const result = await workflows.list(); if (version === epoch.current) setRows(result.items); }
    catch (e) { if (version === epoch.current) { setRows([]); setSelected(null); setRun(null); setError(e instanceof Error ? e.message : '流程服务暂不可用'); } }
    finally { if (version === epoch.current) setLoading(false); }
  }, []);
  useEffect(() => {
    epoch.current += 1;
    setRows([]); setSelected(null); setRun(null); setRunId(''); setNotice(''); setError('');
    setConfirmed(false); setTalents(''); setPolicies(''); setSkill(''); setReference(''); setReason(''); setBusy(false); setAction('run');
    void load();
    return () => { epoch.current += 1; };
  }, [nonce, load]);
  const ids = (value: string) => {
    const list = value.trim() ? value.split(/[,，\s]+/).map(Number) : [];
    if (list.length > 20 || list.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('对象编号须为正整数，最多20个');
    return [...new Set(list)];
  };
  const inspect = async (id: number) => {
    const version = epoch.current;
    try { const value = await workflows.run(id); if (version === epoch.current) { setRun(value); setRunId(String(id)); } }
    catch (e) { if (version === epoch.current) { setRun(null); setError(e instanceof Error ? e.message : '运行记录不可用'); } }
  };
  const submit = async () => {
    if (!selected) return;
    const version = epoch.current;
    setBusy(true); setError(''); setNotice('');
    try {
      const body: WorkflowAction = { action, expected_version: selected.version_no, confirmed };
      if (action === 'rollback') { const id = Number(target); if (!Number.isSafeInteger(id) || id <= 0) throw new Error('请选择回退版本'); body.target_version_id = id; }
      if (action === 'run' || action === 'test') {
        body.talent_ids = ids(talents); body.policy_version_ids = ids(policies);
        if (selected.code === 'talent_monthly') body.scope = { metric: 'structure', population: 'active', dimension: 'department' };
      }
      if (action === 'reconcile') { const id = Number(runId); if (!Number.isSafeInteger(id) || id <= 0) throw new Error('请输入原运行编号'); body.task_id = id; }
      const value = await workflows.action(selected.id, body, crypto.randomUUID());
      if (version !== epoch.current) return;
      setNotice(STATES[value.status] ?? value.status); setSelected(value.workflow); setConfirmed(false);
      if (value.task_id) await inspect(value.task_id);
      await load();
    } catch (e) { if (version === epoch.current) { setError(e instanceof Error ? e.message : '流程操作失败'); setRun(null); } }
    finally { if (version === epoch.current) setBusy(false); }
  };
  const create = async () => {
    const version = epoch.current;
    setBusy(true); setError('');
    try {
      await workflows.create({ code, skill_code: skill, workflow_ref: reference.trim(), reason: reason.trim() }, crypto.randomUUID());
      if (version === epoch.current) { setReference(''); setReason(''); setNotice('新版本已保存，测试通过后方可发布'); await load(); }
    } catch (e) { if (version === epoch.current) setError(e instanceof Error ? e.message : '保存版本失败'); }
    finally { if (version === epoch.current) setBusy(false); }
  };
  const needsConfirmation = ['publish', 'disable', 'rollback'].includes(action);
  return <section className="space-y-4 rounded-xl border border-border bg-surface p-5" aria-label="流程版本管理">
    <div className="flex items-center justify-between gap-3"><div><h2 className="font-semibold text-primary">流程版本与运行</h2><p className="mt-1 text-xs text-secondary">扩展服务离线不影响核心业务。所有输出仅为草稿，敏感操作仍需独立审批。</p></div><Button variant="secondary" onClick={() => void load()} disabled={busy}>刷新流程</Button></div>
    {error && <p role="alert" className="rounded-lg border border-border bg-status-danger-bg p-3 text-xs font-medium text-status-danger">{error}</p>}
    {notice && <p role="status" className="text-sm text-accent">{notice}</p>}
    {loading ? <SkeletonBlock className="h-20" /> : rows.length === 0 ? <p className="text-sm text-muted">暂无可用流程版本，请先完成隔离流程绑定。</p> : <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">流程</th><th className="p-2">版本</th><th className="p-2">测试 / 发布</th><th className="p-2">操作</th></tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t border-border"><td className="p-2 font-medium text-primary">{LABELS[row.code]}</td><td className="p-2 font-mono text-xs text-secondary tabular-nums">v{row.version_no} · #{row.id}</td><td className="p-2"><div className="flex flex-wrap items-center gap-1.5"><Badge tone={['passed', 'succeeded'].includes(row.test_status) ? 'success' : 'neutral'}>{STATES[row.test_status] ?? row.test_status}</Badge><Badge tone={row.publish_status === 'published' ? 'accent' : row.publish_status === 'disabled' ? 'danger' : 'warning'}>{STATES[row.publish_status] ?? row.publish_status}</Badge></div></td><td className="p-2"><Button size="sm" variant="secondary" onClick={() => { setSelected(row); setConfirmed(false); setError(''); }}>管理 {row.id}</Button></td></tr>)}</tbody></table></div>}
    {selected && <div className="space-y-3 rounded-lg border border-border bg-elevated p-4">
      <h3 className="font-semibold">{LABELS[selected.code]} · v{selected.version_no}</h3>
      <div className="flex flex-wrap items-center gap-3"><label>流程动作 <select aria-label="流程动作" className="rounded border border-border bg-surface p-2" value={action} onChange={e => { setAction(e.target.value as WorkflowAction['action']); setConfirmed(false); }}>{(canManage ? ['test', 'publish', 'disable', 'rollback', 'run', 'reconcile'] : ['run', 'reconcile']).map(a => <option key={a} value={a}>{{ test: '隔离测试', publish: '发布版本', disable: '停用版本', rollback: '回退版本', run: '运行流程', reconcile: '核对原运行' }[a]}</option>)}</select></label>
        {(action === 'run' || action === 'test') && <><Input aria-label="人才编号" placeholder="人才编号，逗号分隔" value={talents} onChange={e => setTalents(e.target.value)} /><Input aria-label="制度版本编号" placeholder="制度版本编号，逗号分隔" value={policies} onChange={e => setPolicies(e.target.value)} /></>}
        {action === 'rollback' && <select aria-label="回退到版本" value={target} onChange={e => setTarget(e.target.value)} className="rounded border border-border bg-surface p-2"><option value="">选择同流程历史版本</option>{rows.filter(r => r.code === selected.code && r.id !== selected.id).map(r => <option key={r.id} value={r.id}>v{r.version_no} · #{r.id}</option>)}</select>}
        {needsConfirmation && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />确认此平台流程变更，旧运行仍保留原版本</label>}
        <Button onClick={() => void submit()} disabled={busy || (action === 'publish' && !['passed', 'succeeded'].includes(selected.test_status)) || (needsConfirmation && !confirmed) || (!canManage && action !== 'run' && action !== 'reconcile')}>{busy ? '正在处理…' : '执行流程动作'}</Button></div>
    </div>}
    <div className="flex flex-wrap items-center gap-2.5"><Input aria-label="运行编号" className="max-w-xs" placeholder="输入运行编号查原版本" value={runId} onChange={e => setRunId(e.target.value)} /><Button size="sm" variant="secondary" className="shrink-0 whitespace-nowrap" disabled={busy || !Number.isSafeInteger(Number(runId)) || Number(runId) <= 0} onClick={() => void inspect(Number(runId))}>查询运行</Button></div>
    {run && <div className="space-y-2 rounded-lg bg-elevated p-4" aria-label="流程运行详情"><Badge>{STATES[run.status] ?? run.status}</Badge><p>{LABELS[run.code]} · 原版本 v{run.version_no} · #{run.workflow_version_id}</p><p className="text-xs text-muted">外部运行编号：{run.external_run_id ?? '尚未取得，结果未知时请先核对，不要重复发起'}</p>{run.limitations?.map(t => <p key={t} className="text-sm text-secondary">{t}</p>)}{run.output && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs">{JSON.stringify(run.output, null, 2)}</pre>}</div>}
    {canManage && <details className="rounded-lg border border-border p-3"><summary className="cursor-pointer font-medium">登记新流程版本</summary><div className="mt-3 flex flex-wrap items-center gap-3"><select aria-label="流程类型" value={code} onChange={e => setCode(e.target.value as WorkflowCreate['code'])} className="rounded border border-border bg-surface p-2">{Object.entries(LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select aria-label="已注册扩展技能" value={skill} onChange={e => setSkill(e.target.value)} className="rounded border border-border bg-surface p-2"><option value="">选择已注册扩展技能</option>{available.map(s => <option key={s.skill_code} value={s.skill_code}>{s.skill_name}</option>)}</select><Input aria-label="流程绑定引用" value={reference} onChange={e => setReference(e.target.value)} placeholder="已配置的隔离流程引用" /><Input aria-label="登记原因" value={reason} onChange={e => setReason(e.target.value)} placeholder="登记原因" /><Button disabled={busy || !skill || !reference.trim() || !reason.trim()} onClick={() => void create()}>保存新版本</Button></div></details>}
  </section>;
}
