import { apiRequest } from './apiClient';
export interface VersionItem {
  id: number; version_no: number; operator_id: number; source: string;
  valid_from: string; valid_to: string | null; snapshot: Record<string, unknown>;
}
export interface VersionList {
  object_type: string; object_id: number; row_version: number; can_restore: boolean;
  current_version_id: number | null; items: VersionItem[];
}
export interface RestoreReceipt { task_id: number; status: string; approval_ids: number[] }
export const versions = {
  list: (kind: string, id: number, signal?: AbortSignal) => apiRequest<VersionList>('/versions', {
    query: { object_type: kind, object_id: id }, signal }),
  diff: (kind: string, id: number, before: number, after: number) => apiRequest<{
    changes: Array<{field: string; before: unknown; after: unknown}>;
  }>('/versions/diff', { query: { object_type: kind, object_id: id, before_id: before, after_id: after } }),
  restore: (kind: string, id: number, reason: string, version: number, key: string) => apiRequest<RestoreReceipt>(
    `/versions/${id}/restore-drafts`, { method: 'POST', body: { object_type: kind, reason }, version, idempotencyKey: key }),
  apply: (task: number, version: number) => apiRequest<{ task_id: number; status: string }>(
    `/versions/restore-drafts/${task}/apply`, { method: 'POST', version, idempotencyKey: `restore-apply-${task}` }),
};
