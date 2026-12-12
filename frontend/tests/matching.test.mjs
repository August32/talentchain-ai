import test from 'node:test';
import assert from 'node:assert/strict';
import {abilityGaps,skillEvidence} from '../src/pages/matching/evidence.ts';

test('缺失的个人分和岗位标准不补零，真实零分可参与差值',()=>{
  const gaps = abilityGaps({业务:0,技术:89.6,协作:70},{技术:85.2,业务:80,沟通:90});
  assert.deepEqual(gaps.map(g=>g.delta),[4.4,-80,null,null]);
  assert.equal(gaps[2].value,null);
  assert.equal(gaps[3].target,null);
  assert.deepEqual(abilityGaps(),[]);
});
test('技能按标签精确匹配，避免 JavaScript 被当成 Java',()=>{
  assert.deepEqual(skillEvidence(['Java','Python','Python'],['JavaScript','Python']),[
    {skill:'Java',matched:false},{skill:'Python',matched:true}
  ]);
});
