import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignComparisonWithEvidence,
  canReviewSubmittedRecord,
  filterOwnEvidence,
  isValidSkillNodeKey,
  normalizeAliases,
  normalizeProfileHistory,
  normalizeTalentSkills,
  pickApprovedGraphMapping,
  resolveMappingIfMatchVersion,
  validateDimensionScore,
} from '../src/pages/talents/evidence.ts';

const ownEv = (talent_id, overrides = {}) => ({
  talent_id,
  source_type: 'assessment',
  source_id: 301,
  source_version: 2,
  label: '2026Q1 综合能力测评',
  excerpt: '系统架构维度表现突出，完成核心容灾方案设计。',
  page: 2,
  ...overrides,
});

test('缺证据不填分且剔除跨人串用证据', () => {
  const valid = validateDimensionScore(101, {
    dimension: '技术能力',
    score: 88,
    evidence: [ownEv(101), ownEv(202, { label: '他人测评' })],
  });
  assert.equal(valid.score, 88);
  assert.equal(valid.evidence.length, 1);
  assert.equal(valid.evidence[0].talent_id, 101);
  assert.equal(valid.unverifiedReason, null);

  // 仅有他人证据时不得采信分值，按未评分留空
  const crossOnly = validateDimensionScore(101, {
    dimension: '技术能力',
    score: 92,
    evidence: [ownEv(202)],
  });
  assert.equal(crossOnly.score, null);
  assert.equal(crossOnly.evidence.length, 0);
  assert.ok(crossOnly.unverifiedReason);

  // 未评分 null 保持 null，真实零分带同人证据时保留 0
  const unscored = validateDimensionScore(101, {
    dimension: '创新能力',
    score: null,
    evidence: [],
  });
  assert.equal(unscored.score, null);
  assert.equal(unscored.unverifiedReason, null);

  const zeroVerified = validateDimensionScore(101, {
    dimension: '沟通协作',
    score: 0,
    evidence: [ownEv(101)],
  });
  assert.equal(zeroVerified.score, 0);
  assert.equal(zeroVerified.evidence.length, 1);
});

test('画像历史按版本倒序并过滤非本人快照', () => {
  const history = normalizeProfileHistory(101, {
    items: [
      {
        id: 1,
        talent_id: 101,
        version_no: 1,
        valid_from: '2026-01-01T00:00:00Z',
        reason: '初始建档',
        dimensions: [{ dimension: '技术能力', score: 80, evidence: [ownEv(101)] }],
      },
      {
        id: 2,
        talent_id: 202,
        version_no: 9,
        valid_from: '2026-06-01T00:00:00Z',
        reason: '他人快照',
        dimensions: [{ dimension: '技术能力', score: 99, evidence: [ownEv(202)] }],
      },
      {
        id: 3,
        talent_id: 101,
        version_no: 2,
        valid_from: '2026-04-01T00:00:00Z',
        reason: '复测更新',
        dimensions: [{ dimension: '技术能力', score: 90, evidence: [ownEv(101)] }],
      },
    ],
  });
  assert.deepEqual(
    history.map((s) => s.version_no),
    [2, 1],
  );
  assert.equal(filterOwnEvidence(101, [ownEv(101), ownEv(202)]).length, 1);
});

test('2～3人叠加对比逐人对齐分数与来源，缺项留空不算差值', () => {
  const dims = ['技术能力', '业务理解', '工程落地', '项目管理', '沟通协作', '创新能力'];
  const makeSnap = (id, scores) =>
    normalizeProfileHistory(id, {
      items: [
        {
          id: id * 10,
          talent_id: id,
          version_no: 2,
          valid_from: '2026-04-01T00:00:00Z',
          reason: '测评刷新',
          dimensions: dims.map((d, i) => ({
            dimension: d,
            score: scores[i],
            evidence: scores[i] === null ? [] : [ownEv(id, { label: `人才${id}-${d}` })],
          })),
        },
      ],
    })[0];

  const view = alignComparisonWithEvidence([
    { id: 101, name: '林岚', latestSnapshot: makeSnap(101, [90, 80, 85, 75, 88, 82]) },
    { id: 102, name: '周明', latestSnapshot: makeSnap(102, [78, 86, 80, 75, 84, null]) },
  ]);

  assert.deepEqual(view.complete, [true, false]);
  assert.deepEqual(view.averages, [83, null]);
  assert.equal(view.rows[0].difference, 12);
  assert.equal(view.rows[0].cells[0].evidence[0].talent_id, 101);
  assert.equal(view.rows[0].cells[1].evidence[0].talent_id, 102);
  // 第六维周明未评分，差值应为 null
  assert.equal(view.rows[5].cells[1].score, null);
  assert.equal(view.rows[5].difference, null);
});

test('同义词输入支持中英文分隔符并忽略大小写去重', () => {
  assert.deepEqual(
    normalizeAliases('微服务架构，分布式系统、微服务架构, Microservices\nmicroservices'),
    ['微服务架构', '分布式系统', 'Microservices'],
  );
});

test('技能审核校验同人证据、真实零分/未评分及审核前不当作事实', () => {
  const skills = normalizeTalentSkills(101, [
    {
      id: 1,
      talent_id: 101,
      tag_id: 10,
      original_label: '零分实测技能',
      proficiency: 0,
      evidence: ownEv(101),
      row_version: 1,
      submitted_by: 2,
      review_status: 'approved',
      reviews: [],
    },
    {
      id: 2,
      talent_id: 101,
      tag_id: 11,
      original_label: '待审未评分技能',
      proficiency: null,
      evidence: ownEv(101),
      row_version: 1,
      submitted_by: 2,
      review_status: 'pending',
      reviews: [],
    },
    {
      id: 3,
      talent_id: 101,
      tag_id: 12,
      original_label: '串用他人证据技能',
      proficiency: 95,
      evidence: ownEv(202),
      row_version: 1,
      submitted_by: 2,
      review_status: 'approved',
      reviews: [],
    },
    {
      id: 4,
      talent_id: 202,
      tag_id: 13,
      original_label: '非本人技能行',
      proficiency: 88,
      evidence: ownEv(202),
      row_version: 1,
      submitted_by: 2,
      review_status: 'approved',
      reviews: [],
    },
  ]);

  assert.equal(skills.length, 3);
  assert.equal(skills[0].proficiency, 0);
  assert.equal(skills[0].isFact, true);
  assert.equal(skills[1].proficiency, null);
  assert.equal(skills[1].isFact, false);
  assert.equal(skills[2].evidenceValid, false);
  assert.equal(skills[2].proficiency, null);
  assert.equal(skills[2].isFact, false);
});

test('图谱映射前缀校验、If-Match 版本绑定、仅采用已批准版本与禁止自审', () => {
  assert.equal(isValidSkillNodeKey('skill:distributed_arch'), true);
  assert.equal(isValidSkillNodeKey('skill:'), false);
  assert.equal(isValidSkillNodeKey('talent:101'), false);

  assert.equal(resolveMappingIfMatchVersion(3, []), 3);
  const mappings = [
    {
      id: 11,
      tag_id: 1,
      node_key: 'skill:v1',
      reason: '首版',
      version_no: 1,
      row_version: 2,
      submitted_by: 2,
      review_status: 'approved',
    },
    {
      id: 12,
      tag_id: 1,
      node_key: 'skill:v2',
      reason: '二版待审',
      version_no: 2,
      row_version: 5,
      submitted_by: 3,
      review_status: 'pending',
    },
  ];
  assert.equal(resolveMappingIfMatchVersion(3, mappings), 5);
  assert.equal(pickApprovedGraphMapping(mappings)?.node_key, 'skill:v1');
  assert.equal(pickApprovedGraphMapping([mappings[1]]), null);

  assert.equal(canReviewSubmittedRecord(2, 2, true).allowed, false);
  assert.equal(canReviewSubmittedRecord(2, 3, true).allowed, true);
  assert.equal(canReviewSubmittedRecord(2, 3, false).allowed, false);
});
