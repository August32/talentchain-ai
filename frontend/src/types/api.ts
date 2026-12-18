/**
 * 全栈共享 REST & SSE 接口强类型契约（100% snake_case，严格对齐 05-API与通信契约设计.md）
 */

import type {
  ApprovalStatus,
  ApprovalType,
  AssessmentStatus,
  DataScope,
  EducationLevel,
  NotifyType,
  PersonStatus,
  PotentialGrade,
  RecommendedChartType,
  SSEStepCode,
  SessionType,
  SkillProviderType,
  TalentLevel,
  TrainingStatus,
  UserRole,
  VisibilityLevel,
} from './enums';

// ============================================================================
// 1. 全局通用响应信封、分页与统一多阶段 SSE 事件协议
// ============================================================================

export interface ApiResponse<T> {
  code: number;
  message: string;
  data: T;
  request_id: string;
}

export interface PaginatedData<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface SSEMetaPayload {
  session_id: number | null;
  message_id: number | null;
  request_id: string;
  mode?: 'conversation' | 'stateless';
}

export interface SSEStepStatusPayload {
  step: SSEStepCode;
  label: string;
}

export interface CitationItem {
  kb_doc_id: number;
  doc_title: string;
  section_title: string;
  snippet: string;
  policy_source?: import('./knowledge').PolicySource | null;
}

export interface SSECitationsPayload {
  citations: CitationItem[];
}

export interface SSEChartDataPayload {
  analytics_result?: import('./analyticsM8').AnalyticsResult | null;
  generated_sql: string;
  recommended_chart: RecommendedChartType;
  columns: string[];
  rows: Record<string, unknown>[];
}

export interface SSEDeltaPayload {
  content: string;
}

export interface TokenUsageData {
  prompt_tokens: number;
  completion_tokens: number;
}

export interface SSEDonePayload {
  token_usage: TokenUsageData;
  latency_ms: number;
}

export interface SSEErrorPayload {
  code: number;
  message: string;
}

export type UnifiedSSEEvent =
  | { event: 'meta'; data: SSEMetaPayload }
  | { event: 'step_status'; data: SSEStepStatusPayload }
  | { event: 'citations'; data: SSECitationsPayload }
  | { event: 'chart_data'; data: SSEChartDataPayload }
  | { event: 'delta'; data: SSEDeltaPayload }
  | { event: 'done'; data: SSEDonePayload }
  | { event: 'error'; data: SSEErrorPayload };

// ============================================================================
// 2. 认证、组织部门、用户与站内消息 (3.1 auth_org)
// ============================================================================

export interface DemoAccountItem {
  username: string;
  display_name: string;
  role_code: UserRole;
  role_label: string;
  password_hint?: string | null;
}

export interface DemoAccountsData {
  enabled: boolean;
  default_password_hint: string;
  accounts: DemoAccountItem[];
}

export interface LoginRequest {
  username: string;
  password: string;
}

export interface UserProfileOut {
  id: number;
  username: string;
  display_name: string;
  role_code: UserRole;
  dept_id: number | null;
  data_scope: DataScope;
  bound_talent_id: number | null;
  unread_notification_count: number;
}

export interface LoginResponseData {
  access_token: string;
  expires_in: number;
  user: UserProfileOut;
}

export interface DepartmentCreate {
  parent_id?: number | null;
  dept_code: string;
  dept_name: string;
  sort_order?: number;
}

export interface DepartmentUpdate {
  parent_id?: number | null;
  dept_name: string;
  sort_order?: number;
}

export interface DepartmentOut {
  id: number;
  parent_id: number | null;
  dept_code: string;
  dept_name: string;
  sort_order: number;
  created_at: string;
}

export interface UserCreate {
  username: string;
  password: string;
  display_name: string;
  role_code: UserRole;
  dept_id?: number | null;
  data_scope: DataScope;
}

export interface UserUpdate {
  display_name?: string;
  role_code?: UserRole;
  dept_id?: number | null;
  data_scope?: DataScope;
  is_active?: number;
}

export interface UserOut {
  id: number;
  username: string;
  display_name: string;
  role_code: UserRole;
  dept_id: number | null;
  data_scope: DataScope;
  is_active: number;
  created_at: string;
}

export interface NotificationOut {
  id: number;
  receiver_user_id: number;
  notify_type: NotifyType;
  title: string;
  content: string;
  link_path: string | null;
  is_read: number;
  created_at: string;
}

export interface NotificationListData {
  unread_count: number;
  items: NotificationOut[];
}

// ============================================================================
// 3. AI 人才档案与数字画像 (3.2 talent_archive)
// ============================================================================

export interface WorkExperienceItem {
  company: string;
  title: string;
  period: string;
  highlights: string;
}

export interface ProjectExperienceItem {
  name: string;
  role: string;
  tech_stack: string[];
  summary: string;
}

export interface ProfileTagsData {
  skills?: string[];
  domain_tags?: string[];
  suggested_level?: TalentLevel;
  fit_positions?: string[];
  potential_grade?: PotentialGrade;
}

export interface UploadTaskFileItem {
  filename: string;
  result_status: 'pending' | 'completed' | 'awaiting_approval' | 'failed';
  talent_id: number | null;
  approval_id: number | null;
  error_msg: string | null;
}

export interface UploadTaskInitData {
  task_id: string;
  file_count: number;
  status: 'pending' | 'processing' | 'completed';
}

export interface UploadTaskProgressData {
  task_id: string;
  total: number;
  done: number;
  failed: number;
  hitl_count: number;
  status: 'pending' | 'processing' | 'completed';
  items: UploadTaskFileItem[];
}

export interface TalentListItemOut {
  id: number;
  user_id: number | null;
  person_status: PersonStatus;
  dept_id: number | null;
  dept_name: string | null;
  job_id: number | null;
  job_name: string | null;
  full_name: string;
  gender: string | null;
  birth_year: number | null;
  phone: string | null;
  email: string | null;
  highest_education: EducationLevel;
  school_name: string | null;
  major: string | null;
  work_years: number;
  talent_level: TalentLevel;
  potential_grade: PotentialGrade;
  profile_tags: ProfileTagsData;
  radar_scores: Record<string, number>;
  created_at: string;
}

export interface TalentDetailOut extends TalentListItemOut {
  work_experiences: WorkExperienceItem[];
  project_experiences: ProjectExperienceItem[];
  ai_summary: string | null;
  resume_file_path: string | null;
  updated_at: string;
}

export interface TalentUpdateRequest {
  user_id?: number | null;
  person_status?: PersonStatus;
  dept_id?: number | null;
  job_id?: number | null;
  full_name?: string;
  phone?: string | null;
  email?: string | null;
  highest_education?: EducationLevel;
  work_years?: number;
  talent_level?: TalentLevel;
  potential_grade?: PotentialGrade;
  profile_tags?: ProfileTagsData;
  ai_summary?: string | null;
}

export interface SemanticSearchRequest {
  query: string;
  top_k?: number;
  person_status?: PersonStatus | null;
  dept_id?: number | null;
}

export interface SemanticSearchHitItem {
  talent: TalentListItemOut;
  similarity_score: number;
  matched_highlights: string[];
}

export interface SemanticSearchData {
  items: SemanticSearchHitItem[];
}

export interface TalentRAGStreamRequest {
  talent_ids: number[];
  question: string;
  session_id?: number | null;
}

// ============================================================================
// 4. AI 智能测评与能力研判 (3.3 assessment)
// ============================================================================

export interface ExamQuestionItem {
  question_idx: number;
  capability_dim: string;
  question_type: 'single' | 'multi' | 'scenario';
  stem: string;
  options_json: string[] | null;
  score_weight: number;
  reference_answer?: string | null;
}

export interface AssessmentGenerateRequest {
  paper_version_id?: number | null;
  talent_ids: number[];
  job_id: number;
  difficulty_level: TalentLevel;
  question_count?: number;
  time_limit_minutes?: number;
}

export interface AnswerSubmitItem {
  question_idx: number;
  answer: string;
}

export interface AssessmentOut {
  paper_version_id?: number | null;
  row_version?: number;
  deadline_at?: string | null;
  id: number;
  talent_id: number;
  talent_name?: string | null;
  job_id: number;
  paper_title: string;
  questions_snapshot: ExamQuestionItem[];
  answers_json: AnswerSubmitItem[] | null;
  time_limit_minutes: number;
  remaining_seconds?: number | null;
  tab_switch_count: number;
  total_score: number | null;
  dimension_scores: Record<string, number> | null;
  ai_evaluation_report: string | null;
  suggested_level: TalentLevel | null;
  status: AssessmentStatus;
  started_at: string | null;
  assigned_at: string | null;
  submitted_at: string | null;
  created_at: string;
}

export interface AssessmentGenerateData {
  approval_ids: number[];
  preview_papers: AssessmentOut[];
}

export interface TabSwitchData {
  tab_switch_count: number;
  warning: string;
}

export interface AssessmentSubmitRequest {
  answers_json: AnswerSubmitItem[];
  auto_submitted_by_timeout?: boolean;
}

// ============================================================================
// 5. AI 岗位建模、精准匹配与空缺预警 (3.4 job_matching)
// ============================================================================

export interface PositionParseJDRequest {
  dept_id: number;
  job_name: string;
  job_category?: string;
  target_headcount: number;
  jd_raw_text: string;
}

export interface PositionUpdateRequest {
  dept_id?: number;
  job_name?: string;
  target_headcount?: number;
  min_education?: EducationLevel;
  min_work_years?: number;
  jd_raw_text?: string;
  standard_radar_json?: Record<string, number>;
  required_skills_json?: string[];
  required_qualifications_json?: string[];
}

export interface PositionOut {
  row_version?: number;
  id: number;
  dept_id: number;
  dept_name?: string | null;
  job_name: string;
  job_category: string;
  target_headcount: number;
  current_qualified_count: number;
  min_education: EducationLevel;
  min_work_years: number;
  jd_raw_text: string;
  standard_radar_json: Record<string, number>;
  required_skills_json: string[];
  required_qualifications_json?: string[];
  created_at: string;
}

export interface JobToTalentsMatchRequest {
  job_id: number;
  include_in_service?: boolean;
  include_candidates?: boolean;
  top_k?: number;
}

export interface TalentToJobsMatchRequest {
  talent_id: number;
  top_k?: number;
}

export interface MatchExplanationData {
  advantages: string[];
  shortcomings: string[];
  recommendation: string;
  explanation: string;
}

export interface JobMatchResultOut {
  id: number;
  job_id: number;
  job_name: string;
  talent_id: number;
  talent_name?: string | null;
  dept_name?: string | null;
  person_status?: string | null;
  talent_level?: string | null;
  highest_education?: string | null;
  work_years?: number | null;
  vector_score: number;
  total_score: number;
  dimension_scores: Record<string, number>;
  explanation_json: MatchExplanationData;
  created_at: string;
}

export interface ShortageCandidateItem {
  talent_id: number;
  full_name: string;
  dept_name: string | null;
  talent_level: string;
  person_status: string;
  match_score: number;
  highlight_reason: string;
}

export interface PositionShortageAlertOut {
  job_id: number;
  job_name: string;
  dept_id: number;
  dept_name: string;
  target_headcount: number;
  current_qualified_count: number;
  shortage_gap: number;
  risk_level: 'high' | 'medium';
  recommended_backups: ShortageCandidateItem[];
}

// ============================================================================
// 6. AI 个性化培训成长 (3.5 training)
// ============================================================================

export interface TrainingCourseCreate {
  course_title: string;
  target_dimension: string;
  target_level: TalentLevel;
  content_type: 'doc' | 'link';
  resource_url: string;
  duration_hours: number;
  course_summary: string;
}

export interface TrainingCourseOut extends TrainingCourseCreate {
  id: number;
  created_at: string;
}

export interface WeaknessDiagnosisItem {
  dimension: string;
  standard_score: number;
  actual_score: number;
  gap: number;
}

export interface CapabilityDiagnosisData {
  talent_id: number;
  full_name: string;
  job_name: string | null;
  weaknesses: WeaknessDiagnosisItem[];
}

export interface TrainingPlanCourseItem {
  course_id: number;
  course_title: string;
  checked_in: boolean;
  checked_in_at: string | null;
}

export interface TrainingPlanOut {
  id: number;
  talent_id: number;
  talent_name?: string | null;
  source_assessment_id: number | null;
  plan_title: string;
  weakness_diagnosis: WeaknessDiagnosisItem[];
  course_items_json: TrainingPlanCourseItem[];
  progress_pct: number;
  quiz_questions_json: ExamQuestionItem[] | null;
  quiz_score: number | null;
  quiz_passed: boolean | null;
  due_date: string | null;
  status: TrainingStatus;
  created_at: string;
  legacy_unfrozen?: boolean;
}

export interface CourseCheckinRequest {
  course_id: number;
}

export interface QuizSubmitRequest {
  answers: AnswerSubmitItem[];
}

export interface GrowthEventOut {
  id: number;
  talent_id: number;
  event_type: string;
  event_title: string;
  summary: string | null;
  snapshot_json: Record<string, unknown> | null;
  occurred_at: string;
}

export interface GrowthTimelineData {
  talent_id: number;
  full_name: string;
  current_level: TalentLevel;
  events: GrowthEventOut[];
}

// ============================================================================
// 7. Vanna 问数、制度知识库与统一历史会话 (3.6 & 3.7)
// ============================================================================

export interface AskDataStreamRequest {
  question: string;
  session_id?: number | null;
}

export interface AskDataExportRequest {
  session_id: number;
  message_id: number;
  report_title: string;
  export_format: 'docx' | 'pdf';
  chart_image_base64?: string | null;
}

export interface KBDocumentOut {
  id: number;
  row_version?: number;
  file_id?: number | null;
  current_version_id?: number | null;
  doc_title: string;
  file_ext: string;
  visibility_level: VisibilityLevel;
  chunk_count: number;
  index_status: string;
  uploaded_by: number;
  created_at: string;
}

export interface KBChatStreamRequest {
  question: string;
  session_id?: number | null;
}

export interface ChatSessionOut {
  id: number;
  user_id: number;
  session_type: SessionType;
  title: string;
  context_meta: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export interface ChatMessageOut {
  generation_status?: 'streaming' | 'completed' | 'interrupted' | 'failed';
  id: number;
  session_id: number;
  sender_role: 'user' | 'assistant';
  content: string;
  citations: CitationItem[] | null;
  generated_sql: string | null;
  chart_payload: SSEChartDataPayload | null;
  created_at: string;
}

// ============================================================================
// 8. Skills 技能中心、Dify 扩展、HITL 审批与审计监控 (3.8)
// ============================================================================

export interface SkillComponentOut {
  id: number;
  skill_code: string;
  skill_name: string;
  provider_type: SkillProviderType;
  is_enabled: number;
  custom_preference_rule: string | null;
  config_json: Record<string, unknown> | null;
  call_count: number;
  updated_at: string;
}

export interface SkillComponentUpdateRequest {
  is_enabled: number;
  custom_preference_rule?: string | null;
  config_json?: Record<string, unknown> | null;
}

export interface DifySkillRegisterRequest {
  skill_code: string;
  skill_name: string;
  dify_base_url: string;
  dify_api_key: string;
  custom_preference_rule?: string | null;
}

export interface SkillExecuteRequest {
  inputs: Record<string, unknown>;
}

export interface HITLApprovalOut {
  id: number;
  approval_type: ApprovalType;
  thread_id: string;
  target_talent_id: number;
  target_talent_name?: string | null;
  title: string;
  ai_reason: string;
  draft_payload: Record<string, unknown>;
  status: ApprovalStatus;
  reviewer_id: number | null;
  review_comment: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export interface HITLApproveRequest {
  modified_payload?: Record<string, unknown> | null;
  review_comment?: string;
}

export interface HITLRejectRequest {
  review_comment: string;
}

export interface AuditLogOut {
  id: number;
  user_id: number | null;
  username: string;
  role_code: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  detail_json: Record<string, unknown> | null;
  ip_address: string | null;
  request_id: string | null;
  created_at: string;
}

export interface AICallLogOut {
  id: number;
  request_id: string | null;
  user_id: number | null;
  agent_type: string;
  skill_code: string;
  model_name: string;
  prompt_tokens: number;
  completion_tokens: number;
  latency_ms: number;
  status: string;
  error_msg: string | null;
  created_at: string;
}

export interface AICallMetricsSummary {
  total_calls: number;
  total_tokens: number;
  avg_latency_ms: number;
  error_rate: number;
}

export interface AICallLogPageData extends PaginatedData<AICallLogOut> {
  summary: AICallMetricsSummary;
}
