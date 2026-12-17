import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import { versions, type VersionList } from '@/services/versions';
import {
  BUSINESS_ERROR_CODES,
  type JobToTalentsMatchRequest,
  type TalentToJobsMatchRequest,
} from '@/types';
import type {
  HardCondition,
  MatchCandidate,
  MatchEvidence,
  MatchFactor,
  MatchPair,
  MatchWeights,
  MatchingResults,
  SuccessionCandidateOut,
  SuccessionDraftOut,
  SuccessionDraftRequest,
  SuccessionPlan,
  SuccessionRequest,
  WeightComparison,
  WeightSimulationRequest,
  WeightSuggestion,
} from '@/types/matchingM6';
import {
  MATCH_FACTOR_LABELS,
  MATCH_FACTOR_ORDER,
  computeRankDelta,
  filterCandidateEvidence,
  formatConditionValue,
  formatExpectedMonths,
  formatHardConditionField,
  formatHardStatus,
  formatSuccessionTier,
  isRankableCandidate,
  partitionMatchPairs,
  validateWeights,
  type PartitionedMatchPairs,
} from '@/pages/matching/m6Logic';

export {
  MATCH_FACTOR_LABELS,
  MATCH_FACTOR_ORDER,
  computeRankDelta,
  filterCandidateEvidence,
  formatConditionValue,
  formatExpectedMonths,
  formatHardConditionField,
  formatHardStatus,
  formatSuccessionTier,
  isRankableCandidate,
  partitionMatchPairs,
  validateWeights,
};

export type {
  HardCondition,
  MatchCandidate,
  MatchEvidence,
  MatchFactor,
  MatchPair,
  MatchWeights,
  MatchingResults,
  PartitionedMatchPairs,
  SuccessionCandidateOut,
  SuccessionDraftOut,
  SuccessionDraftRequest,
  SuccessionPlan,
  SuccessionRequest,
  VersionList,
  WeightComparison,
  WeightSimulationRequest,
  WeightSuggestion,
};

export type MatchingErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedMatchingError {
  kind: MatchingErrorKind;
  code: number;
  message: string;
}

export function createMatchingIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'match';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function classifyMatchingError(err: unknown): ClassifiedMatchingError {
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后再查看人岗匹配与继任数据。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该岗位/人才匹配信息，受限结果已隐藏。',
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
          '岗位版本或继任证据已更新，已保留您的培养草稿说明，请先刷新继任证据后重新确认提交。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.NOT_FOUND || status === 404) {
      return {
        kind: 'not_found',
        code,
        message: '未找到指定岗位、草稿记录，或后端匹配接口尚未接通联调。',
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
        message: err.message || '提交参数不符合规范，请检查权重之和或表单内容后重试。',
      };
    }
    if (
      code === BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE ||
      code === BUSINESS_ERROR_CODES.AI_UPSTREAM_ERROR ||
      code === BUSINESS_ERROR_CODES.INTERNAL_ERROR ||
      (status !== undefined && status >= 500)
    ) {
      const explicitQuotaMsg =
        err.message &&
        /上限|预算|停止|未配置|冻结/.test(err.message)
          ? err.message
          : null;
      return {
        kind: 'service_unavailable',
        code,
        message: explicitQuotaMsg ?? '匹配或建议服务暂不可用，请稍后重试。',
      };
    }
    return {
      kind: 'unknown',
      code,
      message: err.message || '请求未能完成，请稍后重试。',
    };
  }
  return {
    kind: 'service_unavailable',
    code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
    message: '网络连接异常，请稍后重试。',
  };
}

export const matchingM6Api = {
  matchJobToTalents: (
    body: JobToTalentsMatchRequest,
    signal?: AbortSignal,
  ) =>
    apiRequest<MatchingResults>('/matching/m6/job-to-talents', {
      method: 'POST',
      body,
      signal,
    }),

  matchTalentToJobs: (
    body: TalentToJobsMatchRequest,
    signal?: AbortSignal,
  ) =>
    apiRequest<MatchingResults>('/matching/m6/talent-to-jobs', {
      method: 'POST',
      body,
      signal,
    }),

  simulateWeights: (body: WeightSimulationRequest, signal?: AbortSignal) =>
    apiRequest<WeightComparison>('/matching/weight-simulations', {
      method: 'POST',
      body,
      signal,
    }),

  suggestWeights: (jobId: number, signal?: AbortSignal) =>
    apiRequest<WeightSuggestion>(`/positions/${jobId}/weight-suggestions`, {
      method: 'POST',
      signal,
    }),

  getSuccessionPlan: (
    jobId: number,
    body: SuccessionRequest = { top_k: 10 },
    signal?: AbortSignal,
  ) =>
    apiRequest<SuccessionPlan>(`/positions/${jobId}/succession`, {
      method: 'POST',
      body,
      signal,
    }),

  createSuccessionDraft: (
    jobId: number,
    body: SuccessionDraftRequest,
    jobVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<SuccessionDraftOut>(`/positions/${jobId}/succession-drafts`, {
      method: 'POST',
      body,
      version: jobVersion,
      idempotencyKey,
    }),

  getSuccessionDraft: (
    jobId: number,
    draftId: number,
    signal?: AbortSignal,
  ) =>
    apiRequest<SuccessionDraftOut>(
      `/positions/${jobId}/succession-drafts/${draftId}`,
      { signal },
    ),

  listWeightVersions: (jobId: number, signal?: AbortSignal) =>
    versions.list('weights', jobId, signal),
};
