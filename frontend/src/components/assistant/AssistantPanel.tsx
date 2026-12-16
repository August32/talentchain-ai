import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { SlideOverDrawer } from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { RunChecksPanel } from '@/pages/skills/RunChecksPanel';
import { Badge, Button, EmptyState, Input } from '@/components/ui';
import { assistant } from '@/services/assistant';
import { ApiBusinessError } from '@/services/mockServer';
import { BUSINESS_ERROR_CODES } from '@/types';
import { useAuthStore } from '@/stores/authStore';
import type { AssistantRunView, MemoryView, AssistantStart } from '@/types/assistant';

const modules = [
  ['archive', '档案解析'], ['assessment', '测评核验'], ['matching', '岗位匹配'],
  ['training', '培养预览'], ['analytics', '授权统计'],
] as const;
const layerNames = { work: '工作记忆', session: '会话记忆', preference: '表达偏好', task: '任务记忆' };
const runNames = { paused: '已暂停', running: '进行中', completed: '已完成', cancelled: '已停止', interrupted: '已中断' };
const fieldNames: Record<string, string> = {
  profile: '档案', basic_info: '基础信息', full_name: '姓名', phone: '电话', email: '邮箱',
  birth_year: '出生年份', highest_education: '最高学历', work_years: '工作年限',
  work_experiences: '工作经历', project_experiences: '项目经历', profile_tags: '能力标签',
  skills: '技能', domain_tags: '行业', suggested_level: '建议等级', fit_positions: '适配岗位',
  potential_grade: '潜力建议', duplicate_id: '疑似重复对象', total_score: '综合得分',
  dimension_scores: '分项得分', advantages: '优势', shortcomings: '差距', recommendation: '建议',
  explanation: '依据说明', plan_title: '培养计划', weaknesses: '能力差距', course_items: '建议课程',
  dimension: '能力维度', standard_score: '岗位标准', actual_score: '当前水平', gap: '差距',
  course_title: '课程', course_id: '课程编号', report: '核验说明', talent_id: '人才编号',
  status: '状态', missing_assessment: '缺少已完成测评', metric: '统计口径', value: '数量',
  talent_ids: '授权对象', selected_authorized_talents: '本次选定的授权人才',
};
function formatBusiness(value: unknown, depth = 0): string {
  if (depth > 6) return '详见来源记录';
  if (value === null || value === undefined) return '未提供';
  if (Array.isArray(value)) return value.length ? value.map(item => formatBusiness(item, depth + 1)).join('\n') : '无';
  if (typeof value === 'object') return Object.entries(value).map(([key, item]) => `${fieldNames[key] ?? key}：${formatBusiness(item, depth + 1)}`).join('\n');
  return fieldNames[String(value)] ?? String(value);
}

export function AssistantPanel() {
  const location = useLocation();
  const { capabilities, capabilitiesStatus, sessionNonce } = useAuthStore();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const [tags, setTags] = useState<number[]>([]);
  const [tagInput, setTagInput] = useState('');
  const [selected, setSelected] = useState<NonNullable<AssistantStart['modules']>>(['archive']);
  const [run, setRun] = useState<AssistantRunView | null>(null);
  const [memory, setMemory] = useState<MemoryView | null>(null);
  const [detail, setDetail] = useState<'brief' | 'detailed'>('brief');
  const [language, setLanguage] = useState<'zh' | 'en'>('zh');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDraft, setConfirmDraft] = useState(false);
  const state = useUnifiedSSE();
  const { startStreaming, stopStreaming, resetStreamState } = state;
  const epoch = useRef(0);
  const runRevision = useRef(0);
  const intent = useRef({ signature: '', key: '' });

  useEffect(() => {
    epoch.current += 1;
    stopStreaming(); resetStreamState();
    setOpen(false); setRun(null); setMemory(null); setTags([]); setQuestion(''); setError(''); setBusy(false);
    return () => { epoch.current += 1; stopStreaming(); };
  }, [sessionNonce, stopStreaming, resetStreamState]);

  const allowed = capabilitiesStatus === 'ready' && Boolean(capabilities?.features.includes('assistant:v1'));
  useEffect(() => {
    if (!allowed) {
      epoch.current += 1;
      stopStreaming(); resetStreamState(); setRun(null); setMemory(null); setTags([]);
    }
  }, [allowed, stopStreaming, resetStreamState]);

  async function perform(action: () => Promise<void>) {
    const revision = epoch.current;
    setBusy(true); setError('');
    try { await action(); }
    catch (e) { if (revision === epoch.current) { setRun(null); resetStreamState(); setError(e instanceof Error ? e.message : '助手请求失败，请重试'); } }
    finally { if (revision === epoch.current) setBusy(false); }
  }
  async function refresh(id: number) {
    const revision = epoch.current;
    const generation = runRevision.current;
    const [next, mem] = await Promise.all([assistant.read(id), assistant.memory()]);
    if (revision === epoch.current && generation === runRevision.current) {
      setRun(next); setMemory(mem);
      if (next.status === 'completed') intent.current = { signature: '', key: '' };
    }
  }
  async function execute(next: AssistantRunView) {
    const revision = epoch.current;
    const generation = runRevision.current;
    setRun(next);
    await startStreaming(`/assistant/runs/${next.id}/stream`, {});
    if (revision === epoch.current && generation === runRevision.current) await refresh(next.id);
  }
  function addTag(value: string) {
    if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)) || tags.length >= 5) {
      setError('请输入有效人才编号，最多添加五个对象'); return;
    }
    setTags(current => [...new Set([...current, Number(value)])]); setTagInput('');
  }
  async function removeTag(id: number) {
    runRevision.current += 1;
    stopStreaming();
    setTags(current => current.filter(tag => tag !== id));
    if (run) {
      const current = await assistant.read(run.id);
      const next = await assistant.action(run.id, { action: 'remove_tags', talent_ids: [id] }, current.row_version);
      setRun(next); resetStreamState();
    }
  }
  async function stop() {
    runRevision.current += 1;
    stopStreaming();
    if (run) {
      const revision = epoch.current;
      // Stream cleanup can advance the version between the read and the stop.
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const current = await assistant.read(run.id);
        try {
          const next = await assistant.action(run.id, { action: 'stop' }, current.row_version);
          if (revision === epoch.current) setRun(next);
          return;
        } catch (error) {
          if (!(error instanceof ApiBusinessError)
            || error.code !== BUSINESS_ERROR_CODES.VERSION_CONFLICT || attempt === 2) throw error;
        }
      }
    }
  }
  if (!allowed) return null;
  const pageTalent = new URLSearchParams(location.search).get('talent_id');
  return <>
    <div className="fixed bottom-6 right-6 z-40">
      <Button variant="primary" onClick={() => {
        setOpen(true);
        void perform(async () => { const revision = epoch.current; const value = await assistant.memory(); if (revision === epoch.current) setMemory(value); });
      }}>全局助手</Button>
    </div>
    <SlideOverDrawer open={open} onClose={() => { if (state.isStreaming) void perform(stop); setOpen(false); }} title="全局助手 · 运行与记忆" subtitle="按当前权限执行有限步骤；所有生成内容均为预览，正式业务写入仍需审批。">
      <div className="space-y-4">
        {error && <div role="alert" className="rounded-lg bg-status-danger-bg p-3 text-sm text-status-danger">{error} <Button onClick={() => run && void perform(() => refresh(run.id))}>重新核验</Button></div>}
        <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <h3 className="font-semibold text-primary">本次对象标签</h3>
          <div className="flex flex-wrap gap-2">{tags.map(id => <Button key={id} onClick={() => void perform(() => removeTag(id))}>人才 #{id} · 移除</Button>)}</div>
          <div className="flex gap-2"><Input className="min-w-0 flex-1" aria-label="人才编号" value={tagInput} onChange={event => setTagInput(event.target.value)} /><Button className="shrink-0 whitespace-nowrap" onClick={() => addTag(tagInput)}>添加对象</Button></div>
          {pageTalent && <Button onClick={() => addTag(pageTalent)}>添加当前页面对象</Button>}
          <p className="text-xs text-secondary">移除标签会中断旧运行并清空旧结果；切换页面不会自动添加对象。</p>
        </section>
        <label className="block text-sm text-primary">任务问题<Input aria-label="助手任务问题" value={question} onChange={event => setQuestion(event.target.value)} /></label>
        <div className="flex flex-wrap gap-3">{modules.map(([key, label]) => <label key={key} className="flex gap-2 text-sm text-secondary"><input type="checkbox" checked={selected.includes(key)} onChange={event => setSelected(current => event.target.checked ? [...current, key] : current.filter(item => item !== key))} />{label}</label>)}</div>
        <div className="flex gap-2">
          <Button variant="primary" disabled={busy || state.isStreaming || !question.trim() || !tags.length || !selected.length} onClick={() => void perform(async () => {
            const body = { question, talent_ids: tags, modules: selected };
            const signature = JSON.stringify(body);
            if (intent.current.signature !== signature) intent.current = { signature, key: crypto.randomUUID() };
            const revision = epoch.current;
            const next = await assistant.start(body, intent.current.key);
            if (revision === epoch.current) await execute(next);
          })}>开始运行</Button>
          {state.isStreaming && <Button onClick={() => void perform(stop)}>停止生成</Button>}
          {run?.status === 'paused' && !run.stop_reason && <Button disabled={busy} onClick={() => void perform(async () => { const fresh = await assistant.read(run.id); await execute(fresh); })}>从检查点继续</Button>}
        </div>
        {state.isStreaming && <p role="status" className="text-sm text-accent">{state.currentStep?.label ?? '正在执行授权步骤…'}</p>}
        {(state.wasAborted || state.error) && <p className="text-sm text-status-warning">生成未完成，已保留检查点。{state.error?.message}</p>}
        {state.streamedText && <pre className="whitespace-pre-wrap rounded-lg bg-elevated p-3 text-sm text-primary">{state.streamedText}</pre>}
        {!run ? <EmptyState title="尚无助手运行" description="添加授权对象后选择任务，结果会附运行编号和来源。" /> : <section className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="font-semibold text-primary">运行 #{run.id} · {run.cursor}/{run.plan.length} · {runNames[run.status]}</h3>
          <p className="text-sm text-secondary">{run.stop_reason ?? '结果为预览，请人工核对后提交业务审批。'}</p>
          {run.results.map((result, index) => <div key={index} className="space-y-2 rounded-lg bg-elevated p-3">
            <Badge tone="warning">{String(result.model_mode) === 'simulated' ? '模型模拟 · 数据按权限读取' : result.model_mode === 'deterministic' ? '程序核验 · 未调用模型' : '受控模型结果'} · 待人工核对</Badge>
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs text-primary">{formatBusiness(result.rows)}</pre>
            <p className="text-xs text-secondary">来源：{formatBusiness(result.evidence)}</p>
            {result.module === 'training' && <div className="space-y-2 text-sm text-secondary">
              {typeof result.approval_id === 'number' ? <p>待审批草稿 #{result.approval_id}，尚未派发。</p> : <>
                <p>培养草稿待确认；提交后需经业务审批，尚未派发。</p>
                {run.tags.length === 1 && <Button disabled={busy} onClick={() => setConfirmDraft(true)}>提交培养审批草稿</Button>}
                {confirmDraft && <div><p>请核对人才、课程和差距后确认提交。此操作仅创建待审批草稿。</p><Button disabled={busy} onClick={() => void perform(async () => { const revision = epoch.current; const next = await assistant.submit(run.id, run.row_version, `assistant-draft-${run.id}`); if (revision === epoch.current) { setRun(next); setConfirmDraft(false); } })}>确认提交审批草稿</Button></div>}
              </>}
            </div>}
          </div>)}
          <Button onClick={() => void perform(() => refresh(run.id))}>刷新运行与证据</Button>
          <RunChecksPanel enabled runId={run.id} sessionKey={String(sessionNonce)} initialView={{ run_id: run.id, status: run.checks.length ? 'needs_human_review' : 'pending', items: run.checks }} />
        </section>}
        <section className="space-y-3 rounded-xl border border-border p-4">
          <h3 className="font-semibold text-primary">四层记忆</h3>
          {!memory ? <p className="text-sm text-secondary">正在核验记忆…</p> : <>
            <Button disabled={busy} onClick={() => void perform(async () => { const revision = epoch.current; const value = await assistant.settings({ enabled: !memory.enabled }, memory.row_version); if (revision === epoch.current) setMemory(value); })}>{memory.enabled ? '关闭助手记忆' : '开启助手记忆'}</Button>
            <p className="text-xs text-secondary">删除会失效相关摘要与检查点，旧历史不会重新回填；必要业务审批仍按规则留存。</p>
            <div className="flex flex-wrap gap-3 text-sm text-primary">
              <label>表达详略<select aria-label="表达详略" value={detail} onChange={event => setDetail(event.target.value as 'brief' | 'detailed')}><option value="brief">简洁</option><option value="detailed">详细</option></select></label>
              <label>表达语言<select aria-label="表达语言" value={language} onChange={event => setLanguage(event.target.value as 'zh' | 'en')}><option value="zh">中文</option><option value="en">英文</option></select></label>
              <Button disabled={busy} onClick={() => void perform(async () => { const revision = epoch.current; const value = await assistant.settings({ enabled: memory.enabled, detail, language }, memory.row_version); if (revision === epoch.current) setMemory(value); })}>保存或纠正偏好</Button>
            </div>
            {memory.items.length === 0 && <p className="text-sm text-secondary">暂无可用记忆</p>}
            {memory.items.map(item => <div key={item.id} className="flex items-center justify-between gap-3 rounded-lg bg-elevated p-3"><span className="min-w-0 break-all text-xs text-primary">{layerNames[item.layer]} · {item.content}</span><Button onClick={() => void perform(async () => { const revision = epoch.current; const value = await assistant.forget(item.id, item.row_version); if (revision === epoch.current) setMemory(value); })}>删除记忆</Button></div>)}
          </>}
        </section>
      </div>
    </SlideOverDrawer>
  </>;
}
