import { apiRequest, sessionSignal } from './apiClient';
import { useAuthStore } from '@/stores/authStore';
import type { EvaluationDatasets, EvaluationRunCreate, EvaluationRuns, EvaluationRunView, EvaluationRunAction, PromptVersionCreate, PromptVersions, PromptVersionView } from '@/types/evaluationM9';

export const evaluation = {
  datasets: () => apiRequest<EvaluationDatasets>('/eval/datasets'),
  runs: () => apiRequest<EvaluationRuns>('/eval/runs'),
  create: (body: EvaluationRunCreate) => apiRequest<EvaluationRunView>('/eval/runs', { method: 'POST', body, idempotencyKey: crypto.randomUUID() }),
  read: (id: number) => apiRequest<EvaluationRunView>(`/eval/runs/${id}`),
  action: (id: number, body: EvaluationRunAction) => apiRequest<EvaluationRunView>(`/eval/runs/${id}/actions`, { method: 'POST', body, idempotencyKey: crypto.randomUUID() }),
  prompts: () => apiRequest<PromptVersions>('/admin/prompts'),
  prompt: (body: PromptVersionCreate) => apiRequest<PromptVersionView>('/admin/prompts', { method: 'POST', body }),
  export: async (id: number) => {
    const signal = sessionSignal();
    const token = useAuthStore.getState().token;
    const response = await fetch(`/api/v1/eval/runs/${id}/actions`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'Idempotency-Key': crypto.randomUUID() },
      body: JSON.stringify({ action: 'export' }),
    });
    const text = await response.text();
    signal.throwIfAborted();
    const data: unknown = JSON.parse(text);
    if (!response.ok || !response.headers.get('content-disposition')?.toLowerCase().includes('attachment') || !response.headers.get('content-type')?.includes('application/json') || !data || typeof data !== 'object' || ('code' in data && 'message' in data)) {
      throw new Error('导出未返回有效评测附件，未保存文件');
    }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a'); link.href = url; link.download = `evaluation-${id}.json`; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
