/**
 * CN 零基础期末冲刺规划引擎 & 艾宾浩斯遗忘曲线复习模块（#/plan）。
 * 仅在独立可丢弃键 `cn-exercises:ebbinghaus:v1` 中记录连对节点，绝不污染 cn-exercises-v1 同步格式。
 */

import * as store from "./store.js";
import { getPrefs, saveSettings, isValidIsoDate, storageKey } from "./settings.js";
import { notesHash, queueHash, examHash, chapterHash } from "./router.js";
import { checkNotesHealth, getNoteFile, noteAssetUrl } from "./notes-client.js";
import { renderObsidianMarkdown, bindMarkdownInteractions, headingSlug } from "./markdown.js";
import { renderMath } from "./math.js";
import { showToast } from "./toast.js";

const MS_PER_DAY = 86400000;
const EBBINGHAUS_KEY = storageKey("ebbinghaus:v1");
const INTERVAL_DAYS = [1, 3, 7, 14];

export const STUDY_PHASES = [
  { id: "phase-1", title: "阶段一 · 基础概念与物理层（稳拿概念分）", daySpan: "Day 1–3", chapters: [1, 2] },
  { id: "phase-2", title: "阶段二 · 数据链路层与局域网（高频计算）", daySpan: "Day 4–8", chapters: [3] },
  { id: "phase-3", title: "阶段三 · 网络层与传输层（核心分值大头）", daySpan: "Day 9–16", chapters: [4, 5] },
  { id: "phase-4", title: "阶段四 · 应用层、网络安全与模考保温", daySpan: "Day 17–考前", chapters: [6, 7] },
];

export const CHAPTER_GUIDES = {
  1: {
    phaseId: "phase-1",
    weight: 3,
    weightLabel: "★★★ 概念必拿",
    suggestedDays: 1.5,
    daySlot: "Day 1–2",
    focusTip: "吃透电路/报文/分组交换时延公式（发送、传播、排队、处理四时延）、带宽时延积，以及 OSI 与 TCP/IP 分层对应关系。",
  },
  2: {
    phaseId: "phase-1",
    weight: 3,
    weightLabel: "★★★ 计算送分",
    suggestedDays: 1.5,
    daySlot: "Day 2–3",
    focusTip: "牢记奈奎斯特定理（无噪、2W log₂V）与香农公式（有噪、W log₂(1+S/N)）区别、曼彻斯特/差分曼彻斯特编码判读，以及 FDM/TDM/CDM 正交码片计算。",
  },
  3: {
    phaseId: "phase-2",
    weight: 5,
    weightLabel: "★★★★★ 高频大头",
    suggestedDays: 4.5,
    daySlot: "Day 4–8",
    focusTip: "全库第二大章！主攻 CRC 模 2 除法、停等/GBN/SR 滑动窗口（记住 Wₜ + Wᵣ ≤ 2ⁿ 与信道利用率）、CSMA/CD 争用期与最短帧长 64B、以太网交换机自学习、STP 三步选举与 802.11 CSMA/CA。",
  },
  4: {
    phaseId: "phase-3",
    weight: 5,
    weightLabel: "★★★★★ 分值最大头",
    suggestedDays: 5.5,
    daySlot: "Day 9–14",
    focusTip: "全库题量第一！必须练熟 CIDR 子网划分与路由聚合、最长前缀匹配、IPv4 分片（总长度/MF/片偏移 8B 单位）、ARP 封装过程、RIP/OSPF/BGP 协议区别、NAT、ICMP 与 SDN 广义转发。",
  },
  5: {
    phaseId: "phase-3",
    weight: 5,
    weightLabel: "★★★★★ 必考大题",
    suggestedDays: 3.5,
    daySlot: "Day 14–16",
    focusTip: "传输层重镇！吃透 UDP vs TCP 首部差异、TCP 三次握手/四次挥手（seq/ack 序号推演与 TIME_WAIT 2MSL）、滑动窗口流量控制，以及慢开始/拥塞避免/快重传/快恢复 cwnd 折线计算。",
  },
  6: {
    phaseId: "phase-4",
    weight: 4,
    weightLabel: "★★★★ 综合高频",
    suggestedDays: 2.5,
    daySlot: "Day 17–19",
    focusTip: "梳理 DNS 递归/迭代解析流程与 UDP/TCP 端口、HTTP 非持久/持久流水线 RTT 耗时计算、FTP 控制(21)/数据(20)双连接，以及 SMTP/POP3/IMAP 与 DHCP 报文过程。",
  },
  7: {
    phaseId: "phase-4",
    weight: 3,
    weightLabel: "★★★ 补充必看",
    suggestedDays: 1,
    daySlot: "Day 20",
    focusTip: "对应本地笔记第 7 章（含浙大真题与原创补充）：区分被动/主动攻击、对称加密 vs 公钥加密（RSA 机密性与数字签名先签后加密顺序！）、CA 数字证书、SSL/TLS、PGP 与 IPSec。",
  },
};

export function getChapterGuide(chapterId) {
  return CHAPTER_GUIDES[Number(chapterId)] || {
    phaseId: "phase-4",
    weight: 3,
    weightLabel: "★★★ 核心章节",
    suggestedDays: 2,
    daySlot: "灵活安排",
    focusTip: "先通读本章 Obsidian 笔记核心概念，再逐题练习巩固。",
  };
}

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    Object.entries(attrs).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === "class") node.className = value;
      else if (key === "text") node.textContent = value;
      else node.setAttribute(key, value);
    });
  }
  (children || []).forEach((child) => node.appendChild(child));
  return node;
}

/* ---------- 艾宾浩斯遗忘曲线状态（独立键 cn-exercises:ebbinghaus:v1） ---------- */

function readEbbinghausMap() {
  try {
    const raw = localStorage.getItem(EBBINGHAUS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeEbbinghausMap(map) {
  try {
    localStorage.setItem(EBBINGHAUS_KEY, JSON.stringify(map));
  } catch {}
}

/**
 * 每次产生真实作答结果后更新遗忘曲线状态。
 * 绑定 attemptCount 实现严格幂等，并保存本轮作答前的节点快照与原始作答时间，使同一记录更正自评（对↔错）在连对次数与到期时间上均完全可逆。
 */
export function recordReviewOutcome(questionId, correct, { attemptCount, isToggle = false } = {}) {
  if (!questionId) return;
  const map = readEbbinghausMap();
  const prev = map[questionId] || { streak: 0, lastAt: 0, dueAt: 0, lastAttemptCount: 0 };
  const attempts = Number.isFinite(attemptCount) ? attemptCount : store.getAttemptCount(questionId);
  const now = Date.now();

  if (!isToggle && attempts > 0 && prev.lastAttemptCount >= attempts) {
    return;
  }

  const sameAttemptToggle = Boolean(isToggle && prev.beforeAttempt && prev.lastAttemptCount === attempts);
  const base = sameAttemptToggle
    ? prev.beforeAttempt
    : {
        streak: prev.streak || 0,
        lastAt: prev.lastAt || 0,
        dueAt: prev.dueAt || 0,
        lastAttemptCount: prev.lastAttemptCount || 0,
      };
  const effectiveAt = sameAttemptToggle && Number.isFinite(prev.attemptAt) && prev.attemptAt > 0
    ? prev.attemptAt
    : now;

  if (correct === false) {
    map[questionId] = {
      streak: 0,
      lastAt: effectiveAt,
      dueAt: effectiveAt,
      attemptAt: effectiveAt,
      lastAttemptCount: Math.max(attempts, prev.lastAttemptCount || 0),
      beforeAttempt: base,
    };
    writeEbbinghausMap(map);
    return;
  }

  if (correct === true) {
    const nextStreak = Math.min(INTERVAL_DAYS.length, (base.streak || 0) + 1);
    const days = INTERVAL_DAYS[nextStreak - 1] || 14;
    map[questionId] = {
      streak: nextStreak,
      lastAt: effectiveAt,
      dueAt: effectiveAt + days * MS_PER_DAY,
      attemptAt: effectiveAt,
      lastAttemptCount: Math.max(attempts, prev.lastAttemptCount || 0),
      beforeAttempt: base,
    };
    writeEbbinghausMap(map);
  }
}

export function getDueReviewItems(dataset) {
  if (!dataset) return [];
  const map = readEbbinghausMap();
  const now = Date.now();
  const due = [];

  for (const q of dataset.questions) {
    if (q.disputed) continue;
    const st = store.getStatus(q);
    if (st === "wrong") {
      due.push({ question: q, priority: 0, reason: "当前错题", dueAt: 0 });
      continue;
    }
    if (st === "correct") {
      const entry = map[q.id];
      if (entry && entry.dueAt > 0 && entry.dueAt <= now) {
        due.push({
          question: q,
          priority: 1,
          reason: `第 ${entry.streak || 1} 轮到期巩固`,
          dueAt: entry.dueAt,
        });
      }
    }
  }

  due.sort((a, b) => a.priority - b.priority || a.dueAt - b.dueAt || a.question.noteChapter - b.question.noteChapter);
  return due;
}

/* ---------- 日期倒计时与日初稳定目标计算 ---------- */

function parseLocalDate(isoStr) {
  const [y, m, d] = String(isoStr).split("-").map(Number);
  return new Date(y, m - 1, d);
}

function dayDiff(fromDate, toDate) {
  const a = Date.UTC(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const b = Date.UTC(toDate.getFullYear(), toDate.getMonth(), toDate.getDate());
  return Math.round((b - a) / MS_PER_DAY);
}

export function getSprintCountdown() {
  const prefs = getPrefs();
  const today = new Date();
  const target = parseLocalDate(prefs.targetFinishDate);
  const finals = parseLocalDate(prefs.finalsStartDate);
  const exam = parseLocalDate(prefs.examDate);
  return {
    targetFinishDate: prefs.targetFinishDate,
    finalsStartDate: prefs.finalsStartDate,
    examDate: prefs.examDate,
    daysToTarget: Math.max(0, dayDiff(today, target)),
    daysToFinals: Math.max(0, dayDiff(today, finals)),
    daysToExam: Math.max(0, dayDiff(today, exam)),
  };
}

export function getChapterProgress(chapter) {
  const scorable = chapter.questions.filter((q) => !q.disputed);
  let covered = 0;
  let mastered = 0;
  let wrong = 0;
  let autoAnswered = 0;
  let autoCorrect = 0;

  for (const q of scorable) {
    const st = store.getStatus(q);
    if (st === "correct" || st === "wrong") {
      covered += 1;
      if (st === "correct") mastered += 1;
      else wrong += 1;
      if (q.isAuto) {
        autoAnswered += 1;
        if (st === "correct") autoCorrect += 1;
      }
    }
  }

  const total = scorable.length;
  const coverRate = total ? covered / total : 1;
  const masterRate = total ? mastered / total : 1;
  const autoAcc = autoAnswered ? autoCorrect / autoAnswered : 1;
  const passed = total > 0 && coverRate >= 0.75 && masterRate >= 0.75 && (autoAnswered === 0 || autoAcc >= 0.75);

  return {
    total,
    covered,
    mastered,
    wrong,
    unanswered: total - covered,
    autoAnswered,
    autoCorrect,
    coverRate,
    masterRate,
    autoAcc,
    studied: store.isChapterStudied(chapter.id),
    passed,
  };
}

export function computeSprintSummary(dataset) {
  const countdown = getSprintCountdown();
  const prefs = getPrefs();
  const todayKey = store.localDateKey();
  const dailyMap = store.getDailyActivity();

  let totalScorable = 0;
  let totalCovered = 0;
  let totalMastered = 0;
  let totalWrong = 0;
  let todayNewCount = 0;

  const chapterStats = dataset.chapters.map((ch) => {
    const prog = getChapterProgress(ch);
    totalScorable += prog.total;
    totalCovered += prog.covered;
    totalMastered += prog.mastered;
    totalWrong += prog.wrong;

    for (const q of ch.questions) {
      if (q.disputed) continue;
      const st = store.getStatus(q);
      if (st !== "correct" && st !== "wrong") continue;
      const all = store.getAllRecords(q.id);
      const firstValid = all.find(
        (r) =>
          r.hash === q.hash &&
          (q.effectiveScoring === "self" ? /^self-(right|wrong)$/.test(r.answer) : /^[A-D]$/.test(r.answer)) &&
          (!q.corrected || r.reviewVersion === q.review?.recheckId)
      );
      if (firstValid && store.localDateKey(new Date(firstValid.at)) === todayKey) {
        todayNewCount += 1;
      }
    }
    return { chapter: ch, ...prog, guide: getChapterGuide(ch.id) };
  });

  // 日初剩余量：今天多刷的新题不会导致今日目标缩水
  const startOfDayCovered = Math.max(0, totalCovered - todayNewCount);
  const startOfDayCoreRemaining = Math.max(0, totalScorable - startOfDayCovered);
  const remainingDays = Math.max(1, countdown.daysToTarget + 1);
  const isMaintenance = startOfDayCoreRemaining === 0;
  const dailyTarget = isMaintenance
    ? prefs.dailyGoal
    : Math.max(1, Math.ceil(startOfDayCoreRemaining / remainingDays));

  let todayCount = dailyMap[todayKey] || 0;
  if (!todayCount && todayNewCount > 0) todayCount = todayNewCount;

  const todayDone = isMaintenance ? todayCount : todayNewCount;
  const dueItems = getDueReviewItems(dataset);
  const passedChapters = chapterStats.filter((c) => c.passed).length;
  const currentChapterStat = chapterStats.find((c) => !c.passed) || chapterStats[chapterStats.length - 1];
  const lagging = !isMaintenance && dailyTarget > Math.max(prefs.dailyGoal * 1.4, 48);

  return {
    countdown,
    totalScorable,
    totalCovered,
    totalMastered,
    totalWrong,
    todayNewCount,
    todayCount,
    todayDone,
    dailyTarget,
    startOfDayCoreRemaining,
    isMaintenance,
    lagging,
    dueItems,
    chapterStats,
    passedChapters,
    currentChapterStat,
  };
}

export function getBeginnerChapterQueue(chapter) {
  const scorable = chapter.questions.filter((q) => !q.disputed);
  const todoAuto = scorable.filter((q) => q.isAuto && store.getStatus(q) === "unanswered");
  const wrongAuto = scorable.filter((q) => q.isAuto && store.getStatus(q) === "wrong");
  const todoSelf = scorable.filter((q) => !q.isAuto && store.getStatus(q) === "unanswered");
  const wrongSelf = scorable.filter((q) => !q.isAuto && store.getStatus(q) === "wrong");
  const rest = scorable.filter((q) => store.getStatus(q) === "correct");
  const ordered = [...todoAuto, ...wrongAuto, ...todoSelf, ...wrongSelf];
  return ordered.length ? ordered : rest;
}

/* ---------- 首页精简冲刺三件事横幅 ---------- */

export function buildHomeSprintBanner(dataset) {
  const summary = computeSprintSummary(dataset);
  const cur = summary.currentChapterStat;
  const dueCount = summary.dueItems.length;

  const card = el("section", { class: "card sprint-banner" });
  const top = el("div", { class: "sprint-banner-top" }, [
    el("div", { class: "sprint-banner-title-wrap" }, [
      el("h2", { class: "sprint-banner-title", text: "今日冲刺" }),
      el("span", {
        class: "sprint-meta-text",
        text: summary.isMaintenance
          ? `主线已全覆盖 · 今日保温 ${summary.todayDone}/${summary.dailyTarget} 题`
          : `今日新覆盖 ${summary.todayDone}/${summary.dailyTarget} 题 · 已过关 ${summary.passedChapters}/7 章`,
      }),
    ]),
    el("a", { href: "#/plan", class: "btn small ghost", text: "完整路线图 →" }),
  ]);
  card.appendChild(top);

  if (summary.lagging) {
    card.appendChild(
      el("div", {
        class: "notice warn sprint-lag-alert",
        text: `距目标完成日剩 ${summary.countdown.daysToTarget} 天，日均需新覆盖 ${summary.dailyTarget} 题，可在路线图调整日程或优先攻克高权重章。`,
      })
    );
  }

  const grid = el("div", { class: "sprint-today-grid" });

  // 01 学笔记
  const box1 = el("div", { class: `sprint-task-box${cur.studied ? " is-done" : ""}` }, [
    el("span", { class: "sprint-task-step", text: "01 学笔记" }),
    el("div", { class: "sprint-task-name", text: `第 ${cur.chapter.id} 章 · ${cur.chapter.titleZh}` }),
    el("div", { class: "sprint-task-sub", text: `${cur.guide.weightLabel} · ${cur.chapter.topics.length} 个核心考点` }),
    el("div", { class: "sprint-task-actions" }, [
      el("a", { href: notesHash(cur.chapter.id), class: "btn small obsidian-btn", text: "看本章笔记" }),
    ]),
  ]);

  // 02 刷核心
  const coreDone = summary.todayDone >= summary.dailyTarget;
  const box2 = el("div", { class: `sprint-task-box${coreDone ? " is-done" : ""}` }, [
    el("span", { class: "sprint-task-step", text: "02 刷核心" }),
    el("div", {
      class: "sprint-task-name",
      text: summary.isMaintenance ? "40 题仿真模拟考" : `由浅入深刷第 ${cur.chapter.id} 章`,
    }),
    el("div", {
      class: "sprint-task-sub",
      text: summary.isMaintenance
        ? "全部可计分题已覆盖，保持手感和限时节奏"
        : `本章未做 ${cur.unanswered} 题 · 掌握 ${cur.mastered}/${cur.total}`,
    }),
    el("div", { class: "sprint-task-actions" }, [
      el("a", {
        href: summary.isMaintenance
          ? examHash({ preset: "mock40" })
          : queueHash({ mode: "beginner", ch: cur.chapter.id, fresh: "1" }),
        class: "btn small primary",
        text: summary.isMaintenance ? "开始模考" : "开始刷题",
      }),
    ]),
  ]);

  // 03 防遗忘
  const box3 = el("div", { class: `sprint-task-box${dueCount === 0 ? " is-done" : ""}` }, [
    el("span", { class: "sprint-task-step", text: "03 防遗忘" }),
    el("div", { class: "sprint-task-name", text: dueCount ? `待盲答复习 ${dueCount} 题` : "今日复习已清空" }),
    el("div", { class: "sprint-task-sub", text: dueCount ? "艾宾浩斯到期 + 错题回捞（隐藏旧答案）" : "错题改对后按 1/3/7/14 天自动提醒" }),
    el("div", { class: "sprint-task-actions" }, [
      dueCount
        ? el("a", { href: queueHash({ mode: "due", fresh: "1" }), class: "btn small bad-soft-btn", text: "去盲答复习" })
        : el("a", { href: examHash({ ch: cur.chapter.id, preset: "chapter" }), class: "btn small", text: "本章过关小测" }),
    ]),
  ]);

  grid.append(box1, box2, box3);
  card.appendChild(grid);
  return card;
}

/* ---------- 章节页零基础引导卡 + Obsidian 核心知识 2 分钟速览 ---------- */

function extractQuickPreviewMarkdown(rawMd) {
  const lines = String(rawMd || "").replace(/\r\n/g, "\n").split("\n");
  // 优先抽取 [!abstract] / [!warning] / [!tip] callout，若不足则取前 60 行精华概述
  const calloutBlocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (/^\s*>\s*\[!(abstract|summary|warning|tip|info)/i.test(lines[i])) {
      const block = [lines[i]];
      let j = i + 1;
      while (j < lines.length && /^\s*>/.test(lines[j])) {
        block.push(lines[j]);
        j += 1;
      }
      calloutBlocks.push(block.join("\n"));
      i = j - 1;
      if (calloutBlocks.length >= 3) break;
    }
  }
  if (calloutBlocks.length) return calloutBlocks.join("\n\n");
  const head = [];
  for (const line of lines) {
    if (line.startsWith("[← ")) continue;
    head.push(line);
    if (head.length >= 42) break;
  }
  return head.join("\n").trim();
}

export function buildChapterLearnCard(chapter, signal) {
  const guide = getChapterGuide(chapter.id);
  const prog = getChapterProgress(chapter);
  const quizSize = Math.min(15, chapter.autoCount);

  const card = el("section", { class: "card chapter-guide-card" });
  const top = el("div", { class: "chapter-guide-top" }, [
    el("div", { class: "badges" }, [
      el("span", { class: `chapter-weight-tag${guide.weight >= 5 ? " is-hot" : ""}`, text: guide.weightLabel }),
      el("span", { class: "badge", text: `建议 ${guide.daySlot}` }),
      prog.passed ? el("span", { class: "badge ok", text: "✓ 已过关" }) : null,
    ].filter(Boolean)),
    el("div", { class: "actions", style: "margin-top:0" }, [
      el("a", {
        href: queueHash({ mode: "beginner", ch: chapter.id, fresh: "1" }),
        class: "btn small primary",
        text: "🎓 由浅入深刷",
      }),
      quizSize > 0
        ? el("a", {
            href: examHash({ ch: chapter.id, preset: "chapter" }),
            class: "btn small",
            text: `🎯 过关小测（${quizSize}题）`,
          })
        : null,
      el("a", { href: notesHash(chapter.id), class: "btn small obsidian-btn", text: "📓 本章笔记" }),
    ].filter(Boolean)),
  ]);

  card.append(top, el("p", { class: "chapter-guide-tip", text: guide.focusTip }));

  const details = el("details", { class: "chapter-abstract-box" });
  const summaryEl = el("summary", { text: "展开本章 Obsidian 笔记核心速览" });
  const bodyEl = el("div", { class: "chapter-abstract-body md-content" });
  details.append(summaryEl, bodyEl);

  let loadedOk = false;
  let loading = false;
  let disposeMd = null;

  async function loadPreview() {
    if (loadedOk || loading) return;
    loading = true;
    bodyEl.replaceChildren(el("p", { class: "sub", text: "正在读取本地 Obsidian 笔记…" }));
    try {
      const health = await checkNotesHealth(true);
      if (!health.available) {
        bodyEl.replaceChildren(
          el("p", { class: "sub", text: "未检测到本机笔记服务（127.0.0.1:8766）。运行 .\\scripts\\start.ps1 后重新展开即可加载。" })
        );
        return;
      }
      const doc = await getNoteFile(chapter.noteFile, { force: true });
      const previewMd = extractQuickPreviewMarkdown(doc.content);
      const { html } = renderObsidianMarkdown(previewMd, {
        resolveAssetUrl: (p) => (/^https?:\/\//i.test(p) ? p : noteAssetUrl(p)),
        resolveInternalLink: (p) => {
          const [, anchor] = p.split("#");
          return { href: notesHash(chapter.id, anchor ? { section: headingSlug(anchor) } : {}) };
        },
      });
      bodyEl.innerHTML = html;
      renderMath(bodyEl);
      disposeMd?.();
      disposeMd = bindMarkdownInteractions(bodyEl, {});
      loadedOk = true;
    } catch {
      bodyEl.replaceChildren(el("p", { class: "sub", text: "读取失败，请确认本机服务已启动后重新展开重试。" }));
    } finally {
      loading = false;
    }
  }

  details.addEventListener("toggle", () => {
    if (details.open) loadPreview();
  }, { signal });

  signal?.addEventListener("abort", () => disposeMd?.(), { once: true });

  card.appendChild(details);
  return card;
}

/* ---------- 完整冲刺路线图页（#/plan） ---------- */

export function renderPlanPage(container, dataset) {
  const controller = new AbortController();
  const { signal } = controller;

  function draw() {
    const summary = computeSprintSummary(dataset);
    const { countdown } = summary;
    const prefs = getPrefs();
    const cur = summary.currentChapterStat;
    const dueCount = summary.dueItems.length;

    container.replaceChildren();

    // 顶部总控卡
    const hero = el("section", { class: "card" });
    hero.append(
      el("div", { class: "chapter-hero-row" }, [
        el("div", {}, [
          el("h1", { text: "计算机网络冲刺路线图" }),
          el("p", {
            class: "sub",
            text: `目标完成日 ${countdown.targetFinishDate}（剩 ${countdown.daysToTarget} 天） · 期末周 ${countdown.finalsStartDate} · 考试日 ${countdown.examDate}${countdown.examDate === "2027-01-11" ? " 10:30–12:30" : ""}（剩 ${countdown.daysToExam} 天）`,
          }),
        ]),
        el("button", { type: "button", class: "btn small ghost", id: "planDateToggle", text: "⚙ 调整考试日期" }),
      ])
    );

    const dateForm = el("form", { class: "plan-date-form", hidden: true });
    dateForm.innerHTML = `
      <label class="plan-date-field"><span>目标学完日</span><input type="date" name="targetFinishDate" class="setting-input" value="${prefs.targetFinishDate}" required></label>
      <label class="plan-date-field"><span>期末周开始日</span><input type="date" name="finalsStartDate" class="setting-input" value="${prefs.finalsStartDate}" required></label>
      <label class="plan-date-field"><span>计网考试日</span><input type="date" name="examDate" class="setting-input" value="${prefs.examDate}" required></label>
      <button type="submit" class="btn primary small">保存日程</button>
    `;
    hero.querySelector("#planDateToggle").addEventListener("click", () => {
      dateForm.hidden = !dateForm.hidden;
    }, { signal });
    dateForm.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const fd = new FormData(dateForm);
      const t = String(fd.get("targetFinishDate") || "");
      const f = String(fd.get("finalsStartDate") || "");
      const e = String(fd.get("examDate") || "");
      if (!isValidIsoDate(t) || !isValidIsoDate(f) || !isValidIsoDate(e)) {
        showToast("请输入有效的日历日期");
        return;
      }
      if (t > f || f > e) {
        showToast("日期顺序须满足：目标学完日 ≤ 期末周 ≤ 考试日");
        return;
      }
      saveSettings({ targetFinishDate: t, finalsStartDate: f, examDate: e });
      showToast("已更新冲刺日程");
      draw();
    }, { signal });
    hero.appendChild(dateForm);

    const kpis = el("div", { class: "plan-kpi-grid" }, [
      el("div", { class: "plan-kpi is-accent" }, [
        el("b", { text: `${summary.todayDone} / ${summary.dailyTarget}` }),
        el("span", { text: summary.isMaintenance ? "今日保温题量" : "今日新覆盖目标" }),
      ]),
      el("div", { class: "plan-kpi is-ok" }, [
        el("b", { text: `${summary.passedChapters} / 7` }),
        el("span", { text: "已过关章节" }),
      ]),
      el("div", { class: "plan-kpi is-obsidian" }, [
        el("b", { text: `${summary.totalCovered} / ${summary.totalScorable}` }),
        el("span", { text: "可计分题已覆盖" }),
      ]),
      el("div", { class: `plan-kpi${dueCount > 0 ? " is-warn" : ""}` }, [
        el("b", { text: String(dueCount) }),
        el("span", { text: "今日待复习（盲答）" }),
      ]),
    ]);
    hero.appendChild(kpis);

    const totalQuestions = dataset.questions.length;
    const totalDisputed = dataset.questions.filter((q) => q.disputed).length;
    const totalCorrected = dataset.questions.filter((q) => q.corrected).length;
    const zjuCount = (dataset.zjuQuestions || []).length;
    const overallPct = summary.totalScorable ? Math.round((summary.totalCovered / summary.totalScorable) * 100) : 0;
    const masterPct = summary.totalScorable ? Math.round((summary.totalMastered / summary.totalScorable) * 100) : 0;
    const wrongPct = summary.totalScorable ? Math.round((summary.totalWrong / summary.totalScorable) * 100) : 0;
    const overallWrap = el("div", { class: "plan-overall-prog" }, [
      el("div", { class: "plan-overall-meta" }, [
        el("span", { text: `总进度：覆盖 ${overallPct}% · 掌握 ${masterPct}%` }),
        el("span", { class: "sprint-meta-text", text: `全库 ${totalQuestions} 题 · ${summary.totalScorable} 可计分题（${totalDisputed} 争议题不计入分母）` }),
      ]),
      el("div", { class: "dual-bar is-tall" }, [
        el("i", { class: "bar-ok", style: `width:${masterPct}%` }),
        el("i", { class: "bar-bad", style: `width:${wrongPct}%` }),
      ]),
    ]);
    hero.appendChild(overallWrap);

    // 单行主次不重复行动按钮
    const heroActions = el("div", { class: "actions plan-hero-actions" });
    const primaryHref = dueCount > 0
      ? queueHash({ mode: "due", fresh: "1" })
      : summary.isMaintenance
        ? examHash({ preset: "mock40" })
        : queueHash({ mode: "beginner", ch: cur.chapter.id, fresh: "1" });
    const primaryLabel = dueCount > 0
      ? `⚡ 先清 ${dueCount} 道到期复习`
      : summary.isMaintenance
        ? "⚡ 开始 40 题仿真模拟考"
        : `⚡ 推进第 ${cur.chapter.id} 章`;
    heroActions.appendChild(el("a", { href: primaryHref, class: "btn primary", text: primaryLabel }));

    if (dueCount > 0 && !summary.isMaintenance) {
      heroActions.appendChild(
        el("a", {
          href: queueHash({ mode: "beginner", ch: cur.chapter.id, fresh: "1" }),
          class: "btn",
          text: `继续第 ${cur.chapter.id} 章`,
        })
      );
    }
    if (!summary.isMaintenance) {
      heroActions.appendChild(el("a", { href: examHash({ preset: "mock40" }), class: "btn ghost", text: "40 题仿真模拟考" }));
    }
    hero.appendChild(heroActions);

    const ruleFold = el("details", { class: "plan-tip-fold", style: "margin-top:12px" }, [
      el("summary", { text: "通关与计分标准" }),
      el("p", {
        class: "plan-ch-tip",
        text: `单章过关须同时满足：可计分题覆盖 ≥ 75%、整体掌握率 ≥ 75% 且已做单选正确率 ≥ 75%。全库 ${totalQuestions} 题（含第 7 章 24 道原创补充与浙大计院 ${zjuCount} 题），共 ${summary.totalScorable} 道可计分题，其中 ${totalDisputed} 道争议题不计分，${totalCorrected} 道已勘误题须按复核结论自评。`,
      }),
    ]);
    hero.appendChild(ruleFold);
    container.appendChild(hero);

    // 4 阶段章节路线图
    const statByCh = new Map(summary.chapterStats.map((s) => [s.chapter.id, s]));
    for (const phase of STUDY_PHASES) {
      const sec = el("section", { class: "card" });
      sec.appendChild(
        el("div", { class: "plan-phase-title-row" }, [
          el("h2", { style: "margin:0", text: phase.title }),
          el("span", { class: "badge", text: phase.daySpan }),
        ])
      );
      const list = el("div", { class: "plan-chapters-list" });
      for (const chId of phase.chapters) {
        const st = statByCh.get(chId);
        if (!st) continue;
        const isCurrent = cur.chapter.id === chId && !st.passed;
        const item = el("div", {
          class: `plan-chapter-item${isCurrent ? " is-current" : ""}${st.passed ? " is-passed" : ""}`,
        });

        const studyBtn = el("button", {
          type: "button",
          class: `chapter-done-btn${st.studied ? " is-done" : ""}`,
          text: st.studied ? "✓ 笔记已学" : "标笔记已学",
        });
        studyBtn.addEventListener("click", () => {
          store.toggleChapterStudied(chId);
          draw();
        }, { signal });

        item.appendChild(
          el("div", { class: "plan-ch-header" }, [
            el("div", { class: "plan-ch-title-group" }, [
              el("a", { href: chapterHash(chId), class: "plan-ch-name", text: `第 ${chId} 章 · ${st.chapter.titleZh}` }),
              el("span", { class: `chapter-weight-tag${st.guide.weight >= 5 ? " is-hot" : ""}`, text: st.guide.weightLabel }),
              el("span", { class: "badge", text: st.guide.daySlot }),
              st.passed ? el("span", { class: "badge ok", text: "已过关" }) : null,
            ].filter(Boolean)),
            studyBtn,
          ])
        );

        const okW = st.total ? Math.round((st.mastered / st.total) * 100) : 0;
        const badW = st.total ? Math.round((st.wrong / st.total) * 100) : 0;
        item.appendChild(
          el("div", { class: "plan-ch-prog" }, [
            el("div", { class: "dual-bar" }, [
              el("i", { class: "bar-ok", style: `width:${okW}%` }),
              el("i", { class: "bar-bad", style: `width:${badW}%` }),
            ]),
            el("span", {
              class: "plan-ch-stats",
              text: `掌握 ${st.mastered}/${st.total} · 覆盖 ${Math.round(st.coverRate * 100)}%${st.wrong ? ` · 错 ${st.wrong}` : ""}`,
            }),
          ])
        );

        const quizSize = Math.min(15, st.chapter.autoCount);
        const foot = el("div", { class: "plan-ch-foot" }, [
          el("div", { class: "actions", style: "margin-top:0" }, [
            el("a", { href: notesHash(chId), class: "btn small obsidian-ghost", text: "看笔记" }),
            el("a", {
              href: queueHash({ mode: "beginner", ch: chId, fresh: "1" }),
              class: `btn small${isCurrent ? " primary" : ""}`,
              text: "开始刷题",
            }),
            quizSize > 0
              ? el("a", { href: examHash({ ch: chId, preset: "chapter" }), class: "btn small ghost", text: `过关小测(${quizSize})` })
              : null,
          ].filter(Boolean)),
          el("details", { class: "plan-tip-fold" }, [
            el("summary", { text: "考点与避坑" }),
            el("p", { class: "plan-ch-tip", text: st.guide.focusTip }),
          ]),
        ]);
        item.appendChild(foot);
        list.appendChild(item);
      }
      sec.appendChild(list);
      container.appendChild(sec);
    }
  }

  draw();
  window.addEventListener("cn-exercises:changed", draw, { signal });
  return () => controller.abort();
}
