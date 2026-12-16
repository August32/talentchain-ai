import { apiRequest } from './apiClient';
import type { WorkflowAction, WorkflowActionResult, WorkflowCreate, WorkflowList, WorkflowRunView, WorkflowView } from '@/types/workflowsM8';

export const workflows = {
  list: (signal?: AbortSignal) => apiRequest<WorkflowList>('/workflows', { signal }),
  create: (body: WorkflowCreate, key: string) => apiRequest<WorkflowView>('/workflows', { method: 'POST', body, idempotencyKey: key }),
  action: (id: number, body: WorkflowAction, key: string) => apiRequest<WorkflowActionResult>(`/workflows/${id}/actions`, { method: 'POST', body, idempotencyKey: key }),
  run: (id: number, signal?: AbortSignal) => apiRequest<WorkflowRunView>(`/workflows/runs/${id}`, { signal }),
};
