import { apiRequest } from './apiClient';
import type { ReviewDecision, ReviewDetails } from '@/types/standard';

export interface InboxItem {
  id: number; title: string; content: string; is_read: boolean; link_path: string | null;
  target_type: string | null; target_id: number | null;
}
export interface ApprovalNode { approver_ids: number[]; mode: 'all' | 'any' }
export const reviews = {
  list: (signal?: AbortSignal) => apiRequest<{ items: ReviewDetails[] }>('/reviews/approvals', { signal }),
  detail: (id: number, signal?: AbortSignal) => apiRequest<ReviewDetails>(`/reviews/approvals/${id}`, { signal }),
  decide: (row: ReviewDetails, body: ReviewDecision, key: string) => apiRequest<ReviewDetails>(
    `/reviews/approvals/${row.id}/decisions`, { method: 'POST', body, version: row.row_version, idempotencyKey: key }),
  inbox: (signal?: AbortSignal) => apiRequest<{ items: InboxItem[] }>('/inbox', { signal }),
  read: (id: number) => apiRequest(`/notifications/${id}/read`, { method: 'POST' }),
  templates: () => apiRequest<{ items: Array<{ id: number; code: string; version_no: number; nodes: ApprovalNode[] }> }>('/approval-templates'),
  createTemplate: (code: string, nodes: ApprovalNode[], key: string) => apiRequest('/approval-templates', {
    method: 'POST', body: { code, nodes }, idempotencyKey: key }),
};
