import type {
  HardCondition,
  MatchCandidate,
  MatchEvidence,
  MatchFactor,
  MatchPair,
  MatchWeights,
  SuccessionCandidateOut,
} from '../../types/matchingM6';

export const MATCH_FACTOR_LABELS: Record<MatchFactor['key'], string> = {
  skill_fit: '核心技能契合',
  experience_fit: '履历年限匹配',
  assessment_fit: '测评胜任度',
  vector_score: '语义经历相关度',
};

export const MATCH_FACTOR_ORDER: Array<MatchFactor['key']> = [
  'skill_fit',
  'experience_fit',
  'assessment_fit',
  'vector_score',
];

const HARD_FIELD_LABELS: Record<string, string> = {
  education: '最低学历要求',
  min_education: '最低学历要求',
  highest_education: '学历要求',
  work_years: '工作年限要求',
  min_work_years: '工作年限要求',
  qualification: '岗位必备资质',
  qualifications: '岗位必备资质',
  required_qualifications: '岗位必备资质',
  required_qualifications_json: '岗位必备资质',
  talent_level: '职级要求',
  level: '职级要求',
};

export function formatHardConditionField(field: string): string {
  if (Object.hasOwn(HARD_FIELD_LABELS, field)) {
    return HARD_FIELD_LABELS[field];
  }
  return field;
}

export function formatConditionValue(val: unknown): string {
  if (val === null || val === undefined || val === '') return '待核实 / 未提供';
  if (Array.isArray(val)) {
    return val.length ? val.map((v) => String(v)).join('、') : '无特殊要求';
  }
  if (typeof val === 'object') {
    return Object.entries(val as Record<string, unknown>)
      .map(([k, v]) => `${formatHardConditionField(k)}: ${formatConditionValue(v)}`)
      .join('；');
  }
  return String(val);
}

export function formatHardStatus(status: HardCondition['status']): {
  label: string;
  tone: 'success' | 'danger' | 'warning';
} {
  switch (status) {
    case 'passed':
      return { label: '已通过', tone: 'success' };
    case 'failed':
      return { label: '未通过（排除）', tone: 'danger' };
    default:
      return { label: '待核实', tone: 'warning' };
  }
}

export function formatSuccessionTier(tier: SuccessionCandidateOut['tier']): {
  label: string;
  tone: 'success' | 'accent' | 'warning';
} {
  switch (tier) {
    case 'ready':
      return { label: '即刻可顶岗', tone: 'success' };
    case 'developing':
      return { label: '培养后可胜任', tone: 'accent' };
    default:
      return { label: '待核实', tone: 'warning' };
  }
}

export function formatExpectedMonths(
  months: number | null | undefined,
): string {
  if (months === null || months === undefined || !Number.isFinite(months)) {
    return '待核实';
  }
  if (months === 0) return '0 个月（即刻就绪）';
  return `${months} 个月`;
}

export function filterCandidateEvidence(
  talentId: number,
  evidence?: MatchEvidence[] | null,
): MatchEvidence[] {
  if (!Array.isArray(evidence)) return [];
  return evidence.filter(
    (ev) =>
      ev &&
      typeof ev === 'object' &&
      (ev.talent_id === null ||
        ev.talent_id === undefined ||
        ev.talent_id === talentId),
  );
}

export function isRankableCandidate(candidate: MatchCandidate): boolean {
  return (
    candidate.hard_filter_status === 'passed' &&
    typeof candidate.official_score === 'number' &&
    Number.isFinite(candidate.official_score)
  );
}

export interface PartitionedMatchPairs {
  ranked: MatchPair[];
  pending: MatchPair[];
  excluded: MatchPair[];
}

export function partitionMatchPairs(items: MatchPair[]): PartitionedMatchPairs {
  const ranked: MatchPair[] = [];
  const pending: MatchPair[] = [];
  const excluded: MatchPair[] = [];

  for (const item of items) {
    const status = item.candidate.hard_filter_status;
    if (status === 'failed') {
      excluded.push(item);
    } else if (isRankableCandidate(item.candidate)) {
      ranked.push(item);
    } else {
      pending.push(item);
    }
  }

  ranked.sort((a, b) => {
    const rA = a.candidate.official_rank;
    const rB = b.candidate.official_rank;
    if (
      typeof rA === 'number' &&
      typeof rB === 'number' &&
      rA !== rB
    ) {
      return rA - rB;
    }
    return (b.candidate.official_score ?? 0) - (a.candidate.official_score ?? 0);
  });

  return { ranked, pending, excluded };
}

export function validateWeights(weights: MatchWeights): {
  valid: boolean;
  sum: number;
  error: string | null;
} {
  const values = [
    weights.skill_fit,
    weights.experience_fit,
    weights.assessment_fit,
    weights.vector_score,
  ];
  for (const v of values) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      return {
        valid: false,
        sum: NaN,
        error: '每项权重均须在 0～1 之间。',
      };
    }
  }
  const sum = Number(values.reduce((acc, v) => acc + v, 0).toFixed(4));
  if (Math.abs(sum - 1) > 0.001) {
    return {
      valid: false,
      sum,
      error: `四项权重之和须等于 1.00（当前为 ${sum.toFixed(2)}）。`,
    };
  }
  return { valid: true, sum, error: null };
}

export function computeRankDelta(
  officialRank?: number | null,
  simulatedRank?: number | null,
): number | null {
  if (
    typeof officialRank !== 'number' ||
    !Number.isFinite(officialRank) ||
    typeof simulatedRank !== 'number' ||
    !Number.isFinite(simulatedRank)
  ) {
    return null;
  }
  // 正数表示名次上升（例如从第 3 名升至第 1 名 = +2）
  return officialRank - simulatedRank;
}
