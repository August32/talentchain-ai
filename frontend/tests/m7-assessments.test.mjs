import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeQuestionBankQuality,
  computeServerOffsetMs,
  computeServerRemainingSeconds,
  extractRubricEntries,
  isResponseStillValid,
  mergeAuthoritativeAnswers,
  resolvePaperVersionId,
  sanitizeQuestionsForExaminee,
  summarizeReviewHistory,
  validatePaperFreezeSelection,
} from '../src/pages/assessments/m7Logic.ts';

test('服务端倒计时基于 server_now 与 deadline_at 计算，不受客户端时钟偏移影响', () => {
  const serverNow = '2026-12-16T08:00:00.000Z';
  const deadline = '2026-12-16T08:10:00.000Z';
  // 客户端时钟比服务端快 2 小时
  const skewedCaptureMs = Date.parse('2026-12-16T10:00:00.000Z');
  assert.equal(computeServerOffsetMs(serverNow, skewedCaptureMs), -7200000);
  assert.equal(
    computeServerRemainingSeconds(deadline, serverNow, skewedCaptureMs, skewedCaptureMs),
    600,
  );
  // 经过 45.2 秒后，剩余 555 秒
  assert.equal(
    computeServerRemainingSeconds(deadline, serverNow, skewedCaptureMs, skewedCaptureMs + 45200),
    555,
  );
  // 超过截止时间归零
  assert.equal(
    computeServerRemainingSeconds(deadline, serverNow, skewedCaptureMs, skewedCaptureMs + 605000),
    0,
  );
  // 缺少 deadline_at 返回 null
  assert.equal(
    computeServerRemainingSeconds(null, serverNow, skewedCaptureMs, skewedCaptureMs),
    null,
  );
});

test('刷新续答优先以服务端 session.answers_json 为准，忽略陈旧本机草稿与越界题号', () => {
  const paper = {
    questions_snapshot: [{ question_idx: 0 }, { question_idx: 1 }],
    submitted_at: null,
    answers_json: null,
  };
  const session = {
    assessment_id: 201,
    row_version: 3,
    paper_version_id: 501,
    server_now: '2026-12-16T08:00:00Z',
    deadline_at: '2026-12-16T08:30:00Z',
    answers_json: [
      { question_idx: 0, answer: 'B' },
      { question_idx: 99, answer: 'Z' },
    ],
    status: 'assigned',
  };

  const merged = mergeAuthoritativeAnswers(paper, session, '{"0":"A","1":"C"}');
  assert.equal(merged.source, 'server');
  assert.equal(merged.rowVersion, 3);
  assert.equal(merged.paperVersionId, 501);
  assert.deepEqual(merged.answers, { 0: 'B' });

  // 无服务端 session 时才降级本机草稿，损坏 JSON 不抛错
  const localFallback = mergeAuthoritativeAnswers(paper, null, '{"0":"A","1":"C","8":"X"}');
  assert.equal(localFallback.source, 'local');
  assert.deepEqual(localFallback.answers, { 0: 'A', 1: 'C' });

  const brokenLocal = mergeAuthoritativeAnswers(paper, null, '{not-json');
  assert.equal(brokenLocal.source, 'empty');
  assert.deepEqual(brokenLocal.answers, {});
});

test('未交卷员工强制剥离参考答案，已交卷完成或 HR 角色可保留', () => {
  const rawQuestions = [
    {
      question_idx: 0,
      capability_dim: '技术能力',
      question_type: 'single',
      stem: '分布式锁如何防止误删？',
      options_json: ['A. 校验持有者标识', 'B. 永久不过期'],
      score_weight: 10,
      reference_answer: 'A',
    },
  ];

  for (const status of ['draft', 'assigned', 'grading', 'expired']) {
    const sanitized = sanitizeQuestionsForExaminee(rawQuestions, 'employee', status);
    assert.equal('reference_answer' in sanitized[0], false);
  }

  const completed = sanitizeQuestionsForExaminee(rawQuestions, 'employee', 'completed');
  assert.equal(completed[0].reference_answer, 'A');

  const hrView = sanitizeQuestionsForExaminee(rawQuestions, 'hr', 'assigned');
  assert.equal(hrView[0].reference_answer, 'A');
});

test('题库质量分析识别重复题干、不完整量规与必考维度缺口', () => {
  const questions = [
    {
      id: 1,
      row_version: 1,
      question_version_id: 11,
      job_category: 'tech',
      capability_dim: '技术能力',
      difficulty_level: 'L3',
      question_type: 'single',
      stem: '高并发场景下如何保障幂等？',
      options_json: ['A. 幂等键', 'B. 无锁写入'],
      reference_answer: 'A',
      score_weight: 10,
      knowledge_point: '幂等设计',
      rubric: { '0分': '错误', '10分': '正确' },
      source: 'manual',
      reason: '初始录入',
    },
    {
      id: 2,
      row_version: 1,
      question_version_id: 12,
      job_category: 'tech',
      capability_dim: '技术能力',
      difficulty_level: 'L3',
      question_type: 'single',
      stem: '  高并发场景下如何保障幂等？ ',
      options_json: ['A. 幂等键', 'B. 无锁写入'],
      reference_answer: 'A',
      score_weight: 10,
      knowledge_point: '幂等设计',
      rubric: {},
      source: 'ai',
      reason: '重复生成',
    },
  ];

  const report = analyzeQuestionBankQuality(questions, ['技术能力', '工程落地']);
  assert.equal(report.total, 2);
  assert.deepEqual(report.duplicateQuestionIds, [1, 2]);
  assert.deepEqual(report.incompleteRubricIds, [2]);
  assert.deepEqual(report.missingDimensions, ['工程落地']);
  assert.equal(report.qualityReady, false);

  const cleanReport = analyzeQuestionBankQuality([questions[0]], ['技术能力']);
  assert.equal(cleanReport.qualityReady, true);
});

test('冻结试卷校验拦截重复题版、重复原题及未覆盖必考维度', () => {
  const bank = [
    { id: 1, question_version_id: 11, capability_dim: '技术能力' },
    { id: 1, question_version_id: 12, capability_dim: '技术能力' },
    { id: 2, question_version_id: 21, capability_dim: '工程落地' },
  ];

  const dupVersion = validatePaperFreezeSelection([11, 11], ['技术能力'], bank);
  assert.equal(dupVersion.valid, false);
  assert.deepEqual(dupVersion.duplicateVersionIds, [11]);

  const dupQuestion = validatePaperFreezeSelection([11, 12, 21], ['技术能力', '工程落地'], bank);
  assert.equal(dupQuestion.valid, false);
  assert.deepEqual(dupQuestion.duplicateQuestionIds, [1]);

  const missingDim = validatePaperFreezeSelection([11], ['技术能力', '工程落地'], bank);
  assert.equal(missingDim.valid, false);
  assert.deepEqual(missingDim.missingDimensions, ['工程落地']);

  const ok = validatePaperFreezeSelection([11, 21], ['技术能力', '工程落地'], bank);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.missingDimensions, []);
});

test('复核历史汇总保留原评总分、最新分数、净变化、零分语义与下一版本期望值', () => {
  const zeroSummary = summarizeReviewHistory({ total_score: 0, suggested_level: 'L2' }, []);
  assert.equal(zeroSummary.baselineScore, 0);
  assert.equal(zeroSummary.currentScore, 0);
  assert.equal(zeroSummary.delta, 0);
  assert.equal(zeroSummary.nextExpectedReportVersion, 1);

  const reviewed = summarizeReviewHistory(
    { total_score: 76, suggested_level: 'L3' },
    [
      {
        assessment_id: 301,
        report_version: 2,
        paper_version_id: 501,
        original_score: 76,
        new_score: 82.5,
        basis: '情景题补充回滚方案要点',
        reviewer_id: 2,
        created_at: '2026-12-16T09:00:00Z',
      },
      {
        assessment_id: 301,
        report_version: 3,
        paper_version_id: 501,
        original_score: 82.5,
        new_score: 84,
        basis: '二次复核确认原量规要点覆盖完整',
        reviewer_id: 2,
        created_at: '2026-12-16T09:30:00Z',
      },
    ],
  );
  assert.equal(reviewed.baselineScore, 76);
  assert.equal(reviewed.currentScore, 84);
  assert.equal(reviewed.delta, 8);
  assert.equal(reviewed.latestReportVersion, 3);
  assert.equal(reviewed.nextExpectedReportVersion, 3);
  assert.equal(reviewed.paperVersionId, 501);
  assert.equal(reviewed.history[0].report_version, 3);
});

test('撤权或代次/对象变更后丢弃陈旧响应，原量规与试卷版本解析正常', () => {
  assert.equal(isResponseStillValid(2, 2, 201, 201, false), true);
  assert.equal(isResponseStillValid(1, 2, 201, 201, false), false);
  assert.equal(isResponseStillValid(2, 2, 201, 202, false), false);
  assert.equal(isResponseStillValid(2, 2, 201, 201, true), false);

  const inlineRubric = extractRubricEntries({
    question_idx: 0,
    capability_dim: '工程落地',
    question_type: 'scenario',
    stem: '如何设计灰度发布？',
    options_json: null,
    score_weight: 20,
    rubric: { '0分': '未答', '20分': '含回滚与监控' },
  });
  assert.deepEqual(inlineRubric, [
    ['0分', '未答'],
    ['20分', '含回滚与监控'],
  ]);

  assert.equal(
    resolvePaperVersionId(
      { id: 1 },
      { assessment_id: 1, row_version: 2, paper_version_id: 88, server_now: '', deadline_at: null, answers_json: [], status: 'assigned' },
    ),
    88,
  );
});
