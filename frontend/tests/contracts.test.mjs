import assert from 'node:assert/strict';
import test from 'node:test';
import {checkIds, pollDelay, preconditions, streamGuard} from '../src/services/contracts.ts';

test('标识精度与旧上传任务的字符串标识', () => {
  checkIds({task_id:'upload-001', user_id:Number.MAX_SAFE_INTEGER});
  assert.throws(() => checkIds({items:[{talent_ids:[Number.MAX_SAFE_INTEGER + 1]}]}));
  assert.throws(() => checkIds({session_id:1.5}));
});

test('旧端不增加必填请求头，重试保留请求键和带引号的版本', () => {
  assert.deepEqual(preconditions(), {});
  assert.deepEqual(preconditions(2,'intent'), {'If-Match':'"2"', 'Idempotency-Key':'intent'});
  assert.throws(() => preconditions(0));
  assert.throws(() => preconditions(1,''));
  assert.deepEqual([0,1,2,3,4].map(i => pollDelay('running',i)),[2000,4000,8000,15000,15000]);
  for (const status of ['succeeded','failed','cancelled']) assert.equal(pollDelay(status,0),null);
});

const meta = {session_id:1,message_id:2,request_id:'example'};
const done = {latency_ms:1,token_usage:{prompt_tokens:1,completion_tokens:2}};
test('流式消息只接受一个终态，并区分断网和正常拒答', () => {
  const stream=streamGuard();
  stream.accept('meta',meta);
  stream.accept('step_status',{step:'retrieving',label:'检索'});
  stream.accept('citations',{citations:[]});
  stream.accept('chart_data',{generated_sql:'',recommended_chart:'table',columns:[],rows:[]});
  stream.accept('delta',{content:'没有适用条款'});
  assert.throws(stream.close);
  stream.accept('done',done);
  stream.close();
  assert.throws(()=>stream.accept('done',done));
  const blocked=streamGuard();
  blocked.accept('error',{code:40301,message:'权限变化'});
  assert.throws(()=>blocked.accept('done',done));
  assert.throws(()=>streamGuard().accept('delta',{content:'提前到达'}));
  assert.throws(()=>streamGuard().accept('meta',{...meta,message_id:2**53}));
  const stateless=streamGuard();
  stateless.accept('meta',{mode:'stateless',session_id:null,message_id:null,request_id:'graph'});
  stateless.accept('delta',{content:'已核验关系'});
  stateless.accept('done',done);
  stateless.close();
  assert.throws(()=>streamGuard().accept('meta',{...meta,mode:'stateless'}));
  assert.throws(()=>streamGuard().accept('meta',{...meta,mode:'unknown'}));
});
