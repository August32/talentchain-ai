import { useEffect, useRef, useState } from 'react';
import { Badge, Button } from '@/components/ui';
import { ModalDialog } from '@/components/ai/SSEComponents';
import { modelRuntime } from '@/services/modelRuntime';
import { useAuthStore } from '@/stores/authStore';
import type { ModelRuntimeStatus } from '@/types/modelRuntime';
export function ModelRuntimePanel() {
 const token = useAuthStore(s => s.token);
 const [data,setData] = useState<ModelRuntimeStatus|null>(null);
 const [error,setError] = useState('');
 const [busy,setBusy] = useState(false);
 const [confirm,setConfirm] = useState<'approve'|'stop'|null>(null);
 const generation = useRef(0);
 useEffect(() => {
  const id=++generation.current; setData(null);setError('');setConfirm(null);setBusy(false);
  void modelRuntime.read().then(value=>{if(id===generation.current)setData(value);}).catch(e=>{if(id===generation.current)setError(e instanceof Error?e.message:'运行配置读取失败');});
  return ()=>{generation.current=id+1;};
 },[token]);
 const action=async()=>{
  if(!confirm)return;
  const id=generation.current; const operation=confirm;setBusy(true);setError('');
  try { const value=await modelRuntime[operation]();if(id===generation.current){setData(value);setConfirm(null);window.dispatchEvent(new CustomEvent("model-runtime-changed",{detail:value}));} }
  catch(e){if(id===generation.current)setError(e instanceof Error?e.message:'操作失败，请核对预算状态');}
  finally{if(id===generation.current)setBusy(false);}
 };
 return <section aria-label="真实模型运行配置" className="space-y-4 rounded-xl border border-border bg-surface p-5">
  <div className="flex items-center justify-between"><h2 className="text-lg font-semibold">真实模型运行配置</h2><Badge>{!data?'状态待核验':data.mode==='demo'?'模拟演示 · 非真实模型':!data.configured?'真实大模型 · 配置未就绪':data.budget?.status==='approved'?'真实大模型':'真实大模型 · 等待预算批准'}</Badge></div>
  <p className="text-sm text-secondary">仅处理当前合成专用空间。密钥保存在服务端；配置完成不代表供应商能力已实测。</p>
  {error&&<p role="alert" className="rounded-lg border border-border bg-status-danger-bg p-3 text-xs font-medium text-status-danger">{error}</p>}
  {!data&&!error&&<p role="status" className="text-muted">正在读取模型与预算状态…</p>}
  {data&&<>
   <p className="text-sm">配置：{data.configured?'已配置':'未完整配置'} · 数据策略：{data.source_policy==='synthetic_only'?'仅合成资料':'尚未配置'} · 向量索引：{data.index_status==='ready'?'就绪':'需要重建，不能混用旧模型向量'}</p>
   <div className="grid grid-cols-2 gap-3">{data.capabilities.map(cap=><div key={cap.capability} className="rounded-lg border border-border p-3"><p className="font-medium">{{chat:'文本生成',embedding:'向量检索',rerank:'重排',vision:'图像/OCR'}[cap.capability]} · {cap.model||'未指定'}</p><p className="text-sm text-secondary">{cap.configured?'已配置（实际可用性待供应商验证）':cap.reason||'能力尚未配置'}</p></div>)}</div>
   {data.budget?<p className="text-sm tabular-nums">预算批次 {data.budget.batch_id??'无'} · 状态 {data.budget.status} · 上限 {Number.isFinite(Number(data.budget.budget))?Number(data.budget.budget).toFixed(2):data.budget.budget} 元 · 已结算估算 {Number.isFinite(Number(data.budget.spent))?Number(data.budget.spent).toFixed(2):data.budget.spent} 元 · 预留 {Number.isFinite(Number(data.budget.reserved))?Number(data.budget.reserved).toFixed(2):data.budget.reserved} 元 · {data.budget.call_limit===null?`已调用 ${data.budget.calls_claimed} 次（不限次数，受预算控制）`:`已占用 ${data.budget.calls_claimed}/${data.budget.call_limit} 次`}</p>:<p className="text-sm text-secondary">尚未批准日常调用预算。额度用完停止，不自动续费；未知结果保留费用预留。</p>}
   {data.can_manage&&<div className="flex gap-3"><Button disabled={busy||!data.configured||data.mode!=='real'||data.budget?.status==='approved'} onClick={()=>setConfirm('approve')}>批准2.5元预算并启用</Button><Button variant="secondary" disabled={busy||!data.budget||data.budget.status==='stopped'} onClick={()=>setConfirm('stop')}>停止真实调用</Button></div>}
  </>}
  <ModalDialog open={confirm!==null} onClose={()=>{if(!busy)setConfirm(null);}} title={confirm==='approve'?'确认批准真实模型费用':'确认停止真实调用'} footer={<><Button variant="secondary" disabled={busy} onClick={()=>setConfirm(null)}>取消</Button><Button disabled={busy} onClick={()=>void action()}>{busy?'正在处理…':'确认'}</Button></>}>
   <p>{confirm==='approve'?'此操作将批准未来真实供应商调用：预算上限2.50元（不设次数上限，预算用完即停止，不自动续费；含重试、向量、重排与OCR）。供应商最终账单可能滞后；仅发送合成资料。':'停止后禁止新的真实调用，已发送但结果未知的请求继续保留费用预留，不会盲目重发。'}</p>
  </ModalDialog>
 </section>;
}
