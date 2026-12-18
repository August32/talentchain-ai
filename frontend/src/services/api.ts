import type {
  AICallLogPageData,
  ApprovalStatus,
  ApprovalType,
  AskDataExportRequest,
  AssessmentGenerateData,
  AssessmentGenerateRequest,
  AssessmentOut,
  AssessmentSubmitRequest,
  AuditLogOut,
  CapabilityDiagnosisData,
  ChatMessageOut,
  ChatSessionOut,
  CourseCheckinRequest,
  DemoAccountsData,
  DepartmentCreate,
  DepartmentOut,
  DepartmentUpdate,
  DifySkillRegisterRequest,
  EducationLevel,
  GrowthTimelineData,
  HITLApprovalOut,
  HITLApproveRequest,
  HITLRejectRequest,
  JobMatchResultOut,
  JobToTalentsMatchRequest,
  KBDocumentOut,
  LoginRequest,
  LoginResponseData,
  NotificationListData,
  PaginatedData,
  PersonStatus,
  PositionOut,
  PositionParseJDRequest,
  PositionShortageAlertOut,
  PositionUpdateRequest,
  QuizSubmitRequest,
  SemanticSearchData,
  SemanticSearchRequest,
  SessionType,
  SkillComponentOut,
  SkillComponentUpdateRequest,
  TabSwitchData,
  TalentDetailOut,
  TalentLevel,
  TalentListItemOut,
  TalentToJobsMatchRequest,
  TalentUpdateRequest,
  TrainingCourseCreate,
  TrainingCourseOut,
  TrainingPlanOut,
  UploadTaskInitData,
  UploadTaskProgressData,
  UserCreate,
  UserOut,
  UserProfileOut,
  UserUpdate,
  VisibilityLevel,
} from '@/types';
import { useAuthStore } from '@/stores/authStore';
import type { Capabilities } from '@/types';
import { checkIds } from './contracts';
import { apiRequest, sessionSignal } from './apiClient';
import { ApiBusinessError } from './errors';

function unwrapItems<T>(payload: T[] | { items?: T[] }): T[] {
  if (Array.isArray(payload)) {
    return payload;
  }
  return Array.isArray(payload?.items) ? payload.items : [];
}

export const authOrgApi = {
  capabilities: async (): Promise<Capabilities> => {
    try {
      const result = await apiRequest<Capabilities>('/capabilities');
      if (![result?.features, result?.actions].every(a => Array.isArray(a) && a.every(v => typeof v === 'string'))) {
        throw new ApiBusinessError(50302, '功能权限响应不完整', 503);
      }
      return result;
    } catch (err) {
      if (err instanceof ApiBusinessError && err.status === 404) return { features: [], actions: [] };
      throw err;
    }
  },
  getDemoAccounts: () => apiRequest<DemoAccountsData>('/auth/demo-accounts'),
  login: (body: LoginRequest) =>
    apiRequest<LoginResponseData>('/auth/login', { method: 'POST', body }),
  logout: () => apiRequest<null>('/auth/logout', { method: 'POST' }),
  getMe: () => apiRequest<UserProfileOut>('/auth/me'),

  listDepartments: () =>
    apiRequest<DepartmentOut[] | { items: DepartmentOut[] }>('/departments').then(
      unwrapItems,
    ),
  createDepartment: (body: DepartmentCreate) =>
    apiRequest<DepartmentOut>('/departments', { method: 'POST', body }),
  updateDepartment: (id: number, body: DepartmentUpdate) =>
    apiRequest<DepartmentOut>(`/departments/${id}`, { method: 'PUT', body }),
  deleteDepartment: (id: number) =>
    apiRequest<null>(`/departments/${id}`, { method: 'DELETE' }),

  listUsers: () =>
    apiRequest<UserOut[] | { items: UserOut[] }>('/users').then(unwrapItems),
  createUser: (body: UserCreate) =>
    apiRequest<UserOut>('/users', { method: 'POST', body }),
  updateUser: (id: number, body: UserUpdate) =>
    apiRequest<UserOut>(`/users/${id}`, { method: 'PUT', body }),

  listNotifications: (unreadOnly = false) =>
    apiRequest<NotificationListData>('/notifications', {
      query: unreadOnly ? { unread_only: true } : undefined,
    }),
  markNotificationRead: (id: number) =>
    apiRequest<null>(`/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    apiRequest<null>('/notifications/read-all', { method: 'POST' }),
};

export interface TalentSummary {
  total: number;
  in_service: number;
  candidate_pool: number;
  core: number;
  core_high_potential: number;
  departments: Array<{
    dept_id: number | null;
    dept_name: string | null;
    in_service: number;
    candidate_pool: number;
    core: number;
    core_high_potential: number;
  }>;
}

export interface TalentListFilters {
  core_only?: boolean;
  page?: number;
  page_size?: number;
  dept_id?: number | null;
  person_status?: PersonStatus | null;
  highest_education?: EducationLevel | null;
  talent_level?: TalentLevel | null;
  keyword?: string;
}

export const talentApi = {
  summary: (signal?: AbortSignal) => apiRequest<TalentSummary>('/talents/summary', { signal }),
  list: (filters: TalentListFilters = {}, signal?: AbortSignal) =>
    apiRequest<PaginatedData<TalentListItemOut>>('/talents', {
      query: { ...filters },
      signal,
    }),
  getDetail: (id: number, signal?: AbortSignal) =>
    apiRequest<TalentDetailOut>(`/talents/${id}`, { signal }),
  update: (id: number, body: TalentUpdateRequest) =>
    apiRequest<TalentDetailOut>(`/talents/${id}`, { method: 'PUT', body }),
  remove: (id: number) =>
    apiRequest<null>(`/talents/${id}`, { method: 'DELETE' }),
  uploadResumes: (formData: FormData) =>
    apiRequest<UploadTaskInitData>('/talents/upload', {
      method: 'POST',
      body: formData,
    }),
  getUploadTask: (taskId: string) =>
    apiRequest<UploadTaskProgressData>(`/talents/tasks/${taskId}`),
  semanticSearch: (body: SemanticSearchRequest, signal?: AbortSignal) =>
    apiRequest<SemanticSearchData>('/talents/semantic-search', {
      method: 'POST',
      body,
      signal,
    }),
  getGrowthTimeline: (talentId: number, signal?: AbortSignal) =>
    apiRequest<GrowthTimelineData>(`/talents/${talentId}/growth-timeline`, { signal }),
};

export const matchingApi = {
  listPositions: () =>
    apiRequest<PositionOut[] | { items: PositionOut[] }>('/positions').then(
      unwrapItems,
    ),
  parseJD: (body: PositionParseJDRequest) =>
    apiRequest<PositionOut>('/positions/parse-jd', { method: 'POST', body }),
  updatePosition: (id: number, body: PositionUpdateRequest, version?: number) =>
    apiRequest<PositionOut>(`/positions/${id}`, { method: 'PUT', body, version }),
  deletePosition: (id: number) =>
    apiRequest<null>(`/positions/${id}`, { method: 'DELETE' }),
  matchJobToTalents: (body: JobToTalentsMatchRequest) =>
    apiRequest<JobMatchResultOut[] | { items: JobMatchResultOut[] }>(
      '/matching/job-to-talents',
      {
        method: 'POST',
        body,
      },
    ).then(unwrapItems),
  matchTalentToJobs: (body: TalentToJobsMatchRequest) =>
    apiRequest<JobMatchResultOut[] | { items: JobMatchResultOut[] }>(
      '/matching/talent-to-jobs',
      {
        method: 'POST',
        body,
      },
    ).then(unwrapItems),
  getShortageAlerts: () =>
    apiRequest<
      PositionShortageAlertOut[] | { items: PositionShortageAlertOut[] }
    >('/positions/shortage-alerts').then(unwrapItems),
};

export async function employeeTasks<T extends AssessmentOut | TrainingPlanOut>(
  path: '/assessments' | '/training/plans',
): Promise<T[]> {
  const rows: T[] = [];
  for (let page = 1; ; page++) {
    const result = await apiRequest<PaginatedData<T> | T[]>(path, { query: { page, page_size: 100 } });
    if (Array.isArray(result)) return result;
    rows.push(...result.items);
    if (!result.items.length || rows.length >= result.total) return rows;
  }
}

export const assessmentApi = {
  generate: (body: AssessmentGenerateRequest) =>
    apiRequest<AssessmentGenerateData>('/assessments/generate', {
      method: 'POST',
      body,
    }),
  list: () => employeeTasks<AssessmentOut>('/assessments'),
  getDetail: (id: number) => apiRequest<AssessmentOut>(`/assessments/${id}`),
  recordTabSwitch: (id: number) =>
    apiRequest<TabSwitchData>(`/assessments/${id}/tab-switch`, {
      method: 'POST',
    }),
  submit: (id: number, body: AssessmentSubmitRequest) =>
    apiRequest<AssessmentOut>(`/assessments/${id}/submit`, {
      method: 'POST',
      body,
    }),
};

export const trainingApi = {
  listCourses: () =>
    apiRequest<TrainingCourseOut[] | { items: TrainingCourseOut[] }>(
      '/training/courses',
    ).then(unwrapItems),
  createCourse: (body: TrainingCourseCreate) =>
    apiRequest<TrainingCourseOut>('/training/courses', { method: 'POST', body }),
  deleteCourse: (id: number) =>
    apiRequest<{deleted:boolean}>(`/training/courses/${id}`, {
      method: 'DELETE',
    }),
  getDiagnosis: (talentId: number, signal?: AbortSignal) =>
    apiRequest<CapabilityDiagnosisData>(`/training/diagnosis/${talentId}`, { signal }),
  generatePlan: (talentId: number) =>
    apiRequest<{ approval_id: number; plan: TrainingPlanOut }>('/training/plans/generate', {
      method: 'POST',
      body: { talent_id: talentId },
    }),
  listPlans: (talentId?: number, signal?: AbortSignal) =>
    apiRequest<TrainingPlanOut[] | { items: TrainingPlanOut[] }>(
      '/training/plans',
      {
        query: talentId ? { talent_id: talentId } : undefined,
        signal,
      },
    ).then(unwrapItems),
  checkinCourse: (planId: number, body: CourseCheckinRequest) =>
    apiRequest<TrainingPlanOut>(`/training/plans/${planId}/checkin`, {
      method: 'POST',
      body,
    }),
  generateQuiz: (planId: number) =>
    apiRequest<TrainingPlanOut>(`/training/plans/${planId}/quiz/generate`, {
      method: 'POST',
    }),
  submitQuiz: (planId: number, body: QuizSubmitRequest) =>
    apiRequest<TrainingPlanOut>(`/training/plans/${planId}/quiz/submit`, {
      method: 'POST',
      body,
    }),
};

export const chatAndKbApi = {
  listSessions: (sessionType: SessionType) =>
    apiRequest<ChatSessionOut[] | { items: ChatSessionOut[] }>('/chat/sessions', {
      query: { session_type: sessionType },
    }).then(unwrapItems),
  listMessages: (sessionId: number) =>
    apiRequest<ChatMessageOut[] | { items: ChatMessageOut[] }>(
      `/chat/sessions/${sessionId}/messages`,
    ).then(unwrapItems),
  deleteSession: (sessionId: number) =>
    apiRequest<null>(`/chat/sessions/${sessionId}`, {
      method: 'DELETE',
    }),
  listDocuments: () =>
    apiRequest<KBDocumentOut[] | { items: KBDocumentOut[] }>(
      '/kb/documents',
    ).then(unwrapItems),
  uploadDocument: (file: File, docTitle: string, visibilityLevel: VisibilityLevel) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_title', docTitle);
    fd.append('visibility_level', visibilityLevel);
    return apiRequest<Pick<KBDocumentOut, 'id' | 'chunk_count' | 'index_status'>>('/kb/documents/upload', {
      method: 'POST',
      body: fd,
    });
  },
  deleteDocument: (id: number) =>
    apiRequest<null>(`/kb/documents/${id}`, {
      method: 'DELETE',
    }),
  exportAskDataReport: async (body: AskDataExportRequest): Promise<void> => {
    const token = useAuthStore.getState().token;
    checkIds(body);
    const signal = sessionSignal();
    const res = await fetch('/api/v1/ask-data/export', {
      method: 'POST', signal,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    const ct = res.headers.get('content-type')?.split(';')[0];
    if (ct === 'application/json') {
      const error = await res.json();
      signal.throwIfAborted();
      if (error.code === 40101) useAuthStore.getState().clearSession();
      throw new ApiBusinessError(error.code ?? 50302, error.message ?? '导出失败', res.status);
    }
    if (!res.ok || !ct || !['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream'].includes(ct)) {
      throw new ApiBusinessError(50302, '无法获取有效报告', res.status);
    }
    const blob = await res.blob();
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${body.report_title}.${body.export_format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};

export const skillsHitlAdminApi = {
  listSkills: () =>
    apiRequest<SkillComponentOut[] | { items: SkillComponentOut[] }>(
      '/skills',
    ).then(unwrapItems),
  updateSkill: (skillCode: string, body: SkillComponentUpdateRequest) =>
    apiRequest<SkillComponentOut>(`/skills/${skillCode}`, {
      method: 'PUT',
      body,
    }),
  registerDifySkill: (body: DifySkillRegisterRequest) =>
    apiRequest<SkillComponentOut>('/skills/dify/register', {
      method: 'POST',
      body,
    }),
  executeSkill: async (
    skillCode: string,
    inputs: Record<string, unknown> = {},
  ) => {
    const defaultWorkbenchInputs: Record<string, Record<string, unknown>> = {
      skill_job_match: { job_id: 1, top_k: 3 },
      skill_semantic_search: { query: '政企数字化大模型骨干', top_k: 3 },
    };
    const mergedInputs =
      inputs.trigger_source === 'manual_workbench' &&
      defaultWorkbenchInputs[skillCode]
        ? { ...defaultWorkbenchInputs[skillCode] }
        : inputs;
    const raw = await apiRequest<Record<string, unknown>>(
      `/skills/${skillCode}/execute`,
      {
        method: 'POST',
        body: { inputs: mergedInputs },
      },
    );
    const itemsArr = Array.isArray(raw.items) ? raw.items : null;
    const summaryText =
      typeof raw.output_summary === 'string'
        ? raw.output_summary
        : itemsArr
          ? `技能【${skillCode}】在线试运行成功，实时返回 ${itemsArr.length} 条高相关人才/匹配结果。`
          : `技能【${skillCode}】执行成功：${JSON.stringify(raw).slice(0, 160)}`;
    return {
      skill_code: String(raw.skill_code ?? skillCode),
      provider_type: String(raw.provider_type ?? 'builtin'),
      status: String(raw.status ?? 'ok'),
      executed_at: String(raw.executed_at ?? new Date().toISOString()),
      output_summary: summaryText,
    };
  },

  listApprovals: (filters: {
    status?: ApprovalStatus | '';
    approval_type?: ApprovalType | '';
    page?: number;
    page_size?: number;
  } = {}) =>
    apiRequest<PaginatedData<HITLApprovalOut>>('/approvals', {
      query: {
        status: filters.status || undefined,
        approval_type: filters.approval_type || undefined,
        page: filters.page,
        page_size: filters.page_size,
      },
    }),
  approveHitl: (id: number, body: HITLApproveRequest) =>
    apiRequest<HITLApprovalOut>(`/approvals/${id}/approve`, {
      method: 'POST',
      body,
    }),
  rejectHitl: (id: number, body: HITLRejectRequest) =>
    apiRequest<HITLApprovalOut>(`/approvals/${id}/reject`, {
      method: 'POST',
      body,
    }),

  listAuditLogs: (filters: { action?: string; username?: string } = {}) =>
    apiRequest<PaginatedData<AuditLogOut>>('/admin/audit-logs', {
      query: filters,
    }),
  listAiCallLogs: (filters: { agent_type?: string; status?: string } = {}) =>
    apiRequest<AICallLogPageData>('/admin/ai-call-logs', {
      query: filters,
    }),
};
