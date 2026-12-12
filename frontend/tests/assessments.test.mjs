import assert from 'node:assert/strict';
import test from 'node:test';
import { displayPaper, readAnswers, secondsLeft, scoreSummary } from '../src/pages/assessments/progress.ts';

test('按截止时间计算剩余秒数，跨过多个计时周期仍准时归零', () => {
  assert.deepEqual([0,999,1000,17300,30000,62000].map(now=>secondsLeft(30000,now)),[30,30,29,13,0,0]);
});
test('只恢复本卷对应题号，已交卷以服务端答案为准', () => {
  const paper = {questions_snapshot:[{question_idx:1},{question_idx:2}]};
  assert.deepEqual(readAnswers(paper,'{"1":"A","2":false,"3":"D"}'),{1:'A'});
  assert.deepEqual(readAnswers({...paper,submitted_at:'now',answers_json:[{question_idx:1,answer:'B'}]},'{"1":"A"}'),{1:'B'});
});
test('均分保留一位小数并区分未出分与零分',()=>{
  const completed={status:'completed',total_score:83.5};
  assert.equal(scoreSummary([completed,{...completed,total_score:null}]),83.5);
  assert.equal(scoreSummary([{...completed,total_score:0}]),0);
  assert.equal(scoreSummary([]),null);
});

test('已超时未交卷从待办移出，服务端已收卷仍可重试阅卷',()=>{
  const task={status:'assigned',started_at:'2026-12-09',remaining_seconds:0};
  assert.equal(displayPaper(task).status,'expired');
  assert.equal(displayPaper({...task,submitted_at:'now'}).status,'grading');
  assert.equal(displayPaper({...task,remaining_seconds:5}).status,'assigned');
  assert.equal(task.status,'assigned');
});
