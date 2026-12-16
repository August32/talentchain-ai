import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canCompleteTrainingStep,
  canPerformLearningAction,
  evaluateEffectItem,
  isTrainingResponseValid,
  parseSuccessionBridgeParams,
  resolveEffectiveTalentId,
  summarizeTrainingEffects,
} from '../src/pages/training/m7Logic.ts';

test('解析继任桥接查询参数仅接受正整数，拒绝非法值', () => {
  assert.deepEqual(
    parseSuccessionBridgeParams('?succession_candidate_id=901&talent_id=101&job_id=11'),
    { successionCandidateId: 901, talentId: 101, jobId: 11 },
  );
  assert.deepEqual(
    parseSuccessionBridgeParams('?succession_candidate_id=0&talent_id=-5&job_id=abc'),
    { successionCandidateId: null, talentId: null, jobId: null },
  );
});

test('员工视角强制锁定本人档案，忽略 URL 传入的他人 talent_id', () => {
  assert.equal(resolveEffectiveTalentId('employee', 101, 999, 1), 101);
  assert.equal(resolveEffectiveTalentId('hr', null, 102, 1), 102);
  assert.equal(resolveEffectiveTalentId('admin', null, null, 7), 7);
});

test('仅员工在已生效计划且具备本人真实学习记录时可确认完成阶段，草稿态与 HR 均拒绝', () => {
  assert.equal(canPerformLearningAction('draft', 'employee'), false);
  assert.equal(canPerformLearningAction('completed', 'employee'), false);
  assert.equal(canPerformLearningAction('active', 'hr'), false);
  assert.equal(canPerformLearningAction('active', 'employee'), true);
  assert.equal(canPerformLearningAction('overdue', 'employee'), true);

  const step = {
    status: 'active',
    row_version: 2,
    learning_record_ids: [8801, 8802],
  };
  assert.equal(canCompleteTrainingStep('active', step, 8801, 'employee'), true);
  assert.equal(canCompleteTrainingStep('active', step, 9999, 'employee'), false);
  assert.equal(canCompleteTrainingStep('draft', step, 8801, 'employee'), false);
  assert.equal(canCompleteTrainingStep('active', { ...step, status: 'completed' }, 8801, 'employee'), false);
});

test('培养效果对照仅对同卷同量规且完整证据展示差值，跨卷或不可比项强制 delta 为空', () => {
  const comparable = evaluateEffectItem({
    dimension: '技术能力',
    comparable: true,
    reason: '同卷同量规前后测可比',
    baseline_assessment_id: 301,
    baseline_report_version: 2,
    retest_assessment_id: 401,
    retest_report_version: 1,
    baseline_paper_version_id: 501,
    retest_paper_version_id: 501,
    baseline_score: 0,
    retest_score: 15.5,
    delta: 15.5,
  });
  assert.equal(comparable.comparable, true);
  assert.equal(comparable.baselineScore, 0);
  assert.equal(comparable.delta, 15.5);
  assert.equal(comparable.guardOverride, false);

  const nonComparable = evaluateEffectItem({
    dimension: '工程落地',
    comparable: false,
    reason: '前后测试卷版本不同',
    baseline_assessment_id: 301,
    baseline_report_version: 2,
    retest_assessment_id: 402,
    retest_report_version: 1,
    baseline_paper_version_id: 501,
    retest_paper_version_id: 502,
    baseline_score: 70,
    retest_score: 85,
    delta: 15,
  });
  assert.equal(nonComparable.comparable, false);
  assert.equal(nonComparable.delta, null);

  // 客户端兜底守卫：即使响应误标 comparable=true，不同卷版也强制不可比且 delta=null
  const tampered = evaluateEffectItem({
    dimension: '业务理解',
    comparable: true,
    reason: '异常跨卷标记',
    baseline_assessment_id: 301,
    baseline_report_version: 1,
    retest_assessment_id: 403,
    retest_report_version: 1,
    baseline_paper_version_id: 501,
    retest_paper_version_id: 509,
    baseline_score: 60,
    retest_score: 80,
    delta: 20,
  });
  assert.equal(tampered.comparable, false);
  assert.equal(tampered.delta, null);
  assert.equal(tampered.guardOverride, true);

  const summary = summarizeTrainingEffects({
    plan_id: 601,
    talent_id: 101,
    items: [
      {
        dimension: '技术能力',
        comparable: true,
        reason: '同卷同量规可比',
        baseline_assessment_id: 301,
        baseline_report_version: 2,
        retest_assessment_id: 401,
        retest_report_version: 1,
        baseline_paper_version_id: 501,
        retest_paper_version_id: 501,
        baseline_score: 72,
        retest_score: 86,
        delta: 14,
      },
      {
        dimension: '工程落地',
        comparable: false,
        reason: '不同试卷版本不可比',
        baseline_assessment_id: 301,
        baseline_report_version: 2,
        retest_assessment_id: 402,
        retest_report_version: 1,
        baseline_paper_version_id: 501,
        retest_paper_version_id: 502,
        baseline_score: 70,
        retest_score: 82,
        delta: null,
      },
    ],
    formal_level_changed: false,
  });
  assert.equal(summary.comparableCount, 1);
  assert.equal(summary.nonComparableCount, 1);
  assert.equal(summary.improvedCount, 1);
  assert.equal(summary.formalLevelChanged, false);
});

test('响应守卫在切号、对象切换、授权代次变更或撤权时丢弃旧响应', () => {
  const base = {
    issuedSeq: 3,
    currentSeq: 3,
    issuedUserId: 2,
    currentUserId: 2,
    issuedTargetId: 101,
    currentTargetId: 101,
    issuedAuthEpoch: 1,
    currentAuthEpoch: 1,
    revoked: false,
  };
  assert.equal(isTrainingResponseValid(base), true);
  assert.equal(isTrainingResponseValid({ ...base, issuedSeq: 2 }), false);
  assert.equal(isTrainingResponseValid({ ...base, currentUserId: 4 }), false);
  assert.equal(isTrainingResponseValid({ ...base, currentTargetId: 102 }), false);
  assert.equal(isTrainingResponseValid({ ...base, currentAuthEpoch: 2 }), false);
  assert.equal(isTrainingResponseValid({ ...base, revoked: true }), false);
});
