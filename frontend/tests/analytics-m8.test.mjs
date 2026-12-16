import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_DASHBOARD_SCOPE,
  buildDashboardQueryParams,
  describeAnalyticsScope,
  extractAnalyticsResult,
  formatDataAsOf,
  formatMetricCell,
  inspectDownloadResponse,
  isAuthRevokedCode,
  isTerminalTaskStatus,
  parseScopeFromSearchParams,
  resolveExportDownloadUrl,
  serializeScopeToSearchParams,
  toKnownNumber,
  validateAnalyticsScope,
} from '../src/pages/analytics/m8Helpers.ts';

test('口径校验拒绝起止日期倒挂与非法部门编号，合法口径正常序列化往返', () => {
  assert.equal(
    validateAnalyticsScope({
      ...DEFAULT_DASHBOARD_SCOPE,
      start_date: '2026-12-31',
      end_date: '2026-01-01',
    }),
    '统计起始日期不得晚于结束日期',
  );
  assert.equal(
    validateAnalyticsScope({
      ...DEFAULT_DASHBOARD_SCOPE,
      department_id: 0,
    }),
    '部门筛选参数无效',
  );

  const valid = {
    metric: 'gap',
    department_id: 7,
    start_date: '2026-01-01',
    end_date: '2026-12-31',
    dimension: 'level',
    population: 'all',
    denominator: '编制总数',
  };
  assert.equal(validateAnalyticsScope(valid), null);
  const qs = serializeScopeToSearchParams(valid);
  assert.deepEqual(parseScopeFromSearchParams(qs), valid);
  assert.deepEqual(buildDashboardQueryParams(valid), valid);

  const chips = describeAnalyticsScope(valid, '数字研发中心');
  assert.ok(chips.includes('指标：岗位缺口'));
  assert.ok(chips.includes('部门：数字研发中心'));
  assert.ok(chips.includes('分母口径：编制总数'));
});

test('严格区分未知与数值 0，绝不将 null 或空串折算为 0', () => {
  assert.equal(toKnownNumber(null), null);
  assert.equal(toKnownNumber(undefined), null);
  assert.equal(toKnownNumber(''), null);
  assert.equal(toKnownNumber(Number.NaN), null);
  assert.equal(toKnownNumber(0), 0);
  assert.equal(toKnownNumber('0'), 0);
  assert.equal(toKnownNumber('0%'), 0);

  const unknownCell = formatMetricCell(null);
  assert.deepEqual(unknownCell, { text: '未知', isUnknown: true, isZero: false });

  const zeroCell = formatMetricCell(0);
  assert.deepEqual(zeroCell, { text: '0', isUnknown: false, isZero: true });

  const zeroPctCell = formatMetricCell(0, true);
  assert.deepEqual(zeroPctCell, { text: '0%', isUnknown: false, isZero: true });
});

test('extractAnalyticsResult 校验内嵌统计结果，非 ready 状态禁止填充伪数值', () => {
  const ready = extractAnalyticsResult({
    generated_sql: 'SELECT 1',
    recommended_chart: 'bar',
    columns: ['部门', '人数'],
    rows: [{ 部门: '研发部', 人数: 0 }],
    analytics_result: {
      query_id: 'q-100',
      scope: { metric: 'structure', dimension: 'department', population: 'active' },
      data_as_of: '2026-12-16T10:30:00Z',
      status: 'ready',
      columns: ['部门', '人数'],
      rows: [{ 部门: '研发部', 人数: 0 }, { 部门: '综合部', 人数: null }],
      total: 0,
      denominator_value: null,
      limitations: ['仅含授权部门'],
    },
  });
  assert.ok(ready);
  assert.equal(ready.status, 'ready');
  assert.equal(ready.total, 0);
  assert.equal(ready.denominator_value, null);
  assert.equal(formatDataAsOf(ready.data_as_of), '2026-12-16 10:30');

  const clarified = extractAnalyticsResult({
    analytics_result: {
      query_id: 'q-101',
      scope: { metric: 'ladder', dimension: 'level', population: 'active' },
      data_as_of: '2026-12-16T10:35:00Z',
      status: 'clarification_required',
      clarification: '请明确统计对象是内部在职还是全量人才？',
      rows: [{ 部门: '不应保留', 人数: 0 }],
      total: 0,
      denominator_value: 0,
    },
  });
  assert.ok(clarified);
  assert.equal(clarified.status, 'clarification_required');
  assert.deepEqual(clarified.rows, []);
  assert.equal(clarified.total, null);
  assert.equal(clarified.denominator_value, null);
});

test('下载响应校验拦截错误 JSON、伪装 octet-stream 的 JSON 与空文件，仅放行合法二进制报告', () => {
  const jsonBytes = new TextEncoder().encode(
    JSON.stringify({ code: 40301, message: '权限已变更，无法下载报告' }),
  );

  // 1) 标准 JSON 错误头
  const r1 = inspectDownloadResponse({
    ok: false,
    status: 403,
    contentType: 'application/json; charset=utf-8',
    bytes: jsonBytes,
  });
  assert.equal(r1.ok, false);
  if (!r1.ok) {
    assert.equal(r1.code, 40301);
    assert.match(r1.message, /权限已变更/);
  }

  // 2) HTTP 200 但误标 application/octet-stream 的错误 JSON，绝不能落盘保存
  const r2 = inspectDownloadResponse({
    ok: true,
    status: 200,
    contentType: 'application/octet-stream',
    bytes: jsonBytes,
  });
  assert.equal(r2.ok, false);
  if (!r2.ok) {
    assert.equal(r2.code, 40301);
  }

  // 3) 空文件拒绝
  const r3 = inspectDownloadResponse({
    ok: true,
    status: 200,
    contentType: 'application/pdf',
    bytes: new Uint8Array(),
  });
  assert.equal(r3.ok, false);

  // 4) 合法 PDF 字节放行
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\n% synthetic report');
  const r4 = inspectDownloadResponse({
    ok: true,
    status: 200,
    contentType: 'application/pdf',
    bytes: pdfBytes,
  });
  assert.deepEqual(r4, { ok: true, mimeType: 'application/pdf' });
});

test('授权下载地址解析拒绝外部 URL 并回退标准下载端点，终态与失权码判断准确', () => {
  assert.equal(
    resolveExportDownloadUrl({
      task_id: 55,
      status: 'succeeded',
      progress: 100,
      row_version: 2,
      stage: 'done',
      actions: [],
      succeeded: 1,
      failed: 0,
      unexecuted: 0,
      result_refs: ['https://evil.example/a.pdf', '/api/v1/ask-data/exports/55/download'],
      error_code: null,
    }),
    '/api/v1/ask-data/exports/55/download',
  );
  assert.equal(
    resolveExportDownloadUrl({
      task_id: 56,
      status: 'succeeded',
      progress: 100,
      row_version: 2,
      stage: 'done',
      actions: [],
      succeeded: 1,
      failed: 0,
      unexecuted: 0,
      result_refs: ['https://evil.example/b.pdf'],
      error_code: null,
    }),
    '/api/v1/ask-data/exports/56/download',
  );

  assert.equal(isAuthRevokedCode(40101), true);
  assert.equal(isAuthRevokedCode(40301), true);
  assert.equal(isAuthRevokedCode(50302), false);
  assert.equal(isTerminalTaskStatus('succeeded'), true);
  assert.equal(isTerminalTaskStatus('failed'), true);
  assert.equal(isTerminalTaskStatus('cancelled'), true);
  assert.equal(isTerminalTaskStatus('running'), false);
});
