import type {
  ProfileDimension,
  TagGraphMappingOut,
  TalentEvidence,
  TalentProfileHistory,
  TalentSkillOut,
} from '../../types/talentM6';

export interface VerifiedDimension {
  dimension: string;
  score: number | null;
  evidence: TalentEvidence[];
  unverifiedReason: string | null;
}

export interface VerifiedProfileSnapshot {
  id: number;
  talent_id: number;
  version_no: number;
  valid_from: string;
  valid_to: string | null;
  reason: string;
  dimensions: VerifiedDimension[];
}

export interface AlignedPersonInput {
  id: number;
  name: string;
  radarScores?: Record<string, number> | null;
  latestSnapshot?: VerifiedProfileSnapshot | null;
}

export interface AlignedDimensionCell {
  talentId: number;
  score: number | null;
  evidence: TalentEvidence[];
  fromSnapshot: boolean;
  unverifiedReason: string | null;
}

export interface AlignedDimensionRow {
  dimension: string;
  cells: AlignedDimensionCell[];
  difference: number | null;
  maxScore: number | null;
}

export interface AlignedComparisonView {
  dimensions: string[];
  rows: AlignedDimensionRow[];
  complete: boolean[];
  averages: Array<number | null>;
}

const SOURCE_TYPE_LABELS: Record<TalentEvidence['source_type'], string> = {
  archive: '人才档案',
  assessment: '能力测评',
  training: '培养记录',
};

export function formatEvidenceSourceLabel(
  sourceType: TalentEvidence['source_type'],
): string {
  return SOURCE_TYPE_LABELS[sourceType] ?? '业务记录';
}

export function normalizeAliases(raw: string | string[]): string[] {
  const list = Array.isArray(raw) ? raw : raw.split(/[,，、;\n]+/);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

export function filterOwnEvidence(
  talentId: number,
  evidence?: TalentEvidence[] | null,
): TalentEvidence[] {
  if (!Array.isArray(evidence)) return [];
  return evidence.filter(
    (ev) =>
      ev &&
      typeof ev === 'object' &&
      ev.talent_id === talentId &&
      Number.isInteger(ev.source_id) &&
      ev.source_id > 0 &&
      Number.isInteger(ev.source_version) &&
      ev.source_version >= 1 &&
      typeof ev.label === 'string' &&
      ev.label.trim().length > 0 &&
      typeof ev.excerpt === 'string' &&
      ev.excerpt.trim().length > 0,
  );
}

export function validateDimensionScore(
  talentId: number,
  dim: ProfileDimension,
): VerifiedDimension {
  const ownEvidence = filterOwnEvidence(talentId, dim.evidence);
  const rawScore = dim.score;
  const hasValidNumber =
    typeof rawScore === 'number' &&
    Number.isFinite(rawScore) &&
    rawScore >= 0 &&
    rawScore <= 100;

  if (!hasValidNumber) {
    return {
      dimension: dim.dimension,
      score: null,
      evidence: ownEvidence,
      unverifiedReason: null,
    };
  }

  // 缺证据不填分：数值必须携带同一人才的来源、版本、定位证据
  if (ownEvidence.length === 0) {
    return {
      dimension: dim.dimension,
      score: null,
      evidence: [],
      unverifiedReason: '缺少同一人才的来源与版本证据，已按未评分留空',
    };
  }

  return {
    dimension: dim.dimension,
    score: rawScore,
    evidence: ownEvidence,
    unverifiedReason: null,
  };
}

export function normalizeProfileHistory(
  talentId: number,
  payload: TalentProfileHistory | null | undefined,
): VerifiedProfileSnapshot[] {
  const items = Array.isArray(payload?.items) ? payload.items : [];
  return items
    .filter((snap) => snap && snap.talent_id === talentId)
    .map((snap) => ({
      id: snap.id,
      talent_id: snap.talent_id,
      version_no: snap.version_no,
      valid_from: snap.valid_from,
      valid_to: snap.valid_to ?? null,
      reason: snap.reason,
      dimensions: Array.isArray(snap.dimensions)
        ? snap.dimensions.map((dim) => validateDimensionScore(talentId, dim))
        : [],
    }))
    .sort((a, b) => b.version_no - a.version_no);
}

function validFallbackScores(
  scores?: Record<string, number> | null,
): Array<[string, number]> {
  return Object.entries(scores ?? {}).filter(
    ([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100,
  );
}

export function alignComparisonWithEvidence(
  people: AlignedPersonInput[],
): AlignedComparisonView {
  const dimOrder: string[] = [];
  const seenDims = new Set<string>();

  const perPersonMaps = people.map((person) => {
    const map = new Map<string, AlignedDimensionCell>();
    if (person.latestSnapshot && person.latestSnapshot.dimensions.length > 0) {
      for (const dim of person.latestSnapshot.dimensions) {
        if (!seenDims.has(dim.dimension)) {
          seenDims.add(dim.dimension);
          dimOrder.push(dim.dimension);
        }
        map.set(dim.dimension, {
          talentId: person.id,
          score: dim.score,
          evidence: dim.evidence,
          fromSnapshot: true,
          unverifiedReason: dim.unverifiedReason,
        });
      }
      return map;
    }

    for (const [name, value] of validFallbackScores(person.radarScores)) {
      if (!seenDims.has(name)) {
        seenDims.add(name);
        dimOrder.push(name);
      }
      map.set(name, {
        talentId: person.id,
        score: value,
        evidence: [],
        fromSnapshot: false,
        unverifiedReason: null,
      });
    }
    return map;
  });

  const rows: AlignedDimensionRow[] = dimOrder.map((dimension) => {
    const cells: AlignedDimensionCell[] = people.map((person, idx) => {
      const found = perPersonMaps[idx].get(dimension);
      if (found) return found;
      return {
        talentId: person.id,
        score: null,
        evidence: [],
        fromSnapshot: Boolean(person.latestSnapshot?.dimensions.length),
        unverifiedReason: null,
      };
    });
    const known = cells
      .map((c) => c.score)
      .filter((v): v is number => v !== null);
    const allKnown = known.length === people.length && people.length > 0;
    const maxScore = known.length > 0 ? Math.max(...known) : null;
    const difference =
      allKnown && maxScore !== null ? maxScore - Math.min(...known) : null;
    return {
      dimension,
      cells,
      difference,
      maxScore,
    };
  });

  const complete = people.map((_, idx) => {
    if (dimOrder.length !== 6) return false;
    return rows.every((row) => row.cells[idx].score !== null);
  });

  const averages = people.map((_, idx) => {
    if (!complete[idx]) return null;
    const sum = rows.reduce((acc, row) => acc + (row.cells[idx].score ?? 0), 0);
    return Math.round(sum / rows.length);
  });

  return {
    dimensions: dimOrder,
    rows,
    complete,
    averages,
  };
}

export interface VerifiedTalentSkill {
  skill: TalentSkillOut;
  proficiency: number | null;
  evidenceValid: boolean;
  isFact: boolean;
  unverifiedReason: string | null;
}

export function normalizeProficiency(value: number | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return value;
}

export function isValidSkillNodeKey(nodeKey: string): boolean {
  const trimmed = nodeKey.trim();
  if (!/^skill:[1-9][0-9]{0,15}$/.test(trimmed)) return false;
  return Number.isSafeInteger(Number(trimmed.slice('skill:'.length)));
}

export function resolveMappingIfMatchVersion(
  tagRowVersion: number,
  mappings: TagGraphMappingOut[],
): number {
  if (!mappings.length) return tagRowVersion;
  const latest = [...mappings].sort((a, b) => b.version_no - a.version_no)[0];
  return latest.row_version;
}

export function pickApprovedGraphMapping(
  mappings: TagGraphMappingOut[],
): TagGraphMappingOut | null {
  const approved = mappings
    .filter((item) => item.review_status === 'approved')
    .sort((a, b) => b.version_no - a.version_no);
  return approved[0] ?? null;
}

export function verifyTalentSkill(
  talentId: number,
  skill: TalentSkillOut,
): VerifiedTalentSkill | null {
  if (!skill || skill.talent_id !== talentId) return null;
  const validEv = filterOwnEvidence(talentId, [skill.evidence]);
  const evidenceValid = validEv.length === 1;
  const rawProf = normalizeProficiency(skill.proficiency);
  const proficiency = evidenceValid ? rawProf : null;
  const isFact = skill.review_status === 'approved' && evidenceValid;
  const unverifiedReason = !evidenceValid
    ? '缺少同一人才的有效来源证据，分值与内容不作为事实采信'
    : skill.review_status !== 'approved'
      ? '尚未经异人复核批准，当前不作为正式事实采信'
      : null;
  return {
    skill,
    proficiency,
    evidenceValid,
    isFact,
    unverifiedReason,
  };
}

export function normalizeTalentSkills(
  talentId: number,
  items?: TalentSkillOut[] | null,
): VerifiedTalentSkill[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => verifyTalentSkill(talentId, item))
    .filter((item): item is VerifiedTalentSkill => item !== null);
}

export function canReviewSubmittedRecord(
  submittedBy: number,
  currentUserId: number | null | undefined,
  canManage: boolean,
): { allowed: boolean; reason: string | null } {
  if (!canManage) {
    return { allowed: false, reason: '当前账号仅可只读查看，无复核权限' };
  }
  if (!currentUserId || submittedBy === currentUserId) {
    return {
      allowed: false,
      reason: '按经办与复核分离规则，提交人本人不可复核此条记录',
    };
  }
  return { allowed: true, reason: null };
}
