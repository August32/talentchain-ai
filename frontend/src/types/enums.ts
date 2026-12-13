/**
 * 全局共享枚举与统一业务错误码常量（严格 1:1 对齐 04 §5.1、05 §4 与 backend/app/models/enums.py）
 * 只读契约文件：并行开发阶段严禁 Worker 私自篡改字段或转驼峰。
 */

export type UserRole = 'employee' | 'hr' | 'executive' | 'admin';

export type DataScope = 'all' | 'dept' | 'self';

export type PersonStatus = 'in_service' | 'candidate_pool';

export type EducationLevel = '博士' | '硕士' | '本科' | '大专' | '其他';

export type TalentLevel = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export type PotentialGrade = 'A' | 'B' | 'C';

export type VisibilityLevel = 'public' | 'hr' | 'executive';

export type ApprovalType = 'archive_merge' | 'level_change' | 'task_dispatch';

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'superseded';

export type SessionType = 'policy_rag' | 'talent_rag' | 'ask_data';

export type AssessmentStatus = 'draft' | 'assigned' | 'grading' | 'completed' | 'expired';

export type TrainingStatus = 'draft' | 'active' | 'completed' | 'overdue';

export type SkillProviderType = 'builtin' | 'dify';

export type NotifyType =
  | 'exam_assigned'
  | 'training_assigned'
  | 'hitl_pending'
  | 'overdue_alert';

export type RecommendedChartType = 'bar' | 'pie' | 'line' | 'radar' | 'table';

export type SSEStepCode =
  | 'retrieving'
  | 'reranking'
  | 'generating_sql'
  | 'querying_db'
  | 'analyzing';

export const BUSINESS_ERROR_CODES = {
  OK: 0,
  INVALID_PARAMS: 40001,
  FILE_LIMIT_EXCEEDED: 40002,
  UNSUPPORTED_FILE_TYPE: 40003,
  SQL_GUARD_BLOCKED: 40004,
  UNAUTHORIZED: 40101,
  FORBIDDEN: 40301,
  NOT_FOUND: 40401,
  APPROVAL_ALREADY_PROCESSED: 40901,
  VERSION_CONFLICT: 40902,
  WORKFLOW_REQUIRED: 40903,
  SKILL_DISABLED: 42301,
  RATE_LIMITED: 42901,
  INTERNAL_ERROR: 50000,
  AI_UPSTREAM_ERROR: 50001,
  DIFY_BRIDGE_UNAVAILABLE: 50301,
  DEPENDENCY_UNAVAILABLE: 50302,
} as const;

export type BusinessErrorCode =
  (typeof BUSINESS_ERROR_CODES)[keyof typeof BUSINESS_ERROR_CODES];
