import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ACCESS_CONTRACT } from '../src/types/access.ts';

const require = createRequire(import.meta.url);
const bundle = JSON.parse(readFileSync(new URL('../../backend/tests/standard/S3-01/access-contract.json', import.meta.url), 'utf8'));

test('浏览器共享清单和后端生成契约一致，未注册功能不能被声明为已开放', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(ACCESS_CONTRACT)), bundle.contract);
  assert.equal(ACCESS_CONTRACT.registered, false);
  assert.equal(ACCESS_CONTRACT.capability_marker, 'access:v1');
  for (const endpoint of ACCESS_CONTRACT.endpoints) {
    assert.ok(bundle.$defs[endpoint.response], endpoint.path);
    if (endpoint.request) assert.ok(bundle.$defs[endpoint.request], endpoint.path);
    if (['PUT', 'POST'].includes(endpoint.method) && !endpoint.path.endsWith('/read')) {
      assert.equal(endpoint.idempotency_key, true);
    }
  }
});

test('敏感读取独立于旧人才详情，申请不隐含模型、导出或附件访问', () => {
  const read = ACCESS_CONTRACT.endpoints.find(endpoint => endpoint.path.endsWith('/read'));
  assert.equal(read.method, 'POST');
  assert.equal(read.request, 'SensitiveAccessRequest');
  const snapshot = bundle.$defs.AccessGrantScope;
  assert.equal(snapshot.additionalProperties, false);
  assert.deepEqual(snapshot.properties.actions.items, { const: 'read', type: 'string' });
  assert.deepEqual(snapshot.properties.scenarios.items, { const: 'page', type: 'string' });
  assert.ok(!ACCESS_CONTRACT.grant_fields.includes('resume_file_path'));
});

test('真实 TypeScript 编译拒绝旧脱敏值、旧快照和客户端身份注入', () => {
  const compile = spawnSync(process.execPath, [
    require.resolve('typescript/bin/tsc'), '--noEmit', '--strict', '--skipLibCheck',
    '--moduleResolution', 'bundler', '--module', 'esnext', '--target', 'es2022',
    fileURLToPath(new URL('./access-contracts.typecheck.ts', import.meta.url)),
  ], { encoding: 'utf8', timeout: 60000, windowsHide: true });
  assert.equal(compile.status, 0, compile.stdout + compile.stderr);
});
