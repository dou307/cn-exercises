/** CN 题库、审核结论、笔记章节与考点映射统一加载器（只读，不修改底层数据）。 */

export const CHAPTER_META = [
  { id: 1, titleZh: "概述", titleEn: "Introduction & Performance", noteFile: "1-概述.md", stage: "foundation" },
  { id: 2, titleZh: "物理层", titleEn: "Physical Layer", noteFile: "2-物理层.md", stage: "foundation" },
  { id: 3, titleZh: "数据链路层", titleEn: "Data Link Layer & LAN", noteFile: "3-数据链路层.md", stage: "link" },
  { id: 4, titleZh: "网络层", titleEn: "Network Layer & Routing", noteFile: "4-网络层.md", stage: "core" },
  { id: 5, titleZh: "传输层", titleEn: "Transport Layer (TCP/UDP)", noteFile: "5-传输层.md", stage: "core" },
  { id: 6, titleZh: "应用层", titleEn: "Application Layer", noteFile: "6-应用层.md", stage: "upper" },
  { id: 7, titleZh: "网络安全", titleEn: "Network Security", noteFile: "7-网络安全.md", stage: "upper" },
];

const CH7_SECTION_NAMES = {
  "7.1": "7.1 安全威胁",
  "7.2": "7.2 密码学",
  "7.3": "7.3 数字签名",
  "7.4": "7.4 实体识别",
  "7.5": "7.5 密钥分发",
  "7.6": "7.6 IPSec 协议族",
};

let cachedDataset = null;
let loadingPromise = null;

export function getTopicKey(chapterId, topicTitle) {
  return `${Number(chapterId)}::${String(topicTitle || "").trim()}`;
}

export function parseTopicKey(key) {
  const idx = String(key || "").indexOf("::");
  if (idx < 0) return { chapterId: 0, topic: String(key || "") };
  return { chapterId: Number(key.slice(0, idx)), topic: key.slice(idx + 2) };
}

function htmlToPlain(html) {
  if (!html) return "";
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  return (tpl.content.textContent || "").replace(/\s+/g, " ").trim();
}

function parseChoiceOptions(optionsHtml) {
  return (optionsHtml || []).map((raw, i) => {
    const key = String.fromCharCode(65 + i);
    const tpl = document.createElement("template");
    tpl.innerHTML = String(raw || "").trim();
    const firstEl = tpl.content.firstElementChild;
    let innerHtml = firstEl && firstEl.tagName === "LI" ? firstEl.innerHTML : String(raw || "");
    const prefixRe = new RegExp(`^(\\s*(?:<p>\\s*)?)${key}\\s*[.．、:]\\s*`, "i");
    innerHtml = innerHtml.replace(prefixRe, "$1").trim();
    return {
      key,
      html: innerHtml,
      text: htmlToPlain(innerHtml),
      rawHtml: String(raw || ""),
    };
  });
}

export function sectionTitleOf(section, questions) {
  if (CH7_SECTION_NAMES[section]) return CH7_SECTION_NAMES[section];
  const sample = questions.find(
    (q) => q.sourceSection === section && q.sourceHeading && q.sourceHeading.includes(section) && q.sourceHeading.includes("选择题")
  );
  if (sample) {
    return sample.sourceHeading.slice(sample.sourceHeading.indexOf(section)).split(/[（(]/)[0].trim();
  }
  const fallback = questions.find((q) => q.sourceSection === section && q.sourceHeading);
  if (fallback && fallback.sourceHeading.includes(section)) {
    return fallback.sourceHeading.slice(fallback.sourceHeading.indexOf(section)).split(/[（(]/)[0].trim();
  }
  return `${section} 综合练习`;
}

export function getDataset() {
  return cachedDataset;
}

export async function loadDataset() {
  if (cachedDataset) return cachedDataset;
  if (loadingPromise) return loadingPromise;

  loadingPromise = (async () => {
    const paths = [
      "../data/questions.json",
      "../data/notes.json",
      "../data/reviews/all.json",
      "../data/mappings.json",
      "../data/ch7-bundle.json",
    ];
    const [rawQuestions, rawNotes, rawReviews, rawMappings, supplement] = await Promise.all(
      paths.map((p) =>
        fetch(p).then((r) => {
          if (!r.ok) throw new Error(`加载失败：${p}`);
          return r.json();
        })
      )
    );

    const allRawQuestions = [...rawQuestions, ...(supplement.questions || [])];
    const allReviews = [...rawReviews, ...(supplement.reviews || [])];
    const allMappings = [...rawMappings, ...(supplement.mappings || [])];

    const noteByChapter = new Map(rawNotes.map((n) => [Number(n.chapter), n]));
    const reviewById = new Map(allReviews.map((r) => [r.questionId, r]));
    const mappingById = new Map(allMappings.map((m) => [m.questionId, m]));

    const sectionTitleCache = new Map();
    const resolveSectionTitle = (sec) => {
      if (!sectionTitleCache.has(sec)) {
        sectionTitleCache.set(sec, sectionTitleOf(sec, allRawQuestions));
      }
      return sectionTitleCache.get(sec);
    };

    const questions = allRawQuestions.map((raw) => {
      const rv = reviewById.get(raw.id);
      const validReview = rv && rv.sourceContentHash === raw.hash ? rv : null;
      const mp = mappingById.get(raw.id) || null;
      const note = noteByChapter.get(Number(raw.noteChapter)) || null;
      const chapterMeta = CHAPTER_META.find((c) => c.id === Number(raw.noteChapter)) || CHAPTER_META[0];
      const reviewStatus = validReview?.status || "unreviewed";
      const effectiveScoring = validReview?.scoring || raw.grading;
      const disputed = reviewStatus === "disputed";
      const corrected = reviewStatus === "corrected";
      const isAuto = effectiveScoring === "auto" && !disputed;
      const primaryTopic = mp?.primaryTopic || validReview?.noteHeading || "";
      const candidates = Array.isArray(mp?.topicCandidates) ? mp.topicCandidates : [];
      const topicTitles = [...new Set([primaryTopic, ...candidates].filter(Boolean))];
      const topicKeys = topicTitles.map((t) => getTopicKey(raw.noteChapter, t));
      const stemText = htmlToPlain(raw.stemHtml);
      const options = isAuto ? parseChoiceOptions(raw.optionsHtml) : [];
      const optionsPlain = (raw.optionsHtml || []).map(htmlToPlain).join(" ");
      const secTitle = resolveSectionTitle(raw.sourceSection);

      return {
        ...raw,
        review: validReview,
        reviewStatus,
        effectiveScoring,
        disputed,
        corrected,
        isAuto,
        isSupplement: Number(raw.sourceChapter) === 7,
        chapterTitle: chapterMeta.titleZh,
        noteFile: note ? `${note.name}.md` : chapterMeta.noteFile,
        sectionTitle: secTitle,
        primaryTopic,
        topicTitles,
        topicKeys,
        stemText,
        options,
        searchHaystack: `${raw.id} ${raw.sourceLabel} ${raw.sourceHeading} ${secTitle} ${primaryTopic} ${topicTitles.join(" ")} ${stemText} ${optionsPlain}`.toLowerCase(),
      };
    });

    questions.sort(
      (a, b) =>
        a.noteChapter - b.noteChapter ||
        a.sourceSection.localeCompare(b.sourceSection, "zh-CN", { numeric: true }) ||
        a.sourceOrdinal - b.sourceOrdinal
    );

    const byId = new Map(questions.map((q) => [q.id, q]));
    const sectionsByChapter = new Map();
    const topicMap = new Map();

    for (const ch of CHAPTER_META) {
      sectionsByChapter.set(ch.id, new Map());
    }

    for (const q of questions) {
      const secMap = sectionsByChapter.get(q.noteChapter);
      if (secMap) {
        if (!secMap.has(q.sourceSection)) {
          secMap.set(q.sourceSection, {
            id: q.sourceSection,
            title: q.sectionTitle,
            chapterId: q.noteChapter,
            questions: [],
          });
        }
        secMap.get(q.sourceSection).questions.push(q);
      }

      if (q.primaryTopic) {
        const key = getTopicKey(q.noteChapter, q.primaryTopic);
        if (!topicMap.has(key)) {
          topicMap.set(key, {
            key,
            chapterId: q.noteChapter,
            chapterTitle: q.chapterTitle,
            title: q.primaryTopic,
            noteFile: q.noteFile,
            questionIds: [],
          });
        }
        topicMap.get(key).questionIds.push(q.id);
      }
    }

    const chapters = CHAPTER_META.map((ch) => {
      const note = noteByChapter.get(ch.id);
      const chQuestions = questions.filter((q) => q.noteChapter === ch.id);
      const scorable = chQuestions.filter((q) => !q.disputed);
      const autoQuestions = chQuestions.filter((q) => q.isAuto);
      const disputedCount = chQuestions.filter((q) => q.disputed).length;
      const correctedCount = chQuestions.filter((q) => q.corrected).length;
      const sections = [...(sectionsByChapter.get(ch.id)?.values() || [])];
      const chTopics = [...topicMap.values()].filter((t) => t.chapterId === ch.id);
      return {
        ...ch,
        noteName: note?.name || ch.noteFile.replace(/\.md$/i, ""),
        noteHeadings: note?.headings || [],
        questions: chQuestions,
        totalCount: chQuestions.length,
        scorableCount: scorable.length,
        autoCount: autoQuestions.length,
        disputedCount,
        correctedCount,
        sections,
        topics: chTopics,
      };
    });

    const chapterMap = new Map(chapters.map((c) => [c.id, c]));
    const topics = [...topicMap.values()];

    cachedDataset = {
      questions,
      byId,
      chapters,
      chapterMap,
      notes: rawNotes,
      topics,
      topicMap,
      sectionsByChapter,
      sectionTitle: resolveSectionTitle,
    };
    return cachedDataset;
  })().catch((err) => {
    loadingPromise = null;
    throw err;
  });

  return loadingPromise;
}
