import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scopedInFlight } from '../src/pages/dashboard/inFlight.ts';

test('同身份在途缺口去重，切号清理且不缓存完成结果', async () => {
  const cache = scopedInFlight();
  let calls = 0, resolve;
  const first = () => { calls++; return new Promise(r => { resolve = r; }); };
  const a = cache.get('account-a:epoch1', first);
  assert.equal(cache.get('account-a:epoch1', first), a);
  cache.clear();
  const b = cache.get('account-b:epoch1', () => { calls++; return Promise.resolve(2); });
  resolve(1);
  assert.equal(await a, 1); assert.equal(await b, 2);
  await Promise.resolve();
  assert.equal(await cache.get('account-b:epoch1', () => { calls++; return Promise.resolve(3); }), 3);
  assert.equal(calls, 3);
});
