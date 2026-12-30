const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");

function loadJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), "utf8"));
}

test("headingSlug ignores leading exam priority markers 🔥/🟡 so slugs remain stable", async () => {
  const md = await import(pathToFileURL(path.join(ROOT, "app/js/markdown.js")).href);
  assert.equal(md.headingSlug("🔥 体系结构"), md.headingSlug("体系结构"));
  assert.equal(md.headingSlug("🟡 静态路由配置"), md.headingSlug("静态路由配置"));
  assert.equal(md.headingSlug("🔥 IPv6（网际协议第 6 版）"), md.headingSlug("IPv6（网际协议第 6 版）"));
  assert.equal(md.headingSlug("🔥 拥塞控制"), "拥塞控制");
});

test("createNoteHeadingResolver resolves every mapped topic to an exact heading in data/notes.json", async () => {
  const md = await import(pathToFileURL(path.join(ROOT, "app/js/markdown.js")).href);
  const data = await import(pathToFileURL(path.join(ROOT, "app/js/data.js")).href);
  const notes = loadJson("data/notes.json");
  const mappings = loadJson("data/mappings.json");
  const ch7 = loadJson("data/ch7-bundle.json");
  const zju = loadJson("data/zju-bundle.json");

  const resolveNoteHeading = data.createNoteHeadingResolver(notes);
  const rawByChapter = new Map();
  const slugByChapter = new Map();
  for (const note of notes) {
    const rawSet = new Set();
    const slugSet = new Set();
    for (const line of note.headings) {
      const rawTitle = line.replace(/^#{1,6}\s+/, "").trim();
      rawSet.add(rawTitle);
      slugSet.add(md.headingSlug(rawTitle));
    }
    rawByChapter.set(Number(note.chapter), rawSet);
    slugByChapter.set(Number(note.chapter), slugSet);
  }

  const zjuCh = new Map(zju.questions.map((q) => [q.id, Number(q.noteChapter)]));
  const pairs = [
    ...mappings.map((m) => [m.questionId, Number(m.primaryNoteChapter), m.primaryTopic]),
    ...ch7.mappings.map((m) => [m.questionId, 7, m.primaryTopic]),
    ...zju.mappings.map((m) => [m.questionId, zjuCh.get(m.questionId), m.primaryTopic]),
  ];
  assert.equal(pairs.length, 995);

  let prefixedMatches = 0;
  for (const [qid, ch, topic] of pairs) {
    const resolved = resolveNoteHeading(ch, topic);
    assert.ok(rawByChapter.get(ch)?.has(resolved), `unresolved anchor ${qid} ch${ch} topic=${topic} -> ${resolved}`);
    assert.ok(slugByChapter.get(ch)?.has(md.headingSlug(topic)), `slug mismatch ${qid} ch${ch} topic=${topic}`);
    if (/^(?:🔥|🟡)\s+/.test(resolved)) prefixedMatches++;
  }
  assert.ok(prefixedMatches > 900, `expected prefixed anchor matches, got ${prefixedMatches}`);

  // Verify chapter number, file name with .md, and already-prefixed topic all resolve accurately
  assert.equal(resolveNoteHeading(3, "差错检测"), "🔥 差错检测");
  assert.equal(resolveNoteHeading("3-数据链路层.md", "差错检测"), "🔥 差错检测");
  assert.equal(resolveNoteHeading(4, "软件定义网络"), "🔥 软件定义网络");
  assert.equal(resolveNoteHeading("4-网络层.md", "🔥 软件定义网络"), "🔥 软件定义网络");
  assert.equal(resolveNoteHeading("4-网络层.md", "静态路由配置"), "🟡 静态路由配置");
});
