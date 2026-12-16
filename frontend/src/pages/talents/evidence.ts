import type {
  ProfileDimension,
  TalentEvidence,
  TalentProfileHistory,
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
