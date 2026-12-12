import assert from 'node:assert/strict';
import test from 'node:test';
import { presentReport, presentText } from '../src/pages/analytics/presentation.ts';

const raw = {
  columns: ['dept_name', 'person_status', 'talent_count'],
  rows: [
    { dept_name: '研发', person_status: 'in_service', talent_count: '3' },
    { dept_name: '研发', person_status: 'candidate_pool', talent_count: 2 },
    { dept_name: null, person_status: 'candidate_pool', talent_count: 7 },
  ],
  recommended_chart: 'table',
  generated_sql: 'SELECT dept_name',
};
test('按部门对齐在职和储备，保留未分配人员及原始快照', () => {
  const original = structuredClone(raw);
  const report = presentReport(raw);
  assert.deepEqual(report.totals, {active: 3, reserve: 9});
  assert.deepEqual(report.payload.rows[1], {所属部门: '未分配部门', 内部在职: 0, 外部储备: 7});
  assert.equal(report.payload.generated_sql, raw.generated_sql);
  assert.deepEqual(raw, original);
});
test('空结果、未知状态、非计数查询均不推断人数', () => {
  for (const data of [{...raw, rows: []}, {...raw, rows: [{...raw.rows[0], person_status: 'other'}]},
    {...raw, columns: ['dept_name', 'person_status', 'avg_score']}]) {
    assert.equal(presentReport(data).totals, null);
  }
});
test('保留分析结论，去掉重复的部门人员状态表', () => {
  const text = '内部在职（in_service）3 人\n\n|部门|状态|人数|\n|---|---|---|\n|研发|candidate_pool|2|\n建议补充人才。';
  assert.equal(presentText(text,true),'内部在职3 人\n\n建议补充人才。');
  assert.match(presentText(text,false),/研发/);
});
