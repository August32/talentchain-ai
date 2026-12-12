import test from 'node:test';
import assert from 'node:assert/strict';
import {alignScores, computeAvgRadar, validScores} from '../src/pages/talents/scores.ts';

test('六维均分区分零分、未评估和无效分值', () => {
  const scores = {a:0,b:50,c:60,d:70,e:80,f:100};
  assert.equal(computeAvgRadar(scores), 60);
  assert.equal(computeAvgRadar({a:0,b:0,c:0,d:0,e:0,f:0}), 0);
  for (const data of [null, {}, {a:88}, {...scores,b:null}, {...scores,c:101}, {...scores,d:NaN}]) {
    assert.equal(computeAvgRadar(data), null);
  }
  assert.deepEqual(validScores({a:0,b:-1,c:NaN}), [['a',0]]);
});

test('多人对比按名称对齐，缺项不计算差距，零分参与比较', () => {
  const full = {a:0,b:50,c:60,d:70,e:80,f:100};
  const other = {f:90,e:60,d:70,c:60,b:50,a:10};
  const view = alignScores([full,other,{a:5}]);
  assert.deepEqual(view.complete,[true,true,false]);
  assert.deepEqual(view.rows[0],{name:'a',values:[0,10,5],difference:10});
  assert.deepEqual(view.rows[5],{name:'f',values:[100,90,null],difference:null});
  assert.equal(alignScores([full,other]).rows[1].difference,0);
  assert.deepEqual(alignScores([full,{...other,g:80}]).complete,[false,false]);
  assert.deepEqual(alignScores([{},null]).rows,[]);
});
