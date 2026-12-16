import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import { BUSINESS_ERROR_CODES, type TrainingPlanOut } from '@/types';
import type { SuccessionDraftOut } from '@/types/matchingM6';
import type {
  TrainingEffectItem,
  TrainingEffectsOut,
  TrainingPlanGenerateRequest,
  TrainingRetestCreate,
  TrainingRetestOut,
  TrainingStepComplete,
  TrainingStepOut,
} from '@/types/trainingM7';

export type {
  SuccessionDraftOut,
  TrainingEffectItem,
  TrainingEffectsOut,
  TrainingPlanGenerateRequest,
  TrainingRetestCreate,
  TrainingRetestOut,
  TrainingStepComplete,
  TrainingStepOut,
};

export type TrainingErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'interrupted'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedTrainingError {
  kind: TrainingErrorKind;
  code: number;
  message: string;
}

export function createTrainingIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'train';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function classifyTrainingError(err: unknown): ClassifiedTrainingError {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      kind: 'interrupted',
      code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
      message: '连接已中断，本次操作尚未完成，请稍后重试。',
    };
  }
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后查看培训与成长记录。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该培训与培养数据，敏感内容已清空。',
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
          '服务端步骤或计划版本已更新，已保留您当前的表单输入，请先重新加载最新状态后再确认。',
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
          err.message || '未找到对应培训记录，或该阶段增强接口尚未完成服务端联调。',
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
        message: err.message || '提交参数不符合业务规则，请核对来源记录或版本后重试。',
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
        message: err.message || '培养服务暂不可用或连接中断，本次操作未完成，请稍后重试。',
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
    message: '网络连接异常或响应中断，本次操作尚未完成，请重试。',
  };
}

function unwrapSteps(
  payload: TrainingStepOut[] | { items?: TrainingStepOut[] },
): TrainingStepOut[] {
  if (Array.isArray(payload)) return payload;
  return Array.isArray(payload?.items) ? payload.items : [];
}

export const trainingM7Api = {
  getSuccessionDraft: (
    jobId: number,
    draftId: number,
    signal?: AbortSignal,
  ) =>
    apiRequest<SuccessionDraftOut>(
      `/positions/${jobId}/succession-drafts/${draftId}`,
      { signal },
    ),

  generatePlan: (
    body: TrainingPlanGenerateRequest,
    idempotencyKey = createTrainingIdempotencyKey('plan-gen'),
    signal?: AbortSignal,
  ) =>
    apiRequest<{ approval_id: number; plan: TrainingPlanOut }>(
      '/training/plans/generate',
      {
        method: 'POST',
        body,
        idempotencyKey,
        signal,
      },
    ),

  listSteps: async (
    planId: number,
    signal?: AbortSignal,
  ): Promise<TrainingStepOut[]> => {
    const res = await apiRequest<
      TrainingStepOut[] | { items: TrainingStepOut[] }
    >(`/training/plans/${planId}/steps`, { signal });
    return unwrapSteps(res);
  },

  completeStep: (
    planId: number,
    stepId: number,
    body: TrainingStepComplete,
    idempotencyKey = createTrainingIdempotencyKey(`step-done-${stepId}`),
    signal?: AbortSignal,
  ) =>
    apiRequest<TrainingStepOut>(
      `/training/plans/${planId}/steps/${stepId}/complete`,
      {
        method: 'POST',
        body,
        idempotencyKey,
        signal,
      },
    ),

  createRetest: (
    planId: number,
    body: TrainingRetestCreate,
    idempotencyKey = createTrainingIdempotencyKey(`retest-${planId}`),
    signal?: AbortSignal,
  ) =>
    apiRequest<TrainingRetestOut>(`/training/plans/${planId}/retests`, {
      method: 'POST',
      body,
      idempotencyKey,
      signal,
    }),

  getEffects: (planId: number, signal?: AbortSignal) =>
    apiRequest<TrainingEffectsOut>(`/training/plans/${planId}/effects`, {
      signal,
    }),
};
