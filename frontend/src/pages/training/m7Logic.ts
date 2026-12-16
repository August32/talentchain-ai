import type {
  TrainingEffectItem,
  TrainingEffectsOut,
  TrainingStepOut,
} from '../../types/trainingM7';
import type { TrainingStatus } from '../../types/enums';

export interface SuccessionBridgeParams {
  successionCandidateId: number | null;
  talentId: number | null;
  jobId: number | null;
}

export interface EvaluatedEffectItem {
  dimension: string;
  comparable: boolean;
  reason: string;
  baselineAssessmentId: number | null;
  baselineReportVersion: number | null;
  retestAssessmentId: number | null;
  retestReportVersion: number | null;
  baselinePaperVersionId: number | null;
  retestPaperVersionId: number | null;
  baselineScore: number | null;
  retestScore: number | null;
  delta: number | null;
  guardOverride: boolean;
}

export interface TrainingEffectsSummary {
  planId: number;
  talentId: number;
  comparableCount: number;
  nonComparableCount: number;
  improvedCount: number;
  formalLevelChanged: false;
  items: EvaluatedEffectItem[];
}

function parsePositiveInt(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const num = Number(raw.trim());
  return Number.isSafeInteger(num) && num >= 1 ? num : null;
}

/**
 * Parses succession bridge query parameters from URL search string.
 * URL params are strictly hints for re-validating against the server and NEVER grant authorization.
 */
export function parseSuccessionBridgeParams(
  search: string,
): SuccessionBridgeParams {
  const sp = new URLSearchParams(search);
  return {
    successionCandidateId: parsePositiveInt(sp.get('succession_candidate_id')),
    talentId: parsePositiveInt(sp.get('talent_id')),
    jobId: parsePositiveInt(sp.get('job_id')),
  };
}

/**
 * Enforces employee self-only talent isolation regardless of URL parameters.
 */
export function resolveEffectiveTalentId(
  roleCode: string | undefined,
  boundTalentId: number | null | undefined,
  requestedTalentId: number | null,
  fallbackTalentId: number,
): number {
  if (roleCode === 'employee') {
    return typeof boundTalentId === 'number' && boundTalentId >= 1
      ? boundTalentId
      : fallbackTalentId;
  }
  if (typeof requestedTalentId === 'number' && requestedTalentId >= 1) {
    return requestedTalentId;
  }
  return fallbackTalentId;
}

/**
 * Only active/overdue (already HR-approved and dispatched) plans allow learning check-in or step completion.
 */
export function canPerformLearningAction(
  planStatus: TrainingStatus,
  roleCode: string | undefined,
): boolean {
  return (
    roleCode === 'employee' &&
    (planStatus === 'active' || planStatus === 'overdue')
  );
}

/**
 * Validates step completion payload before dispatch; never accepts self-reported capability scores.
 */
export function canCompleteTrainingStep(
  planStatus: TrainingStatus,
  step: Pick<TrainingStepOut, 'status' | 'row_version' | 'learning_record_ids'>,
  selectedRecordId: number | null,
  roleCode: string | undefined,
): boolean {
  if (!canPerformLearningAction(planStatus, roleCode)) return false;
  if (step.status === 'completed') return false;
  if (!Number.isSafeInteger(step.row_version) || step.row_version < 1) {
    return false;
  }
  if (selectedRecordId === null || !Number.isSafeInteger(selectedRecordId)) {
    return false;
  }
  const records = step.learning_record_ids ?? [];
  return records.includes(selectedRecordId);
}

/**
 * Defensive comparability guard aligned with TrainingEffectItem server contract:
 * only same paper_version_id, valid report versions, and exact score delta are shown as comparable.
 * Never infers individual lift from group/overall averages.
 */
export function evaluateEffectItem(item: TrainingEffectItem): EvaluatedEffectItem {
  const baselineScore =
    typeof item.baseline_score === 'number' && Number.isFinite(item.baseline_score)
      ? item.baseline_score
      : null;
  const retestScore =
    typeof item.retest_score === 'number' && Number.isFinite(item.retest_score)
      ? item.retest_score
      : null;

  if (!item.comparable) {
    return {
      dimension: item.dimension,
      comparable: false,
      reason: item.reason || '前后测口径不一致，暂不可比',
      baselineAssessmentId: item.baseline_assessment_id,
      baselineReportVersion: item.baseline_report_version,
      retestAssessmentId: item.retest_assessment_id,
      retestReportVersion: item.retest_report_version,
      baselinePaperVersionId: item.baseline_paper_version_id,
      retestPaperVersionId: item.retest_paper_version_id,
      baselineScore,
      retestScore,
      delta: null,
      guardOverride: false,
    };
  }

  const missingSource =
    item.baseline_assessment_id === null ||
    item.baseline_report_version === null ||
    item.retest_assessment_id === null ||
    item.retest_report_version === null ||
    item.baseline_paper_version_id === null ||
    item.retest_paper_version_id === null ||
    baselineScore === null ||
    retestScore === null ||
    typeof item.delta !== 'number' ||
    !Number.isFinite(item.delta);

  const paperMismatch =
    item.baseline_paper_version_id !== item.retest_paper_version_id;

  const expectedDelta =
    baselineScore !== null && retestScore !== null
      ? Number((retestScore - baselineScore).toFixed(2))
      : null;
  const deltaMismatch =
    expectedDelta === null ||
    typeof item.delta !== 'number' ||
    Math.abs(item.delta - expectedDelta) > 0.01;

  if (missingSource || paperMismatch || deltaMismatch) {
    return {
      dimension: item.dimension,
      comparable: false,
      reason: paperMismatch
        ? '前后测试卷版本不一致，按规则标记为不可比'
        : '缺少完整同口径报告或分项证据，暂不展示差值',
      baselineAssessmentId: item.baseline_assessment_id,
      baselineReportVersion: item.baseline_report_version,
      retestAssessmentId: item.retest_assessment_id,
      retestReportVersion: item.retest_report_version,
      baselinePaperVersionId: item.baseline_paper_version_id,
      retestPaperVersionId: item.retest_paper_version_id,
      baselineScore,
      retestScore,
      delta: null,
      guardOverride: true,
    };
  }

  return {
    dimension: item.dimension,
    comparable: true,
    reason: item.reason,
    baselineAssessmentId: item.baseline_assessment_id,
    baselineReportVersion: item.baseline_report_version,
    retestAssessmentId: item.retest_assessment_id,
    retestReportVersion: item.retest_report_version,
    baselinePaperVersionId: item.baseline_paper_version_id,
    retestPaperVersionId: item.retest_paper_version_id,
    baselineScore,
    retestScore,
    delta: Number(item.delta!.toFixed(1)),
    guardOverride: false,
  };
}

export function summarizeTrainingEffects(
  effects: TrainingEffectsOut,
): TrainingEffectsSummary {
  const evaluated = effects.items.map(evaluateEffectItem);
  const comparableItems = evaluated.filter((item) => item.comparable);
  const improvedCount = comparableItems.filter(
    (item) => item.delta !== null && item.delta > 0,
  ).length;

  return {
    planId: effects.plan_id,
    talentId: effects.talent_id,
    comparableCount: comparableItems.length,
    nonComparableCount: evaluated.length - comparableItems.length,
    improvedCount,
    formalLevelChanged: false,
    items: evaluated,
  };
}

export function isTrainingResponseValid(params: {
  issuedSeq: number;
  currentSeq: number;
  issuedUserId: number | null;
  currentUserId: number | null;
  issuedTargetId: number | null;
  currentTargetId: number | null;
  issuedAuthEpoch: number;
  currentAuthEpoch: number;
  revoked: boolean;
}): boolean {
  return (
    !params.revoked &&
    params.issuedSeq === params.currentSeq &&
    params.issuedUserId === params.currentUserId &&
    params.issuedTargetId === params.currentTargetId &&
    params.issuedAuthEpoch === params.currentAuthEpoch
  );
}
