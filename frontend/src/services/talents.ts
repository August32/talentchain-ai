import { apiRequest } from '@/services/apiClient';
import { ApiBusinessError } from '@/services/mockServer';
import { versions, type VersionItem, type VersionList } from '@/services/versions';
import {
  BUSINESS_ERROR_CODES,
  type UploadTaskProgressData,
} from '@/types';
import type {
  ProfileDimension,
  SkillTagList,
  SkillTagOut,
  SkillTagWrite,
  TagGraphMappingList,
  TagGraphMappingOut,
  TagGraphMappingWrite,
  TalentEvidence,
  TalentProfileHistory,
  TalentProfileSnapshot,
  TalentSkillList,
  TalentSkillOut,
  TalentSkillReviewRequest,
  TalentSkillWrite,
} from '@/types/talentM6';
import {
  alignComparisonWithEvidence,
  canReviewSubmittedRecord,
  filterOwnEvidence,
  formatEvidenceSourceLabel,
  isValidSkillNodeKey,
  normalizeAliases,
  normalizeProficiency,
  normalizeProfileHistory,
  normalizeTalentSkills,
  pickApprovedGraphMapping,
  resolveMappingIfMatchVersion,
  validateDimensionScore,
  verifyTalentSkill,
  type AlignedComparisonView,
  type AlignedDimensionCell,
  type AlignedDimensionRow,
  type AlignedPersonInput,
  type VerifiedDimension,
  type VerifiedProfileSnapshot,
  type VerifiedTalentSkill,
} from '@/pages/talents/evidence';

export {
  alignComparisonWithEvidence,
  canReviewSubmittedRecord,
  filterOwnEvidence,
  formatEvidenceSourceLabel,
  isValidSkillNodeKey,
  normalizeAliases,
  normalizeProficiency,
  normalizeProfileHistory,
  normalizeTalentSkills,
  pickApprovedGraphMapping,
  resolveMappingIfMatchVersion,
  validateDimensionScore,
  verifyTalentSkill,
};

export type {
  AlignedComparisonView,
  AlignedDimensionCell,
  AlignedDimensionRow,
  AlignedPersonInput,
  ProfileDimension,
  SkillTagList,
  SkillTagOut,
  SkillTagWrite,
  TagGraphMappingList,
  TagGraphMappingOut,
  TagGraphMappingWrite,
  TalentEvidence,
  TalentProfileHistory,
  TalentProfileSnapshot,
  TalentSkillList,
  TalentSkillOut,
  TalentSkillReviewRequest,
  TalentSkillWrite,
  VerifiedDimension,
  VerifiedProfileSnapshot,
  VerifiedTalentSkill,
  VersionItem,
  VersionList,
};

export type TalentErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'invalid'
  | 'service_unavailable'
  | 'unknown';

export interface ClassifiedTalentError {
  kind: TalentErrorKind;
  code: number;
  message: string;
}

export interface ArchiveVersionDiffItem {
  field: string;
  before: unknown;
  after: unknown;
}

export interface PersistedUploadRecovery {
  taskId: string;
  ownerUserId: number;
  queueNames: string[];
  total: number;
  savedAt: string;
}

const UPLOAD_RECOVERY_STORAGE_KEY = 'tc_talents_upload_recovery_v1';
const ACTIVE_UPLOAD_STORE_KEY = 'tc_active_resume_upload_v1';

const ARCHIVE_FIELD_LABELS: Record<string, string> = {
  full_name: '姓名',
  person_status: '人员状态',
  dept_id: '归属部门编号',
  dept_name: '归属部门',
  job_id: '在岗岗位编号',
  job_name: '在岗岗位',
  talent_level: '能力职级',
  potential_grade: '潜力评级',
  work_years: '工作年限',
  highest_education: '最高学历',
  school_name: '毕业院校',
  major: '所学专业',
  phone: '联系电话',
  ai_summary: 'AI 画像摘要',
  radar_scores: '六维能力评分',
  profile_tags: '画像标签',
  work_experiences: '工作经历',
  project_experiences: '项目经历',
};

export function formatArchiveFieldLabel(field: string): string {
  if (Object.hasOwn(ARCHIVE_FIELD_LABELS, field)) {
    return ARCHIVE_FIELD_LABELS[field];
  }
  return field;
}

export function formatSnapshotDate(iso: string | null | undefined): string {
  if (!iso) return '当前生效';
  const match = iso.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toISOString().slice(0, 10);
}

export function createTalentIdempotencyKey(prefix: string): string {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'talent';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${safe}-${Date.now()}-${rand}`;
}

export function isTalentAuthRevoked(err: unknown): boolean {
  const classified = classifyTalentError(err);
  return classified.kind === 'forbidden' || classified.kind === 'unauthorized';
}

export function classifyTalentError(err: unknown): ClassifiedTalentError {
  if (err instanceof ApiBusinessError) {
    const code = err.code;
    const status = err.status;
    if (code === BUSINESS_ERROR_CODES.UNAUTHORIZED || status === 401) {
      return {
        kind: 'unauthorized',
        code,
        message: '登录状态已失效，请重新登录后再查看受控人才数据。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.FORBIDDEN || status === 403) {
      return {
        kind: 'forbidden',
        code,
        message: '当前账号权限已变更或无权访问该档案内容，受限信息已隐藏。',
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
        message: '该记录已被其他操作更新，请先刷新最新数据后再提交。',
      };
    }
    if (code === BUSINESS_ERROR_CODES.NOT_FOUND || status === 404) {
      return {
        kind: 'not_found',
        code,
        message: '未找到对应记录，或该后端接口尚未接通联调。',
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
        message: err.message || '提交内容不符合规范，请核对后重试。',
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
        message: '服务暂不可用，请稍后重试。',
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

export function saveUploadRecoveryTask(
  task: PersistedUploadRecovery | null,
): void {
  if (typeof window === 'undefined') return;
  try {
    if (!task) {
      window.sessionStorage.removeItem(UPLOAD_RECOVERY_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(
        UPLOAD_RECOVERY_STORAGE_KEY,
        JSON.stringify(task),
      );
    }
  } catch {
    // ignore storage quota errors
  }
}

export function loadUploadRecoveryTask(
  currentUserId: number | null | undefined,
): PersistedUploadRecovery | null {
  if (typeof window === 'undefined' || !currentUserId) return null;
  for (const key of [UPLOAD_RECOVERY_STORAGE_KEY, ACTIVE_UPLOAD_STORE_KEY]) {
    try {
      const raw = window.sessionStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<PersistedUploadRecovery>;
      if (
        typeof parsed.taskId === 'string' &&
        parsed.taskId.trim() &&
        parsed.ownerUserId === currentUserId
      ) {
        return {
          taskId: parsed.taskId,
          ownerUserId: parsed.ownerUserId,
          queueNames: Array.isArray(parsed.queueNames)
            ? parsed.queueNames.filter((x): x is string => typeof x === 'string')
            : [],
          total: typeof parsed.total === 'number' ? parsed.total : 0,
          savedAt:
            typeof parsed.savedAt === 'string'
              ? parsed.savedAt
              : new Date().toISOString(),
        };
      }
    } catch {
      // ignore parse errors
    }
  }
  return null;
}

export function formatArchiveValue(value: unknown): string {
  if (value === null || value === undefined || value === '') return '未填写';
  if (typeof value === 'string' || typeof value === 'number') {
    return String(value);
  }
  if (typeof value === 'boolean') return value ? '是' : '否';
  if (Array.isArray(value)) {
    if (value.length === 0) return '暂无';
    if (value.every((v) => typeof v === 'string' || typeof v === 'number')) {
      return value.join('、');
    }
    return `共 ${value.length} 项记录`;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return '暂无';
    return entries
      .slice(0, 6)
      .map(([k, v]) => `${formatArchiveFieldLabel(k)}: ${formatArchiveValue(v)}`)
      .join('；');
  }
  return String(value);
}

export const talentsM6Api = {
  getProfileHistory: (talentId: number, signal?: AbortSignal) =>
    apiRequest<TalentProfileHistory>(`/talents/${talentId}/profile-history`, {
      signal,
    }).then((res) => normalizeProfileHistory(talentId, res)),

  listSkillTags: (signal?: AbortSignal) =>
    apiRequest<SkillTagList | SkillTagOut[]>('/talents/tags', { signal }).then(
      (res) => (Array.isArray(res) ? res : (res.items ?? [])),
    ),

  createSkillTag: (body: SkillTagWrite, idempotencyKey: string) =>
    apiRequest<SkillTagOut>('/talents/tags', {
      method: 'POST',
      body,
      idempotencyKey,
    }),

  updateSkillTag: (
    tagId: number,
    body: SkillTagWrite,
    rowVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<SkillTagOut>(`/talents/tags/${tagId}`, {
      method: 'PUT',
      body,
      version: rowVersion,
      idempotencyKey,
    }),

  getUploadTask: (taskId: string, signal?: AbortSignal) =>
    apiRequest<UploadTaskProgressData>(
      `/talents/tasks/${encodeURIComponent(taskId.trim())}`,
      { signal },
    ),

  listUploadTasks: (signal?: AbortSignal) =>
    apiRequest<{ items?: UploadTaskProgressData[] } | UploadTaskProgressData[]>(
      '/talents/tasks',
      { signal },
    ).then((res) => (Array.isArray(res) ? res : (res.items ?? []))),

  listTalentSkills: (talentId: number, signal?: AbortSignal) =>
    apiRequest<TalentSkillList | TalentSkillOut[]>(
      `/talents/${talentId}/skills`,
      { signal },
    ).then((res) =>
      normalizeTalentSkills(
        talentId,
        Array.isArray(res) ? res : (res.items ?? []),
      ),
    ),

  createTalentSkill: (
    talentId: number,
    body: TalentSkillWrite,
    idempotencyKey: string,
  ) =>
    apiRequest<TalentSkillOut>(`/talents/${talentId}/skills`, {
      method: 'POST',
      body,
      idempotencyKey,
    }),

  reviewTalentSkill: (
    talentId: number,
    skillId: number,
    body: TalentSkillReviewRequest,
    rowVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<TalentSkillOut>(
      `/talents/${talentId}/skills/${skillId}/review`,
      {
        method: 'POST',
        body,
        version: rowVersion,
        idempotencyKey,
      },
    ),

  listTagGraphMappings: (tagId: number, signal?: AbortSignal) =>
    apiRequest<TagGraphMappingList | TagGraphMappingOut[]>(
      `/talents/tags/${tagId}/graph-mapping`,
      { signal },
    ).then((res) => {
      const items = Array.isArray(res) ? res : (res.items ?? []);
      return [...items].sort((a, b) => b.version_no - a.version_no);
    }),

  upsertTagGraphMapping: (
    tagId: number,
    body: TagGraphMappingWrite,
    ifMatchVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<TagGraphMappingOut>(`/talents/tags/${tagId}/graph-mapping`, {
      method: 'PUT',
      body,
      version: ifMatchVersion,
      idempotencyKey,
    }),

  reviewTagGraphMapping: (
    tagId: number,
    mappingId: number,
    body: TalentSkillReviewRequest,
    rowVersion: number,
    idempotencyKey: string,
  ) =>
    apiRequest<TagGraphMappingOut>(
      `/talents/tags/${tagId}/graph-mapping/${mappingId}/review`,
      {
        method: 'POST',
        body,
        version: rowVersion,
        idempotencyKey,
      },
    ),

  listArchiveVersions: (
    talentId: number,
    signal?: AbortSignal,
  ): Promise<VersionList> => versions.list('archive', talentId, signal),

  diffArchiveVersions: (
    talentId: number,
    beforeId: number,
    afterId: number,
  ): Promise<{ changes: ArchiveVersionDiffItem[] }> =>
    versions.diff('archive', talentId, beforeId, afterId),
};
