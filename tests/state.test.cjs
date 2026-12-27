const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../app/state.js');
const questions = require('../data/questions.json');
const known = new Map(questions.map(q => [q.id, q]));
const q = questions.find(q => q.grading === 'auto');
const validRecord = {hash:q.hash, answer:q.answer, correct:true, at:'2026-10-23T00:00:00.000Z'};

test('rejects a malformed import before any merge', () => {
  const local = S.empty();
  local.records[q.id] = [validRecord];
  const snapshot = JSON.stringify(local);
  const incoming = {format:'cn-exercises-v1', state:S.empty()};
  incoming.state.records[q.id] = [{...validRecord, answer:'Z'}];
  assert.throws(() => S.validateExport(incoming, known), /作答字段无效/);
  assert.equal(JSON.stringify(local), snapshot);
});

test('merges attempts once and retains study, stars and drafts', () => {
  const local = S.empty();
  local.records[q.id] = [validRecord];
  local.studied['1'] = true;
  const incoming = S.empty();
  incoming.records[q.id] = [validRecord, {...validRecord, answer:q.answer === 'A' ? 'B' : 'A', correct:false, at:'2026-10-23T01:00:00.000Z'}];
  incoming.stars[q.id] = true;
  incoming.drafts[q.id] = 'scratch';
  S.validateState(incoming, known);
  const merged = S.merge(local, incoming);
  assert.equal(merged.records[q.id].length, 2);
  assert.equal(merged.studied['1'], true);
  assert.equal(merged.stars[q.id], true);
  assert.equal(merged.drafts[q.id], 'scratch');
  assert.equal(local.records[q.id].length, 1);
});

test('rejects a forged correct answer', () => {
  const incoming = S.empty();
  incoming.records[q.id] = [{...validRecord, correct:false}];
  assert.throws(() => S.validateState(incoming, known), /判分字段不一致/);
});

test('corrections retain history but require a self review under the new decision', () => {
  const rv = {status:'corrected', scoring:'self', recheckId:'recheck-20261024'};
  const oldSelf = {...validRecord, answer:'self-right'};
  assert.equal(S.currentRecord(q, rv, [validRecord, oldSelf]), null);
  const updated = {...oldSelf, reviewVersion:rv.recheckId, at:'2026-10-24T00:00:00.000Z'};
  const entries = [validRecord, oldSelf, updated];
  assert.equal(S.currentRecord(q, rv, entries), updated);
  assert.equal(S.currentRecord(q, {...rv, status:'disputed'}, entries), null);
  const state = S.empty(); state.records[q.id] = entries;
  S.validateState(state, known);
  assert.equal(entries.length, 3);
});

test('a confirmed source answer still accepts compatible old attempts', () => {
  assert.equal(S.currentRecord(q, {status:'verified', scoring:'auto'}, [validRecord]), validRecord);
  assert.equal(S.currentRecord(q, null, [{...validRecord, hash:'0'.repeat(64)}]), null);
});

test('chapter seven imports and merges alongside the original stable IDs', () => {
  const extra = require('../data/ch7-bundle.json');
  const combined = new Map([...questions, ...extra.questions].map(q => [q.id,q]));
  assert.equal(combined.size, 656);
  const added = extra.questions.find(q => q.grading === 'auto');
  const incoming = S.empty();
  incoming.records[added.id] = [{hash:added.hash, answer:added.answer, correct:true, at:'2026-11-17T00:00:00.000Z'}];
  S.validateState(incoming, combined);
  const old = S.empty(); old.records[q.id] = [validRecord];
  const merged = S.merge(old, incoming);
  S.validateState(merged, combined);
  assert.deepEqual(merged.records[q.id], [validRecord]);
  assert.equal(merged.records[added.id].length, 1);
});

test('accepts legacy v1 payload without savedNotes or dailyActivity and validates new fields', () => {
  const legacy = {version:1, studied:{'1':true}, records:{[q.id]:[validRecord]}, stars:{}, drafts:{}};
  const normalized = S.validateState(legacy, known);
  assert.deepEqual(normalized.savedNotes, {});
  assert.deepEqual(normalized.dailyActivity, {});

  const badNotes = S.empty();
  badNotes.savedNotes[q.id] = {updatedAt:'2026-12-16T00:00:00.000Z', items:[{id:'n1', text:'   ', createdAt:'2026-12-16T00:00:00.000Z'}]};
  assert.throws(() => S.validateState(badNotes, known), /知识点收藏字段无效/);

  const badDaily = S.empty();
  badDaily.dailyActivity['2026-12-16'] = -1;
  assert.throws(() => S.validateState(badDaily, known), /每日作答统计无效/);
});

test('merges savedNotes via updatedAt LWW and dailyActivity via monotonic max', () => {
  const a = S.empty();
  a.savedNotes[q.id] = {
    updatedAt: '2026-12-16T01:00:00.000Z',
    items: [{id:'n1', text:'分组交换按存储转发工作', createdAt:'2026-12-16T01:00:00.000Z'}],
  };
  a.dailyActivity['2026-12-16'] = 4;
  const b = S.empty();
  b.savedNotes[q.id] = {updatedAt: '2026-12-16T02:00:00.000Z', items: []};
  b.dailyActivity['2026-12-16'] = 9;
  b.dailyActivity['2026-12-15'] = 3;

  const ab = S.merge(a, b);
  const ba = S.merge(b, a);
  assert.deepEqual(ab, ba);
  assert.deepEqual(ab.savedNotes[q.id].items, []);
  assert.equal(ab.dailyActivity['2026-12-16'], 9);
  assert.equal(ab.dailyActivity['2026-12-15'], 3);
  S.validateState(ab, known);
});

test('merge is strictly commutative and idempotent across zero dailyActivity and unsorted duplicate records', () => {
  const r1 = {...validRecord, at:'2026-10-23T01:00:00.000Z'};
  const r2 = {...validRecord, answer:q.answer === 'A' ? 'B' : 'A', correct:false, at:'2026-10-23T00:00:00.000Z'};

  const rawA = S.empty();
  rawA.records[q.id] = [r1, r2, r1]; // 无序且含重复标识
  rawA.dailyActivity = {'2026-12-16': 0, '2026-12-15': 2};

  const rawB = S.empty();
  rawB.records[q.id] = [r2];
  rawB.dailyActivity = {'2026-12-15': 5};

  // validateState 应丢弃显式 0 并将记录规范去重排序
  const normA = S.validateState(rawA, known);
  const normB = S.validateState(rawB, known);
  assert.equal('2026-12-16' in normA.dailyActivity, false);
  assert.equal(normA.records[q.id].length, 2);
  assert.equal(normA.records[q.id][0].at, r2.at);

  // 严格幂等性：merge(A, A) === A
  assert.deepEqual(S.merge(normA, normA), normA);
  assert.deepEqual(S.merge(normB, normB), normB);

  // 严格交换律：哪怕直接传含 0 的未规范化对象，merge(rawA, rawB) 也完全等于 merge(rawB, rawA)
  assert.deepEqual(S.merge(rawA, rawB), S.merge(rawB, rawA));
  assert.deepEqual(S.merge(normA, normB), S.merge(normB, normA));
});

test('zju bank imports and merges alongside the reduced core baseline and rejects out-of-range option D on 3-option MCQ', () => {
  const ch7 = require('../data/ch7-bundle.json');
  const zju = require('../data/zju-bundle.json');
  const combined = new Map([...questions, ...ch7.questions, ...zju.questions].map(item => [item.id, item]));
  assert.equal(combined.size, 995);

  const q40 = combined.get('zju-lkj-040');
  const q107 = combined.get('zju-xht-q1-07'); // 仅 A/B/C 三个选项
  const qDisp = combined.get('zju-xht-q1-09');
  const dispReview = zju.reviews.find(r => r.questionId === 'zju-xht-q1-09');
  assert.equal(q107.optionsHtml.length, 3);

  const zjuIncoming = S.empty();
  zjuIncoming.records[q40.id] = [{hash: q40.hash, answer: 'A', correct: true, at: '2026-12-17T00:00:00.000Z'}];
  zjuIncoming.records[q107.id] = [{hash: q107.hash, answer: 'C', correct: true, at: '2026-12-17T00:01:00.000Z'}];
  zjuIncoming.stars[q40.id] = true;
  S.validateState(zjuIncoming, combined);

  const merged = S.merge({...S.empty(), records: {[q.id]: [validRecord]}}, zjuIncoming);
  S.validateState(merged, combined);
  assert.equal(merged.records[q.id].length, 1);
  assert.equal(merged.records[q40.id].length, 1);
  assert.equal(S.currentRecord(qDisp, dispReview, [{hash: qDisp.hash, answer: 'self-right', correct: true, at: '2026-12-17T00:02:00.000Z'}]), null);

  // 三选一题不允许非法选项 D 进入状态或被 currentRecord 接纳
  const badThreeOpt = S.empty();
  const badEntry = {hash: q107.hash, answer: 'D', correct: false, at: '2026-12-17T00:03:00.000Z'};
  badThreeOpt.records[q107.id] = [badEntry];
  assert.throws(() => S.validateState(badThreeOpt, combined), /作答字段无效/);
  assert.equal(S.currentRecord(q107, {status: 'verified', scoring: 'auto'}, [badEntry]), null);
});
