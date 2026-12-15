import type { ApprovalStatus, ApprovalType } from './enums';

export interface Capabilities {
  features: string[];
  actions: string[];
}
export type StandardScope = 'self' | 'dept' | 'dept_tree' | 'selected_depts' | 'project' | 'all';
export type TaskStatus =
  | 'queued' | 'running' | 'waiting_approval' | 'paused'
  | 'retrying' | 'succeeded' | 'failed' | 'cancelled';
export type TaskAction = 'cancel' | 'retry' | 'resume';
export interface TaskReceipt {
  task_id: number;
  status: TaskStatus;
  progress: number;
}
export interface TaskDetails extends TaskReceipt {
  row_version: number;
  stage: string;
  actions: TaskAction[];
  succeeded: number;
  failed: number;
  unexecuted: number;
  result_refs: string[];
  error_code: number | null;
}
export type ReviewAction = 'approve' | 'reject' | 'return' | 'withdraw';
export interface ReviewDecision {
  action: ReviewAction;
  review_comment?: string | null;
  modified_payload?: Record<string, unknown> | null;
}
export interface ReviewDetails {
  id: number;
  approval_type: ApprovalType;
  status: ApprovalStatus | 'returned' | 'withdrawn';
  row_version: number;
  draft_version: number;
  before_snapshot: Record<string, unknown> | null;
  after_snapshot: Record<string, unknown> | null;
  steps: Array<{step_no: number; status: string; approver_id: number | null}>;
  actions: ReviewAction[];
  task_id: number | null;
    execution_status?: string | null;
    edit_fields?: Record<string, unknown>;
    course_choices?: Array<{ id: number; title: string }>;
}
