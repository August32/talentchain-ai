import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeRankDelta,
  filterCandidateEvidence,
  formatExpectedMonths,
  partitionMatchPairs,
  validateWeights,
} from '../src/pages/matching/m6Logic.ts';

const baseWeights = {
  skill_fit: 0.35,
  experience_fit: 0.25,
  assessment_fit: 0.25,
  vector_score: 0.15,
};

function makePair(id, name, status, score, rank = null) {
  return {
    job_id: 1,
    job_name: '首席架构师',
    job_version: 2,
    weights: baseWeights,
    candidate: {
      talent_id: id,
      talent_name: name,
      talent_version: 1,
      person_status: 'in_service',
      hard_filter_status: status,
      hard_conditions: [],
      factors: [],
      official_score: score,
      official_rank: rank,
    },
  };
}

test('双向匹配分流：仅通过硬门槛且有分者入围排名，待核实与失败不画假零分', () => {
  const result = partitionMatchPairs([
    makePair(101, '林致远', 'passed', 88, 1),
    makePair(102, '周明轩', 'passed', 0, 2),
    makePair(103, '许嘉禾', 'pending_verification', null, null),
    makePair(104, '陈刚', 'failed', null, null),
    makePair(105, '无分通过者', 'passed', null, null),
  ]);

  assert.deepEqual(
    result.ranked.map((p) => p.candidate.talent_id),
    [101, 102],
  );
  assert.deepEqual(
    result.pending.map((p) => p.candidate.talent_id),
    [103, 105],
  );
  assert.deepEqual(
    result.excluded.map((p) => p.candidate.talent_id),
    [104],
  );
});

test('权重校验要求四项 0..1 且总和为 1，名次变化与准备周期准确格式化', () => {
  assert.equal(validateWeights(baseWeights).valid, true);
  assert.equal(
    validateWeights({ ...baseWeights, skill_fit: 0.5 }).valid,
    false,
  );
  assert.equal(
    validateWeights({ ...baseWeights, vector_score: -0.1 }).valid,
    false,
  );

  assert.equal(computeRankDelta(3, 1), 2);
  assert.equal(computeRankDelta(1, 2), -1);
  assert.equal(computeRankDelta(2, 2), 0);
  assert.equal(computeRankDelta(null, 1), null);

  assert.equal(formatExpectedMonths(null), '待核实');
  assert.equal(formatExpectedMonths(undefined), '待核实');
  assert.equal(formatExpectedMonths(0), '0 个月（即刻就绪）');
  assert.equal(formatExpectedMonths(6), '6 个月');
});

test('匹配证据严格按本人过滤，剔除跨人证据', () => {
  const filtered = filterCandidateEvidence(101, [
    { source_type: 'archive', source_id: 1, talent_id: 101, field: '技能', quote: '本人证据' },
    { source_type: 'archive', source_id: 2, talent_id: 102, field: '技能', quote: '他人证据' },
    { source_type: 'position', source_id: 1, talent_id: null, field: '岗位要求', quote: '岗位依据' },
  ]);
  assert.equal(filtered.length, 2);
  assert.ok(filtered.every((e) => e.talent_id !== 102));
});
