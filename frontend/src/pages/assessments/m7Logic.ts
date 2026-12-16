import type { AssessmentOut, ExamQuestionItem } from '../../types/api';
import type {
  AssessmentSessionState,
  QuestionOut,
  ScoreReportOut,
} from '../../types/assessmentM7';
import type { AssessmentStatus } from '../../types/enums';

export interface AuthoritativeAnswersResult {
  answers: Record<number, string>;
  source: 'server' | 'local' | 'empty';
  rowVersion: number | null;
  paperVersionId: number | null;
}

export interface DuplicateQuestionGroup {
  normalizedStem: string;
  sampleStem: string;
  questionIds: number[];
}

export interface QuestionBankQualityReport {
  total: number;
  byDifficulty: Record<string, number>;
  byType: Record<'single' | 'multi' | 'scenario', number>;
  byDimension: Record<string, number>;
  coveredDimensions: string[];
  missingDimensions: string[];
  duplicateGroups: DuplicateQuestionGroup[];
  duplicateQuestionIds: number[];
  incompleteRubricIds: number[];
  qualityReady: boolean;
}

export interface PaperFreezeValidation {
  valid: boolean;
  duplicateVersionIds: number[];
  duplicateQuestionIds: number[];
  coveredDimensions: string[];
  missingDimensions: string[];
}

export interface ReviewHistorySummary {
  baselineScore: number | null;
  currentScore: number | null;
  delta: number | null;
  latestReportVersion: number;
  nextExpectedReportVersion: number;
  paperVersionId: number | null;
  hasReview: boolean;
  history: ScoreReportOut[];
}

export function normalizeStem(stem: string): string {
  return stem.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function computeServerOffsetMs(
  serverNowIso: string,
  clientNowMs: number,
): number | null {
  const serverMs = Date.parse(serverNowIso);
  if (!Number.isFinite(serverMs) || !Number.isFinite(clientNowMs)) {
    return null;
  }
  return serverMs - clientNowMs;
}

/**
 * Computes remaining seconds strictly from server_now + deadline_at + elapsed client delta,
 * avoiding any dependence on client wall-clock accuracy.
 */
export function computeServerRemainingSeconds(
  deadlineAtIso: string | null,
  serverNowIso: string,
  clientCapturedAtMs: number,
  clientNowMs: number,
): number | null {
  if (!deadlineAtIso) return null;
  const deadlineMs = Date.parse(deadlineAtIso);
  const serverNowMs = Date.parse(serverNowIso);
  if (
    !Number.isFinite(deadlineMs) ||
    !Number.isFinite(serverNowMs) ||
    !Number.isFinite(clientCapturedAtMs) ||
    !Number.isFinite(clientNowMs)
  ) {
    return null;
  }
  const elapsedMs = Math.max(0, clientNowMs - clientCapturedAtMs);
  const authoritativeNowMs = serverNowMs + elapsedMs;
  return Math.max(0, Math.ceil((deadlineMs - authoritativeNowMs) / 1000));
}

export function mergeAuthoritativeAnswers(
  paper: Pick<AssessmentOut, 'questions_snapshot' | 'submitted_at' | 'answers_json'>,
  session: AssessmentSessionState | null,
  localRaw: string | null,
): AuthoritativeAnswersResult {
  const validIndices = new Set(
    paper.questions_snapshot.map((q) => q.question_idx),
  );

  if (session) {
    const answers: Record<number, string> = {};
    for (const item of session.answers_json) {
      if (validIndices.has(item.question_idx) && typeof item.answer === 'string') {
        answers[item.question_idx] = item.answer;
      }
    }
    return {
      answers,
      source: 'server',
      rowVersion: session.row_version,
      paperVersionId: session.paper_version_id,
    };
  }

  if (paper.submitted_at && Array.isArray(paper.answers_json)) {
    const answers: Record<number, string> = {};
    for (const item of paper.answers_json) {
      if (validIndices.has(item.question_idx) && typeof item.answer === 'string') {
        answers[item.question_idx] = item.answer;
      }
    }
    return {
      answers,
      source: 'server',
      rowVersion: null,
      paperVersionId: null,
    };
  }

  if (localRaw) {
    try {
      const parsed = JSON.parse(localRaw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const answers: Record<number, string> = {};
        for (const q of paper.questions_snapshot) {
          const val = parsed[String(q.question_idx)];
          if (typeof val === 'string') {
            answers[q.question_idx] = val;
          }
        }
        return {
          answers,
          source: Object.keys(answers).length > 0 ? 'local' : 'empty',
          rowVersion: null,
          paperVersionId: null,
        };
      }
    } catch {
      // Ignore malformed local draft
    }
  }

  return {
    answers: {},
    source: 'empty',
    rowVersion: null,
    paperVersionId: null,
  };
}

/**
 * Security guard: never expose reference answers to an employee before the assessment is completed.
 */
export function sanitizeQuestionsForExaminee<T extends ExamQuestionItem>(
  questions: T[],
  roleCode: string | undefined,
  status: AssessmentStatus,
): T[] {
  if (roleCode !== 'employee' || status === 'completed') {
    return questions;
  }
  return questions.map((question) => {
    if (!('reference_answer' in question) || question.reference_answer == null) {
      return question;
    }
    const copy = { ...question };
    delete copy.reference_answer;
    return copy;
  });
}

export function analyzeQuestionBankQuality(
  questions: QuestionOut[],
  requiredDimensions: string[] = [],
): QuestionBankQualityReport {
  const byDifficulty: Record<string, number> = {
    L1: 0,
    L2: 0,
    L3: 0,
    L4: 0,
    L5: 0,
  };
  const byType: Record<'single' | 'multi' | 'scenario', number> = {
    single: 0,
    multi: 0,
    scenario: 0,
  };
  const byDimension: Record<string, number> = {};
  const stemMap = new Map<string, { sampleStem: string; ids: number[] }>();
  const incompleteRubricIds: number[] = [];

  for (const q of questions) {
    byDifficulty[q.difficulty_level] =
      (byDifficulty[q.difficulty_level] ?? 0) + 1;
    byType[q.question_type] = (byType[q.question_type] ?? 0) + 1;
    byDimension[q.capability_dim] = (byDimension[q.capability_dim] ?? 0) + 1;

    const norm = normalizeStem(q.stem);
    const existing = stemMap.get(norm);
    if (existing) {
      existing.ids.push(q.id);
    } else {
      stemMap.set(norm, { sampleStem: q.stem.trim(), ids: [q.id] });
    }

    const rubricEntries = q.rubric ? Object.entries(q.rubric) : [];
    const rubricValid =
      rubricEntries.length > 0 &&
      rubricEntries.every(
        ([k, v]) => k.trim().length > 0 && String(v).trim().length > 0,
      );
    if (!rubricValid) {
      incompleteRubricIds.push(q.id);
    }
  }

  const duplicateGroups: DuplicateQuestionGroup[] = [];
  const duplicateQuestionIdSet = new Set<number>();
  for (const [normalizedStem, group] of stemMap.entries()) {
    if (group.ids.length > 1) {
      duplicateGroups.push({
        normalizedStem,
        sampleStem: group.sampleStem,
        questionIds: [...group.ids],
      });
      for (const id of group.ids) duplicateQuestionIdSet.add(id);
    }
  }

  const coveredDimensions = Object.keys(byDimension);
  const coveredSet = new Set(coveredDimensions);
  const normalizedRequired = requiredDimensions
    .map((d) => d.trim())
    .filter(Boolean);
  const missingDimensions = normalizedRequired.filter((d) => !coveredSet.has(d));

  const duplicateQuestionIds = [...duplicateQuestionIdSet];
  const qualityReady =
    questions.length > 0 &&
    duplicateQuestionIds.length === 0 &&
    incompleteRubricIds.length === 0 &&
    missingDimensions.length === 0;

  return {
    total: questions.length,
    byDifficulty,
    byType,
    byDimension,
    coveredDimensions,
    missingDimensions,
    duplicateGroups,
    duplicateQuestionIds,
    incompleteRubricIds,
    qualityReady,
  };
}

export function validatePaperFreezeSelection(
  selectedVersionIds: number[],
  requiredDimensions: string[],
  questions: QuestionOut[],
): PaperFreezeValidation {
  const seenVersion = new Set<number>();
  const dupVersionSet = new Set<number>();
  for (const vid of selectedVersionIds) {
    if (seenVersion.has(vid)) dupVersionSet.add(vid);
    seenVersion.add(vid);
  }

  const byVersionId = new Map<number, QuestionOut>();
  for (const q of questions) {
    byVersionId.set(q.question_version_id, q);
  }

  const seenQuestion = new Set<number>();
  const dupQuestionSet = new Set<number>();
  const coveredSet = new Set<string>();

  for (const vid of selectedVersionIds) {
    const q = byVersionId.get(vid);
    if (!q) continue;
    if (seenQuestion.has(q.id)) dupQuestionSet.add(q.id);
    seenQuestion.add(q.id);
    coveredSet.add(q.capability_dim);
  }

  const normalizedRequired = requiredDimensions
    .map((d) => d.trim())
    .filter(Boolean);
  const missingDimensions = normalizedRequired.filter((d) => !coveredSet.has(d));

  const duplicateVersionIds = [...dupVersionSet];
  const duplicateQuestionIds = [...dupQuestionSet];
  const valid =
    selectedVersionIds.length > 0 &&
    normalizedRequired.length > 0 &&
    duplicateVersionIds.length === 0 &&
    duplicateQuestionIds.length === 0 &&
    missingDimensions.length === 0;

  return {
    valid,
    duplicateVersionIds,
    duplicateQuestionIds,
    coveredDimensions: [...coveredSet],
    missingDimensions,
  };
}

export function summarizeReviewHistory(
  paper: Pick<AssessmentOut, 'total_score' | 'suggested_level'>,
  reviews: ScoreReportOut[],
): ReviewHistorySummary {
  const sorted = [...reviews].sort(
    (a, b) => a.report_version - b.report_version,
  );
  const earliest = sorted[0] ?? null;
  const latest = sorted.at(-1) ?? null;

  const baselineScore =
    earliest !== null
      ? earliest.original_score
      : typeof paper.total_score === 'number' && Number.isFinite(paper.total_score)
        ? paper.total_score
        : null;

  const currentScore =
    latest !== null
      ? latest.new_score
      : typeof paper.total_score === 'number' && Number.isFinite(paper.total_score)
        ? paper.total_score
        : null;

  const delta =
    baselineScore !== null && currentScore !== null
      ? Number((currentScore - baselineScore).toFixed(1))
      : null;

  const latestReportVersion = latest ? latest.report_version : 1;

  return {
    baselineScore,
    currentScore,
    delta,
    latestReportVersion,
    nextExpectedReportVersion: latestReportVersion,
    paperVersionId: latest?.paper_version_id ?? null,
    hasReview: sorted.length > 0,
    history: [...sorted].reverse(),
  };
}

export function isResponseStillValid(
  issuedSeq: number,
  currentSeq: number,
  issuedKey: string | number | null,
  currentKey: string | number | null,
  revoked: boolean,
): boolean {
  return !revoked && issuedSeq === currentSeq && issuedKey === currentKey;
}

export function extractRubricEntries(
  question: ExamQuestionItem,
  bankQuestions: QuestionOut[] = [],
): Array<[string, string]> {
  const inlineRubric = (
    question as ExamQuestionItem & { rubric?: Record<string, string> | null }
  ).rubric;
  if (inlineRubric && typeof inlineRubric === 'object') {
    return Object.entries(inlineRubric).filter(
      ([k, v]) => k.trim().length > 0 && String(v).trim().length > 0,
    );
  }
  const targetStem = normalizeStem(question.stem);
  const matched = bankQuestions.find(
    (q) =>
      normalizeStem(q.stem) === targetStem &&
      q.capability_dim === question.capability_dim,
  );
  if (matched?.rubric) {
    return Object.entries(matched.rubric).filter(
      ([k, v]) => k.trim().length > 0 && String(v).trim().length > 0,
    );
  }
  return [];
}

export function resolvePaperVersionId(
  paper: AssessmentOut,
  session?: AssessmentSessionState | null,
  reviews?: ScoreReportOut[],
): number | null {
  if (session && typeof session.paper_version_id === 'number') {
    return session.paper_version_id;
  }
  if (reviews && reviews.length > 0) {
    const latest = [...reviews].sort(
      (a, b) => b.report_version - a.report_version,
    )[0];
    if (latest && typeof latest.paper_version_id === 'number') {
      return latest.paper_version_id;
    }
  }
  const candidate = (
    paper as AssessmentOut & { paper_version_id?: number | null }
  ).paper_version_id;
  return typeof candidate === 'number' ? candidate : null;
}
