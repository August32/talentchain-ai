import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Input, SkeletonBlock, Textarea } from '@/components/ui';
import { evaluation } from '@/services/evaluation';
import { useAuthStore } from '@/stores/authStore';
import type { EvaluationDataset, EvaluationRunAction, EvaluationRunView, PromptVersionView } from '@/types/evaluationM9';

const kind = (value: string) => value === 'frozen_model' ? '冻结模型样本（未执行模型）' : '离线非模型基线';
const state = (value: string) => ({ passed: '通过', failed: '失败', not_run: '未测', completed: '完成', cancelled: '已取消', succeeded: '完成', running: '运行中' }[value] ?? value);
export function EvaluationPanel() {
  const user = useAuthStore(s => s.user);
  const caps = useAuthStore(s => s.capabilities);
  const token = useAuthStore(s => s.token);
  const manage = user?.role_code === 'admin' || Boolean(caps?.actions.includes('operations:manage'));
  const [datasets, setDatasets] = useState<EvaluationDataset[]>([]);
  const [runs, setRuns] = useState<EvaluationRunView[]>([]);
  const [prompts, setPrompts] = useState<PromptVersionView[]>([]);
  const [selected, setSelected] = useState<EvaluationRunView | null>(null);
  const [dataset, setDataset] = useState('');
  const [version, setVersion] = useState('offline');
  const [other, setOther] = useState('');
  const [promptCode, setPromptCode] = useState('interview-evaluation');
  const [preference, setPreference] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = generation.current; setLoading(true); setError('');
    try {
      const [ds, rs, ps] = await Promise.all([evaluation.datasets(), evaluation.runs(), evaluation.prompts()]);
      if (current !== generation.current) return;
      setDatasets(ds.items); setRuns(rs.items); setPrompts(ps.items);
      setDataset(old => old || ds.items[0]?.version || '');
    } catch (e) { if (current === generation.current) { setError(e instanceof Error ? e.message : '评测服务暂不可用'); setSelected(null); setRuns([]); setDatasets([]); setPrompts([]); } }
    finally { if (current === generation.current) setLoading(false); }
  }, []);
  useEffect(() => { generation.current += 1; setSelected(null); setOther(''); setDataset(''); setNotice(''); setPreference(''); void load(); return () => { generation.current += 1; }; }, [token, load]);
  const perform = async (operation: () => Promise<unknown>) => {
    const current = generation.current; setBusy(true); setError(''); setNotice('');
    try { await operation(); if (current === generation.current) { setNotice('操作已完成；未测项与原始失败继续保留'); await load(); } }
    catch (e) { if (current === generation.current) { setError(e instanceof Error ? e.message : '评测操作失败'); setSelected(null); } }
    finally { if (current === generation.current) setBusy(false); }
  };
  const choose = async (id: number) => {
    const current = generation.current;
    try { const data = await evaluation.read(id); if (current === generation.current) { setSelected(data); setError(''); } }
    catch (e) { if (current === generation.current) { setSelected(null); setError(e instanceof Error ? e.message : '记录不可用'); } }
  };
  const action = (value: EvaluationRunAction['action']) => void perform(async () => {
    if (!selected) return;
    if (value === 'export') return evaluation.export(selected.id);
    const otherId = Number(other);
    if (value === 'compare' && (!Number.isSafeInteger(otherId) || otherId <= 0)) throw new Error('请选择比较运行');
    const current = generation.current;
    const result = await evaluation.action(selected.id, { action: value, ...(value === 'compare' ? { other_run_id: otherId } : {}) });
    if (current === generation.current) setSelected(result);
  });
  return <section className="space-y-4 rounded-xl border border-border bg-surface p-5" aria-label="AI评测管理">
    <div className="flex items-center justify-between gap-3"><div><h1 className="text-xl font-semibold text-primary">AI 运维与轻量评测</h1><p className="mt-1 text-sm text-secondary">仅执行离线非模型检查。冻结样本只登记未测，不调用付费模型；模板偏好不替换生产提示词。</p></div><Button variant="secondary" onClick={() => void load()} disabled={busy}>刷新评测</Button></div>
    {error && <p role="alert" className="rounded-lg border border-border bg-status-danger-bg p-3 text-xs font-medium text-status-danger">{error}</p>}{notice && <p role="status" className="text-sm text-accent">{notice}</p>}
    {loading ? <SkeletonBlock className="h-24" /> : <>
      <div className="grid grid-cols-2 gap-4"><section className="space-y-3 rounded-lg border border-border p-4"><h2 className="font-semibold">样本版本与执行范围</h2>{datasets.length === 0 && <p className="text-muted">尚无可用样本清单</p>}{datasets.map(d => <div key={d.version} className="rounded-lg bg-elevated p-3 text-sm"><strong>{d.version}</strong><p>{kind(d.kind)} · 总数 {d.case_count} · {d.frozen ? '冻结只读' : '版本化基线'}</p><p className="break-all text-xs text-muted">摘要 {d.manifest_hash}</p></div>)}
      {manage && <><select aria-label="评测集版本" value={dataset} onChange={e => setDataset(e.target.value)} className="w-full rounded-lg border border-border bg-surface p-2">{datasets.map(d => <option key={d.version} value={d.version}>{d.version} · {kind(d.kind)}</option>)}</select><Input aria-label="模型版本标记" value={version} onChange={e => setVersion(e.target.value)} placeholder="版本标记，不执行模型" /><Button disabled={busy || !dataset} onClick={() => void perform(async () => { const current = generation.current; const result = await evaluation.create({ dataset_version: dataset, model_version: version, budget_limit: '0' }); if (current === generation.current) setSelected(result); })}>创建零费用评测记录</Button></>}
      </section><section className="space-y-3 rounded-lg border border-border p-4"><h2 className="font-semibold">评测偏好版本</h2><p className="text-xs text-secondary">只保存评测偏好版本，不执行模型、不覆盖业务模板。</p>{prompts.map(p => <details key={p.id}><summary className="cursor-pointer text-sm">{p.code} · v{p.version_no} · {p.status}</summary><p className="whitespace-pre-wrap text-sm">{p.preference}</p><p className="break-all text-xs text-muted">摘要 {p.template_hash}</p></details>)}{manage && <><Input aria-label="偏好模板编号" value={promptCode} onChange={e => setPromptCode(e.target.value)} /><Textarea aria-label="评测偏好" value={preference} onChange={e => setPreference(e.target.value)} placeholder="记录评测关注点，不包含个人敏感材料" /><Button disabled={busy || !promptCode.trim() || !preference.trim()} onClick={() => void perform(async () => { const current = generation.current; await evaluation.prompt({ code: promptCode.trim(), preference: preference.trim() }); if (current === generation.current) setPreference(''); })}>保存偏好新版本</Button></>}</section></div>
      <section className="space-y-3"><h2 className="font-semibold">运行趋势与追踪</h2>{runs.length === 0 ? <p className="text-muted">暂无评测运行记录</p> : <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">运行 / 版本</th><th className="p-2">状态</th><th className="p-2">总数 / 已执行 / 通过 / 失败 / 未测</th><th className="p-2">费用 / 外部调用</th><th className="p-2">详情</th></tr></thead><tbody>{runs.map(r => <tr key={r.id} className="border-t border-border"><td className="p-2">#{r.id} · {r.dataset_version}<p className="text-xs text-muted">{r.model_version} / {r.prompt_version}</p></td><td className="p-2">{state(r.status)}</td><td className="p-2 tabular-nums">{r.total} / {r.executed} / {r.passed} / {r.failed} / {r.untested}</td><td className="p-2 tabular-nums">{r.cost ?? '0'} {r.currency ?? 'CNY'} / {r.external_calls ?? 0} 次</td><td className="p-2"><Button variant="secondary" onClick={() => void choose(r.id)}>查看 {r.id}</Button></td></tr>)}</tbody></table></div>}</section>
    </>}
    {selected && <section className="space-y-3 rounded-lg border border-border bg-elevated p-4" aria-label="评测运行详情"><h2 className="font-semibold">运行 #{selected.id} · {kind(selected.kind)}</h2><Badge>{state(selected.status)}</Badge><p>总数 {selected.total} · 已执行 {selected.executed} · 通过 {selected.passed} · 失败 {selected.failed} · 未测 {selected.untested}</p><p className="text-sm">费用 {selected.cost ?? '0'} {selected.currency ?? 'CNY'} · 外部调用 {selected.external_calls ?? 0} 次</p><p className="text-xs text-muted">模型 {selected.model_version} · 模板 {selected.prompt_version} · 索引 {selected.index_version} · 代码 {selected.code_version}</p>{selected.limitations?.map(t => <p className="text-sm text-secondary" key={t}>{t}</p>)}
      {manage && <div className="flex flex-wrap items-center gap-3"><Button variant="secondary" disabled={busy} onClick={() => action('replay')}>重放失败项</Button><select aria-label="比较运行" className="rounded-lg border border-border bg-surface p-2" value={other} onChange={e => setOther(e.target.value)}><option value="">选择比较版本</option>{runs.filter(r => r.id !== selected.id).map(r => <option key={r.id} value={r.id}>#{r.id} · {r.model_version} / {r.prompt_version}</option>)}</select><Button variant="secondary" disabled={busy || !other} onClick={() => action('compare')}>比较版本</Button><Button variant="secondary" disabled={busy} onClick={() => action('export')}>导出评测记录</Button><Button variant="secondary" disabled={busy || !['running', 'queued'].includes(selected.status)} onClick={() => action('cancel')}>停止运行</Button></div>}
      {selected.compared_to && <div><h3 className="font-medium">与运行 #{selected.compared_to} 的差异</h3>{selected.differences?.length ? selected.differences.map((d, i) => <p key={i} className="text-xs">{Object.entries(d).map(([k,v]) => `${k}: ${String(v)}`).join(' · ')}</p>) : <p className="text-sm text-muted">本次比较未发现差异，不代表未测项通过。</p>}</div>}
      <div className="max-h-64 space-y-2 overflow-auto">{selected.results?.map(r => <div key={`${r.case_id}-${r.attempt_no}`} className="rounded-lg bg-surface p-3 text-sm"><strong>{r.case_id}</strong> · {state(r.status)} · 尝试 {r.attempt_no}<p className="text-secondary">{r.reason ?? '无附加说明'}</p></div>)}</div>
    </section>}
  </section>;
}
