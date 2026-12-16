import assert from 'node:assert/strict';
import test from 'node:test';
import {
  deduplicateBriefings,
  formatBriefingEvidence,
  formatBriefingTime,
  resolveRegisteredPageKey,
  sanitizeBriefingActionPath,
} from '../src/components/assistant/assistantHelpers.ts';

test('resolveRegisteredPageKey 仅输出已登记页面名，剥离查询参数与私人信息', () => {
  assert.equal(resolveRegisteredPageKey('/dashboard'), 'dashboard');
  assert.equal(
    resolveRegisteredPageKey('/talents/42?phone=13800001111&name=张三#detail'),
    'talents',
  );
  assert.equal(resolveRegisteredPageKey('/analytics?metric=gap'), 'analytics');
  assert.equal(resolveRegisteredPageKey('/unknown-private-page/123'), 'dashboard');
  assert.equal(resolveRegisteredPageKey(''), 'dashboard');
});

test('deduplicateBriefings 按 key 去重并过滤无效条目与非法 talent_ids', () => {
  const list = deduplicateBriefings({
    items: [
      {
        key: 'gap-alert',
        title: '岗位缺口提醒',
        summary: '数字研发中心存在 2 名岗位缺口',
        evidence: [{ dept_name: '数字研发中心', shortage_gap: 2 }],
        data_as_of: '2026-12-16T14:20:00Z',
        action_path: '/matching',
        talent_ids: [101, -1, 0, 102],
      },
      {
        key: 'gap-alert',
        title: '重复提醒不应保留',
        summary: '重复内容',
        evidence: [],
        data_as_of: '2026-12-16T14:25:00Z',
      },
      {
        key: '  ',
        title: '空 key 忽略',
        summary: '',
        evidence: [],
        data_as_of: '',
      },
    ],
  });

  assert.equal(list.length, 1);
  assert.equal(list[0].key, 'gap-alert');
  assert.equal(list[0].title, '岗位缺口提醒');
  assert.deepEqual(list[0].talent_ids, [101, 102]);
  assert.equal(formatBriefingTime(list[0].data_as_of), '2026-12-16 14:20');
  assert.deepEqual(formatBriefingEvidence(list[0].evidence), [
    '所属部门：数字研发中心 · 岗位缺口：2',
  ]);
});

test('sanitizeBriefingActionPath 仅放行已登记站内路径，拒绝外链与协议注入', () => {
  assert.equal(sanitizeBriefingActionPath('/approvals'), '/approvals');
  assert.equal(sanitizeBriefingActionPath('/matching?job=11'), '/matching?job=11');
  assert.equal(sanitizeBriefingActionPath('https://evil.example/approvals'), null);
  assert.equal(sanitizeBriefingActionPath('//evil.example/approvals'), null);
  assert.equal(sanitizeBriefingActionPath('javascript:alert(1)'), null);
  assert.equal(sanitizeBriefingActionPath('/unregistered-secret'), null);
  assert.equal(sanitizeBriefingActionPath(null), null);
});
