/**
 * CN 练习站双梯队结构化分层规则（纯函数，无 DOM/Storage 依赖）：
 * - 第一梯队 · 必刷主线：
 *   1) 浙大计院真题与题库（全 7 章）
 *   2) 重点章 408 必刷（数据链路层、网络层、传输层）
 * - 第二梯队 · 拓展加练池（独立计数，不混入第一梯队主线进度）：
 *   非重点章 408 常规与补充题（概述、物理层、应用层、网络安全）
 */

import { uniquePractice } from "./catalog.js";

export const TIER1_CORE_CHAPTERS = [3, 4, 5];
export const TIER2_CORE_CHAPTERS = [1, 2, 6, 7];

const TIER1_CORE_SET = new Set(TIER1_CORE_CHAPTERS);

export function isCoreTier1Chapter(chapterId) {
  return TIER1_CORE_SET.has(Number(chapterId));
}

export function getQuestionTier(q) {
  if (!q) return 2;
  if (q.isZjuBank) return 1;
  return isCoreTier1Chapter(q.noteChapter) ? 1 : 2;
}

export function computePoolProgress(questions, getStatus) {
  const list = Array.isArray(questions) ? questions : [];
  const scorable = uniquePractice(list.filter(q => !q.disputed));
  const scorableCount = scorable.length;
  let mastered = 0;
  let wrong = 0;
  const disputed = list.filter(q => q.disputed && !q.unavailable).length;

  for (const q of scorable) {
    const st = typeof getStatus === "function" ? getStatus(q) : "unanswered";
    if (st === "correct") mastered += 1;
    else if (st === "wrong") wrong += 1;
  }

  const covered = mastered + wrong;
  const coverRate = scorableCount ? covered / scorableCount : 0;
  const accuracy = covered ? mastered / covered : 0;
  const passed = scorableCount > 0 && coverRate >= 0.85 && accuracy >= 0.85 && wrong === 0;

  return {
    totalCount: list.length,
    scorableCount,
    covered,
    mastered,
    wrong,
    disputed,
    coverRate,
    accuracy,
    passed,
  };
}

export function partitionChapterPools(chapter, getStatus) {
  const chId = Number(chapter?.id);
  const zjuQuestions = Array.isArray(chapter?.zjuQuestions)
    ? chapter.zjuQuestions
    : (chapter?.questions || []).filter((q) => q.isZjuBank);
  const coreQuestions = Array.isArray(chapter?.coreQuestions)
    ? chapter.coreQuestions
    : (chapter?.questions || []).filter((q) => !q.isZjuBank);

  const coreIsTier1 = isCoreTier1Chapter(chId);
  const zju = {
    key: "zju",
    tier: 1,
    title: "浙大计院题库",
    shortTitle: "浙大必刷",
    tierLabel: "第一梯队 · 必刷",
    desc: "真题、随堂小测、本班作业与高频陷阱题",
    questions: zjuQuestions,
    progress: computePoolProgress(zjuQuestions, getStatus),
  };

  const core = {
    key: "core",
    tier: coreIsTier1 ? 1 : 2,
    title: chId === 7 ? "第 7 章补充题库" : "408 章节题库",
    shortTitle: coreIsTier1 ? "408 必刷" : chId === 7 ? "补充选刷" : "408 选刷",
    tierLabel: coreIsTier1 ? "第一梯队 · 必刷" : "第二梯队 · 拓展选刷",
    desc: coreIsTier1
      ? "70+30 大题绝对核心，与浙大题同属第一梯队必刷"
      : "非重点章常规加练池，建议按薄弱点选刷",
    questions: coreQuestions,
    progress: computePoolProgress(coreQuestions, getStatus),
  };

  const tier1Questions = coreIsTier1 ? [...zjuQuestions, ...coreQuestions] : [...zjuQuestions];
  const tier2Questions = coreIsTier1 ? [] : [...coreQuestions];

  return {
    chapterId: chId,
    coreIsTier1,
    zju,
    core,
    tier1Questions,
    tier2Questions,
    tier1Progress: computePoolProgress(tier1Questions, getStatus),
    tier2Progress: computePoolProgress(tier2Questions, getStatus),
  };
}

export function partitionDatasetTiers(dataset, getStatus) {
  const allQuestions = Array.isArray(dataset?.questions) ? dataset.questions : [];
  const chapters = Array.isArray(dataset?.chapters) ? dataset.chapters : [];
  const chapterMap =
    dataset?.chapterMap instanceof Map
      ? dataset.chapterMap
      : new Map(chapters.map((c) => [Number(c.id), c]));

  const tier1Questions = [];
  const tier2Questions = [];
  for (const q of allQuestions) {
    if (getQuestionTier(q) === 1) tier1Questions.push(q);
    else tier2Questions.push(q);
  }

  const zjuQuestions = Array.isArray(dataset?.zjuQuestions)
    ? dataset.zjuQuestions
    : tier1Questions.filter((q) => q.isZjuBank);

  const zjuByChapter = chapters.map((ch) => {
    const qs = Array.isArray(ch.zjuQuestions)
      ? ch.zjuQuestions
      : zjuQuestions.filter((q) => Number(q.noteChapter) === Number(ch.id));
    return {
      chapter: ch,
      questions: qs,
      progress: computePoolProgress(qs, getStatus),
    };
  });

  const tier1CoreChapters = TIER1_CORE_CHAPTERS
    .map((id) => chapterMap.get(id))
    .filter(Boolean)
    .map((ch) => {
      const pools = partitionChapterPools(ch, getStatus);
      return {
        chapter: ch,
        pool: pools.core,
        zjuCount: pools.zju.questions.length,
        zjuProgress: pools.zju.progress,
      };
    });

  const tier2CoreChapters = TIER2_CORE_CHAPTERS
    .map((id) => chapterMap.get(id))
    .filter(Boolean)
    .map((ch) => {
      const pools = partitionChapterPools(ch, getStatus);
      return {
        chapter: ch,
        pool: pools.core,
        zjuCount: pools.zju.questions.length,
        zjuProgress: pools.zju.progress,
      };
    });

  const tier1CoreQuestions = tier1CoreChapters.flatMap((x) => x.pool.questions);

  return {
    tier1: {
      questions: tier1Questions,
      progress: computePoolProgress(tier1Questions, getStatus),
      zju: {
        questions: zjuQuestions,
        progress: computePoolProgress(zjuQuestions, getStatus),
        byChapter: zjuByChapter,
      },
      coreQuestions: tier1CoreQuestions,
      coreProgress: computePoolProgress(tier1CoreQuestions, getStatus),
      coreChapters: tier1CoreChapters,
    },
    tier2: {
      questions: tier2Questions,
      progress: computePoolProgress(tier2Questions, getStatus),
      coreChapters: tier2CoreChapters,
    },
  };
}
