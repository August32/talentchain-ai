import { apiRequest } from './apiClient';
import type {
  AssistantAction,
  AssistantBriefings,
  AssistantRunView,
  AssistantStart,
  MemorySettings,
  MemoryView,
} from '@/types/assistant';

export const assistant = {
  briefings: (page: string, signal?: AbortSignal) =>
    apiRequest<AssistantBriefings>('/assistant/briefings', {
      query: { page },
      signal,
    }),
  start: (body: AssistantStart, key: string) =>
    apiRequest<AssistantRunView>('/assistant/runs', {
      method: 'POST',
      body,
      idempotencyKey: key,
    }),
  read: (id: number, signal?: AbortSignal) =>
    apiRequest<AssistantRunView>(`/assistant/runs/${id}`, { signal }),
  submit: (id: number, version: number, key: string) =>
    apiRequest<AssistantRunView>(`/assistant/runs/${id}/drafts`, {
      method: 'POST',
      version,
      idempotencyKey: key,
    }),
  action: (id: number, body: AssistantAction, version: number) =>
    apiRequest<AssistantRunView>(`/assistant/runs/${id}/actions`, {
      method: 'POST',
      body,
      version,
    }),
  memory: (signal?: AbortSignal) =>
    apiRequest<MemoryView>('/assistant/memory', { signal }),
  settings: (body: MemorySettings, version: number) =>
    apiRequest<MemoryView>('/assistant/memory', {
      method: 'PUT',
      body,
      version,
    }),
  forget: (id: number, version: number) =>
    apiRequest<MemoryView>(`/assistant/memory/${id}`, {
      method: 'DELETE',
      version,
    }),
};
