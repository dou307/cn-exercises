const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadTiersModule() {
  const filePath = path.join(__dirname, "..", "app", "js", "tiers.js");
  let source = fs.readFileSync(filePath, "utf8");
  const exportedFns = [...source.matchAll(/export (?:async )?function\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]);
  const exportedConsts = [...source.matchAll(/export const\s+([A-Za-z0-9_$]+)/g)].map((m) => m[1]);
  source = source.replace(/export (async )?function\s+/g, "$1function ");
  source = source.replace(/export const\s+/g, "const ");
  const exportsList = [...exportedConsts, ...exportedFns];
  return vm.runInNewContext(`(() => { ${source}\n return {${exportsList.join(",")}}; })()`, {}, { filename: filePath });
}

function loadRealDataset() {
  const root = path.join(__dirname, "..");
  const q408 = JSON.parse(fs.readFileSync(path.join(root, "data/questions.json"), "utf8"));
  const ch7 = JSON.parse(fs.readFileSync(path.join(root, "data/ch7-bundle.json"), "utf8")).questions;
  const zju = JSON.parse(fs.readFileSync(path.join(root, "data/zju-bundle.json"), "utf8")).questions;
  const revAll = JSON.parse(fs.readFileSync(path.join(root, "data/reviews/all.json"), "utf8"));
  const revCh7 = JSON.parse(fs.readFileSync(path.join(root, "data/ch7-bundle.json"), "utf8")).reviews;
  const revZju = JSON.parse(fs.readFileSync(path.join(root, "data/zju-bundle.json"), "utf8")).reviews;

  const reviewById = new Map([...revAll, ...revCh7, ...revZju].map((r) => [r.questionId, r]));
  const all = [...q408, ...ch7, ...zju].map((q) => {
    const rv = reviewById.get(q.id);
    return {
      ...q,
      isZjuBank: Boolean(q.isZjuBank),
      disputed: rv?.status === "disputed",
    };
  });

  const chapters = [1, 2, 3, 4, 5, 6, 7].map((id) => {
    const coreQuestions = all.filter((q) => !q.isZjuBank && q.noteChapter === id);
    const zjuQuestions = all.filter((q) => q.isZjuBank && q.noteChapter === id);
    return {
      id,
      titleZh: `Ch${id}`,
      coreQuestions,
      zjuQuestions,
      questions: [...coreQuestions, ...zjuQuestions],
    };
  });

  return {
    questions: all,
    coreQuestions: all.filter((q) => !q.isZjuBank),
    zjuQuestions: all.filter((q) => q.isZjuBank),
    chapters,
    chapterMap: new Map(chapters.map((c) => [c.id, c])),
  };
}

const tiers = loadTiersModule();
const dataset = loadRealDataset();

test("two-tier dataset partitioning matches exact ZJU + Ch3/4/5 vs Ch1/2/6/7 counts", () => {
  const partitioned = tiers.partitionDatasetTiers(dataset, () => "unanswered");

  assert.deepEqual([...tiers.TIER1_CORE_CHAPTERS], [3, 4, 5]);
  assert.deepEqual([...tiers.TIER2_CORE_CHAPTERS], [1, 2, 6, 7]);

  assert.equal(partitioned.tier1.zju.questions.length, 339);
  assert.equal(partitioned.tier1.coreQuestions.length, 446);
  assert.equal(partitioned.tier1.questions.length, 785);
  assert.equal(partitioned.tier2.questions.length, 210);
  assert.equal(partitioned.tier1.questions.length + partitioned.tier2.questions.length, 995);

  const t1Ids = new Set(partitioned.tier1.questions.map((q) => q.id));
  const t2Ids = new Set(partitioned.tier2.questions.map((q) => q.id));
  assert.equal(t1Ids.size, 785);
  assert.equal(t2Ids.size, 210);
  for (const id of t2Ids) {
    assert.equal(t1Ids.has(id), false, `question ${id} leaked into both tiers`);
  }

  const t1ByCh = Object.fromEntries(partitioned.tier1.coreChapters.map((c) => [c.chapter.id, c.pool.questions.length]));
  const t2ByCh = Object.fromEntries(partitioned.tier2.coreChapters.map((c) => [c.chapter.id, c.pool.questions.length]));
  assert.deepEqual(t1ByCh, { 3: 163, 4: 177, 5: 106 });
  assert.deepEqual(t2ByCh, { 1: 58, 2: 50, 6: 78, 7: 24 });
});

test("Tier 2 progress never contaminates Tier 1 independent progress and vice versa", () => {
  const statusMap = new Map();
  const t2Samples = dataset.chapterMap.get(1).coreQuestions.filter((q) => !q.disputed).slice(0, 5);
  for (const q of t2Samples) statusMap.set(q.id, "correct");

  const getStatus = (q) => statusMap.get(q.id) || "unanswered";
  const p1 = tiers.partitionDatasetTiers(dataset, getStatus);

  assert.equal(p1.tier1.progress.covered, 0);
  assert.equal(p1.tier1.progress.mastered, 0);
  assert.equal(p1.tier2.progress.covered, 5);
  assert.equal(p1.tier2.progress.mastered, 5);

  const t1ZjuSample = dataset.chapterMap.get(1).zjuQuestions.find((q) => !q.disputed);
  const t1CoreSample = dataset.chapterMap.get(4).coreQuestions.find((q) => !q.disputed);
  statusMap.set(t1ZjuSample.id, "correct");
  statusMap.set(t1CoreSample.id, "wrong");

  const p2 = tiers.partitionDatasetTiers(dataset, getStatus);
  assert.equal(p2.tier1.progress.covered, 2);
  assert.equal(p2.tier1.progress.mastered, 1);
  assert.equal(p2.tier1.progress.wrong, 1);
  assert.equal(p2.tier1.zju.progress.covered, 1);
  assert.equal(p2.tier1.coreProgress.covered, 1);
  assert.equal(p2.tier2.progress.covered, 5);
});

test("chapter-level partitioning marks all ZJU pools Tier 1, Ch3/4/5 core Tier 1, and Ch1/2/6/7 core Tier 2", () => {
  for (const ch of dataset.chapters) {
    const pools = tiers.partitionChapterPools(ch, () => "unanswered");
    assert.equal(pools.zju.tier, 1);
    assert.equal(pools.zju.questions.length, ch.zjuQuestions.length);
    assert.equal(pools.core.questions.length, ch.coreQuestions.length);
    if ([3, 4, 5].includes(ch.id)) {
      assert.equal(pools.coreIsTier1, true);
      assert.equal(pools.core.tier, 1);
      assert.equal(pools.tier2Questions.length, 0);
      assert.equal(pools.tier1Questions.length, ch.questions.length);
    } else {
      assert.equal(pools.coreIsTier1, false);
      assert.equal(pools.core.tier, 2);
      assert.equal(pools.tier1Questions.length, ch.zjuQuestions.length);
      assert.equal(pools.tier2Questions.length, ch.coreQuestions.length);
    }
  }
});
