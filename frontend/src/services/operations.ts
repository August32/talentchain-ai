import type { PaginatedData, TaskAction, TaskDetails, TaskReceipt, TaskStatus } from '@/types';
import { apiRequest } from './apiClient';

export interface Snapshot {
  id: number;
  backup_key: string;
  created_at: string;
  expires_at: string | null;
  checksum: string;
  expired: boolean;
  row_version: number;
}
export interface Schedule {
  id: number;
  row_version: number;
  enabled: boolean;
  interval_hours: number;
  retention_days: number;
}
export type BackupAction = 'verify' | 'expire' | 'restore_drill';
export type Command =
  | { kind: 'backup'; days: number }
  | { kind: 'schedule'; schedule: Schedule }
  | { kind: TaskAction; task: TaskDetails }
  | { kind: BackupAction; snapshot: Snapshot };

export const operations = {
  tasks: (all: boolean, status: TaskStatus | '', page: number, signal: AbortSignal) =>
    apiRequest<PaginatedData<TaskDetails>>('/tasks', {
      query: { scope: all ? 'all' : 'mine', status, page, page_size: 8 },
      signal,
    }),
  task: (id: number, signal: AbortSignal) => apiRequest<TaskDetails>('/tasks/' + id, { signal }),
  backups: (page: number, signal: AbortSignal) =>
    apiRequest<PaginatedData<Snapshot> & { schedule: Schedule }>('/backups', {
      query: { page, page_size: 8 },
      signal,
    }),
  health: (signal: AbortSignal) =>
    apiRequest<{ infrastructure: Record<string, string> }>('/health', {
      query: { probe_db: true },
      signal,
    }),
  write: async (command: Command, key: string) => {
    if (command.kind === 'schedule') {
      const { id, row_version, enabled, interval_hours, retention_days } = command.schedule;
      await apiRequest<Schedule>('/backup-schedules/' + id, {
        method: 'PUT',
        version: row_version,
        body: { enabled, interval_hours, retention_days, target: 'local' },
      });
      return null;
    }
    const post = { method: 'POST', idempotencyKey: key } as const;
    if (command.kind === 'backup') {
      return apiRequest<TaskReceipt>('/backups', {
        ...post,
        body: { target: 'local', retention_days: command.days },
      });
    }
    const [path, version] =
      'task' in command
        ? (['/tasks/' + command.task.task_id, command.task.row_version] as const)
        : (['/backups/' + command.snapshot.id, command.snapshot.row_version] as const);
    return apiRequest<TaskReceipt>(path + '/actions', {
      ...post,
      version,
      body: { action: command.kind },
    });
  },
};
