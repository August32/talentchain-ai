import type {
  HeadcountPosition,
  ReviewCycleDetail,
  ReviewDepartment,
  ReviewTalent,
} from '../../types/orgReviews';

export interface OrgTreeNode {
  department: ReviewDepartment;
  children: OrgTreeNode[];
  totals: {
    target: number;
    in_service: number;
    candidate_pool: number;
    vacant: number;
    overstaffed: number;
  };
}

export interface NineBoxPartition {
  cells: Record<number, ReviewTalent[]>;
  missingEvidence: ReviewTalent[];
}

export interface CalibrationPreview {
  beforePerformance: number | null;
  beforePotential: number | null;
  beforePosition: number | null;
  afterPerformance: number;
  afterPotential: number;
  afterPosition: number;
  perfBandLabel: string;
  potBandLabel: string;
  ruleExplanation: string;
}

export const NINE_BOX_CELL_META: Record<
  number,
  { title: string; potLabel: string; perfLabel: string }
> = {
  9: { title: '高潜 · 高绩', potLabel: '高潜力', perfLabel: '高绩效' },
  8: { title: '高潜 · 中绩', potLabel: '高潜力', perfLabel: '中绩效' },
  7: { title: '高潜 · 低绩', potLabel: '高潜力', perfLabel: '低绩效' },
  6: { title: '中潜 · 高绩', potLabel: '中潜力', perfLabel: '高绩效' },
  5: { title: '中潜 · 中绩', potLabel: '中潜力', perfLabel: '中绩效' },
  4: { title: '中潜 · 低绩', potLabel: '中潜力', perfLabel: '低绩效' },
  3: { title: '低潜 · 高绩', potLabel: '低潜力', perfLabel: '高绩效' },
  2: { title: '低潜 · 中绩', potLabel: '低潜力', perfLabel: '中绩效' },
  1: { title: '低潜 · 低绩', potLabel: '低潜力', perfLabel: '低绩效' },
};

export const NINE_BOX_GRID_ROWS: number[][] = [
  [7, 8, 9],
  [4, 5, 6],
  [1, 2, 3],
];

export function classifyBand(
  score: number,
  lowThreshold: number,
  highThreshold: number,
): 1 | 2 | 3 {
  if (score >= highThreshold) return 3;
  if (score >= lowThreshold) return 2;
  return 1;
}

export function bandLabel(band: 1 | 2 | 3): string {
  if (band === 3) return '高';
  if (band === 2) return '中';
  return '低';
}

export function computeNineBoxPosition(
  performance: number | null | undefined,
  potential: number | null | undefined,
  lowThreshold: number,
  highThreshold: number,
): number | null {
  if (
    typeof performance !== 'number' ||
    !Number.isFinite(performance) ||
    performance < 0 ||
    performance > 100 ||
    typeof potential !== 'number' ||
    !Number.isFinite(potential) ||
    potential < 0 ||
    potential > 100
  ) {
    return null;
  }
  const perfBand = classifyBand(performance, lowThreshold, highThreshold);
  const potBand = classifyBand(potential, lowThreshold, highThreshold);
  return (potBand - 1) * 3 + perfBand;
}

export function sumPositions(positions?: HeadcountPosition[] | null) {
  const list = Array.isArray(positions) ? positions : [];
  return list.reduce(
    (acc, pos) => ({
      target: acc.target + (pos.target ?? 0),
      in_service: acc.in_service + (pos.in_service ?? 0),
      candidate_pool: acc.candidate_pool + (pos.candidate_pool ?? 0),
      vacant: acc.vacant + (pos.vacant ?? 0),
      overstaffed: acc.overstaffed + (pos.overstaffed ?? 0),
    }),
    { target: 0, in_service: 0, candidate_pool: 0, vacant: 0, overstaffed: 0 },
  );
}

export function buildOrgTree(departments: ReviewDepartment[]): OrgTreeNode[] {
  const nodeMap = new Map<number, OrgTreeNode>();
  for (const dept of departments) {
    nodeMap.set(dept.dept_id, {
      department: dept,
      children: [],
      totals: sumPositions(dept.positions),
    });
  }

  const roots: OrgTreeNode[] = [];
  for (const dept of departments) {
    const node = nodeMap.get(dept.dept_id)!;
    const parentId = dept.parent_id;
    if (
      parentId !== null &&
      parentId !== dept.dept_id &&
      nodeMap.has(parentId)
    ) {
      // 防循环引用：向上追溯检查是否成环
      let cursor: number | null = parentId;
      let hasCycle = false;
      const visited = new Set<number>([dept.dept_id]);
      while (cursor !== null) {
        if (visited.has(cursor)) {
          hasCycle = true;
          break;
        }
        visited.add(cursor);
        cursor = nodeMap.get(cursor)?.department.parent_id ?? null;
      }
      if (!hasCycle) {
        nodeMap.get(parentId)!.children.push(node);
        continue;
      }
    }
    roots.push(node);
  }
  return roots;
}

export function collectDepartmentPositions(
  departments: ReviewDepartment[],
  selectedDeptId: number | null,
): HeadcountPosition[] {
  if (selectedDeptId === null) {
    return departments.flatMap((d) => d.positions ?? []);
  }
  const found = departments.find((d) => d.dept_id === selectedDeptId);
  return found?.positions ?? [];
}

export function partitionNineBoxTalents(
  detail: ReviewCycleDetail,
): NineBoxPartition {
  const cells: Record<number, ReviewTalent[]> = {
    1: [],
    2: [],
    3: [],
    4: [],
    5: [],
    6: [],
    7: [],
    8: [],
    9: [],
  };
  const missingEvidence: ReviewTalent[] = [];

  for (const talent of detail.talents ?? []) {
    const pos = talent.position;
    if (
      talent.status === 'missing_evidence' ||
      pos === null ||
      pos === undefined ||
      !Number.isInteger(pos) ||
      pos < 1 ||
      pos > 9
    ) {
      missingEvidence.push(talent);
      continue;
    }
    cells[pos].push(talent);
  }

  return { cells, missingEvidence };
}

export function buildCalibrationPreview(
  talent: ReviewTalent,
  nextPerformance: number,
  nextPotential: number,
  lowThreshold: number,
  highThreshold: number,
): CalibrationPreview | null {
  const afterPosition = computeNineBoxPosition(
    nextPerformance,
    nextPotential,
    lowThreshold,
    highThreshold,
  );
  if (afterPosition === null) return null;
  const perfBand = classifyBand(nextPerformance, lowThreshold, highThreshold);
  const potBand = classifyBand(nextPotential, lowThreshold, highThreshold);
  const perfBandLabel = bandLabel(perfBand);
  const potBandLabel = bandLabel(potBand);
  return {
    beforePerformance: talent.performance ?? null,
    beforePotential: talent.potential ?? null,
    beforePosition: talent.position ?? null,
    afterPerformance: nextPerformance,
    afterPotential: nextPotential,
    afterPosition,
    perfBandLabel,
    potBandLabel,
    ruleExplanation: `按当前周期阈值（低 < ${lowThreshold}，中 ${lowThreshold}～${highThreshold - 1}，高 ≥ ${highThreshold}），绩效 ${nextPerformance}（${perfBandLabel}）× 潜力 ${nextPotential}（${potBandLabel}）对应第 ${afterPosition} 格（${NINE_BOX_CELL_META[afterPosition].title}）；本次校准仅更新周期盘点快照，不改变正式职级。`,
  };
}
