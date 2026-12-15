import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Badge, Button, EmptyState, ErrorState, Input, Select, SkeletonBlock, Textarea, cn } from '@/components/ui';
import { reviews, type InboxItem } from '@/services/reviews';
import { useAuthStore } from '@/stores/authStore';
import type { ReviewAction, ReviewDetails } from '@/types/standard';

const labels: Record<string, string> = {
  pending: '待核准', approved: '已批准 · 待执行', rejected: '已驳回', returned: '已退回', withdrawn: '已撤回',
  superseded: '已替代', waiting: '等待前置节点', skipped: '本节点已满足', cancelled: '已取消',
  queued: '待执行', retrying: '重新执行中', succeeded: '已核验生效', failed: '执行失败 · 可重新核验',
  archive_merge: '档案合并', level_change: '等级调整', task_dispatch: '测评与培训派发',
};
const fields: Record<string, string> = {
  full_name: '姓名', phone: '电话', email: '邮箱', birth_year: '出生年份', highest_education: '学历',
  work_years: '工作年限', new_level: '拟调整等级', talent_level: '能力等级', person_status: '人员状态',
  dept_id: '部门编号', job_id: '岗位编号', talent_id: '人才编号',
};
const actionNames: Record<ReviewAction, string> = { approve: '批准当前版本', reject: '驳回', return: '退回修改', withdraw: '撤回申请' };
const card = 'rounded-xl border border-border bg-surface p-5 shadow-island';
const problem = (e: unknown) => e instanceof Error ? e.message : '暂时无法读取，请重试';
const text = (value: unknown) => value == null ? '未提供或按权限隐藏' : String(value);

export function ReviewWorkspace({ legacy }: { legacy: ReactNode }) {
  const token = useAuthStore(s => s.token);
  return <ReviewSession key={token} legacy={legacy} />;
}

function ReviewSession({ legacy }: { legacy: ReactNode }) {
  const [tab, setTab] = useState<'reviews' | 'inbox' | 'legacy'>('reviews');
  const [items, setItems] = useState<ReviewDetails[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [params] = useSearchParams();
  const [selected, setSelected] = useState<number | null>(Number(params.get('approval_id')) || null);
  const [row, setRow] = useState<ReviewDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [comment, setComment] = useState('');
  const [newLevel, setNewLevel] = useState('');
  const [edit, setEdit] = useState(false);
  const [editFields, setEditFields] = useState<Record<string, unknown>>({});
  const intents = useRef(new Map<string, string>());
  const alive = useRef(true);
  const navigate = useNavigate();
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [list, notifications] = await Promise.all([reviews.list(signal), reviews.inbox(signal)]);
      if (!alive.current || signal?.aborted) return;
      setItems(list.items); setInbox(notifications.items); setError('');
      setSelected(id => id ?? list.items[0]?.id ?? null);
    } catch (e) { if (alive.current && !signal?.aborted) { setRow(null); setItems([]); setInbox([]); setError(problem(e)); } }
    finally { if (alive.current && !signal?.aborted) setLoading(false); }
  }, []);
  useEffect(() => {
    const abort = new AbortController();
    void refresh(abort.signal);
    const timer = window.setInterval(() => void refresh(abort.signal), 10000);
    return () => { abort.abort(); window.clearInterval(timer); };
  }, [refresh]);
  useEffect(() => {
    setRow(null); setComment(''); setEdit(false); setNewLevel(''); setEditFields({});
    if (!selected) return;
    const abort = new AbortController();
    void reviews.detail(selected, abort.signal).then(data => {
      if (!abort.signal.aborted) setRow(data);
    }).catch(e => { if (!abort.signal.aborted) setError(problem(e)); });
    return () => abort.abort();
  }, [selected]);
  useEffect(() => {
    if (row) { const latest = items.find(i => i.id === row.id); if (latest) setRow(latest); }
  }, [items, row]);

  async function decide(action: ReviewAction) {
    if (!row || busy) return;
    if (['reject', 'return'].includes(action) && !comment.trim()) { setNotice('请填写退回或驳回理由。'); return; }
    if (row.status === 'returned' && action === 'approve' && !edit) {
      setNotice('请先修改草稿，再重新提交审批。'); return;
    }
    const modified = row.approval_type === 'level_change' ? (newLevel ? { new_level: newLevel } : null)
      : row.approval_type === 'archive_merge' ? { after: editFields } : editFields;
    const body = { action, review_comment: comment || null, modified_payload: edit ? modified : null };
    const fingerprint = JSON.stringify([row.id, row.row_version, body]);
    const key = intents.current.get(fingerprint) ?? crypto.randomUUID();
    intents.current.set(fingerprint, key);
    setBusy(true); setNotice('');
    try {
      const updated = await reviews.decide(row, body, key);
      if (!alive.current) return;
      setRow(updated); setEdit(false); setNewLevel('');
      setNotice(updated.draft_version > row.draft_version ? '新草稿已保存，原版投票已失效，请按节点重新审核。'
        : updated.status === 'approved' ? '审批已通过；执行状态以核验结果为准。' : '决定已受理。');
      await refresh();
    } catch (e) {
      if (!alive.current) return;
      setNotice(problem(e)); setRow(null); await refresh();
      try { const current = await reviews.detail(row.id); if (alive.current) setRow(current); } catch { /* fail closed */ }
    } finally { if (alive.current) setBusy(false); }
  }

  return <div className="min-w-0 space-y-4">
    <div className={cn(card, 'flex items-center justify-between gap-4')}>
      <div><h1 className="text-xl font-semibold text-primary">审批与收件箱</h1><p className="mt-1 text-sm text-secondary">逐节点核对，审批结果与执行结果分别确认。</p></div>
      <div className="flex gap-2">{(['reviews', 'inbox', 'legacy'] as const).map(value => <Button key={value}
        variant={tab === value ? 'primary' : 'secondary'} onClick={() => setTab(value)}>
        {{ reviews: '多级审批', inbox: '收件箱', legacy: '单步兼容待办' }[value]}</Button>)}</div>
    </div>
    {tab === 'legacy' ? legacy : loading ? <SkeletonBlock className="h-32" /> : error ? <ErrorState message={error} onRetry={() => void refresh()} /> : tab === 'inbox' ?
      <div className={card}>{inbox.length ? inbox.map(n => <div key={n.id} className="flex items-center justify-between gap-4 border-b border-border py-4">
        <div><p className="font-medium text-primary">{n.title}{!n.is_read && ' · 未读'}</p><p className="mt-1 text-sm text-secondary">{n.content}</p></div>
        <Button variant="secondary" onClick={() => { void reviews.read(n.id).then(() => refresh());
          if (n.target_type === 'approval' && n.target_id && n.link_path) { setTab('reviews'); setSelected(n.target_id); }
          else if (n.link_path?.startsWith('/') && !n.link_path.startsWith('//')) navigate(n.link_path);
        }}>{n.link_path ? '查看详情' : '标为已读'}</Button></div>) : <EmptyState title="暂无消息" description="新的待办和执行回执会显示在这里。" />}</div> :
      <div className="grid min-w-0 grid-cols-3 gap-4">
        <aside className={cn(card, 'space-y-2 self-start')}>{items.length ? items.map(item => <button key={item.id}
          className={cn('w-full rounded-lg border p-4 text-left', selected === item.id ? 'border-brand bg-subtle' : 'border-border bg-surface')}
          onClick={() => setSelected(item.id)}><p className="font-medium text-primary">{labels[item.approval_type]} #{item.id}</p>
          <p className="mt-2 text-sm text-secondary">{labels[item.status]} · 草稿 v{item.draft_version}</p></button>) :
          <EmptyState title="暂无多级审批" description="配置模板后，新申请将按节点流转；历史单步申请在兼容待办中处理。" />}</aside>
        <section className={cn(card, 'col-span-2 min-w-0 space-y-5')}>
          {!row ? <EmptyState title="选择一项审批" description="查看受控变更、节点进度和执行结果。" /> : <>
            <header className="rounded-xl bg-inverse p-5 text-on-inverse"><h2 className="text-lg font-semibold">{labels[row.approval_type]} #{row.id}</h2>
              <p className="mt-2">{row.execution_status === 'succeeded' ? '已核验生效' : labels[row.status]} · 草稿 v{row.draft_version}</p></header>
            <div className="flex flex-wrap gap-2">{row.steps.map((s, i) => <Badge key={`${s.step_no}:${s.approver_id}:${i}`}>节点 {s.step_no} · 审批人 {s.approver_id} · {labels[s.status] ?? s.status}</Badge>)}</div>
            <div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-border text-secondary"><th className="p-3">变更项</th><th className="p-3">变更前</th><th className="p-3">拟变更后</th></tr></thead>
              <tbody>{Object.keys(fields).filter(k => k in (row.before_snapshot ?? {}) || k in (row.after_snapshot ?? {})).map(k => <tr key={k} className="border-b border-border"><th className="p-3 font-medium text-primary">{fields[k]}</th><td className="p-3 text-secondary">{text(row.before_snapshot?.[k])}</td><td className="p-3 text-primary">{text(row.after_snapshot?.[k])}</td></tr>)}</tbody></table></div>
            {row.task_id && <p role="status" className="rounded-lg bg-subtle p-4 text-sm text-primary">执行任务 #{row.task_id}：{labels[row.execution_status ?? 'queued'] ?? '正在核验'}。只有“已核验生效”表示业务已更新。</p>}
            {row.actions.length > 0 && <div className="space-y-3 border-t border-border pt-4">
              {row.status !== 'approved' && (row.approval_type === 'level_change' || Object.keys(row.edit_fields ?? {}).length > 0) && <><Button variant="secondary" onClick={() => { setEdit(!edit); setEditFields(row.edit_fields ?? {}); }}>{edit ? '取消微调' : '微调后重新送审'}</Button>{edit && (row.approval_type === 'level_change' ? <label className="block text-sm text-primary">拟调整等级<Select aria-label="拟调整等级" value={newLevel} onChange={e => setNewLevel(e.target.value)}><option value="">选择等级</option>{['L1', 'L2', 'L3', 'L4', 'L5'].map(v => <option key={v}>{v}</option>)}</Select></label> : row.approval_type === 'archive_merge' ? <div className="grid grid-cols-2 gap-3">{Object.entries(editFields).map(([field, value]) => <label key={field} className="text-sm text-primary">{fields[field] ?? '业务字段'}<Input aria-label={`微调${fields[field] ?? field}`} value={String(value ?? '')} onChange={e => setEditFields({ ...editFields, [field]: typeof value === 'number' ? Number(e.target.value) : e.target.value })} /></label>)}</div> : <label className="block text-sm text-primary">推荐课程（可多选）<Select multiple aria-label="推荐课程" value={(editFields.recommended_course_ids as number[] ?? []).map(String)} onChange={e => setEditFields({ recommended_course_ids: Array.from(e.target.selectedOptions, o => Number(o.value)) })}>{row.course_choices?.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</Select></label>)}</>}
              <Textarea aria-label="审批意见" value={comment} onChange={e => setComment(e.target.value)} placeholder="请填写核对依据；退回或驳回必须填写理由" />
              <div className="flex flex-wrap gap-2">{row.actions.map(a => <Button key={a} disabled={busy} variant={a === 'approve' ? 'primary' : 'secondary'} onClick={() => void decide(a)}>{busy ? '正在受理…' : a === 'approve' && row.status === 'approved' ? '重新核验并执行' : a === 'approve' && (edit || row.status === 'returned') ? '保存新版本并重审' : actionNames[a]}</Button>)}</div>
            </div>}
          </>}{notice && <p role="status" className="text-sm text-secondary">{notice}</p>}
        </section>
      </div>}
  </div>;
}

export function ApprovalTemplatesPanel() {
  const [code, setCode] = useState('level_change');
  const [nodes, setNodes] = useState([{ people: '', mode: 'all' as 'all' | 'any' }]);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef(new Map<string, string>());
  async function save() {
    setBusy(true); setNotice('');
    const payload = nodes.map(n => ({ approver_ids: n.people.split(/[,，\s]+/).filter(Boolean).map(Number), mode: n.mode }));
    const stamp = JSON.stringify([code, payload]); const intent = key.current.get(stamp) ?? crypto.randomUUID(); key.current.set(stamp, intent);
    try { await reviews.createTemplate(code, payload, intent); setNotice('模板新版本已保存；只用于新申请，已有流程保持原模板版本。'); }
    catch (e) { setNotice(problem(e)); } finally { setBusy(false); }
  }
  return <details className={card}><summary className="cursor-pointer font-semibold text-primary">审批模板 · 顺序与会签</summary>
    <div className="mt-4 space-y-3"><p className="text-sm text-secondary">节点按顺序执行。请使用组织账号编号，至少一个节点须全部由 HR 审批，并与经办人分离。</p>
      <Select aria-label="审批事项类型" value={code} onChange={e => setCode(e.target.value)}>{['level_change', 'archive_merge', 'task_dispatch'].map(c => <option key={c} value={c}>{labels[c]}</option>)}</Select>
      {nodes.map((node, i) => <div className="flex items-center gap-3" key={i}><span className="text-sm text-secondary">节点 {i + 1}</span><Input aria-label={`节点${i + 1}审批人`} value={node.people} placeholder="审批人账号编号，逗号分隔" onChange={e => setNodes(nodes.map((n, index) => index === i ? { ...n, people: e.target.value } : n))} /><Select aria-label={`节点${i + 1}会签方式`} value={node.mode} onChange={e => setNodes(nodes.map((n, index) => index === i ? { ...n, mode: e.target.value as 'all' | 'any' } : n))}><option value="all">全部同意</option><option value="any">任一同意</option></Select></div>)}
      <div className="flex gap-2"><Button variant="secondary" disabled={nodes.length >= 8} onClick={() => setNodes([...nodes, { people: '', mode: 'all' }])}>增加节点</Button><Button disabled={busy} onClick={() => void save()}>{busy ? '保存中…' : '保存模板新版本'}</Button></div>
      {notice && <p role="status" className="text-sm text-secondary">{notice}</p>}
    </div></details>;
}
