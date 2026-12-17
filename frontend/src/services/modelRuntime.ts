import { apiRequest } from './apiClient';
import type { ModelRuntimeStatus } from '@/types/modelRuntime';
export const modelRuntime = {
 read: () => apiRequest<ModelRuntimeStatus>('/admin/model-runtime'),
 approve: () => apiRequest<ModelRuntimeStatus>('/admin/model-runtime/budgets', {method:'POST',body:{budget:'5.00',call_limit:30,confirmed:true},idempotencyKey:crypto.randomUUID()}),
 stop: () => apiRequest<ModelRuntimeStatus>('/admin/model-runtime/stop', {method:'POST',body:{confirmed:true},idempotencyKey:crypto.randomUUID()}),
};
