import { apiRequest } from './apiClient';
import type { AssistantAction, AssistantRunView, AssistantStart, MemorySettings, MemoryView } from '@/types/assistant';

export const assistant = {
  start: (body: AssistantStart, key: string) => apiRequest<AssistantRunView>('/assistant/runs', { method: 'POST', body, idempotencyKey: key }),
  read: (id: number) => apiRequest<AssistantRunView>(`/assistant/runs/${id}`),
  submit: (id: number, version: number, key: string) => apiRequest<AssistantRunView>(`/assistant/runs/${id}/drafts`, { method: 'POST', version, idempotencyKey: key }),
  action: (id: number, body: AssistantAction, version: number) => apiRequest<AssistantRunView>(`/assistant/runs/${id}/actions`, { method: 'POST', body, version }),
  memory: () => apiRequest<MemoryView>('/assistant/memory'),
  settings: (body: MemorySettings, version: number) => apiRequest<MemoryView>('/assistant/memory', { method: 'PUT', body, version }),
  forget: (id: number, version: number) => apiRequest<MemoryView>(`/assistant/memory/${id}`, { method: 'DELETE', version }),
};
