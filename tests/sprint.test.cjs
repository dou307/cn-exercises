const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const store = require("../app/js/store.js");
const { loadDataset } = require("../app/js/data.js");
const { uniquePractice } = require("../app/js/catalog.js");
const { getChapterProgress, computeSprintSummary, getBeginnerChapterQueue, getDueReviewItems } = require("../app/js/study-plan.js");
const { renderExam } = require("../app/js/exam.js");
const { storageKey } = require("../app/js/settings.js");

// 用内存存储和最小节点运行实际加载器、状态判定与组卷入口。
function element() {
  return {
    content: { textContent: "" }, dataset: {}, children: [], classList: { toggle() {} },
    set innerHTML(value) {
      this.html = String(value);
      const li = this.html.match(/^<li>([\s\S]*)<\/li>$/i);
      this.content.firstElementChild = li ? { tagName: 'LI', innerHTML: li[1] } : null;
      this.content.textContent = this.html.replace(/<[^>]*>/g, '');
    },
    get innerHTML() { return this.html || ''; },
    append(...items) { this.children.push(...items); },
    replaceChildren(...items) { this.children = items; },
    get firstElementChild() { return element(); },
    querySelector: element, querySelectorAll: () => [], setAttribute() {},
  };
}
const saved = new Map();
const activeKey = storageKey("exam-active");
let data, main;
before(async () => {
  global.window = { CNState: require("../app/state.js"), scrollTo() {} };
  global.location = { hash: "#/exam" };
  global.document = { createElement: element, getElementById: () => null, addEventListener() {} };
  global.sessionStorage = { getItem: k => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  global.localStorage = { getItem: () => null };
  global.fetch = async p => ({ ok: true, json: () => require(path.resolve(__dirname, "../app", p)) });
  data = await loadDataset();
  main = uniquePractice(data.questions.filter(q => !q.disputed && (q.isZjuBank || [3, 4, 5].includes(q.noteChapter))));
});
beforeEach(() => {
  saved.clear();
  store.initStore(data);
});

function answer(q, right = true, at = new Date().toISOString()) {
  const value = q.isAuto ? (right ? q.answer : q.options.find(o => o.key !== q.answer).key)
    : right ? "self-right" : "self-wrong";
  (store.getState().records[q.id] ||= []).push({ hash: q.hash, answer: value, at, reviewVersion: q.review?.recheckId });
}

test("真实题库逐章走完主线，日初目标稳定，过关后仍能补最后一题", () => {
  const initial = computeSprintSummary(data);
  assert.equal(initial.totalScorable, main.length);
  const last = main.find(q => q.noteChapter === 1);
  const seen = new Set();
  for (const ch of data.chapters) {
    assert.equal(getChapterProgress(ch).total, ch.questions.filter(q => !q.disputed && !q.unavailable).length);
    for (const q of getBeginnerChapterQueue(ch)) {
      assert.ok(!seen.has(q.id));
      seen.add(q.id);
      if (q !== last) answer(q);
    }
  }
  assert.deepEqual(seen, new Set(main.map(q => q.id)));
  const almost = computeSprintSummary(data);
  assert.equal(almost.passedChapters, data.chapters.length);
  assert.deepEqual(getBeginnerChapterQueue(almost.currentChapterStat.chapter), [last]);
  answer(last);
  const done = computeSprintSummary(data);
  assert.equal(done.dailyTarget, initial.dailyTarget);
  assert.equal(done.todayDone, main.length);
  assert.equal(done.totalMastered, done.totalScorable);
});

test("保温和到期盲答只算主线，第二梯队及同组其他 ID 留在全站错题", () => {
  const extra = data.coreQuestions.find(q => q.noteChapter === 1 && q.isAuto);
  const alias = data.byId.get("zju-lkj-088");
  for (const q of main) answer(q, true, "2020-01-01T00:00:00Z");
  answer(extra, false);
  answer(alias, false);
  answer(main[0], false);
  store.getState().dailyActivity[store.localDateKey()] = 3;
  const summary = computeSprintSummary(data);
  assert.equal(summary.isMaintenance, true);
  assert.equal(summary.todayDone, 1);
  assert.equal(summary.totalWrong, 1);
  assert.deepEqual(summary.dueItems, getDueReviewItems(data));
  assert.deepEqual(summary.dueItems.map(i => i.question), [main[0]]);
  assert.deepEqual(new Set(store.wrongQuestions()), new Set([extra, alias, main[0]]));
  const wrong = exam(data, { preset: "wrong" });
  assert.ok(wrong.ids.includes(extra.id) && wrong.ids.includes(alias.id));
});

test("日初目标忽略旧版勘误记录，今日重做不重复计入新覆盖", () => {
  const q = main.find(item => item.corrected);
  const extra = data.coreQuestions.find(item => item.noteChapter === 1 && item.isAuto);
  const initial = computeSprintSummary(data);
  answer(q, true, "2020-01-01T00:00:00Z");
  store.getAllRecords(q.id)[0].reviewVersion = "obsolete";
  answer(q);
  answer(q);
  answer(extra, false);
  const summary = computeSprintSummary(data);
  assert.equal(summary.todayDone, 1);
  assert.equal(summary.todayCount, 2);
  assert.equal(summary.dailyTarget, initial.dailyTarget);
  assert.equal(summary.dueItems.length, 0);
});

function exam(dataset, params) {
  const cleanup = renderExam(element(), { params }, dataset);
  cleanup();
  return JSON.parse(saved.get(activeKey));
}

test("混合模考、速测与七章小测使用实际可练单选数，模拟提交前不写记录", () => {
  const summary = computeSprintSummary(data);
  for (const preset of ["mock40", "daily", "zju40"]) {
    saved.clear();
    const { ids } = exam(data, { preset });
    assert.equal(ids.length, preset === "daily" ? 20 : 40);
    const qs = ids.map(id => data.byId.get(id));
    assert.deepEqual(uniquePractice(qs), qs);
    assert.ok(qs.every(q => q.isAuto && main.includes(q) && (preset !== "zju40" || q.isZjuBank)));
    if (preset === "mock40") assert.equal(new Set(qs.map(q => q.noteChapter)).size, 7);
  }
  for (const { chapter, quizSize } of summary.chapterStats) {
    saved.clear();
    const paper = exam(data, { preset: "chapter", ch: chapter.id });
    const pool = main.filter(q => q.isAuto && q.noteChapter === chapter.id);
    assert.equal(paper.ids.length, Math.min(15, pool.length));
    assert.equal(paper.ids.length, quizSize);
    assert.equal(paper.deadline - Date.parse(paper.startedAt), quizSize * 90000);
    assert.ok(paper.ids.every(id => pool.includes(data.byId.get(id))));
  }
  assert.deepEqual(store.getState().records, {});
});

test("争议和缺条件先排除，空章不阻塞，同组次题可接替首题", () => {
  const questions = ["zju-lkj-006", "zju-lkj-088", "disputed", "empty"].map((id, i) => ({
    ...data.byId.get("zju-lkj-006"), id, noteChapter: i === 3 ? 1 : 2,
    unavailable: i === 0 || i === 3, disputed: i === 2,
  }));
  const chapters = [1, 2].map(id => ({ id, questions: questions.filter(q => q.noteChapter === id) }));
  const small = { chapters, questions, byId: new Map(questions.map(q => [q.id, q])) };
  const summary = computeSprintSummary(small);
  assert.equal(summary.totalScorable, 1);
  assert.equal(summary.chapterStats.length, 1);
  assert.deepEqual(getBeginnerChapterQueue(summary.currentChapterStat.chapter), [questions[1]]);
  assert.deepEqual(exam(small, { preset: "chapter", ch: 2 }).ids, [questions[1].id]);
});

test("旧卷含第二梯队和重复题时仍先确认，恢复保留原始 ID 与顺序", () => {
  const ids = [data.coreQuestions.find(q => q.noteChapter === 1 && q.isAuto).id, "zju-lkj-088", "zju-lkj-006"];
  const old = { v: 1, ids, answers: { [ids[0]]: "A" }, current: 1, startedAt: new Date().toISOString() };
  saved.set(activeKey, JSON.stringify(old));
  const host = element();
  const cleanup = renderExam(host, { params: { preset: "mock40" } }, data);
  assert.match(host.children[0].className, /exam-conflict-card/);
  const resume = host.children[0].children.at(-1).children[0];
  assert.equal(resume.disabled, false);
  resume.onclick();
  cleanup();
  assert.equal(host.children[1].dataset.qid, ids[1]);
  assert.deepEqual(JSON.parse(saved.get(activeKey)), old);
});

test('判断题计入掌握率，不计入已答单选正确率', () => {
  const one = data.byId.get('cn-4-126');
  const tf = data.byId.get('zju-past-2425-31');
  assert.equal(tf.kind, 'tf');
  assert.equal(one.kind, 'choice');
  answer(one);
  answer(tf, false);
  const p = getChapterProgress({ id: 4, questions: [one, tf] });
  assert.equal(p.autoAcc, 1);
  assert.equal(p.masterRate, .5);
});

test('仅学第七章的速测标题、题量和时长一致', () => {
  store.getState().studied['7'] = true;
  const paper = exam(data, { preset: 'daily' });
  const size = Math.min(20, main.filter(q => q.noteChapter === 7 && q.isAuto).length);
  assert.equal(paper.ids.length, size);
  assert.ok(paper.title.startsWith(`${size} 题`));
  assert.equal(paper.deadline - Date.parse(paper.startedAt), size * 90000);
});
