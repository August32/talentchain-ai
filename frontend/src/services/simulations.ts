import type { TaskDetails, TaskReceipt } from '@/types';
import { apiRequest } from './apiClient';
import { checkIds } from './contracts';
import { ApiBusinessError } from './mockServer';

export interface SimulationScale {
  departments: number;
  positions: number;
  in_service: number;
  candidate_pool: number;
  policies: number;
}

export type SimulationRunStatus =
  | 'archived'
  | 'advancing'
  | 'initializing'
  | 'ready'
  | 'running'
  | 'paused'
  | 'resetting'
  | 'completed'
  | 'failed';

export type SimulationActionKind = 'advance' | 'pause' | 'reset';

export type SimulationEventStatus =
  | 'completed'
  | 'waiting_approval'
  | 'running'
  | 'pending'
  | 'paused'
  | 'failed'
  | 'skipped';

export interface SimulationEventItem {
  id: number;
  run_id: number;
  event_no: number;
  scheduled_at: string;
  business_key: string;
  action: string;
  action_label: string;
  status: SimulationEventStatus;
  approval_id: number | null;
  requires_approval: boolean;
  result: Record<string, unknown> | null;
}

export interface SimulationRunDetail {
  id: number;
  row_version: number;
  space: string;
  source_label: string;
  enterprise_name: string;
  dataset_isolation: string;
  seed: number;
  generator_version: string;
  dictionary_version: string;
  base_date: string;
  scale: SimulationScale;
  status: SimulationRunStatus;
  virtual_at: string;
  cursor_no: number;
  total_events: number;
  reset_target_space: string;
  previous_space: string | null;
  active_task: TaskDetails | null;
  task_id: number | null;
  events: SimulationEventItem[];
  updated_at: string;
}

export interface CreateSimulationInput {
  seed: number;
  base_date: string;
  scale: SimulationScale;
  space?: string;
}

export interface SimulationActionInput {
  action: SimulationActionKind;
  steps?: number;
  target_virtual_at?: string;
  target_space?: string;
}

export interface SimulationMutationResponse {
  run: SimulationRunDetail;
  task: TaskReceipt | null;
}

export interface SpaceRecord {
  space: string;
  runId: number;
  seed: number;
  baseDate: string;
  status: SimulationRunStatus;
  virtualAt: string;
  cursorNo: number;
  totalEvents: number;
  updatedAt: string;
  archived: boolean;
}

export interface PersistedSimulationWorkspace {
  activeSpace: string;
  activeRunId: number | null;
  spaces: Record<string, SpaceRecord>;
}

export type SimulationDataMode = 'live' | 'mock';

export const DEFAULT_SIMULATION_SCALE: SimulationScale = {
  departments: 15,
  positions: 50,
  in_service: 500,
  candidate_pool: 1000,
  policies: 70,
};

export const DEFAULT_MOCK_RUN_ID = 101;
export const SIMULATION_STORAGE_PREFIX = 'tc_admin_simulation_workspace_v1:';
const MOCK_STORE_KEY = 'tc_admin_simulation_isolated_mock_v1';

const ACTION_LABELS: Record<string, string> = {
  level_change: '职级调整建议',
  task_dispatch: '任务派发申请',
  project_review: '项目经验复盘',
  org_bootstrap: '组织架构与岗位编制初始化',
  talent_seed_import: '合成人才档案入库与画像生成',
  policy_publish: '制度文档多版本发布与索引',
  project_assignment: '重点项目成员分配与履历同步',
  performance_review: '周期绩效与潜力盘点入账',
  assessment_dispatch: '能力测评派发（敏感操作待审批）',
  level_change_proposal: '职级晋升建议提交（敏感操作待审批）',
  archive_merge_review: '疑似重复档案合并（敏感操作待审批）',
  training_plan_dispatch: '个性化培养计划下发（敏感操作待审批）',
  department_transfer: '跨部门岗位调动与快照更新',
  retest_feedback: '培训后复测成绩与画像变化回写',
  policy_revision: '制度修订与旧版本废止切换',
};

const SENSITIVE_ACTIONS = new Set([
  'level_change', 'task_dispatch',
  'assessment_dispatch',
  'level_change_proposal',
  'archive_merge_review',
  'training_plan_dispatch',
]);

export function nextResetSpaceName(currentSpace: string): string {
  const match = /^(.*?)(\d+)$/.exec(currentSpace.trim());
  if (!match) {
    return `${currentSpace.trim() || 'sim-demo'}-02`;
  }
  const [, prefix, digits] = match;
  const next = String(Number(digits) + 1).padStart(digits.length, '0');
  return `${prefix}${next}`;
}

export function isPayloadScopedToSpace(
  payloadSpace: string | null | undefined,
  activeSpace: string,
): boolean {
  if (!activeSpace) return true;
  if (!payloadSpace) return true;
  return payloadSpace === activeSpace;
}

export function formatActionLabel(action: string, customLabel?: string): string {
  if (customLabel && customLabel.trim()) return customLabel.trim();
  return ACTION_LABELS[action] ?? action;
}

export function summarizeSimulationEvents(
  events: SimulationEventItem[],
  cursorNo: number,
  totalEvents?: number,
) {
  let completed = 0;
  let waitingApproval = 0;
  let failed = 0;
  let upcoming = 0;

  for (const evt of events) {
    if (evt.status === 'completed') {
      completed += 1;
    } else if (evt.status === 'waiting_approval') {
      waitingApproval += 1;
    } else if (evt.status === 'failed') {
      failed += 1;
    } else {
      upcoming += 1;
    }
  }

  const total = Math.max(totalEvents ?? 0, events.length, cursorNo, 1);
  if (events.length === 0 && cursorNo > 0) {
    completed = cursorNo;
    upcoming = Math.max(0, total - completed);
  }
  const progressed = Math.min(total, completed + waitingApproval);
  const percent = Math.min(100, Math.round((progressed / total) * 100));

  return {
    total,
    completed,
    waitingApproval,
    failed,
    upcoming,
    percent,
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asNumber(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

function normalizeEvent(raw: unknown, runId: number, cursorNo: number): SimulationEventItem {
  const obj = asRecord(raw);
  const eventNo = asNumber(obj.event_no, 1);
  const action = asString(obj.action, 'org_bootstrap');
  const approvalId =
    obj.approval_id === null || obj.approval_id === undefined
      ? null
      : asNumber(obj.approval_id, 0) || null;
  const requiresApproval =
    typeof obj.requires_approval === 'boolean'
      ? obj.requires_approval
      : SENSITIVE_ACTIONS.has(action) || approvalId !== null;

  let status: SimulationEventStatus;
  if (
    typeof obj.status === 'string' &&
    ['completed', 'waiting_approval', 'running', 'pending', 'paused', 'failed', 'skipped'].includes(
      obj.status,
    )
  ) {
    status = obj.status as SimulationEventStatus;
  } else if (approvalId !== null && eventNo <= cursorNo) {
    status = 'waiting_approval';
  } else if (eventNo <= cursorNo) {
    status = 'completed';
  } else {
    status = 'pending';
  }

  return {
    id: asNumber(obj.id, runId * 1000 + eventNo),
    run_id: asNumber(obj.run_id, runId),
    event_no: eventNo,
    scheduled_at: asString(obj.scheduled_at, '2026-01-01T09:00:00Z'),
    business_key: asString(obj.business_key, '待执行后分配'),
    action,
    action_label: formatActionLabel(action, typeof obj.action_label === 'string' ? obj.action_label : undefined),
    status,
    approval_id: approvalId,
    requires_approval: requiresApproval,
    result:
      obj.result && typeof obj.result === 'object' && !Array.isArray(obj.result)
        ? (obj.result as Record<string, unknown>)
        : null,
  };
}

function normalizeTask(raw: unknown): TaskDetails | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const taskId = asNumber(obj.task_id ?? obj.id, 0);
  if (taskId <= 0) return null;
  return {
    task_id: taskId,
    status: asString(obj.status, 'queued') as TaskDetails['status'],
    progress: asNumber(obj.progress, 0),
    row_version: asNumber(obj.row_version, 1),
    stage: asString(obj.stage, 'simulation'),
    actions: Array.isArray(obj.actions)
      ? (obj.actions.filter((item): item is TaskDetails['actions'][number] => typeof item === 'string'))
      : [],
    succeeded: asNumber(obj.succeeded, 0),
    failed: asNumber(obj.failed, 0),
    unexecuted: asNumber(obj.unexecuted, 0),
    result_refs: Array.isArray(obj.result_refs)
      ? obj.result_refs.filter((item): item is string => typeof item === 'string')
      : [],
    error_code: typeof obj.error_code === 'number' ? obj.error_code : null,
  };
}

export function normalizeSimulationRun(raw: unknown): SimulationRunDetail {
  const root = asRecord(raw);
  const source = asRecord(root.run ?? root.simulation ?? root);
  const id = asNumber(source.id ?? source.run_id, 0);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new ApiBusinessError(50302, '模拟运行响应缺少有效运行编号', 503);
  }
  const scaleRaw = asRecord(source.scale);
  const space = asString(source.space ?? source.space_key, '');
  if (!space || !Number.isSafeInteger(source.row_version) || Number(source.row_version) < 1) {
    throw new ApiBusinessError(50302, '模拟运行缺少空间或版本信息', 503);
  }
  const cursorNo = asNumber(source.cursor_no, 0);
  const rawEvents = Array.isArray(source.events)
    ? source.events
    : Array.isArray(root.events)
      ? root.events
      : [];
  const events = rawEvents
    .map((item) => normalizeEvent(item, id, cursorNo))
    .sort((a, b) => a.event_no - b.event_no);

  const activeTask = normalizeTask(source.active_task ?? root.active_task ?? root.task);
  const taskIdRaw = source.task_id ?? root.task_id ?? activeTask?.task_id ?? null;
  const taskId = taskIdRaw === null || taskIdRaw === undefined ? null : asNumber(taskIdRaw, 0) || null;

  const statusRaw = source.status === 'queued' ? 'initializing' : asString(source.status, 'failed');
  const status: SimulationRunStatus = [
    'archived', 'advancing', 'initializing',
    'ready',
    'running',
    'paused',
    'resetting',
    'completed',
    'failed',
  ].includes(statusRaw)
    ? (statusRaw as SimulationRunStatus)
    : 'failed';

  return {
    id,
    row_version: asNumber(source.row_version, 1),
    space,
    source_label: asString(
      source.source_label,
      '100% 合成数据 · 虚构国有数字科技企业（仅管理后台注明来源，业务页保持正常文案）',
    ),
    enterprise_name: asString(source.company ?? source.enterprise_name, '启脉数科集团（虚构合成企业）'),
    dataset_isolation: asString(
      source.dataset_isolation,
      '演示空间独立建库 · 与异常样本集、冻结评测集及 Lite 环境物理隔离',
    ),
    seed: asNumber(source.seed, 20261214),
    generator_version: asString(source.generator_version, 'sim-gen-2.0.0'),
    dictionary_version: asString(source.dictionary_version, 'dict-2026.12'),
    base_date: asString(source.base_date, '2026-01-01'),
    scale: {
      departments: asNumber(scaleRaw.departments, DEFAULT_SIMULATION_SCALE.departments),
      positions: asNumber(scaleRaw.positions, DEFAULT_SIMULATION_SCALE.positions),
      in_service: asNumber(scaleRaw.employees ?? scaleRaw.in_service, DEFAULT_SIMULATION_SCALE.in_service),
      candidate_pool: asNumber(scaleRaw.candidates ?? scaleRaw.candidate_pool, DEFAULT_SIMULATION_SCALE.candidate_pool),
      policies: asNumber(scaleRaw.policies, DEFAULT_SIMULATION_SCALE.policies),
    },
    status,
    virtual_at: asString(source.virtual_at, '2026-01-01T09:00:00Z'),
    cursor_no: cursorNo,
    total_events: Math.max(asNumber(source.total_events, events.length), events.length, cursorNo),
    reset_target_space: asString(source.reset_target_space, '新隔离空间（由服务端分配）'),
    previous_space: typeof source.previous_space === 'string' ? source.previous_space : null,
    active_task: activeTask,
    task_id: taskId,
    events,
    updated_at: asString(source.updated_at, new Date().toISOString()),
  };
}

function storageKeyForUser(userKey: string): string {
  return `${SIMULATION_STORAGE_PREFIX}${userKey || 'anonymous'}`;
}

export function loadSimulationWorkspace(userKey: string): PersistedSimulationWorkspace {
  if (typeof window === 'undefined') {
    return { activeSpace: '', activeRunId: null, spaces: {} };
  }
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(userKey));
    if (!raw) return { activeSpace: '', activeRunId: null, spaces: {} };
    const parsed = JSON.parse(raw) as Partial<PersistedSimulationWorkspace>;
    return {
      activeSpace: typeof parsed.activeSpace === 'string' ? parsed.activeSpace : '',
      activeRunId:
        typeof parsed.activeRunId === 'number' && Number.isSafeInteger(parsed.activeRunId)
          ? parsed.activeRunId
          : null,
      spaces: parsed.spaces && typeof parsed.spaces === 'object' ? parsed.spaces : {},
    };
  } catch {
    return { activeSpace: '', activeRunId: null, spaces: {} };
  }
}

export function saveSimulationWorkspace(
  userKey: string,
  workspace: PersistedSimulationWorkspace,
): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKeyForUser(userKey), JSON.stringify(workspace));
  } catch {
    // ignore storage quota errors
  }
}

export function recordSimulationRun(
  workspace: PersistedSimulationWorkspace,
  run: SimulationRunDetail,
  archivePreviousSpace?: string | null,
): PersistedSimulationWorkspace {
  const nextSpaces: Record<string, SpaceRecord> = { ...workspace.spaces };
  if (archivePreviousSpace && nextSpaces[archivePreviousSpace] && archivePreviousSpace !== run.space) {
    nextSpaces[archivePreviousSpace] = {
      ...nextSpaces[archivePreviousSpace],
      archived: true,
    };
  }
  nextSpaces[run.space] = {
    space: run.space,
    runId: run.id,
    seed: run.seed,
    baseDate: run.base_date,
    status: run.status,
    virtualAt: run.virtual_at,
    cursorNo: run.cursor_no,
    totalEvents: run.total_events,
    updatedAt: run.updated_at,
    archived: run.status === 'archived',
  };
  return {
    activeSpace: run.space,
    activeRunId: run.id,
    spaces: nextSpaces,
  };
}

// ============================================================================
// Isolated Local Test Mock (Opt-in only when backend S2-01 is not yet mounted)
// Never silently triggered on live HTTP failures.
// ============================================================================

interface IsolatedMockState {
  nextRunId: number;
  nextTaskId: number;
  nextApprovalId: number;
  runs: Record<number, SimulationRunDetail>;
  tasks: Record<number, { space: string; task: TaskDetails }>;
  idempotency: Record<string, { fingerprint: string; response: SimulationMutationResponse }>;
}

function buildMockEvents(
  runId: number,
  seed: number,
  baseDate: string,
  scale: SimulationScale,
): SimulationEventItem[] {
  const base = new Date(`${baseDate}T09:00:00Z`);
  const shiftDays = (days: number) => {
    const dt = new Date(base.getTime() + days * 86400000);
    return dt.toISOString();
  };
  const specs: Array<{
    day: number;
    action: string;
    requiresApproval?: boolean;
    summary: string;
  }> = [
    {
      day: 0,
      action: 'org_bootstrap',
      summary: `生成 ${scale.departments} 个部门、${scale.positions} 个岗位编制基线`,
    },
    {
      day: 3,
      action: 'talent_seed_import',
      summary: `写入 ${scale.in_service} 名在职员工与 ${scale.candidate_pool} 名外部储备人才档案`,
    },
    {
      day: 7,
      action: 'policy_publish',
      summary: `发布 ${scale.policies} 份合成制度及历史版本索引`,
    },
    {
      day: 18,
      action: 'project_assignment',
      summary: '关联核心研发项目履历、证书与技能标签证据',
    },
    {
      day: 35,
      action: 'performance_review',
      summary: '生成季度绩效与潜力评估快照',
    },
    {
      day: 48,
      action: 'assessment_dispatch',
      requiresApproval: true,
      summary: '拟向 18 名关键岗位候选人派发年度能力测评（待 HR 审批确认）',
    },
    {
      day: 64,
      action: 'level_change_proposal',
      requiresApproval: true,
      summary: '依据测评与履历生成 6 条职级晋升建议草稿（待 HR 审批确认）',
    },
    {
      day: 79,
      action: 'department_transfer',
      summary: '执行 4 条授权内部轮岗并同步组织名称快照',
    },
    {
      day: 96,
      action: 'training_plan_dispatch',
      requiresApproval: true,
      summary: '按能力缺口生成 12 份个性化培养计划草稿（待 HR 审批确认）',
    },
    {
      day: 120,
      action: 'retest_feedback',
      summary: '回收复测成绩并记录同口径能力变化与画像快照',
    },
  ];

  return specs.map((spec, idx) => {
    const eventNo = idx + 1;
    const completed = eventNo <= 3;
    return {
      id: runId * 100 + eventNo,
      run_id: runId,
      event_no: eventNo,
      scheduled_at: shiftDays(spec.day),
      business_key: `biz:sim:${seed}:evt-${String(eventNo).padStart(3, '0')}`,
      action: spec.action,
      action_label: formatActionLabel(spec.action),
      status: completed ? 'completed' : 'pending',
      approval_id: null,
      requires_approval: Boolean(spec.requiresApproval),
      result: completed ? { summary: spec.summary, reproducible: true } : { planned: spec.summary },
    };
  });
}

function createInitialMockState(): IsolatedMockState {
  const runId = 101;
  const seed = 20261214;
  const baseDate = '2026-01-01';
  const events = buildMockEvents(runId, seed, baseDate, DEFAULT_SIMULATION_SCALE);
  const initialTask: TaskDetails = {
    task_id: 901,
    status: 'succeeded',
    progress: 100,
    row_version: 2,
    stage: 'simulation_bootstrap',
    actions: [],
    succeeded: 3,
    failed: 0,
    unexecuted: 0,
    result_refs: [`simulation:${runId}:space:sim-demo-01`],
    error_code: null,
  };
  const run: SimulationRunDetail = {
    id: runId,
    row_version: 1,
    space: 'sim-demo-01',
    source_label: '100% 合成数据 · 虚构国有数字科技企业（隔离测试 Mock 沙箱）',
    enterprise_name: '启脉数科集团（虚构合成企业）',
    dataset_isolation: '演示空间 sim-demo-01 独立隔离 · 异常集与冻结评测集分离',
    seed,
    generator_version: 'sim-gen-2.1.0',
    dictionary_version: 'dict-2026.12',
    base_date: baseDate,
    scale: { ...DEFAULT_SIMULATION_SCALE },
    status: 'ready',
    virtual_at: events[2].scheduled_at,
    cursor_no: 3,
    total_events: events.length,
    reset_target_space: 'sim-demo-02',
    previous_space: null,
    active_task: initialTask,
    task_id: initialTask.task_id,
    events,
    updated_at: new Date().toISOString(),
  };
  return {
    nextRunId: 102,
    nextTaskId: 902,
    nextApprovalId: 5001,
    runs: { [runId]: run },
    tasks: { [initialTask.task_id]: { space: run.space, task: initialTask } },
    idempotency: {},
  };
}

function readMockState(): IsolatedMockState {
  if (typeof window === 'undefined') return createInitialMockState();
  try {
    const raw = window.sessionStorage.getItem(MOCK_STORE_KEY);
    if (!raw) {
      const init = createInitialMockState();
      window.sessionStorage.setItem(MOCK_STORE_KEY, JSON.stringify(init));
      return init;
    }
    return JSON.parse(raw) as IsolatedMockState;
  } catch {
    return createInitialMockState();
  }
}

function writeMockState(state: IsolatedMockState): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(MOCK_STORE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota
  }
}

export function resetIsolatedMockStore(): void {
  if (typeof window === 'undefined') return;
  window.sessionStorage.removeItem(MOCK_STORE_KEY);
}

const isolatedMockBackend = {
  getRun(id: number): SimulationRunDetail {
    const state = readMockState();
    const found = state.runs[id];
    if (!found) {
      throw new ApiBusinessError(40401, `未找到模拟运行 #${id}`, 404);
    }
    return structuredClone(found);
  },

  getTask(taskId: number): TaskDetails {
    const state = readMockState();
    const record = state.tasks[taskId];
    if (!record) {
      throw new ApiBusinessError(40401, `未找到后台任务 #${taskId}`, 404);
    }
    return structuredClone(record.task);
  },

  createRun(input: CreateSimulationInput, idempotencyKey: string): SimulationMutationResponse {
    const state = readMockState();
    const fingerprint = JSON.stringify({ op: 'create', input });
    const existing = state.idempotency[idempotencyKey];
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new ApiBusinessError(40902, '同一请求标识参数不一致，请核对后重试', 409);
      }
      return structuredClone(existing.response);
    }

    const runId = state.nextRunId++;
    const taskId = state.nextTaskId++;
    const space = input.space?.trim() || `sim-demo-${String(runId - 100).padStart(2, '0')}`;
    const events = buildMockEvents(runId, input.seed, input.base_date, input.scale);
    const task: TaskDetails = {
      task_id: taskId,
      status: 'succeeded',
      progress: 100,
      row_version: 1,
      stage: 'simulation_bootstrap',
      actions: [],
      succeeded: 3,
      failed: 0,
      unexecuted: 0,
      result_refs: [`simulation:${runId}:space:${space}`],
      error_code: null,
    };
    const run: SimulationRunDetail = {
      id: runId,
      row_version: 1,
      space,
      source_label: '100% 合成数据 · 虚构国有数字科技企业（隔离测试 Mock 沙箱）',
      enterprise_name: '启脉数科集团（虚构合成企业）',
      dataset_isolation: `演示空间 ${space} 独立隔离 · 异常集与冻结评测集分离`,
      seed: input.seed,
      generator_version: 'sim-gen-2.1.0',
      dictionary_version: 'dict-2026.12',
      base_date: input.base_date,
      scale: { ...input.scale },
      status: 'ready',
      virtual_at: events[2].scheduled_at,
      cursor_no: 3,
      total_events: events.length,
      reset_target_space: nextResetSpaceName(space),
      previous_space: null,
      active_task: task,
      task_id: taskId,
      events,
      updated_at: new Date().toISOString(),
    };
    state.runs[runId] = run;
    state.tasks[taskId] = { space, task };
    const response: SimulationMutationResponse = {
      run,
      task: { task_id: task.task_id, status: task.status, progress: task.progress },
    };
    state.idempotency[idempotencyKey] = { fingerprint, response };
    writeMockState(state);
    return structuredClone(response);
  },

  act(
    id: number,
    version: number,
    input: SimulationActionInput,
    idempotencyKey: string,
  ): SimulationMutationResponse {
    const state = readMockState();
    const fingerprint = JSON.stringify({ op: 'act', id, input });
    const existing = state.idempotency[idempotencyKey];
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        throw new ApiBusinessError(40902, '同一请求标识参数不一致，请刷新确认', 409);
      }
      return structuredClone(existing.response);
    }

    const current = state.runs[id];
    if (!current) {
      throw new ApiBusinessError(40401, `未找到模拟运行 #${id}`, 404);
    }
    if (current.row_version !== version) {
      throw new ApiBusinessError(40902, '模拟运行版本已更新，请刷新后重试', 409);
    }

    if (input.action === 'pause') {
      const taskId = state.nextTaskId++;
      const task: TaskDetails = {
        task_id: taskId,
        status: 'paused',
        progress: Math.round((current.cursor_no / Math.max(current.total_events, 1)) * 100),
        row_version: 1,
        stage: 'simulation_pause',
        actions: [],
        succeeded: current.cursor_no,
        failed: 0,
        unexecuted: Math.max(0, current.total_events - current.cursor_no),
        result_refs: [`simulation:${current.id}:cursor:${current.cursor_no}`],
        error_code: null,
      };
      const updated: SimulationRunDetail = {
        ...current,
        row_version: current.row_version + 1,
        status: 'paused',
        active_task: task,
        task_id: taskId,
        updated_at: new Date().toISOString(),
      };
      state.runs[id] = updated;
      state.tasks[taskId] = { space: updated.space, task };
      const response: SimulationMutationResponse = {
        run: updated,
        task: { task_id: task.task_id, status: task.status, progress: task.progress },
      };
      state.idempotency[idempotencyKey] = { fingerprint, response };
      writeMockState(state);
      return structuredClone(response);
    }

    if (input.action === 'advance') {
      const steps = Math.max(1, Math.min(input.steps ?? 1, 10));
      const nextCursor = Math.min(current.total_events, current.cursor_no + steps);
      let nextVirtualAt = current.virtual_at;
      const updatedEvents = current.events.map((evt) => {
        if (evt.event_no > current.cursor_no && evt.event_no <= nextCursor) {
          nextVirtualAt = evt.scheduled_at;
          if (evt.requires_approval) {
            const approvalId = evt.approval_id ?? state.nextApprovalId++;
            return {
              ...evt,
              status: 'waiting_approval' as const,
              approval_id: approvalId,
              result: {
                ...(evt.result ?? {}),
                approval_status: 'pending',
                note: '已挂起等待 HR 审批确认，不自动落库生效',
              },
            };
          }
          return {
            ...evt,
            status: 'completed' as const,
            result: {
              ...(evt.result ?? {}),
              executed_at: evt.scheduled_at,
              reproducible: true,
            },
          };
        }
        return evt;
      });
      const taskId = state.nextTaskId++;
      const hasWaiting = updatedEvents.some((evt) => evt.status === 'waiting_approval');
      const doneAll = nextCursor >= current.total_events;
      const task: TaskDetails = {
        task_id: taskId,
        status: hasWaiting ? 'waiting_approval' : 'succeeded',
        progress: Math.round((nextCursor / Math.max(current.total_events, 1)) * 100),
        row_version: 1,
        stage: 'simulation_advance',
        actions: [],
        succeeded: nextCursor - current.cursor_no,
        failed: 0,
        unexecuted: Math.max(0, current.total_events - nextCursor),
        result_refs: [`simulation:${current.id}:cursor:${nextCursor}`],
        error_code: null,
      };
      const updated: SimulationRunDetail = {
        ...current,
        row_version: current.row_version + 1,
        status: doneAll ? 'completed' : 'running',
        cursor_no: nextCursor,
        virtual_at: nextVirtualAt,
        events: updatedEvents,
        active_task: task,
        task_id: taskId,
        updated_at: new Date().toISOString(),
      };
      state.runs[id] = updated;
      state.tasks[taskId] = { space: updated.space, task };
      const response: SimulationMutationResponse = {
        run: updated,
        task: { task_id: task.task_id, status: task.status, progress: task.progress },
      };
      state.idempotency[idempotencyKey] = { fingerprint, response };
      writeMockState(state);
      return structuredClone(response);
    }

    // action === 'reset': create isolated new space & archive previous run
    const newRunId = state.nextRunId++;
    const taskId = state.nextTaskId++;
    const targetSpace = input.target_space?.trim() || current.reset_target_space || nextResetSpaceName(current.space);
    const archivedPrev: SimulationRunDetail = {
      ...current,
      row_version: current.row_version + 1,
      status: 'paused',
      updated_at: new Date().toISOString(),
    };
    state.runs[id] = archivedPrev;

    const freshEvents = buildMockEvents(newRunId, current.seed, current.base_date, current.scale);
    const task: TaskDetails = {
      task_id: taskId,
      status: 'succeeded',
      progress: 100,
      row_version: 1,
      stage: 'simulation_reset',
      actions: [],
      succeeded: 3,
      failed: 0,
      unexecuted: 0,
      result_refs: [`simulation:${newRunId}:space:${targetSpace}`],
      error_code: null,
    };
    const nextRun: SimulationRunDetail = {
      id: newRunId,
      row_version: 1,
      space: targetSpace,
      source_label: '100% 合成数据 · 虚构国有数字科技企业（隔离测试 Mock 沙箱）',
      enterprise_name: '启脉数科集团（虚构合成企业）',
      dataset_isolation: `已切换至新隔离空间 ${targetSpace} · 旧空间 ${current.space} 审批与审计已归档保留`,
      seed: current.seed,
      generator_version: current.generator_version,
      dictionary_version: current.dictionary_version,
      base_date: current.base_date,
      scale: { ...current.scale },
      status: 'ready',
      virtual_at: freshEvents[2].scheduled_at,
      cursor_no: 3,
      total_events: freshEvents.length,
      reset_target_space: nextResetSpaceName(targetSpace),
      previous_space: current.space,
      active_task: task,
      task_id: taskId,
      events: freshEvents,
      updated_at: new Date().toISOString(),
    };
    state.runs[newRunId] = nextRun;
    state.tasks[taskId] = { space: targetSpace, task };
    const response: SimulationMutationResponse = {
      run: nextRun,
      task: { task_id: task.task_id, status: task.status, progress: task.progress },
    };
    state.idempotency[idempotencyKey] = { fingerprint, response };
    writeMockState(state);
    return structuredClone(response);
  },
};

export const simulationsApi = {
  async create(
    input: CreateSimulationInput,
    idempotencyKey: string,
    mode: SimulationDataMode = 'live',
  ): Promise<SimulationMutationResponse> {
    checkIds(input);
    if (mode === 'mock') {
      return isolatedMockBackend.createRun(input, idempotencyKey);
    }
    const raw = await apiRequest<unknown>('/simulations', {
      method: 'POST',
      idempotencyKey,
      body: {
        seed: input.seed, base_date: input.base_date,
        scale: { departments: input.scale.departments, positions: input.scale.positions,
          employees: input.scale.in_service, candidates: input.scale.candidate_pool, policies: input.scale.policies },
      },
    });
    const run = normalizeSimulationRun(raw);
    const root = asRecord(raw);
    const taskRaw = normalizeTask(root.task ?? root.active_task ?? run.active_task);
    return {
      run,
      task: taskRaw
        ? { task_id: taskRaw.task_id, status: taskRaw.status, progress: taskRaw.progress }
        : run.task_id
          ? { task_id: run.task_id, status: 'queued', progress: 0 }
          : null,
    };
  },

  async get(
    id: number,
    options: { space?: string; signal?: AbortSignal; mode?: SimulationDataMode } = {},
  ): Promise<SimulationRunDetail> {
    checkIds({ id });
    if (options.mode === 'mock') {
      return isolatedMockBackend.getRun(id);
    }
    const raw = await apiRequest<unknown>(`/simulations/${id}`, {
      signal: options.signal,
    });
    return normalizeSimulationRun(raw);
  },

  async act(
    id: number,
    version: number,
    input: SimulationActionInput,
    idempotencyKey: string,
    mode: SimulationDataMode = 'live',
  ): Promise<SimulationMutationResponse> {
    checkIds({ id, ...input });
    if (mode === 'mock') {
      return isolatedMockBackend.act(id, version, input, idempotencyKey);
    }
    const raw = await apiRequest<unknown>(`/simulations/${id}/actions`, {
      method: 'POST',
      version,
      idempotencyKey,
      body: { action: input.action },
    });
    const run = normalizeSimulationRun(raw);
    const root = asRecord(raw);
    const taskRaw = normalizeTask(root.task ?? root.active_task ?? run.active_task);
    return {
      run,
      task: taskRaw
        ? { task_id: taskRaw.task_id, status: taskRaw.status, progress: taskRaw.progress }
        : run.task_id
          ? { task_id: run.task_id, status: 'queued', progress: 0 }
          : null,
    };
  },

  async getTask(
    taskId: number,
    options: { signal?: AbortSignal; mode?: SimulationDataMode } = {},
  ): Promise<TaskDetails> {
    checkIds({ task_id: taskId });
    if (options.mode === 'mock') {
      return isolatedMockBackend.getTask(taskId);
    }
    return apiRequest<TaskDetails>(`/tasks/${taskId}`, {
      signal: options.signal,
    });
  },
};
