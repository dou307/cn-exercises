const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { review } = require('../app/js/catalog-review.js');
const { filterCatalog, uniquePractice, completeStem, questionPreview, questionKind, kinds } = require('../app/js/catalog.js');
const raw = [...require('../data/questions.json'), ...require('../data/ch7-bundle.json').questions, ...require('../data/zju-bundle.json').questions];
const notes = require('../data/notes.json');
const overlay = require('../data/en-overlay.json').entries;
const byId = new Map(raw.map(q => [q.id, q]));
const stem = id => completeStem(id, overlay[id]?.stemHtml || byId.get(id).stemHtml);

test('逐题修订保留原题，所有跨章跳转精确落在实际标题', () => {
  assert.equal(byId.size, 995);
  for (const [id, change] of Object.entries(review)) {
    assert.ok(byId.has(id), id);
    if (change.kind) assert.ok(kinds[change.kind], id);
    if (change.topic) assert.ok(notes.find(n => n.chapter === change.chapter).headings
      .some(h => h.replace(/^#+\s+(?:🔥 |🟡 )?/, '') === change.topic), id);
  }
  assert.equal(review['zju-past-2425-13'].chapter, 2);
  assert.match(review['zju-hjs-hw3-07'].topic, /海明/);
  assert.match(review['zju-past-2425-34'].topic, /MPLS/);
  assert.equal(review['zju-hjs-hw4-01'].group, 'ALOHA');
});

test('判分方式不决定题型', () => {
  assert.equal(questionKind(byId.get('cn-2-035'), []), 'choice');
  assert.equal(questionKind(byId.get('cn-1-040'), []), 'blank');
  assert.equal(questionKind(byId.get('zju-past-2425-32'), [{ text:'True' }, { text:'False' }]), 'tf');
  assert.equal(review['zju-hjs-hw4-01'].kind, 'calc');
});

test('按状态和关键词筛选后才去重，保留实际错题 ID', () => {
  const rows = ['zju-lkj-059','zju-lkj-089','zju-xht-hw7-09','other'].map((id,i) => ({id, searchHaystack:'http cookie', kind:'choice', isZjuBank:i!==3, noteChapter:6}));
  const state = {q:'Cookie HTTP', kind:'choice', pool:'zju', ch:'6', status:'wrong'};
  const matches = filterCatalog(rows, state, q => q.id === rows[0].id ? 'correct' : 'wrong');
  assert.deepEqual(uniquePractice(matches), [rows[1]]);
  assert.equal(rows.length, 4);
  assert.equal(uniquePractice(raw.map(q=>({...q,...review[q.id]}))).length, 987);
});

test('共享题干摘要能区分七道抓包题和五道时延题，原表和题图可用', () => {
  for (const pattern of [/^zju-lkj22-hw2-06[a-g]$/, /^zju-lkj-07[1-5]$/]) {
    const ids = raw.map(q => q.id).filter(id => pattern.test(id));
    const titles = ids.map(id => questionPreview(id, stem(id).replace(/<[^>]*>/g,'')));
    assert.equal(new Set(titles).size, ids.length);
    assert.ok(titles.every(s => s.length < 150 && s.length > 10));
  }
  for (const q of raw) {
    for (const [,src] of stem(q.id).matchAll(/<img[^>]+src="([^"]+)"/g)) {
      assert.ok(fs.existsSync(path.resolve(__dirname, '../app', src)), q.id + ' ' + src);
    }
  }
  const code = [...stem('zju-past-2425-13').matchAll(/<code>([01]{8})<\/code>/g)];
  assert.equal(code.length, 4);
  assert.equal([-1,1,-3,1,-1,-3,1,1].reduce((s,v,i)=>s+v*(2*Number(code[1][1][i])-1),0), -8);
  assert.equal(stem('zju-hjs-hw5-03').match(/<li>/g).length, 5);
  assert.match(stem('cn-4-080'), /quiz-4\.2-q79\.webp/);
});
