import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, EmptyState, ErrorState, Input, Select, SkeletonBlock, Textarea, cn } from '@/components/ui';
import { chatAndKbApi, matchingApi, talentApi, trainingApi } from '@/services/api';
import { apiRequest, buildApiPath, sessionSignal } from '@/services/apiClient';
import { versions, type RestoreReceipt, type VersionList } from '@/services/versions';
import { useAuthStore } from '@/stores/authStore';

interface EntityOption {
  id: number;
  label: string;
}

const card = 'rounded-xl border border-border bg-surface p-5 shadow-island';
const kinds: Record<string, string> = { archive: '人才档案', position: '岗位模型', weights: '匹配权重', policy: '制度文件', course: '培训课程' };
const names: Record<string, string> = { full_name: '姓名', phone: '电话', email: '邮箱', birth_year: '出生年份', highest_education: '学历', work_years: '工作年限', talent_level: '能力等级', new_level: '拟调整等级', person_status: '人员状态', dept_id: '部门编号', dept_name: '部门', job_id: '岗位编号', job_name: '岗位', target_headcount: '目标编制', min_education: '最低学历', min_work_years: '最低工作年限', jd_raw_text: '岗位说明', skill_fit: '技能权重', experience_fit: '经历权重', assessment_fit: '测评权重', vector_score: '语义权重', doc_title: '制度标题', visibility_level: '可见级别', course_title: '课程标题', course_summary: '课程摘要' };
const AUDIT_ACTION_LABELS: Record<string, string> = {
  access_denied: '访问拒绝',
  login: '账号登录',
  approve_hitl: '审批通过',
  reject_hitl: '审批驳回',
  export_report: '导出报告',
  toggle_skill: '技能开关调整',
  quality_scan: '质量巡检',
  quality_draft: '质量修复草稿',
};
const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  talent: '人才档案',
  talent_archive: '人才档案',
  policy: '企业制度',
  approval: '审批单',
  skill: 'AI 技能',
  quality: '数据质量',
  assistant: '全局助手',
};
const problem = (e: unknown) => e instanceof Error ? e.message : '服务暂不可用';
function display(value: unknown): string {
  if (value == null) return '未提供或按权限隐藏';
  if (Array.isArray(value)) return value.map(display).join('、');
  if (typeof value === 'object') return Object.entries(value).map(([k, v]) => `${names[k] ?? '项目'}：${display(v)}`).join('；');
  return String(value);
}
export function VersionAuditWorkspace({ legacy }: { legacy: ReactNode }) {
  const caps = useAuthStore(s => s.capabilities);
  const token = useAuthStore(s => s.token);
  return <Session key={token} legacy={legacy} caps={caps} />;
}
function Session({ legacy, caps }: { legacy: ReactNode; caps: ReturnType<typeof useAuthStore.getState>['capabilities'] }) {
  const options = Object.keys(kinds).filter(k => caps?.features.includes('versions:' + k));
  const hasAudit = Boolean(caps?.features.includes('audit:v1'));
  const hasTasks = Boolean(caps?.features.includes('tasks'));
  const canManageOps = Boolean(
    caps?.features.includes('admin:operations') ||
    caps?.actions.includes('backups:manage') ||
    caps?.actions.includes('operations:manage'),
  );
  const [params, setParams] = useSearchParams();
  const [localTab, setTab] = useState<'versions' | 'audit' | 'tasks'>(
    hasTasks ? 'tasks' : options.length ? 'versions' : hasAudit ? 'audit' : 'tasks',
  );
  const isEvalView = params.get('view') === 'evaluation';
  const tab = isEvalView ? 'tasks' : localTab;
  return <div className="min-w-0 space-y-4">
    <div className={cn(card, 'flex flex-wrap items-center justify-between gap-4')}>
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-primary">
          {canManageOps || hasAudit ? '任务运维、版本追溯与审计' : '任务中心与版本追溯'}
        </h1>
        <p className="mt-1 text-xs text-secondary">
          {canManageOps || hasAudit
            ? '统一管理后台运行任务、历史版本对照恢复与全链路安全审计；恢复操作始终保留原历史并先建草稿。'
            : '跟踪本人提交的后台任务进度（如简历解析、导出与版本恢复），并可查阅授权业务对象的历史版本差异。'}
        </p>
      </div>
      <div className="tabs-optical-track inline-flex flex-wrap items-center gap-1 rounded-xl p-1">
        {hasTasks && (
          <Button size="sm" variant={tab === 'tasks' && !isEvalView ? 'primary' : 'ghost'} onClick={() => { setParams({}); setTab('tasks'); }}>
            {canManageOps ? '运行任务' : '我的任务'}
          </Button>
        )}
        {options.length > 0 && (
          <Button size="sm" variant={tab === 'versions' && !isEvalView ? 'primary' : 'ghost'} onClick={() => { setParams({}); setTab('versions'); }}>
            版本比较
          </Button>
        )}
        {hasAudit && (
          <Button size="sm" variant={tab === 'audit' && !isEvalView ? 'primary' : 'ghost'} onClick={() => { setParams({}); setTab('audit'); }}>
            审计与报告
          </Button>
        )}
        {hasTasks && canManageOps && (
          <Button size="sm" variant={isEvalView ? 'primary' : 'ghost'} onClick={() => setParams({ view: 'evaluation' })}>
            AI评测管理
          </Button>
        )}
      </div>
    </div>
    {tab === 'tasks' ? legacy : tab === 'audit' ? <Audit /> : <History options={options} />}
  </div>;
}
function History({ options }: { options: string[] }) {
  const token = useAuthStore((s) => s.token);
  const [kind, setKind] = useState(options[0] ?? 'archive');
  const [objectId, setObjectId] = useState('');
  const [data, setData] = useState<VersionList | null>(null);
  const [before, setBefore] = useState(''); const [after, setAfter] = useState('');
  const [changes, setChanges] = useState<Array<{field: string; before: unknown; after: unknown}> | null>(null);
  const [reason, setReason] = useState(''); const [receipt, setReceipt] = useState<RestoreReceipt | null>(null);
  const [busy, setBusy] = useState(false);
  const [hint, setHint] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const intents = useRef(new Map<string, string>()); const generation = useRef(0);
  const navigate = useNavigate();

  function reset() {
    generation.current++;
    setData(null);
    setChanges(null);
    setReceipt(null);
    setHint('');
    setError('');
    setNotice('');
  }

  // 加载当前对象类型下授权可见的实体下拉清单，免去人工记忆主键编号
  const entityOptionsQuery = useQuery<EntityOption[]>({
    queryKey: ['version-entity-options', token, kind],
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }): Promise<EntityOption[]> => {
      try {
        if (kind === 'archive') {
          const res = await talentApi.list({ page: 1, page_size: 50 }, signal);
          return (res.items ?? []).map((t) => ({
            id: t.id,
            label: `${t.full_name} · ${t.job_name ?? t.dept_name ?? '人才档案'}（#${t.id}）`,
          }));
        }
        if (kind === 'position' || kind === 'weights') {
          const rows = await matchingApi.listPositions();
          return rows.map((p) => ({
            id: p.id,
            label: `${p.job_name}（#${p.id}）`,
          }));
        }
        if (kind === 'course') {
          const rows = await trainingApi.listCourses();
          return rows.map((c) => ({
            id: c.id,
            label: `${c.course_title}（#${c.id}）`,
          }));
        }
        if (kind === 'policy') {
          const rows = await chatAndKbApi.listDocuments();
          return rows.map((d) => ({
            id: d.id,
            label: `${d.doc_title}（#${d.id}）`,
          }));
        }
        return [];
      } catch {
        return [];
      }
    },
  });
  const entityOptions = entityOptionsQuery.data ?? [];
  const loadingOptions = entityOptionsQuery.isPending;

  const load = useCallback(async (explicitId?: string) => {
    const rawId = (explicitId ?? objectId).trim();
    if (!Number.isSafeInteger(Number(rawId)) || Number(rawId) <= 0) {
      setError('');
      setHint('请先从下拉清单选择具体业务对象，或输入有效的正整数编号后再读取版本。');
      return;
    }
    const stamp = ++generation.current;
    setBusy(true);
    setHint('');
    setError('');
    setChanges(null);
    setReceipt(null);
    try {
      const result = await versions.list(kind, Number(rawId));
      if (stamp !== generation.current) return;
      setData(result);
      setBefore(String(result.items.at(-1)?.id ?? ''));
      setAfter(String(result.items[0]?.id ?? ''));
    } catch (e) {
      if (stamp === generation.current) {
        setData(null);
        setError(problem(e));
      }
    } finally {
      if (stamp === generation.current) setBusy(false);
    }
  }, [kind, objectId]);

  async function compare() {
    if (!data) return; setBusy(true); setHint(''); setError(''); const stamp = generation.current;
    try { const result = await versions.diff(kind, data.object_id, Number(before), Number(after)); if (stamp === generation.current) setChanges(result.changes); }
    catch (e) { if (stamp === generation.current) { setData(null); setChanges(null); setError(problem(e)); } }
    finally { if (stamp === generation.current) setBusy(false); }
  }
  async function restore() {
    if (!data || !reason.trim()) { setError(''); setHint('请先填写恢复原因后再创建恢复草稿。'); return; }
    const fingerprint = JSON.stringify([kind, before, reason, data.row_version]);
    const key = intents.current.get(fingerprint) ?? crypto.randomUUID(); intents.current.set(fingerprint, key);
    setBusy(true); setHint(''); setError(''); const stamp = generation.current;
    try { const result = await versions.restore(kind, Number(before), reason, data.row_version, key);
      if (stamp === generation.current) { setReceipt(result); setNotice(result.approval_ids.length ? '恢复草稿已进入审批，原业务数据尚未改变。' : '恢复草稿已建立，请核对差异后确认应用。'); }
    } catch (e) { if (stamp === generation.current) { setData(null); setReceipt(null); setError(problem(e)); } }
    finally { if (stamp === generation.current) setBusy(false); }
  }
  async function apply() {
    if (!data || !receipt) return; setBusy(true); setHint(''); setError('');
    try { await versions.apply(receipt.task_id, data.row_version); await load(); setNotice('已恢复为新版本，原历史保留。'); }
    catch (e) { setReceipt(null); setData(null); setError(problem(e)); } finally { setBusy(false); }
  }
  return <section className={cn(card, 'space-y-4')}>
    <div className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
        <span>对象类型</span>
        <Select aria-label="版本对象类型" className="min-w-40" value={kind} onChange={e => { reset(); setObjectId(''); setKind(e.target.value); }}>{options.map(k => <option key={k} value={k}>{kinds[k]}</option>)}</Select>
      </label>
      {entityOptions.length > 0 && (
        <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
          <span>快速选择{kinds[kind] ?? '业务对象'}</span>
          <Select
            aria-label="快速选择业务对象"
            className="min-w-64"
            value={entityOptions.some((o) => String(o.id) === objectId.trim()) ? objectId.trim() : ''}
            onChange={(e) => {
              const nextId = e.target.value;
              reset();
              setObjectId(nextId);
              if (nextId) void load(nextId);
            }}
          >
            <option value="">请选择{kinds[kind] ?? '业务对象'}…</option>
            {entityOptions.map((item) => (
              <option key={item.id} value={String(item.id)}>
                {item.label}
              </option>
            ))}
          </Select>
        </label>
      )}
      <label className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
        <span>{entityOptions.length > 0 ? '或直接输入编号' : '业务对象编号'}</span>
        <Input
          aria-label="版本业务对象编号"
          className="w-40 font-mono tabular-nums"
          placeholder={loadingOptions ? '加载清单中…' : '例如 1'}
          value={objectId}
          onChange={e => { reset(); setObjectId(e.target.value); }}
          onKeyDown={e => { if (e.key === 'Enter') void load(); }}
        />
      </label>
      <Button className="shrink-0 whitespace-nowrap" disabled={busy} onClick={() => void load()}>读取版本</Button>
    </div>
    {hint && (
      <div
        role="status"
        className="flex items-center gap-2 rounded-xl border border-border bg-status-warning-bg px-4 py-2.5 text-xs font-medium text-status-warning"
      >
        <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{hint}</span>
      </div>
    )}
    {busy && <SkeletonBlock className="h-20" />}
    {error && <ErrorState title="版本记录加载失败" message={error} onRetry={() => void load()} />}
    {!data && !error && !busy && (
      <EmptyState
        title="选择需要追溯的业务对象"
        description={
          entityOptions.length > 0
            ? `从上方下拉清单选择任意${kinds[kind] ?? '业务对象'}（或输入对象编号），即可对比历次修改快照并发起安全恢复草稿。`
            : '填写档案、岗位或制度编号，查看当前有权访问的历史版本。'
        }
      />
    )}
    {data && <><p className="text-sm text-secondary">共 {data.items.length} 个可见版本 · 当前对象版本 {data.row_version}</p>
      {!data.items.length ? <EmptyState title="尚无版本记录" description="后续业务更新会自动保留快照，不会补造未知的历史。" /> : <>
        <div className="flex flex-wrap items-end gap-3">
          {([['before', '历史版本'], ['after', '对照版本']] as const).map(([which, label]) => (
            <label key={which} className="flex flex-col gap-1.5 text-xs font-medium text-secondary">
              <span>{label}</span>
              <Select aria-label={label} value={which === 'before' ? before : after} onChange={e => { setChanges(null); setReceipt(null); if (which === 'before') setBefore(e.target.value); else setAfter(e.target.value); }}>{data.items.map(v => <option key={v.id} value={v.id}>v{v.version_no} · {new Date(v.valid_from).toLocaleString('zh-CN')}</option>)}</Select>
            </label>
          ))}
          <Button className="shrink-0 whitespace-nowrap" variant="secondary" disabled={busy} onClick={() => void compare()}>比较差异</Button>
        </div>
        {changes && <div className="overflow-auto rounded-lg border border-border"><table className="w-full text-left text-sm"><thead className="bg-elevated/70"><tr className="border-b border-border text-xs font-semibold text-secondary"><th className="p-3">字段</th><th className="p-3">历史版本</th><th className="p-3">对照版本</th></tr></thead><tbody className="divide-y divide-border">{changes.map(c => <tr key={c.field}><th className="p-3 font-medium text-primary">{names[c.field] ?? '业务属性'}</th><td className="max-w-md whitespace-pre-wrap break-words p-3 text-secondary">{display(c.before)}</td><td className="max-w-md whitespace-pre-wrap break-words p-3 font-medium text-primary">{display(c.after)}</td></tr>)}</tbody></table>{changes.length === 0 && <p className="p-3 text-sm text-secondary">当前可见字段没有差异。</p>}</div>}
        {data.can_restore && <div className="space-y-3 border-t border-border pt-4"><Textarea aria-label="恢复原因" value={reason} onChange={e => { setHint(''); setReason(e.target.value); }} placeholder="请说明恢复原因；将使用左侧选定的历史版本创建草稿" /><Button disabled={busy} onClick={() => void restore()}>创建恢复草稿</Button></div>}
        {receipt && <div className="flex items-center gap-3 rounded-lg bg-subtle p-4"><span className="text-sm text-primary">恢复任务 #{receipt.task_id}</span>{receipt.approval_ids.length ? <Button variant="secondary" onClick={() => navigate(`/approvals?approval_id=${receipt.approval_ids[0]}`)}>查看恢复审批</Button> : <Button disabled={busy} onClick={() => void apply()}>确认恢复为新版本</Button>}</div>}
      </>}
    </>}{notice && <p role="status" className="text-sm text-secondary">{notice}</p>}</section>;
}
interface Trace { request_id: string; business: Array<{id: number; action: string; resource_type: string; created_at: string}>; model_calls: Array<{id: number; model_name: string; status: string; latency_ms: number; prompt_tokens: number; completion_tokens: number}> }
function Audit() {
  const [id, setId] = useState(''); const [trace, setTrace] = useState<Trace | null>(null);
  const [alerts, setAlerts] = useState<Array<{kind: string; message: string; count: number}>>([]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState(''); const [notice, setNotice] = useState('');
  const intent = useRef<{key: string; start: string; end: string} | null>(null);
  async function query() { setBusy(true); setError(''); try { const [data, warnings] = await Promise.all([
    apiRequest<Trace>(`/admin/traces/${encodeURIComponent(id)}`), apiRequest<{items: typeof alerts}>('/admin/alerts')]);
    setTrace(data); setAlerts(warnings.items);
  } catch (e) { setTrace(null); setAlerts([]); setError(problem(e)); } finally { setBusy(false); } }
  async function report() {
    setBusy(true); setError('');
    if (!intent.current) { const end = new Date(); intent.current = { key: crypto.randomUUID(), end: end.toISOString(), start: new Date(end.getTime() - 7 * 86400000).toISOString() }; }
    try { const plan = intent.current; const result = await apiRequest<{download_url: string}>('/admin/audit-reports', {
      method: 'POST', idempotencyKey: plan.key, query: { start_time: plan.start, end_time: plan.end } });
      const token = useAuthStore.getState().token;
      const response = await fetch(buildApiPath(result.download_url), { headers: { Authorization: `Bearer ${token}` }, signal: sessionSignal() });
      if (!response.ok || !(response.headers.get('content-type') ?? '').includes('wordprocessingml')) throw new Error('报告下载未通过权限或格式核验，请重试。');
      const url = URL.createObjectURL(await response.blob()); const link = document.createElement('a'); link.href = url; link.download = '业务审计报告.docx'; link.click(); URL.revokeObjectURL(url); setNotice('已下载脱敏审计报告。');
    } catch (e) { setTrace(null); setAlerts([]); setError(problem(e)); } finally { setBusy(false); }
  }
  return <section className={cn(card, 'space-y-4')}>
    <div>
      <h2 className="text-base font-semibold text-primary">请求追踪与异常报告</h2>
      <p className="mt-1 text-xs text-secondary">按请求追踪编号串联业务访问日志与模型调用元数据，支持导出近 7 天脱敏合规报告。</p>
    </div>
    <div className="flex flex-wrap items-center gap-3">
      <Input className="min-w-64 flex-1 font-mono text-xs" aria-label="审计请求标识" value={id} onChange={e => { setId(e.target.value); setTrace(null); }} placeholder="输入请求追踪编号（如 trace-xxx）" />
      <Button className="shrink-0 whitespace-nowrap" disabled={busy || !id.trim()} onClick={() => void query()}>查询链路</Button>
      <Button className="shrink-0 whitespace-nowrap" variant="secondary" disabled={busy} onClick={() => void report()}>下载近7天审计报告</Button>
    </div>
    {busy && <SkeletonBlock className="h-20" />}{error && <ErrorState title="审计链路查询失败" message={error} />}
    {alerts.map(a => <p key={a.kind} className="rounded-lg border border-border bg-status-warning-bg px-3.5 py-2.5 text-xs font-medium text-status-warning">{a.message} · {a.count} 条</p>)}
    {trace ? <div className="space-y-4">
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-primary">业务访问与操作 · {trace.business.length} 条</h3>
        <div className="divide-y divide-border rounded-lg border border-border">
          {trace.business.map(r => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <div className="flex items-center gap-2">
                <Badge tone={r.action === 'access_denied' ? 'danger' : 'accent'}>
                  {AUDIT_ACTION_LABELS[r.action] ?? r.action}
                </Badge>
                <span className="font-medium text-primary">{AUDIT_RESOURCE_LABELS[r.resource_type] ?? r.resource_type}</span>
              </div>
              <span className="font-mono text-muted tabular-nums">{new Date(r.created_at).toLocaleString('zh-CN')}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-primary">模型调用 · {trace.model_calls.length} 条</h3>
        <div className="divide-y divide-border rounded-lg border border-border">
          {trace.model_calls.map(r => (
            <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs">
              <div className="flex items-center gap-2">
                <span className="font-mono font-semibold text-primary">{r.model_name}</span>
                <Badge tone={r.status === 'success' ? 'success' : r.status === 'error' ? 'danger' : 'warning'}>{r.status}</Badge>
              </div>
              <span className="font-mono text-secondary tabular-nums">{r.latency_ms}ms · 输入 {r.prompt_tokens} / 输出 {r.completion_tokens} 字词</span>
            </div>
          ))}
        </div>
      </div>
    </div> : !busy && !error && <EmptyState title="按请求标识串联业务与模型记录" description="原始敏感正文和上游错误内容不会显示在审计链路或报告中。" />}
    {notice && <p role="status" className="text-xs text-accent">{notice}</p>}
  </section>;
}
