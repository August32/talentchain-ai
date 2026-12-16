import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalibrationPreview,
  buildOrgTree,
  computeNineBoxPosition,
  partitionNineBoxTalents,
} from '../src/pages/talents/orgReviewLogic.ts';

test('组织树按 parent_id 构树，独立统计储备且防循环引用', () => {
  const tree = buildOrgTree([
    {
      dept_id: 1,
      dept_name: '数智研究院（2026Q3旧名）',
      parent_id: null,
      positions: [
        {
          job_id: 11,
          job_name: '架构师',
          dept_id: 1,
          dept_name: '数智研究院（2026Q3旧名）',
          target: 5,
          in_service: 4,
          candidate_pool: 3,
          vacant: 1,
          overstaffed: 0,
        },
      ],
    },
    {
      dept_id: 2,
      dept_name: '平台研发组',
      parent_id: 1,
      positions: [
        {
          job_id: 12,
          job_name: '后端工程师',
          dept_id: 2,
          dept_name: '平台研发组',
          target: 4,
          in_service: 5,
          candidate_pool: 2,
          vacant: 0,
          overstaffed: 1,
        },
      ],
    },
  ]);

  assert.equal(tree.length, 1);
  assert.equal(tree[0].children.length, 1);
  // 外部储备 3 人绝不计入在职占编 4 人
  assert.equal(tree[0].totals.in_service, 4);
  assert.equal(tree[0].totals.candidate_pool, 3);
  assert.equal(tree[0].totals.vacant, 1);
  assert.equal(tree[0].children[0].totals.overstaffed, 1);

  // 循环 parent_id 不死循环
  const cyclic = buildOrgTree([
    { dept_id: 10, dept_name: '甲部', parent_id: 11, positions: [] },
    { dept_id: 11, dept_name: '乙部', parent_id: 10, positions: [] },
  ]);
  assert.ok(cyclic.length >= 1);
});

test('九宫格按阈值分档计算 1～9 位置，缺项返回 null 不补零', () => {
  // 默认 40 / 70：低 < 40，中 40..69，高 >= 70
  assert.equal(computeNineBoxPosition(0, 0, 40, 70), 1);
  assert.equal(computeNineBoxPosition(39.9, 39.9, 40, 70), 1);
  assert.equal(computeNineBoxPosition(40, 39, 40, 70), 2);
  assert.equal(computeNineBoxPosition(70, 39, 40, 70), 3);
  assert.equal(computeNineBoxPosition(39, 40, 40, 70), 4);
  assert.equal(computeNineBoxPosition(40, 40, 40, 70), 5);
  assert.equal(computeNineBoxPosition(70, 69, 40, 70), 6);
  assert.equal(computeNineBoxPosition(39, 70, 40, 70), 7);
  assert.equal(computeNineBoxPosition(50, 70, 40, 70), 8);
  assert.equal(computeNineBoxPosition(70, 70, 40, 70), 9);

  // 缺项返回 null，绝不补 0
  assert.equal(computeNineBoxPosition(null, 80, 40, 70), null);
  assert.equal(computeNineBoxPosition(80, null, 40, 70), null);
  assert.equal(computeNineBoxPosition(undefined, undefined, 40, 70), null);
});

test('缺依据人员进入待补充区且校准预览准确计算前后差异', () => {
  const detail = {
    id: 1,
    period: '2026-Q4',
    version_no: 1,
    created_at: '2026-12-16T08:00:00Z',
    created_by: 2,
    reason: '四季度盘点',
    departments: [],
    unassigned_in_service: 2,
    scope_note: '当前授权范围：全部门',
    low_threshold: 40,
    high_threshold: 70,
    talents: [
      {
        talent_id: 101,
        full_name: '林致远',
        dept_id: 1,
        dept_name: '数智研究院',
        job_id: 11,
        job_name: '架构师',
        performance: 65,
        potential: 78,
        position: 8,
        status: 'scored',
        source_version: 2,
        evidence: { source: '2026Q4 综合测评' },
        calibration_version: 1,
        calibrations: [],
      },
      {
        talent_id: 102,
        full_name: '周明轩',
        dept_id: 1,
        dept_name: '数智研究院',
        job_id: 12,
        job_name: '工程师',
        performance: null,
        potential: null,
        position: null,
        status: 'missing_evidence',
        source_version: null,
        evidence: {},
        calibration_version: 1,
        calibrations: [],
      },
    ],
  };

  const part = partitionNineBoxTalents(detail);
  assert.equal(part.cells[8].length, 1);
  assert.equal(part.cells[8][0].talent_id, 101);
  assert.equal(part.missingEvidence.length, 1);
  assert.equal(part.missingEvidence[0].talent_id, 102);

  const preview = buildCalibrationPreview(detail.talents[0], 82, 85, 40, 70);
  assert.ok(preview);
  assert.equal(preview.beforePosition, 8);
  assert.equal(preview.afterPosition, 9);
  assert.match(preview.ruleExplanation, /不改变正式职级/);
});
