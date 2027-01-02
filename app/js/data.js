/** CN 题库、审核结论、笔记章节与考点映射统一加载器（只读，不修改底层数据）。 */
import { completeStem, questionKind, questionPreview, topicLabel, uniquePractice } from "./catalog.js";
import { review } from "./catalog-review.js";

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

export function stripHeadingMarker(value) {
  return String(value || "").replace(/^(?:🔥|🟡)\s+/, "").trim();
}

export function createNoteHeadingResolver(rawNotes) {
  const headingAnchorByChapter = new Map();
  const headingAnchorByFile = new Map();
  for (const note of rawNotes || []) {
    const lookup = new Map();
    for (const rawLine of note.headings || []) {
      const rawTitle = String(rawLine || "").replace(/^#{1,6}\s+/, "").trim();
      if (!rawTitle) continue;
      if (!lookup.has(rawTitle)) lookup.set(rawTitle, rawTitle);
      const stripped = stripHeadingMarker(rawTitle);
      if (stripped && !lookup.has(stripped)) lookup.set(stripped, rawTitle);
    }
    headingAnchorByChapter.set(Number(note.chapter), lookup);
    if (note.name) {
      headingAnchorByFile.set(`${note.name}.md`, lookup);
      headingAnchorByFile.set(note.name, lookup);
    }
  }
  return function resolveNoteHeading(chapterOrFile, topic) {
    const clean = String(topic || "").trim();
    if (!clean) return "";
    const lookup =
      headingAnchorByChapter.get(Number(chapterOrFile)) ||
      headingAnchorByFile.get(String(chapterOrFile || "")) ||
      null;
    return lookup?.get(clean) || lookup?.get(stripHeadingMarker(clean)) || clean;
  };
}

export function getTopicKey(chapterId, topicTitle) {
  return `${Number(chapterId)}::${String(topicTitle || "").trim()}`;
}

export function parseTopicKey(key) {
  const idx = String(key || "").indexOf("::");
  if (idx < 0) return { chapterId: 0, topic: String(key || "") };
  return { chapterId: Number(key.slice(0, idx)), topic: key.slice(idx + 2) };
}

function escapeHtmlAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildAnswerDiagramsHtml(diagrams) {
  if (!Array.isArray(diagrams) || !diagrams.length) return "";
  return diagrams
    .filter((d) => d && typeof d.src === "string" && d.src.startsWith("assets/diagrams/"))
    .map((d) => {
      const src = escapeHtmlAttr(d.src);
      const alt = escapeHtmlAttr(d.alt || "参考图示");
      const cap = d.caption ? `<figcaption>${escapeHtmlAttr(d.caption)}</figcaption>` : "";
      return `<figure class="zju-q-figure answer-diagram-figure"><img src="${src}" alt="${alt}" title="点击放大查看" loading="lazy" data-lightbox="true">${cap}</figure>`;
    })
    .join("\n");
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
      "../data/zju-bundle.json",
      "../data/en-overlay.json",
      "../data/zju-exam-tips.json",
      "../data/answer-diagrams.json",
    ];
    const [rawQuestions, rawNotes, rawReviews, rawMappings, supplement, zjuBundle, enOverlay, examTips, answerDiagramsData] = await Promise.all(
      paths.map((p) =>
        fetch(p).then((r) => {
          if (!r.ok) throw new Error(`加载失败：${p}`);
          return r.json();
        })
      )
    );

    const allRawQuestions = [...rawQuestions, ...(supplement.questions || []), ...(zjuBundle.questions || [])];
    const allReviews = [...rawReviews, ...(supplement.reviews || []), ...(zjuBundle.reviews || [])];
    const allMappings = [...rawMappings, ...(supplement.mappings || []), ...(zjuBundle.mappings || [])];
    const rawZjuBanks = zjuBundle.banks || [];
    const bankOrder = new Map(rawZjuBanks.map((b, i) => [b.id, i]));
    const enEntries = enOverlay && typeof enOverlay.entries === "object" ? enOverlay.entries : {};
    const examTipEntries = examTips && typeof examTips.entries === "object" ? examTips.entries : {};
    const answerDiagramEntries = answerDiagramsData && typeof answerDiagramsData.entries === "object" ? answerDiagramsData.entries : {};

    const noteByChapter = new Map(rawNotes.map((n) => [Number(n.chapter), n]));
    const resolveNoteHeading = createNoteHeadingResolver(rawNotes);
    const reviewById = new Map(allReviews.map((r) => [r.questionId, r]));
    const mappingById = new Map(allMappings.map((m) => [m.questionId, m]));

    const sectionTitleCache = new Map();
    const resolveSectionTitle = (sec) => {
      if (!sectionTitleCache.has(sec)) {
        sectionTitleCache.set(sec, sectionTitleOf(sec, allRawQuestions));
      }
      return sectionTitleCache.get(sec);
    };

    const questions = allRawQuestions.map((source) => {
      const edit = review[source.id];
      const raw = edit?.topic ? { ...source, noteChapter: edit.chapter } : source;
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
      const primaryTopic = edit?.topic || mp?.primaryTopic || validReview?.noteHeading || "";
      const groupTitle = edit?.group || topicLabel(raw.noteChapter, primaryTopic);
      const candidates = !edit?.topic && Array.isArray(mp?.topicCandidates) ? mp.topicCandidates : [];
      const topicTitles = [...new Set([primaryTopic, ...candidates].filter(Boolean))];
      const topicKeys = topicTitles.map((t) => getTopicKey(raw.noteChapter, t));
      const rawOverlay = enEntries[raw.id];
      const hasValidEn = Boolean(rawOverlay && rawOverlay.sourceHash === raw.hash && rawOverlay.stemHtml);
      const effectiveStemHtml = completeStem(raw.id, hasValidEn ? rawOverlay.stemHtml : raw.stemHtml);
      const effectiveOptionsHtml = hasValidEn && Array.isArray(rawOverlay.optionsHtml) ? rawOverlay.optionsHtml : raw.optionsHtml;
      const stemText = htmlToPlain(effectiveStemHtml);
      const options = isAuto ? parseChoiceOptions(effectiveOptionsHtml) : [];
      const optionsPlain = (effectiveOptionsHtml || []).map(htmlToPlain).join(" ");
      const origSearchPlain = hasValidEn
        ? `${htmlToPlain(raw.stemHtml)} ${(raw.optionsHtml || []).map(htmlToPlain).join(" ")}`
        : "";
      const isZjuBank = Boolean(raw.isZjuBank);
      const bankId = raw.bankId || "";
      const bankTitle = raw.bankTitle || "";
      const secTitle = raw.sourceSectionTitle || resolveSectionTitle(raw.sourceSection);
      const chapterSectionId = isZjuBank
        ? (raw.sourceSection === "extra-sdn" ? "zju::extra-sdn" : `zju::${bankId}`)
        : raw.sourceSection;
      const chapterSectionTitle = isZjuBank
        ? (raw.sourceSection === "extra-sdn" ? "浙大题库 · SDN 专题补充" : `浙大题库 · ${bankTitle}`)
        : secTitle;

      const diagramList = Array.isArray(answerDiagramEntries[raw.id]) ? answerDiagramEntries[raw.id] : [];
      const diagramsHtml = buildAnswerDiagramsHtml(diagramList);
      const effectiveAnswerHtml = diagramsHtml
        ? `${raw.answerHtml || ""}\n${diagramsHtml}`
        : raw.answerHtml;

      return {
        ...raw,
        kind: edit?.kind || questionKind(raw, options),
        groupTitle,
        preview: questionPreview(raw.id, stemText),
        unavailable: Boolean(edit?.unavailable),
        stemHtml: effectiveStemHtml,
        optionsHtml: effectiveOptionsHtml,
        answerHtml: effectiveAnswerHtml,
        answerDiagrams: diagramList,
        review: validReview,
        examTip: typeof examTipEntries[raw.id] === "string" ? examTipEntries[raw.id] : "",
        reviewStatus,
        effectiveScoring,
        disputed,
        corrected,
        isAuto,
        isZjuBank,
        bankId,
        bankTitle,
        isSupplement: !isZjuBank && Number(raw.sourceChapter) === 7,
        chapterTitle: chapterMeta.titleZh,
        noteFile: note ? `${note.name}.md` : chapterMeta.noteFile,
        sectionTitle: secTitle,
        chapterSectionId,
        chapterSectionTitle,
        primaryTopic,
        noteHeadingAnchor: resolveNoteHeading(raw.noteChapter, primaryTopic),
        topicTitles,
        topicKeys,
        stemText,
        options,
        searchHaystack: `${raw.id} ${bankId} ${bankTitle} ${raw.sourceLabel} ${raw.sourceHeading} ${secTitle} ${groupTitle} ${topicTitles.join(" ")} ${stemText} ${optionsPlain} ${origSearchPlain}`.toLowerCase(),
      };
    });

    questions.sort((a, b) => {
      if (a.isZjuBank !== b.isZjuBank) return a.isZjuBank ? 1 : -1;
      if (a.isZjuBank) {
        return (
          (bankOrder.get(a.bankId) ?? 99) - (bankOrder.get(b.bankId) ?? 99) ||
          a.sourceOrdinal - b.sourceOrdinal
        );
      }
      return (
        a.noteChapter - b.noteChapter ||
        a.sourceSection.localeCompare(b.sourceSection, "zh-CN", { numeric: true }) ||
        a.sourceOrdinal - b.sourceOrdinal
      );
    });

    const coreQuestions = questions.filter((q) => !q.isZjuBank);
    const zjuQuestions = questions.filter((q) => q.isZjuBank);
    const byId = new Map(questions.map((q) => [q.id, q]));
    const sectionsByChapter = new Map();
    const topicMap = new Map();

    for (const ch of CHAPTER_META) {
      sectionsByChapter.set(ch.id, new Map());
    }

    for (const q of questions) {
      const secMap = sectionsByChapter.get(q.noteChapter);
      if (secMap) {
        if (!secMap.has(q.chapterSectionId)) {
          secMap.set(q.chapterSectionId, {
            id: q.chapterSectionId,
            title: q.chapterSectionTitle,
            chapterId: q.noteChapter,
            isZjuBank: q.isZjuBank,
            bankId: q.bankId,
            questions: [],
          });
        }
        secMap.get(q.chapterSectionId).questions.push(q);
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

    for (const topic of topicMap.values()) {
      topic.questionIds = uniquePractice(topic.questionIds.map(id => byId.get(id))).map(q => q.id);
      if (!topic.questionIds.length) topicMap.delete(topic.key);
    }
    const chapters = CHAPTER_META.map((ch) => {
      const note = noteByChapter.get(ch.id);
      const chCoreQuestions = coreQuestions.filter((q) => q.noteChapter === ch.id);
      const chZjuQuestions = zjuQuestions.filter((q) => q.noteChapter === ch.id);
      // 底层对象与 ID 全局唯一：各章直接汇入本章归属的浙大计院题，与浙大专区共享同一份作答状态。
      const chQuestions = [...chCoreQuestions, ...chZjuQuestions];
      const scorable = chQuestions.filter((q) => !q.disputed && !q.unavailable);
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
        coreQuestions: chCoreQuestions,
        zjuQuestions: chZjuQuestions,
        totalCount: chQuestions.length,
        scorableCount: scorable.length,
        autoCount: autoQuestions.length,
        disputedCount,
        correctedCount,
        sections,
        topics: chTopics,
      };
    });

    const zjuBanks = rawZjuBanks.map((bank) => {
      const bQuestions = zjuQuestions.filter((q) => q.bankId === bank.id);
      const scorable = bQuestions.filter((q) => !q.disputed && !q.unavailable);
      const autoQuestions = bQuestions.filter((q) => q.isAuto);
      const disputedCount = bQuestions.filter((q) => q.disputed).length;
      const secMap = new Map();
      for (const q of bQuestions) {
        if (!secMap.has(q.sourceSection)) {
          secMap.set(q.sourceSection, {
            id: q.sourceSection,
            title: q.sectionTitle,
            bankId: bank.id,
            questions: [],
          });
        }
        secMap.get(q.sourceSection).questions.push(q);
      }
      return {
        ...bank,
        questions: bQuestions,
        totalCount: bQuestions.length,
        scorableCount: scorable.length,
        autoCount: autoQuestions.length,
        disputedCount,
        sections: [...secMap.values()],
      };
    });
    const zjuBankMap = new Map(zjuBanks.map((b) => [b.id, b]));

    const chapterMap = new Map(chapters.map((c) => [c.id, c]));
    const topics = [...topicMap.values()];

    cachedDataset = {
      questions,
      coreQuestions,
      zjuQuestions,
      zjuBanks,
      zjuBankMap,
      byId,
      chapters,
      chapterMap,
      notes: rawNotes,
      topics,
      topicMap,
      sectionsByChapter,
      sectionTitle: resolveSectionTitle,
      resolveNoteHeading,
    };
    return cachedDataset;
  })().catch((err) => {
    loadingPromise = null;
    throw err;
  });

  return loadingPromise;
}
