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
import { apiRequest } from './apiClient';
import { mockBackend } from './mockServer';

export const authOrgApi = {
  getDemoAccounts: () => apiRequest<DemoAccountsData>('/auth/demo-accounts'),
  login: (body: LoginRequest) =>
    apiRequest<LoginResponseData>('/auth/login', { method: 'POST', body }),
  logout: () => apiRequest<{ logged_out: boolean }>('/auth/logout', { method: 'POST' }),
  getMe: () => apiRequest<UserProfileOut>('/auth/me'),

  listDepartments: () => apiRequest<DepartmentOut[]>('/departments'),
  createDepartment: (body: DepartmentCreate) =>
    apiRequest<DepartmentOut>('/departments', { method: 'POST', body }),
  updateDepartment: (id: number, body: DepartmentUpdate) =>
    apiRequest<DepartmentOut>(`/departments/${id}`, { method: 'PUT', body }),
  deleteDepartment: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/departments/${id}`, { method: 'DELETE' }),

  listUsers: () => apiRequest<UserOut[]>('/users'),
  createUser: (body: UserCreate) =>
    apiRequest<UserOut>('/users', { method: 'POST', body }),
  updateUser: (id: number, body: UserUpdate) =>
    apiRequest<UserOut>(`/users/${id}`, { method: 'PUT', body }),

  listNotifications: (unreadOnly = false) =>
    apiRequest<NotificationListData>('/notifications', {
      query: unreadOnly ? { unread_only: true } : undefined,
    }),
  markNotificationRead: (id: number) =>
    apiRequest<{ updated: boolean }>(`/notifications/${id}/read`, { method: 'POST' }),
  markAllNotificationsRead: () =>
    apiRequest<{ updated: boolean }>('/notifications/read-all', { method: 'POST' }),
};

export interface TalentListFilters {
  page?: number;
  page_size?: number;
  dept_id?: number | null;
  person_status?: PersonStatus | null;
  highest_education?: EducationLevel | null;
  talent_level?: TalentLevel | null;
  keyword?: string;
}

export const talentApi = {
  list: (filters: TalentListFilters = {}) =>
    apiRequest<PaginatedData<TalentListItemOut>>('/talents', {
      query: { ...filters },
    }),
  getDetail: (id: number) => apiRequest<TalentDetailOut>(`/talents/${id}`),
  update: (id: number, body: TalentUpdateRequest) =>
    apiRequest<TalentDetailOut>(`/talents/${id}`, { method: 'PUT', body }),
  remove: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/talents/${id}`, { method: 'DELETE' }),
  uploadResumes: (formData: FormData) =>
    apiRequest<UploadTaskInitData>('/talents/upload', {
      method: 'POST',
      body: formData,
    }),
  getUploadTask: (taskId: string) =>
    apiRequest<UploadTaskProgressData>(`/talents/tasks/${taskId}`),
  semanticSearch: (body: SemanticSearchRequest) =>
    apiRequest<SemanticSearchData>('/talents/semantic-search', {
      method: 'POST',
      body,
    }),
  getGrowthTimeline: (talentId: number) =>
    apiRequest<GrowthTimelineData>(`/talents/${talentId}/growth-timeline`),
};

export const matchingApi = {
  listPositions: () => apiRequest<PositionOut[]>('/positions'),
  parseJD: (body: PositionParseJDRequest) =>
    apiRequest<PositionOut>('/positions/parse-jd', { method: 'POST', body }),
  updatePosition: (id: number, body: PositionUpdateRequest) =>
    apiRequest<PositionOut>(`/positions/${id}`, { method: 'PUT', body }),
  deletePosition: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/positions/${id}`, { method: 'DELETE' }),
  matchJobToTalents: (body: JobToTalentsMatchRequest) =>
    apiRequest<JobMatchResultOut[]>('/matching/job-to-talents', {
      method: 'POST',
      body,
    }),
  matchTalentToJobs: (body: TalentToJobsMatchRequest) =>
    apiRequest<JobMatchResultOut[]>('/matching/talent-to-jobs', {
      method: 'POST',
      body,
    }),
  getShortageAlerts: () =>
    apiRequest<PositionShortageAlertOut[]>('/positions/shortage-alerts'),
};

export const assessmentApi = {
  generate: (body: AssessmentGenerateRequest) =>
    apiRequest<AssessmentGenerateData>('/assessments/generate', {
      method: 'POST',
      body,
    }),
  list: () => apiRequest<AssessmentOut[]>('/assessments'),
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
  listCourses: () => apiRequest<TrainingCourseOut[]>('/training/courses'),
  createCourse: (body: TrainingCourseCreate) =>
    apiRequest<TrainingCourseOut>('/training/courses', { method: 'POST', body }),
  getDiagnosis: (talentId: number) =>
    apiRequest<CapabilityDiagnosisData>(`/training/diagnosis/${talentId}`),
  generatePlan: (talentId: number) =>
    apiRequest<{ approval_id: number; status: string }>('/training/plans/generate', {
      method: 'POST',
      body: { talent_id: talentId },
    }),
  listPlans: () => apiRequest<TrainingPlanOut[]>('/training/plans'),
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
    apiRequest<ChatSessionOut[]>('/chat/sessions', {
      query: { session_type: sessionType },
    }),
  listMessages: (sessionId: number) =>
    apiRequest<ChatMessageOut[]>(`/chat/sessions/${sessionId}/messages`),
  deleteSession: (sessionId: number) =>
    apiRequest<{ deleted: boolean }>(`/chat/sessions/${sessionId}`, {
      method: 'DELETE',
    }),
  listDocuments: () => apiRequest<KBDocumentOut[]>('/kb/documents'),
  uploadDocument: (file: File, docTitle: string, visibilityLevel: VisibilityLevel) => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('doc_title', docTitle);
    fd.append('visibility_level', visibilityLevel);
    return apiRequest<KBDocumentOut>('/kb/documents/upload', {
      method: 'POST',
      body: fd,
    });
  },
  deleteDocument: (id: number) =>
    apiRequest<{ deleted: boolean }>(`/kb/documents/${id}`, {
      method: 'DELETE',
    }),
  exportAskDataReport: async (body: AskDataExportRequest): Promise<void> => {
    const token = useAuthStore.getState().token;
    let blob: Blob | null = null;
    try {
      const res = await fetch('/api/v1/ask-data/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
      const ct = res.headers.get('content-type') ?? '';
      if (
        res.ok &&
        (ct.includes('application/pdf') ||
          ct.includes('application/vnd.openxmlformats') ||
          ct.includes('application/octet-stream'))
      ) {
        useAuthStore.getState().setBackendMode('live');
        blob = await res.blob();
      }
    } catch {
      // fallback to mock report generator below
    }

    if (!blob) {
      useAuthStore.getState().setBackendMode('mock');
      blob = await mockBackend.generateReportBlob(body);
    }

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
  listSkills: () => apiRequest<SkillComponentOut[]>('/skills'),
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
  executeSkill: (skillCode: string, inputs: Record<string, unknown> = {}) =>
    apiRequest<{
      skill_code: string;
      provider_type: string;
      status: string;
      executed_at: string;
      output_summary: string;
    }>(`/skills/${skillCode}/execute`, {
      method: 'POST',
      body: { inputs },
    }),

  listApprovals: (filters: { status?: ApprovalStatus | ''; approval_type?: ApprovalType | '' } = {}) =>
    apiRequest<PaginatedData<HITLApprovalOut>>('/approvals', {
      query: {
        status: filters.status || undefined,
        approval_type: filters.approval_type || undefined,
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
