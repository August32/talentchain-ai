import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import { BUSINESS_ERROR_CODES } from '@/types';
import type {
  HeadcountPosition,
  ReviewCalibration,
  ReviewCalibrationRequest,
  ReviewCycleCreate,
  ReviewCycleDetail,
  ReviewCycleList,
  ReviewCycleSummary,
  ReviewDepartment,
  ReviewTalent,
  ReviewSuggestions,
} from '@/types/orgReviews';
import {
  NINE_BOX_CELL_META,
  NINE_BOX_GRID_ROWS,
  bandLabel,
  buildCalibrationPreview,
  buildOrgTree,
  classifyBand,
  collectDepartmentPositions,
  computeNineBoxPosition,
  partitionNineBoxTalents,
  sumPositions,
  type CalibrationPreview,
  type NineBoxPartition,
  type OrgTreeNode,
} from '@/pages/talents/orgReviewLogic';

export {
  NINE_BOX_CELL_META,
  NINE_BOX_GRID_ROWS,
  bandLabel,
  buildCalibrationPreview,
  buildOrgTree,
  classifyBand,
  collectDepartmentPositions,
  computeNineBoxPosition,
  partitionNineBoxTalents,
  sumPositions,
};

export type {
  CalibrationPreview,
  HeadcountPosition,
  NineBoxPartition,
  OrgTreeNode,
  ReviewCalibration,
  ReviewCalibrationRequest,
  ReviewCycleCreate,
  ReviewCycleDetail,
  ReviewCycleList,
  ReviewCycleSummary,
  ReviewDepartment,
  ReviewTalent,
};

export type OrgReviewErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedOrgReviewError {
  kind: OrgReviewErrorKind;
  code: number;
  message: string;
}

export function createOrgReviewIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'review';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function formatReviewTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 19).replace('T', ' ');
}

const EVIDENCE_KEY_LABELS: Record<string, string> = {
  source: '来源说明',
  source_type: '来源类型',
  source_version: '来源版本',
  note: '核验依据',
  label: '依据标题',
  excerpt: '原文摘录',
  assessment_id: '测评编号',
  performance_source: '绩效依据',
  potential_source: '潜力依据',
  performance: '绩效分',
  potential: '潜力分',
  position: '九宫格位置',
  status: '盘点状态',
};

export function formatEvidenceKeyLabel(key: string): string {
  if (Object.hasOwn(EVIDENCE_KEY_LABELS, key)) {
    return EVIDENCE_KEY_LABELS[key];
  }
  return key;
}

export function formatEvidenceRecordEntries(
  record: Record<string, unknown> | null | undefined,
): Array<{ label: string; value: string }> {
  if (!record || typeof record !== 'object') return [];
  const entries: Array<{ label: string; value: string }> = [];
  for (const [k, v] of Object.entries(record)) {
    if (v === null || v === undefined || v === '') continue;
    const text =
      typeof v === 'string' || typeof v === 'number'
        ? String(v)
        : typeof v === 'boolean'
          ? v
            ? '是'
            : '否'
          : Array.isArray(v)
            ? v.map((item) => String(item)).join('、')
            : JSON.stringify(v);
    entries.push({ label: formatEvidenceKeyLabel(k), value: text });
  }
  return entries;
}

export function classifyOrgReviewError(err: unknown): ClassifiedOrgReviewError {
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后再查看组织编制与周期盘点数据。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该盘点范围，受限内容已隐藏。',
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
          '该人员的盘点校准版本已被他人更新，已为您刷新最新盘点结果并保留您的待提交草稿，请核对后再提交。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.NOT_FOUND || status === 404) {
      return {
        kind: 'not_found',
        code,
        message: '未找到指定盘点周期，或该后端接口尚未接通联调。',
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
        message: err.message || '提交参数不符合要求，请核对分值与阈值范围后重试。',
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
        message: '盘点服务暂不可用，请稍后重试。',
      };
    }
    return {
      kind: 'unknown',
      code,
      message: err.message || '操作未能完成，请稍后重试。',
    };
  }
  return {
    kind: 'service_unavailable',
    code: BUSINESS_ERROR_CODES.DEPENDENCY_UNAVAILABLE,
    message: '网络连接异常，请稍后重试。',
  };
}

export const orgReviewsApi = {
  suggest: (cycleId: number, talentIds: number[]) =>
    apiRequest<ReviewSuggestions>(`/reviews/cycles/${cycleId}/suggestions`, {
      method: 'POST', body: { talent_ids: talentIds },
    }),
  listCycles: (signal?: AbortSignal) =>
    apiRequest<ReviewCycleList | ReviewCycleSummary[]>('/reviews/cycles', {
      signal,
    }).then((res) => {
      const items = Array.isArray(res) ? res : (res.items ?? []);
      return [...items].sort((a, b) => {
        if (a.period !== b.period) return b.period.localeCompare(a.period);
        return b.version_no - a.version_no;
      });
    }),

  createCycle: (body: ReviewCycleCreate, idempotencyKey: string) =>
    apiRequest<ReviewCycleDetail>('/reviews/cycles', {
      method: 'POST',
      body,
      idempotencyKey,
    }),

  getCycle: (cycleId: number, signal?: AbortSignal) =>
    apiRequest<ReviewCycleDetail>(`/reviews/cycles/${cycleId}`, { signal }),

  submitCalibration: (
    cycleId: number,
    talentId: number,
    body: ReviewCalibrationRequest,
    calibrationVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<ReviewCycleDetail>(
      `/reviews/cycles/${cycleId}/talents/${talentId}/calibrations`,
      {
        method: 'POST',
        body,
        version: calibrationVersion,
        idempotencyKey,
      },
    ),
};
