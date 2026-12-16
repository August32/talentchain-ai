import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import { BUSINESS_ERROR_CODES, type PaginatedData } from '@/types';
import type {
  AssessmentAnswersSave,
  AssessmentSessionState,
  PaperCreate,
  PaperOut,
  QuestionOut,
  QuestionWrite,
  ScoreReportOut,
  ScoreReviewCreate,
} from '@/types/assessmentM7';

export type {
  AssessmentAnswersSave,
  AssessmentSessionState,
  PaperCreate,
  PaperOut,
  QuestionOut,
  QuestionWrite,
  ScoreReportOut,
  ScoreReviewCreate,
};

export type AssessmentErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'interrupted'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedAssessmentError {
  kind: AssessmentErrorKind;
  code: number;
  message: string;
}

export interface QuestionListQuery {
  page?: number;
  page_size?: number;
  job_category?: string;
  capability_dim?: string;
  difficulty_level?: string;
  question_type?: 'single' | 'multi' | 'scenario' | '';
  keyword?: string;
}

export interface QuestionListResult {
  items: QuestionOut[];
  total: number;
  page: number;
  page_size: number;
}

export function createAssessmentIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'assess';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function classifyAssessmentError(err: unknown): ClassifiedAssessmentError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      kind: 'interrupted',
      code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      message: '连接已中断，本次操作尚未完成，请检查网络或重新同步后再试。',
    };
  }
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后继续测评操作。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该测评资源，已停止加载并隐藏受限内容。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.VERSION_CONFLICT ||
      code === BUSINESS_ERROR_CODES.APPROVAL_ALREADY_PROCESSED ||
      status === 409
    ) {
      return {
        kind: 'conflict',
        code,
        message:
          err.message ||
          '服务端版本已更新（或答卷已被其他窗口保存/提交），请先同步最新状态再继续。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.NOT_FOUND ||
      status === 404 ||
      status === 405 ||
      status === 501
    ) {
      return {
        kind: 'not_found',
        code,
        message:
          err.message || '未找到对应记录，或该测评增强接口尚未完成服务端联调。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.INVALID_PARAMS ||
      status === 400 ||
      status === 422
    ) {
      return {
        kind: 'invalid',
        code,
        message: err.message || '提交内容不符合规则，请核对必填项、分值或题目选择后重试。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE ||
      code === BUSINESS_ERROR_CODES.AI_UPSTREAM_ERROR ||
      code === BUSINESS_ERROR_CODES.INTERNAL_ERROR ||
      (status !== undefined && status >= 500)
    ) {
      return {
        kind: 'service_unavailable',
        code,
        message: err.message || '测评服务暂不可用或连接中断，本次操作未完成，请稍后重试。',
      };
    }
    return {
      kind: 'unknown',
      code,
      message: err.message || '请求未能完成，请稍后重试。',
    };
  }
  return {
    kind: 'interrupted',
    code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
    message: '网络连接异常或响应中断，本次操作未完成，请稍后重试。',
  };
}

function unwrapQuestionPage(
  payload: QuestionOut[] | PaginatedData<QuestionOut> | { items?: QuestionOut[]; total?: number; page?: number; page_size?: number },
): QuestionListResult {
  if (Array.isArray(payload)) {
    return {
      items: payload,
      total: payload.length,
      page: 1,
      page_size: payload.length || 20,
    };
  }
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return {
    items,
    total: typeof payload?.total === 'number' ? payload.total : items.length,
    page: typeof payload?.page === 'number' ? payload.page : 1,
    page_size: typeof payload?.page_size === 'number' ? payload.page_size : 20,
  };
}

function unwrapReviewList(
  payload: ScoreReportOut[] | { items?: ScoreReportOut[] },
): ScoreReportOut[] {
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload?.items) ? payload.items : [];
}

export const assessmentM7Api = {
  listQuestions: async (
    query: QuestionListQuery = {},
    signal?: AbortSignal,
  ): Promise<QuestionListResult> => {
    const res = await apiRequest<
      QuestionOut[] | PaginatedData<QuestionOut>
    >('/questions', {
      query: {
        page: query.page ?? 1,
        page_size: query.page_size ?? 50,
        job_category: query.job_category,
        capability_dim: query.capability_dim,
        difficulty_level: query.difficulty_level,
        question_type: query.question_type || undefined,
        keyword: query.keyword,
      },
      signal,
    });
    return unwrapQuestionPage(res);
  },

  createQuestion: (
    body: QuestionWrite,
    idempotencyKey = createAssessmentIdempotencyKey('q-create'),
    signal?: AbortSignal,
  ) =>
    apiRequest<QuestionOut>('/questions', {
      method: 'POST',
      body,
      idempotencyKey,
      signal,
    }),

  updateQuestion: (
    id: number,
    body: QuestionWrite,
    rowVersion: number,
    idempotencyKey = createAssessmentIdempotencyKey('q-update'),
    signal?: AbortSignal,
  ) =>
    apiRequest<QuestionOut>(`/questions/${id}`, {
      method: 'PUT',
      body,
      version: rowVersion,
      idempotencyKey,
      signal,
    }),

  createPaper: (
    body: PaperCreate,
    idempotencyKey = createAssessmentIdempotencyKey('paper-freeze'),
    signal?: AbortSignal,
  ) =>
    apiRequest<PaperOut>('/papers', {
      method: 'POST',
      body,
      idempotencyKey,
      signal,
    }),

  getPaper: (id: number, signal?: AbortSignal) =>
    apiRequest<PaperOut>(`/papers/${id}`, { signal }),

  getSession: (assessmentId: number, signal?: AbortSignal) =>
    apiRequest<AssessmentSessionState>(`/assessments/${assessmentId}/session`, {
      signal,
    }),

  saveAnswers: (
    assessmentId: number,
    body: AssessmentAnswersSave,
    idempotencyKey = createAssessmentIdempotencyKey('ans-save'),
    signal?: AbortSignal,
  ) =>
    apiRequest<AssessmentSessionState>(`/assessments/${assessmentId}/answers`, {
      method: 'PUT',
      body,
      idempotencyKey,
      signal,
    }),

  listReviews: async (
    assessmentId: number,
    signal?: AbortSignal,
  ): Promise<ScoreReportOut[]> => {
    const res = await apiRequest<ScoreReportOut[] | { items: ScoreReportOut[] }>(
      `/assessments/${assessmentId}/reviews`,
      { signal },
    );
    return unwrapReviewList(res);
  },

  createReview: (
    assessmentId: number,
    body: ScoreReviewCreate,
    idempotencyKey = createAssessmentIdempotencyKey('score-review'),
    signal?: AbortSignal,
  ) =>
    apiRequest<ScoreReportOut>(`/assessments/${assessmentId}/reviews`, {
      method: 'POST',
      body,
      idempotencyKey,
      signal,
    }),
};
