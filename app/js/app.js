/**
 * CN 练习站主入口：加载题库与 7 章笔记元数据、初始化兼容存储与 GitHub 同步、
 * 探测本机 Obsidian 笔记服务、调度全部视图与侧栏交互。
 */

import { kinds, filterCatalog, uniquePractice } from "./catalog.js";
import { loadDataset } from "./data.js";
import * as store from "./store.js";
import {
  loadSettings,
  getSettings,
  getPrefs,
  saveSettings,
  getToken,
  getDetectedNotesConfig,
} from "./settings.js";
import {
  parseHash,
  migrateLegacyQuery,
  navigate,
  buildHash,
  questionHash,
  chapterHash,
  practiceHash,
  notesHash,
  queueHash,
  examHash,
  zjuHash,
  zjuPracticeHash,
} from "./router.js";
import { initTheme, cycleTheme } from "./theme.js";
import { initShortcuts, openShortcutsHelp } from "./shortcuts.js";
import { checkNotesHealth } from "./notes-client.js";
import { renderNotesPage } from "./notes-view.js";
import { initCommandPalette } from "./command-palette.js";
import { headingSlug } from "./markdown.js";
import { hideRightRail } from "./question-toc.js";
import {
  renderChapterPlayer,
  renderZjuPlayer,
  renderSingleQuestion,
  renderQueuePlayer,
  createCustomQueue,
  setQuestionProgress,
} from "./practice.js";
import {
  buildHomeSprintBanner,
  buildChapterLearnCard,
  computeSprintSummary,
  getChapterGuide,
  renderPlanPage,
} from "./study-plan.js";
import {
  TIER1_CORE_CHAPTERS,
  TIER2_CORE_CHAPTERS,
  partitionChapterPools,
  partitionDatasetTiers,
} from "./tiers.js";
import { renderExam } from "./exam.js";
import { renderStats } from "./stats.js";
import { showToast } from "./toast.js";

const appState = {
  dataset: null,
  disposeView: null,
  routeVersion: 0,
  palette: null,
  notesOnline: false,
  notesCount: 0,
};

const mainEl = () => document.getElementById("main");

function el(tag, attrs, children) {
  const node = document.createElement(tag);
  if (attrs) {
    Object.entries(attrs).forEach(([key, value]) => {
      if (value === undefined || value === null || value === false) return;
      if (key === "class") node.className = value;
      else if (key === "html") node.innerHTML = value;
      else if (key === "text") node.textContent = value;
      else node.setAttribute(key, value);
    });
  }
  (children || []).forEach((child) => node.appendChild(child));
  return node;
}

function statusSymNode(st) {
  const cls =
    st === "correct" ? "is-correct" : st === "wrong" ? "is-wrong" : st === "disputed" ? "is-disputed" : "";
  return el("span", {
    class: `status-sym ${cls}`.trim(),
    role: "img",
    "aria-label": store.statusLabel(st),
    title: store.statusLabel(st),
    text: store.statusSymbol(st),
  });
}

function highlightText(target, text, terms) {
  if (!terms.length) {
    target.textContent = text;
    return;
  }
  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const re = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = String(text).split(re);
  for (let i = 0; i < parts.length; i += 1) {
    if (!parts[i]) continue;
    if (i % 2 === 1) target.appendChild(el("mark", { text: parts[i] }));
    else target.appendChild(document.createTextNode(parts[i]));
  }
}

function setNavDrawer(open) {
  document.body.classList.toggle("nav-open", open);
  document.getElementById("navToggle")?.setAttribute("aria-expanded", String(open));
}

function updateTopbarNotesPill() {
  const btn = document.getElementById("notesStatusBtn");
  if (!btn) return;
  btn.classList.toggle("is-online", appState.notesOnline);
  const textNode = btn.querySelector(".pill-text");
  if (textNode) {
    textNode.textContent = appState.notesOnline ? "笔记库" : "笔记库";
  }
  btn.title = appState.notesOnline
    ? `已实时直连 Obsidian（${appState.notesCount} 篇本地笔记）`
    : "打开本地 Obsidian 笔记库（当前离线）";
}

function applyLayoutPrefs() {
  const prefs = getPrefs();
  if (prefs.sidebarCollapsed) document.documentElement.dataset.sidebarCollapsed = "1";
  else delete document.documentElement.dataset.sidebarCollapsed;
  if (prefs.focusMode) document.documentElement.dataset.focusMode = "1";
  else delete document.documentElement.dataset.focusMode;

  const focusBtn = document.getElementById("focusToggle");
  if (focusBtn) {
    focusBtn.classList.toggle("is-active", prefs.focusMode);
    focusBtn.setAttribute("aria-pressed", String(prefs.focusMode));
  }
  const collapseBtn = document.getElementById("sidebarCollapseBtn");
  if (collapseBtn) {
    collapseBtn.classList.toggle("is-active", prefs.sidebarCollapsed);
  }
}

/* ---------- 左侧导航栏 ---------- */

function renderSidebar(route) {
  const host = document.getElementById("chapterNav");
  const dataset = appState.dataset;
  if (!host || !dataset) return;

  const summary = computeSprintSummary(dataset);
  const wrongCount = store.wrongQuestions().length;
  const favCount = store.starredQuestions().length;
  const dueCount = summary.dueItems.length;

  function navItem({ href, icon, no, label, count, countClass = "", active = false, miniPct = null, done = false }) {
    const a = el("a", {
      href,
      class: `nav-item${miniPct !== null ? " nav-chapter-item" : ""}${done ? " is-done" : ""}`,
      "aria-current": active ? "page" : false,
    });
    if (icon) a.appendChild(el("span", { class: "no nav-icon", text: icon }));
    else if (no !== undefined) a.appendChild(el("span", { class: "no", text: String(no) }));

    if (miniPct !== null) {
      a.appendChild(
        el("span", { class: "nav-ch-mid" }, [
          el("span", { class: "label", text: label }),
          el("span", { class: "nav-mini-bar" }, [el("i", { style: `width:${miniPct}%` })]),
        ])
      );
    } else {
      a.appendChild(el("span", { class: "label", text: label }));
    }

    if (count !== undefined && count !== null && count !== "") {
      a.appendChild(el("span", { class: `count ${countClass}`.trim(), text: String(count) }));
    }
    a.addEventListener("click", () => setNavDrawer(false));
    return a;
  }

  const g1 = el("div", { class: "nav-group" }, [
    el("div", { class: "nav-label", text: "工作台" }),
    navItem({ href: "#/", icon: "⌂", label: "学习工作台", active: route.view === "home" }),
    navItem({
      href: "#/plan",
      icon: "◎",
      label: "冲刺路线图",
      count: `${summary.countdown.daysToTarget}天`,
      countClass: "is-plan-pill",
      active: route.view === "plan",
    }),
    navItem({
      href: "#/notes",
      icon: "📓",
      label: "Obsidian 笔记",
      count: appState.notesOnline ? `${appState.notesCount}篇` : "离线",
      countClass: appState.notesOnline ? "is-notes-online" : "",
      active: route.view === "notes",
    }),
    navItem({ href: "#/exam", icon: "⏱", label: "模拟考试", active: route.view === "exam" }),
    navItem({ href: "#/stats", icon: "▤", label: "学习统计", active: route.view === "stats" }),
  ]);

  const g2 = el("div", { class: "nav-group" }, [
    el("div", { class: "nav-label", text: "复习与设置" }),
    navItem({
      href: queueHash({ mode: "due", fresh: "1" }),
      icon: "↻",
      label: "今日到期复习",
      count: dueCount || "",
      countClass: dueCount ? "is-warn-pill" : "",
      active: route.view === "queue" && route.params.mode === "due",
    }),
    navItem({
      href: "#/wrong",
      icon: "✕",
      label: "错题库",
      count: wrongCount || "",
      countClass: wrongCount ? "is-warn-pill" : "",
      active: route.view === "wrong",
    }),
    navItem({
      href: "#/favorites",
      icon: "★",
      label: "收藏夹",
      count: favCount || "",
      active: route.view === "favorites",
    }),
    navItem({ href: "#/settings", icon: "⚙", label: "同步与设置", active: route.view === "settings" }),
  ]);

  const tierData = partitionDatasetTiers(dataset, store.getStatus);
  const zjuBanks = dataset.zjuBanks || [];

  const gTier1 = el("div", { class: "nav-group nav-group-tier1" }, [
    el("div", { class: "nav-label nav-label-tier1", text: `第一梯队 · 必刷主线（${tierData.tier1.progress.totalCount}）` }),
  ]);

  if (zjuBanks.length) {
    const zjuPct = tierData.tier1.zju.progress.scorableCount
      ? Math.round(tierData.tier1.zju.progress.coverRate * 100)
      : 0;
    gTier1.appendChild(
      navItem({
        href: zjuHash(),
        icon: "🎓",
        label: "浙大真题与题库",
        count: tierData.tier1.zju.progress.totalCount,
        active: route.view === "zju" && !route.bankId,
        miniPct: zjuPct,
        done: tierData.tier1.zju.progress.passed,
      })
    );
  }

  for (const chId of TIER1_CORE_CHAPTERS) {
    const ch = dataset.chapterMap.get(chId);
    if (!ch) continue;
    const pools = partitionChapterPools(ch, store.getStatus);
    const cp = pools.core.progress;
    const pct = cp.scorableCount ? Math.round(cp.coverRate * 100) : 0;
    const isActive =
      (route.view === "chapter" || route.view === "practice") && Number(route.chapterId) === ch.id;
    const item = navItem({
      href: chapterHash(ch.id, { pool: "core" }),
      no: cp.passed ? "✓" : ch.id,
      label: `${ch.titleZh}`,
      count: cp.totalCount,
      active: isActive,
      miniPct: pct,
      done: cp.passed,
    });
    item.title = `第 ${ch.id} 章 · 408 必刷 ${cp.totalCount} 题（本章另含浙大必刷 ${pools.zju.progress.totalCount} 题）`;
    gTier1.appendChild(item);
  }

  if (zjuBanks.length) {
    const isZjuRoute = route.view === "zju" || route.view === "zju-practice";
    const bankFold = el("details", { class: "nav-subfold", open: isZjuRoute });
    bankFold.appendChild(el("summary", { text: `浙大套卷直达（${zjuBanks.length} 套）` }));
    zjuBanks.forEach((bank, idx) => {
      const prog = getBankProgress(bank);
      const pct = prog.total ? Math.round((prog.covered / prog.total) * 100) : 0;
      const isActive =
        (route.view === "zju" || route.view === "zju-practice") && route.bankId === bank.id;
      bankFold.appendChild(
        navItem({
          href: zjuHash(bank.id),
          no: prog.passed ? "✓" : `Z${idx + 1}`,
          label: bank.shortTitle,
          count: bank.totalCount,
          active: isActive,
          miniPct: pct,
          done: prog.passed,
        })
      );
    });
    gTier1.appendChild(bankFold);
  }

  const gTier2 = el("div", { class: "nav-group nav-group-tier2" }, [
    el("div", { class: "nav-label nav-label-tier2", text: `第二梯队 · 拓展加练（${tierData.tier2.progress.totalCount}）` }),
  ]);
  for (const chId of TIER2_CORE_CHAPTERS) {
    const ch = dataset.chapterMap.get(chId);
    if (!ch) continue;
    const pools = partitionChapterPools(ch, store.getStatus);
    const pct = pools.core.progress.scorableCount
      ? Math.round(pools.core.progress.coverRate * 100)
      : 0;
    const isActive =
      (route.view === "chapter" || route.view === "practice") && Number(route.chapterId) === ch.id;
    const item = navItem({
      href: chapterHash(ch.id, { pool: "core" }),
      no: pools.core.progress.passed ? "✓" : ch.id,
      label: ch.titleZh,
      count: pools.core.progress.totalCount,
      active: isActive,
      miniPct: pct,
      done: pools.core.progress.passed,
    });
    item.title = `第 ${ch.id} 章 · 408/补充拓展 ${pools.core.progress.totalCount} 题（本章另含浙大必刷 ${pools.zju.progress.totalCount} 题）`;
    gTier2.appendChild(item);
  }

  host.replaceChildren(g1, g2, gTier1, gTier2);
}

function getBankProgress(bank) {
  const scorable = (bank?.questions || []).filter((q) => !q.disputed && !q.unavailable);
  let mastered = 0;
  let wrong = 0;
  for (const q of scorable) {
    const st = store.getStatus(q);
    if (st === "correct") mastered += 1;
    else if (st === "wrong") wrong += 1;
  }
  const total = scorable.length;
  const covered = mastered + wrong;
  const coverRate = total ? covered / total : 0;
  const accuracy = covered ? mastered / covered : 0;
  const passed = total > 0 && coverRate >= 0.85 && accuracy >= 0.85 && wrong === 0;
  return { total, covered, mastered, wrong, coverRate, accuracy, passed };
}

/* ---------- 通用题目列表项渲染 ---------- */

function buildQuestionRow(q, { terms = [], showChapter = false, showNotes = false, fromChapter = false, signal } = {}) {
  const st = store.getStatus(q);
  const starred = store.isStarred(q.id);
  const li = el("li");
  const rowHref = fromChapter && q.isZjuBank ? questionHash(q.id, { from: "ch" }) : questionHash(q.id);
  const row = el("a", { href: rowHref, class: "qitem" });
  row.appendChild(statusSymNode(st));
  row.appendChild(
    el("span", {
      class: "no",
      text: showChapter
        ? q.isZjuBank
          ? q.sourceLabel.replace(/^LKJ作业/, "作业").replace(/^Quiz1-/, "Q1-").replace(/^抓包题\((\d+)\)$/, "抓包$1")
          : `C${q.noteChapter}·${q.sourceLabel.replace(/^第\s*|\s*题$/g, "").replace(/^补充题\s*/, "补")}`
        : q.sourceLabel.replace(/^LKJ作业/, "作业"),
    })
  );
  const txt = el("span", { class: "txt" });
  highlightText(txt, q.preview || q.stemText || q.sourceLabel, terms);
  row.appendChild(txt);

  const meta = el("span", { class: "meta" });
  if (q.unavailable) meta.appendChild(el("span", { class: "badge disputed", text: "仅供查阅" }));
  else if (q.disputed) meta.appendChild(el("span", { class: "badge disputed", text: "争议" }));
  else if (q.corrected) meta.appendChild(el("span", { class: "badge disputed", text: "勘误" }));
  if (starred) meta.appendChild(el("span", { class: "badge favorite", text: "★" }));
  if (meta.childElementCount) row.appendChild(meta);
  li.appendChild(row);

  if (showNotes) {
    const notes = store.getQuestionNotes(q.id);
    if (notes.length) {
      const ul = el("ul", { class: "fav-notes" });
      for (const item of notes) {
        const del = el("button", { type: "button", class: "btn small ghost fav-note-del", text: "删除" });
        del.addEventListener("click", (ev) => {
          ev.preventDefault();
          store.removeQuestionNote(q.id, item.id);
          showToast("已删除该知识点");
        }, { signal });
        ul.appendChild(
          el("li", { class: "fav-note-item" }, [
            el("span", { class: "fav-note-text", text: item.text }),
            del,
          ])
        );
      }
      li.appendChild(ul);
    }
  }
  return li;
}

/* ---------- 1. 首页学习工作台（#/） ---------- */

function renderHome(container, dataset) {
  const controller = new AbortController();
  const { signal } = controller;

  function draw() {
    const summary = computeSprintSummary(dataset);
    const cur = summary.currentChapterStat;
    const dueCount = summary.dueItems.length;
    const wrongCount = store.wrongQuestions().filter(q => !q.unavailable).length;
    const favCount = store.starredQuestions().length;
    const noteCount = store.allSavedNotes().reduce((sum, x) => sum + x.items.length, 0);
    const lastId = store.getUI().lastQuestionId;

    let autoAns = 0;
    let autoRight = 0;
    for (const q of dataset.questions) {
      if (!q.isAuto || q.unavailable) continue;
      const st = store.getStatus(q);
      if (st === "correct" || st === "wrong") {
        autoAns += 1;
        if (st === "correct") autoRight += 1;
      }
    }
    const accStr = autoAns ? `${Math.round((autoRight / autoAns) * 100)}%` : "—";

    // Hero
    const hero = el("section", { class: "card home-hero" });
    const primaryHref =
      dueCount > 0
        ? queueHash({ mode: "due", fresh: "1" })
        : summary.isMaintenance
          ? examHash({ preset: "mock40" })
          : queueHash({ mode: "beginner", ch: cur.chapter.id, fresh: "1" });
    const primaryText =
      dueCount > 0
        ? `⚡ 今日开工（${dueCount} 道待复习）`
        : summary.isMaintenance
          ? "⚡ 今日开工（40 题模考）"
          : `⚡ 今日开工（第 ${cur.chapter.id} 章）`;

    const heroBtns = [el("a", { href: primaryHref, class: "btn primary", text: primaryText })];
    if (lastId && dataset.byId.has(lastId)) {
      heroBtns.push(el("a", { href: questionHash(lastId), class: "btn", text: "继续上次题目" }));
    } else if (dueCount === 0 && wrongCount > 0) {
      heroBtns.push(el("a", { href: queueHash({ mode: "wrong", fresh: "1" }), class: "btn", text: `刷错题 (${wrongCount})` }));
    }

    const tierData = partitionDatasetTiers(dataset, store.getStatus);
    const t1Prog = tierData.tier1.progress;
    const t2Prog = tierData.tier2.progress;

    const heroMain = el("div", { class: "home-hero-main" }, [
      el("div", { class: "home-eyebrow" }, [
        el("span", { class: "badge core", text: `距目标完成日 ${summary.countdown.daysToTarget} 天` }),
        el("span", { class: "badge", text: `距考试 ${summary.countdown.daysToExam} 天` }),
      ]),
      el("h1", { text: "计算机网络练习站" }),
      el("p", {
        class: "sub",
        text: `第一梯队必刷 ${t1Prog.totalCount} 题（浙大 ${tierData.tier1.zju.progress.totalCount} + 重点章 408 ${tierData.tier1.coreProgress.totalCount}） · 第二梯队拓展 ${t2Prog.totalCount} 题 · 直连 Obsidian 笔记`,
      }),
      el("div", { class: "actions home-actions" }, heroBtns),
    ]);

    // 今日目标环（与 #/plan 同源口径）
    const pct = Math.min(1, summary.dailyTarget ? summary.todayDone / summary.dailyTarget : 1);
    const radius = 34;
    const circ = 2 * Math.PI * radius;
    const offset = circ * (1 - pct);

    const ringWrap = el("div", { class: "goal-ring-svg-wrap" });
    ringWrap.innerHTML = `
      <svg class="goal-ring-svg" viewBox="0 0 82 82" aria-hidden="true">
        <circle class="goal-ring-track" cx="41" cy="41" r="${radius}"></circle>
        <circle class="goal-ring-fill" cx="41" cy="41" r="${radius}" stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
      </svg>
      <div class="goal-ring-center"><b>${summary.todayDone}</b><span>/ ${summary.dailyTarget}</span></div>
    `;

    const goalCard = el("div", { class: "goal-ring-card" }, [
      ringWrap,
      el("div", { class: "goal-ring-meta" }, [
        el("div", { class: "goal-ring-title", text: summary.isMaintenance ? "今日保温进度" : "今日新覆盖目标" }),
        el("div", {
          class: "goal-ring-sub",
          text: pct >= 1 ? "今日目标已达成" : `还差 ${Math.max(0, summary.dailyTarget - summary.todayDone)} 题达标`,
        }),
        el("div", { class: "goal-ring-tags" }, [
          el("span", { class: "badge ok", text: `主线覆盖 ${Math.round(t1Prog.coverRate * 100)}%` }),
        ]),
      ]),
    ]);

    const miniStats = el("div", { class: "home-mini-stats" }, [
      el("div", { class: "home-mini-stat is-accent" }, [
        el("b", { text: `${t1Prog.covered}/${t1Prog.scorableCount}` }),
        el("span", { text: "第一梯队覆盖" }),
      ]),
      el("div", { class: "home-mini-stat is-ok" }, [el("b", { text: accStr }), el("span", { text: "客观题正确率" })]),
      el("div", { class: `home-mini-stat${wrongCount ? " is-bad" : ""}` }, [
        el("b", { text: String(wrongCount) }),
        el("span", { text: "当前错题" }),
      ]),
      el("div", { class: "home-mini-stat" }, [
        el("b", { text: `${favCount} / ${noteCount}` }),
        el("span", { text: "收藏 / 知识点" }),
      ]),
    ]);

    hero.append(heroMain, el("div", { class: "home-hero-side" }, [goalCard, miniStats]));

    const banner = buildHomeSprintBanner(dataset);

    function buildDualBar(prog, tall = false) {
      const okW = prog.scorableCount ? Math.round((prog.mastered / prog.scorableCount) * 100) : 0;
      const badW = prog.scorableCount ? Math.round((prog.wrong / prog.scorableCount) * 100) : 0;
      return el("div", { class: `dual-bar${tall ? " is-tall" : ""}` }, [
        el("i", { class: "bar-ok", style: `width:${okW}%` }),
        el("i", { class: "bar-bad", style: `width:${badW}%` }),
      ]);
    }

    // ========== 第一梯队 · 必刷主线（独立主容器 + 独立总覆盖进度条） ==========
    const tier1Sec = el("section", { class: "tier-section tier-primary", "aria-label": "第一梯队：必刷主线" });
    const t1Pct = Math.round(t1Prog.coverRate * 100);
    tier1Sec.appendChild(
      el("div", { class: "tier-header" }, [
        el("div", { class: "tier-header-main" }, [
          el("div", { class: "tier-kicker-row" }, [
            el("span", { class: "tier-pill is-primary", text: "第一梯队 · 必刷主线" }),
            el("span", { class: "tier-count-pill", text: `共 ${t1Prog.totalCount} 题` }),
          ]),
          el("h2", { class: "tier-title", text: "必刷主线：浙大真题全 7 章 + 重点章 Ch3/4/5 408" }),
          el("p", {
            class: "tier-desc",
            text: "紧扣 70 选择 + 30 非选择大题结构：优先刷透浙大计院真题/作业与链路、网络、传输三章 408 核心题。",
          }),
        ]),
        el("div", { class: "tier-progress-box" }, [
          el("div", { class: "tier-progress-meta" }, [
            el("span", { class: "tier-progress-label", text: "主线覆盖（去重）" }),
            el("strong", { class: "tier-progress-val", text: `${t1Prog.covered}/${t1Prog.scorableCount} · ${t1Pct}%` }),
          ]),
          buildDualBar(t1Prog, true),
          el("div", { class: "tier-progress-sub" }, [
            el("span", { text: `掌握 ${t1Prog.mastered}` }),
            el("span", { text: t1Prog.wrong ? `待清错题 ${t1Prog.wrong}` : "错题 0" }),
          ]),
        ]),
      ])
    );

    // ① 浙大真题与题库全 7 章（339 题）
    const zjuAll = tierData.tier1.zju.questions;
    const zjuProg = tierData.tier1.zju.progress;
    const zjuAuto = zjuAll.filter((q) => q.isAuto).length;
    const zjuSub = el("div", { class: "tier-subblock" }, [
      el("div", { class: "tier-subhead" }, [
        el("h3", { class: "tier-subtitle", text: `① 浙大真题与题库 · 全 7 章（${zjuAll.length} 题）` }),
        el("span", {
          class: "tier-submeta",
          text: `已覆盖 ${zjuProg.covered}/${zjuProg.scorableCount}（${Math.round(zjuProg.coverRate * 100)}%） · 含 ${zjuAuto} 道自动判分题`,
        }),
      ]),
    ]);

    const zjuCard = el("div", { class: "card tier1-zju-card" });
    const zjuTop = el("div", { class: "tier1-zju-top" }, [
      el("div", { class: "tier1-zju-info" }, [
        el("div", { class: "tier1-zju-title", text: "浙大计院核心题库（LKJ100 / 许海涛 / 陆魁军 / 韩劲松 / 历年真题 / SDN）" }),
        el("p", {
          class: "tier1-zju-sub",
          text: "原卷保留全部题号，混合练习自动去重。",
        }),
        buildDualBar(zjuProg, false),
      ]),
      el("div", { class: "actions tier1-zju-actions" }, [
        el("a", { href: zjuPracticeHash("lkj100"), class: "btn primary small", text: "⚡ 刷 LKJ 英文百题" }),
        el("a", { href: zjuHash(), class: "btn small", text: "进入浙大专区" }),
        el("a", { href: examHash({ preset: "zju40" }), class: "btn small ghost", text: "40 题英文模考" }),
      ]),
    ]);

    const zjuChRow = el("div", { class: "zju-quick-row" }, [
      el("span", { class: "zju-quick-label", text: "按章直达" }),
      el(
        "div",
        { class: "zju-quick-chips" },
        tierData.tier1.zju.byChapter.map(({ chapter: ch, progress: zp }) =>
          el("a", {
            href: chapterHash(ch.id, { pool: "zju" }),
            class: `zju-quick-chip${zp.passed ? " is-done" : ""}`,
            title: `第 ${ch.id} 章 ${ch.titleZh} 浙大必刷：已覆盖 ${zp.covered}/${zp.scorableCount}`,
          }, [
            el("span", { class: "zju-chip-ch", text: `Ch${ch.id} ${ch.titleZh}` }),
            el("span", { class: "zju-chip-cnt", text: `${zp.covered}/${zp.scorableCount}` }),
          ])
        )
      ),
    ]);

    const zjuBankRow = el("div", { class: "zju-quick-row" }, [
      el("span", { class: "zju-quick-label", text: "套卷直达" }),
      el(
        "div",
        { class: "zju-quick-chips" },
        (dataset.zjuBanks || []).map((bank) => {
          const bp = getBankProgress(bank);
          return el("a", {
            href: zjuHash(bank.id),
            class: `zju-quick-chip is-bank${bp.passed ? " is-done" : ""}`,
            title: `${bank.title}：已覆盖 ${bp.covered}/${bp.total}`,
          }, [
            el("span", { class: "zju-chip-ch", text: bank.shortTitle }),
            el("span", { class: "zju-chip-cnt", text: `${bank.totalCount}题` }),
          ]);
        })
      ),
    ]);

    zjuCard.append(zjuTop, zjuChRow, zjuBankRow);
    zjuSub.appendChild(zjuCard);
    tier1Sec.appendChild(zjuSub);

    // ② 重点章 408 必刷
    const t1CoreProg = tierData.tier1.coreProgress;
    const coreSub = el("div", { class: "tier-subblock" }, [
      el("div", { class: "tier-subhead" }, [
        el("h3", { class: "tier-subtitle", text: `② 重点章 408 必刷 · Ch3 / Ch4 / Ch5（${t1CoreProg.totalCount} 题）` }),
        el("span", {
          class: "tier-submeta",
          text: `已覆盖 ${t1CoreProg.covered}/${t1CoreProg.scorableCount}（${Math.round(t1CoreProg.coverRate * 100)}%） · 70+30 大题绝对核心`,
        }),
      ]),
    ]);

    const t1Grid = el("div", { class: "chapter-cards-grid tier1-grid" });
    for (const { chapter: ch, pool, zjuCount } of tierData.tier1.coreChapters) {
      const p = pool.progress;
      const studied = store.isChapterStudied(ch.id);
      const guide = getChapterGuide(ch.id);
      const card = el("article", { class: `card chapter-card is-tier1-card${studied ? " is-completed" : ""}` });

      const doneBtn = el("button", {
        type: "button",
        class: `chapter-done-btn${studied ? " is-done" : ""}`,
        text: studied ? "✓ 已学" : "标为已学",
      });
      doneBtn.addEventListener("click", () => {
        store.toggleChapterStudied(ch.id);
        draw();
      }, { signal });

      card.append(
        el("div", { class: "chapter-card-top" }, [
          el("div", { class: "chapter-card-pills" }, [
            el("span", { class: `chapter-no-pill${p.passed ? " is-ok-pill" : ""}`, text: `Ch ${ch.id}` }),
            el("span", { class: "chapter-weight-tag is-hot", text: guide.weightLabel }),
          ]),
          doneBtn,
        ]),
        el("a", { href: chapterHash(ch.id, { pool: "core" }), class: "chapter-card-title-link" }, [
          el("h3", { class: "chapter-card-zh", text: `第 ${ch.id} 章 · ${ch.titleZh}` }),
          el("p", { class: "chapter-card-en", text: `408 必刷 ${p.totalCount} 题 · 本章另含浙大 ${zjuCount} 题` }),
        ]),
        el("div", { class: "chapter-card-prog" }, [
          buildDualBar(p, false),
          el("div", { class: "chapter-card-meta" }, [
            el("span", { class: p.passed ? "is-ok" : "", text: `掌握 ${p.mastered}/${p.scorableCount}` }),
            el("span", { text: `覆盖 ${Math.round(p.coverRate * 100)}%` }),
          ]),
        ])
      );

      const actRow = el("div", { class: "chapter-card-actions" }, [
        el("a", { href: practiceHash(ch.id, { pool: "core" }), class: "btn small primary", text: "刷 408 必刷" }),
        el("a", { href: chapterHash(ch.id), class: "btn small", text: "本章题单" }),
        el("a", { href: notesHash(ch.id), class: "btn small obsidian-ghost", text: "笔记" }),
      ]);
      if (p.wrong > 0) {
        actRow.appendChild(
          el("a", {
            href: queueHash({ mode: "wrong", ch: ch.id, fresh: "1" }),
            class: "badge bad chapter-wrong-link",
            text: `错 ${p.wrong}`,
          })
        );
      }
      card.appendChild(actRow);
      t1Grid.appendChild(card);
    }
    coreSub.appendChild(t1Grid);
    tier1Sec.appendChild(coreSub);

    // ========== 第二梯队 · 拓展加练池（独立次级容器，独立计数不混入主线） ==========
    const tier2Sec = el("section", { class: "tier-section tier-secondary", "aria-label": "第二梯队：拓展加练池" });
    const t2Pct = Math.round(t2Prog.coverRate * 100);
    tier2Sec.appendChild(
      el("div", { class: "tier-header" }, [
        el("div", { class: "tier-header-main" }, [
          el("div", { class: "tier-kicker-row" }, [
            el("span", { class: "tier-pill is-secondary", text: "第二梯队 · 拓展加练池" }),
            el("span", { class: "tier-count-pill is-muted", text: `共 ${t2Prog.totalCount} 题 · 独立计数` }),
          ]),
          el("h2", { class: "tier-title is-secondary", text: "非重点章 408 常规题与第 7 章补充题（按薄弱点选刷）" }),
          el("p", {
            class: "tier-desc",
            text: "进度完全独立，不计入第一梯队必刷主线；这些章节的浙大真题已全部归入上方第一梯队。",
          }),
        ]),
        el("div", { class: "tier-progress-box is-secondary" }, [
          el("div", { class: "tier-progress-meta" }, [
            el("span", { class: "tier-progress-label", text: "拓展池覆盖（不混入主线）" }),
            el("strong", { class: "tier-progress-val", text: `${t2Prog.covered}/${t2Prog.scorableCount} · ${t2Pct}%` }),
          ]),
          buildDualBar(t2Prog, false),
        ]),
      ])
    );

    const t2Grid = el("div", { class: "chapter-cards-grid tier2-grid" });
    for (const { chapter: ch, pool, zjuCount } of tierData.tier2.coreChapters) {
      const p = pool.progress;
      const studied = store.isChapterStudied(ch.id);
      const card = el("article", { class: `card chapter-card is-tier2-card${studied ? " is-completed" : ""}` });

      const doneBtn = el("button", {
        type: "button",
        class: `chapter-done-btn${studied ? " is-done" : ""}`,
        text: studied ? "✓ 已学" : "标为已学",
      });
      doneBtn.addEventListener("click", () => {
        store.toggleChapterStudied(ch.id);
        draw();
      }, { signal });

      card.append(
        el("div", { class: "chapter-card-top" }, [
          el("div", { class: "chapter-card-pills" }, [
            el("span", { class: `chapter-no-pill${p.passed ? " is-ok-pill" : ""}`, text: `Ch ${ch.id}` }),
            el("span", { class: "badge", text: ch.id === 7 ? "补充选刷" : "拓展选刷" }),
          ]),
          doneBtn,
        ]),
        el("a", { href: chapterHash(ch.id, { pool: "core" }), class: "chapter-card-title-link" }, [
          el("h3", { class: "chapter-card-zh", text: `第 ${ch.id} 章 · ${ch.titleZh}` }),
          el("p", {
            class: "chapter-card-en",
            text: `${pool.title} ${p.totalCount} 题 · 本章浙大 ${zjuCount} 题在第一梯队`,
          }),
        ]),
        el("div", { class: "chapter-card-prog" }, [
          buildDualBar(p, false),
          el("div", { class: "chapter-card-meta" }, [
            el("span", { class: p.passed ? "is-ok" : "", text: `掌握 ${p.mastered}/${p.scorableCount}` }),
            el("span", { text: `覆盖 ${Math.round(p.coverRate * 100)}%` }),
          ]),
        ]),
        el("div", { class: "chapter-card-actions" }, [
          el("a", { href: practiceHash(ch.id, { pool: "core" }), class: "btn small", text: ch.id === 7 ? "选刷补充" : "选刷 408" }),
          el("a", { href: chapterHash(ch.id, { pool: "core" }), class: "btn small ghost", text: "题单" }),
          el("a", { href: notesHash(ch.id), class: "btn small obsidian-ghost", text: "笔记" }),
        ])
      );
      t2Grid.appendChild(card);
    }
    tier2Sec.appendChild(t2Grid);

    const totalDisputed = dataset.questions.filter((q) => q.disputed).length;

    // 底部简洁状态条
    const footCard = el("section", { class: "card records-bar-card" }, [
      el("div", { class: "records-bar-info" }, [
        el("span", {
          class: "sprint-meta-text",
          text: `全站 ${dataset.questions.length} 题（第一梯队 ${t1Prog.totalCount} 题 + 第二梯队 ${t2Prog.totalCount} 题，${totalDisputed} 道争议题不计分） · 同步：${store.getSyncStatus()}`,
        }),
      ]),
      el("div", { class: "actions", style: "margin-top:0" }, [
        el("a", { href: "#/settings", class: "btn small ghost", text: "同步与备份" }),
        el("a", { href: "../docs/来源与边界.md", target: "_blank", rel: "noopener", class: "btn small ghost", text: "来源说明 ↗" }),
      ]),
    ]);

    container.replaceChildren(...[hero, banner, tier1Sec, tier2Sec, footCard].filter(Boolean));
  }

  draw();
  window.addEventListener("cn-exercises:changed", draw, { signal });
  window.addEventListener("cn-exercises:sync-status", draw, { signal });
  return () => controller.abort();
}

/* ---------- 2. 章节概览与双视图题单（#/ch/:chapterId） ---------- */

function renderChapter(container, route, dataset) {
  const chapter = dataset.chapterMap.get(Number(route.chapterId));
  if (!chapter) {
    container.replaceChildren(el('p', { class: 'empty', text: '未找到该章节。' }));
    return () => {};
  }
  return renderCatalog(container, route, dataset, chapter, null);
}

function renderZjuHub(container, route, dataset) {
  const bank = dataset.zjuBankMap.get(route.bankId);
  if (route.bankId && !bank) {
    container.replaceChildren(el('p', { class: 'empty', text: '未找到该题库。' }));
    return () => {};
  }
  return renderCatalog(container, route, dataset, null, bank);
}

// Both catalogues share the same filtered list. No refetch by topic on launch.
function renderCatalog(container, route, dataset, chapter, bank) {
  const controller = new AbortController();
  const { signal } = controller;
  const base = chapter?.questions || bank?.questions || dataset.zjuQuestions;
  const title = chapter ? `第 ${chapter.id} 章 · ${chapter.titleZh}` : bank?.title || '浙大计院题库';
  const defaults = { pool: '', ch: '', kind: '', review: '', status: '', q: '', group: chapter ? 'topic' : 'section' };
  const state = { ...defaults };
  const params = route.params;
  const groups = chapter ? { topic: '按考点', section: '按来源' } : { section: '按原卷', chapter: '按章节', topic: '按考点' };
  const status = { '': '全部状态', unanswered: '未作答', wrong: '错题', starred: '已收藏', disputed: '有争议', correct: '已掌握' };
  const reviews = { '': '全部审核', verified: '结论成立', qualified: '附前提', corrected: '已勘误', disputed: '有争议' };
  const practice = uniquePractice(base);
  const poolRows = chapter ? { '': practice, zju: practice.filter(q => q.isZjuBank),
    core: practice.filter(q => !q.isZjuBank) } : null;
  const pools = chapter ? { '': `全部 ${practice.length}`, zju: `浙大 ${poolRows.zju.length}`,
    core: `${chapter.id === 7 ? '补充' : '408'} ${poolRows.core.length}` } : null;
  const chapters = { '': '全部章节', ...Object.fromEntries(dataset.chapters.map(c => [c.id, c.titleZh])) };
  const kindsMenu = { '': '全部题型', ...kinds };
  for (const [key, options] of Object.entries({ group: groups, status, review: reviews, kind: kindsMenu, pool: pools, ch: chapter ? null : chapters })) {
    if (options && Object.hasOwn(options, params[key])) state[key] = params[key];
  }
  state.q = params.q || '';
  const currentHref = () => {
    const args = Object.fromEntries(Object.entries(state).filter(([key, val]) => val !== defaults[key]));
    return chapter ? chapterHash(chapter.id, args) : zjuHash(bank?.id, args);
  };
  const head = el('section', { class: 'card catalog-head' });
  const progress = el('span', { class: 'catalog-progress' });
  const heading = el('div', { class: 'catalog-title' }, [
    el('a', { href: bank ? zjuHash() : '#/', 'aria-label': '返回', text: '←' }),
    el('h1', { text: title }), progress,
  ]);
  if (chapter) {
    const studied = el('button', { class: 'btn small ghost', type: 'button' });
    const syncStudy = () => { studied.textContent = store.isChapterStudied(chapter.id) ? '✓ 已学' : '标为已学'; };
    studied.addEventListener('click', () => { store.toggleChapterStudied(chapter.id); syncStudy(); }, { signal });
    syncStudy();
    heading.append(studied);
  } else {
    heading.append(el('a', { href: examHash({ preset: 'zju40' }), class: 'btn small', text: '英文模考' }));
  }
  head.append(heading);
  if (chapter) {
    head.append(el('details', { class: 'catalog-guide' }, [el('summary', { text: '复习建议与笔记' }), buildChapterLearnCard(chapter, signal)]));
  } else if (!bank) {
    const links = el('nav', { class: 'bank-links', 'aria-label': '浙大套卷' });
    for (const b of dataset.zjuBanks) links.append(el('a', { href: zjuHash(b.id), text: `${b.shortTitle} ${b.totalCount}` }));
    head.append(links);
  }
  const controls = el('div', { class: 'catalog-controls' });
  function update(key, value) {
    state[key] = value;
    history.replaceState(history.state, '', currentHref());
    draw();
  }
  function segment(key, name, options) {
    const wrap = el('div', { class: 'seg', role: 'group', 'aria-label': name });
    for (const [value, text] of Object.entries(options)) {
      const b = el('button', { type: 'button', text, 'aria-pressed': String(state[key] === value) });
      b.addEventListener('click', () => {
        for (const item of wrap.children) item.setAttribute('aria-pressed', String(b === item));
        update(key, value);
      }, { signal });
      wrap.append(b);
    }
    return wrap;
  }
  function select(key, label, options) {
    const node = el('select', { class: 'select', 'aria-label': label });
    for (const [value, text] of Object.entries(options)) node.add(new Option(text, value, false, value === state[key]));
    node.addEventListener('change', () => update(key, node.value), { signal });
    return node;
  }
  const launch = el('button', { type: 'button', class: 'btn small primary launch-filtered-btn' });
  const search = el('input', { type: 'search', class: 'setting-input', placeholder: '题号、题干或考点', 'aria-label': '筛选题目', value: state.q });
  search.addEventListener('input', () => update('q', search.value), { signal });
  if (pools) controls.append(segment('pool', '题库分区', pools));
  controls.append(segment('group', '分组方式', groups), launch);
  const filters = el('div', { class: 'catalog-filters' }, [
    select('kind', '题型筛选', kindsMenu), select('status', '作答状态', status),
    chapter ? select('review', '审核结论', reviews) : select('ch', '按章节筛选', chapters), search,
  ]);
  head.append(controls, filters);
  const lists = el('div', { class: 'chapter-lists' });
  container.replaceChildren(head, lists);
  const folded = new Map();
  let matched = [];
  let listController;
  function start(items, index = 0) {
    if (!items.length) return;
    const hash = createCustomQueue(title, items.map(q => q.id), {
      backHref: currentHref(), blind: ['wrong', 'starred'].includes(state.status), index,
    });
    navigate(hash);
  }
  launch.addEventListener('click', () => start(matched), { signal });
  function draw() {
    listController?.abort();
    listController = new AbortController();
    const rowSignal = listController.signal;
    const originals = !chapter && state.group === 'section';
    const p = getBankProgress({ questions: originals && bank ? base : poolRows?.[state.pool] || practice });
    progress.textContent = `已答 ${p.covered} / ${p.total}`;
    const filtered = filterCatalog(base, state, store.getStatus, store.isStarred);
    // Original papers retain all occurrences. A mixed drill shows only what it will ask.
    const rows = originals && bank ? filtered : uniquePractice(filtered);
    const byGroup = new Map();
    for (const q of rows) {
      const byTopic = state.group === 'topic';
      const key = byTopic ? `${q.noteChapter}::${q.groupTitle}` : state.group === 'chapter' ? q.noteChapter
        : chapter ? q.chapterSectionId : `${q.bankId}::${q.sourceSection}`;
      if (!byGroup.has(key)) byGroup.set(key, []);
      byGroup.get(key).push(q);
    }
    const ordered = [...byGroup.values()];
    if (state.group === 'chapter') ordered.sort((a,b) => a[0].noteChapter - b[0].noteChapter);
    matched = ordered.flat().filter(q => !q.unavailable);
    launch.disabled = !matched.length;
    launch.textContent = `连刷 ${matched.length} 题`;
    lists.replaceChildren();
    if (!rows.length) lists.append(el('p', { class: 'card empty', text: '没有符合条件的题目' }));
    for (const items of ordered) {
      const first = items[0];
      const byTopic = state.group === 'topic';
      const name = byTopic ? first.groupTitle : state.group === 'chapter' ? `第 ${first.noteChapter} 章 · ${first.chapterTitle}`
        : chapter ? first.chapterSectionTitle : bank ? first.sectionTitle : `${first.bankTitle} · ${first.sectionTitle}`;
      const key = `${state.group}::${first.noteChapter}::${name}`;
      const fold = el('details', { class: 'card section-fold-card', open: !folded.get(key) });
      fold.addEventListener('toggle', () => folded.set(key, !fold.open), { signal: rowSignal });
      const playable = items.filter(q => !q.unavailable);
      const btn = el('button', { type: 'button', class: 'btn small ghost', disabled: !playable.length,
        text: byTopic ? '专项刷题' : '连刷本组' });
      btn.addEventListener('click', e => { e.preventDefault(); start(playable); }, { signal: rowSignal });
      const summary = el('summary', {}, [el('span', { class: 'section-fold-title', text: name }),
        el('span', { class: 'catalog-count', text: `${playable.length} 题` })]);
      if (byTopic && items.every(q => q.primaryTopic === first.primaryTopic)) {
        summary.append(el('a', { href: notesHash(first.noteChapter, { section: headingSlug(first.primaryTopic) }), text: '笔记' }));
      } else if (state.group === 'chapter') summary.append(el('a', { href: notesHash(first.noteChapter), text: '笔记' }));
      summary.append(btn);
      const ul = el('ul', { class: 'qlist section-fold-body' });
      const terms = state.q.toLowerCase().split(/\s+/).filter(Boolean);
      for (const q of items) {
        const row = buildQuestionRow(q, { terms, fromChapter: !!chapter, signal: rowSignal });
        row.querySelector('.qitem').addEventListener('click', e => {
          if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || q.unavailable) return;
          e.preventDefault();
          const queue = originals ? playable : matched;
          start(queue, queue.indexOf(q));
        }, { signal: rowSignal });
        ul.append(row);
      }
      fold.append(summary, ul);
      lists.append(fold);
    }
  }
  draw();
  window.addEventListener('cn-exercises:changed', draw, { signal });
  return () => { controller.abort(); listController?.abort(); };
}


/* ---------- 3. 考点专项视图（#/topic/:chapterId/:topic） ---------- */

function renderTopicView(container, route, dataset) {
  const chId = Number(route.chapterId);
  const topic = route.topic || "";
  const items = uniquePractice(dataset.questions.filter((q) => q.noteChapter === chId && q.topicTitles.includes(topic)));
  const chapter = dataset.chapterMap.get(chId);

  const head = el("section", { class: "card" }, [
    el("div", { class: "crumbs" }, [
      el("a", { href: chapterHash(chId), text: `← 第 ${chId} 章 · ${chapter?.titleZh || ""}` }),
    ]),
    el("h1", { text: `考点：${topic}` }),
    el("p", { class: "sub", text: `共关联 ${items.length} 道题目` }),
    el("div", { class: "actions" }, [
      items.length
        ? el("a", { href: queueHash({ mode: "topic", ch: chId, topic, fresh: "1" }), class: "btn primary", text: `⚡ 连续刷本考点（${items.length} 题）` })
        : null,
      el("a", { href: notesHash(chId, { section: headingSlug(topic) }), class: "btn obsidian-btn", text: "📓 阅读本节笔记" }),
    ].filter(Boolean)),
  ]);

  const listCard = el("section", { class: "card" });
  if (!items.length) {
    listCard.appendChild(el("p", { class: "empty", text: "暂无关联题目。" }));
  } else {
    const ul = el("ul", { class: "qlist" });
    items.forEach((q) => ul.appendChild(buildQuestionRow(q)));
    listCard.appendChild(ul);
  }
  container.replaceChildren(head, listCard);
  return () => {};
}

/* ---------- 4. 错题库（#/wrong） ---------- */

function renderWrong(container, dataset) {
  const controller = new AbortController();
  const { signal } = controller;
  let chFilter = 0;

  function draw() {
    const allWrong = store.wrongQuestions();
    const list = chFilter ? allWrong.filter((q) => q.noteChapter === chFilter) : allWrong;
    const playableCount = list.filter(q => !q.unavailable).length;

    const head = el("section", { class: "card" }, [
      el("div", { class: "chapter-hero-row" }, [
        el("div", {}, [
          el("h1", { text: "错题库" }),
          el("p", { class: "sub", style: "margin-bottom:0", text: `共 ${allWrong.length} 道错题 · 重做时自动启用盲答防剧透` }),
        ]),
        playableCount
          ? el("a", {
              href: queueHash({ mode: "wrong", ...(chFilter ? { ch: chFilter } : {}), fresh: "1" }),
              class: "btn primary",
              text: `⚡ 盲答重刷（${playableCount} 题）`,
            })
          : null,
      ].filter(Boolean)),
    ]);

    const chips = el("div", { class: "chips", style: "margin-top:14px" });
    const addChip = (id, label) => {
      const b = el("button", { type: "button", class: "chip", "aria-pressed": String(chFilter === id), text: label });
      b.addEventListener("click", () => {
        chFilter = id;
        draw();
      }, { signal });
      chips.appendChild(b);
    };
    addChip(0, `全部 (${allWrong.length})`);
    for (const ch of dataset.chapters) {
      const cnt = allWrong.filter((q) => q.noteChapter === ch.id).length;
      if (cnt > 0) addChip(ch.id, `第 ${ch.id} 章 (${cnt})`);
    }
    head.appendChild(chips);

    const body = el("section", { class: "card" });
    if (!list.length) {
      body.appendChild(el("p", { class: "empty", text: "暂无错题，保持状态继续推进！" }));
    } else {
      const ul = el("ul", { class: "qlist" });
      list.forEach((q) => ul.appendChild(buildQuestionRow(q, { showChapter: true, signal })));
      body.appendChild(ul);
    }

    container.replaceChildren(head, body);
  }

  draw();
  window.addEventListener("cn-exercises:changed", draw, { signal });
  return () => controller.abort();
}

/* ---------- 5. 收藏夹 & 知识点笔记墙 & Obsidian MD 导出（#/favorites） ---------- */

function buildObsidianMarkdownExport(dataset) {
  const lines = [
    `# 计算机网络错题与知识点整理`,
    ``,
    `> [!info] 导出信息`,
    `> - 导出时间：${new Date().toLocaleString("zh-CN")}`,
    `> - 来源：CN 练习站`,
    ``,
  ];

  const wrongIds = new Set(store.wrongQuestions().map((q) => q.id));
  const starred = store.starredQuestions();
  const noteEntries = new Map(store.allSavedNotes().map((e) => [e.questionId, e.items]));
  const ids = [...new Set([...starred.map((q) => q.id), ...wrongIds, ...noteEntries.keys()])];
  const qs = ids.map((id) => dataset.byId.get(id)).filter(Boolean);
  qs.sort((a, b) => a.noteChapter - b.noteChapter || a.sourceOrdinal - b.sourceOrdinal);

  for (const ch of dataset.chapters) {
    const chQs = qs.filter((q) => q.noteChapter === ch.id);
    if (!chQs.length) continue;
    lines.push(`## 第 ${ch.id} 章 · ${ch.titleZh}`, ``);
    for (const q of chQs) {
      const tags = [];
      if (wrongIds.has(q.id)) tags.push("错题");
      if (store.isStarred(q.id)) tags.push("收藏");
      lines.push(`### ${q.sourceLabel}（${q.id}）${tags.length ? ` · ${tags.join(" / ")}` : ""}`);
      if (q.primaryTopic) lines.push(`- 对应笔记：[[${ch.noteName}#${q.noteHeadingAnchor || q.primaryTopic}]]`);
      lines.push(`- 题干：${q.stemText}`);
      if (q.isAuto && q.answer) lines.push(`- 参考答案：${q.answer}`);
      if (q.review?.answerLabel) lines.push(`- 复核结论：${q.review.answerLabel}`);
      const notes = noteEntries.get(q.id) || [];
      if (notes.length) {
        lines.push(`> [!tip] 收藏知识点`);
        notes.forEach((n) => lines.push(`> - ${n.text}`));
      }
      lines.push(``);
    }
  }
  return lines.join("\n");
}

function renderFavorites(container, dataset) {
  const controller = new AbortController();
  const { signal } = controller;
  let tab = "questions";
  let chFilter = 0;

  function draw() {
    const starred = store.starredQuestions();
    const filtered = chFilter ? starred.filter((q) => q.noteChapter === chFilter) : starred;
    const playableCount = filtered.filter(q => !q.unavailable).length;
    const savedNotesAll = store
      .allSavedNotes()
      .map((entry) => ({ ...entry, question: dataset.byId.get(entry.questionId) }))
      .filter((e) => e.question && (!chFilter || e.question.noteChapter === chFilter));

    const exportBtn = el("button", { type: "button", class: "btn small obsidian-btn", text: "⬇ 导出 Obsidian 笔记 (.md)" });
    exportBtn.addEventListener("click", () => {
      const md = buildObsidianMarkdownExport(dataset);
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `CN-错题与知识点-${store.localDateKey()}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("已导出 Obsidian 兼容 Markdown");
    }, { signal });

    const head = el("section", { class: "card" }, [
      el("div", { class: "chapter-hero-row" }, [
        el("div", {}, [
          el("h1", { text: "收藏夹与知识点本" }),
          el("p", {
            class: "sub",
            style: "margin-bottom:0",
            text: `已收藏 ${starred.length} 题 · 累计 ${store.allSavedNotes().reduce((s, e) => s + e.items.length, 0)} 条知识点`,
          }),
        ]),
        el("div", { class: "actions", style: "margin-top:0" }, [
          playableCount
            ? el("a", {
                href: queueHash({ mode: "favorites", ...(chFilter ? { ch: chFilter } : {}), fresh: "1" }),
                class: "btn primary small",
                text: `⚡ 盲答连刷（${playableCount} 题）`,
              })
            : null,
          exportBtn,
        ].filter(Boolean)),
      ]),
    ]);

    const seg = el("div", { class: "seg", style: "margin-top:14px" });
    for (const [k, label] of [["questions", "收藏题目"], ["notes", "知识点笔记墙"]]) {
      const b = el("button", { type: "button", "aria-pressed": String(tab === k), text: label });
      b.addEventListener("click", () => {
        tab = k;
        draw();
      }, { signal });
      seg.appendChild(b);
    }

    const chips = el("div", { class: "chips", style: "margin-top:10px" });
    const addChip = (id, label) => {
      const b = el("button", { type: "button", class: "chip", "aria-pressed": String(chFilter === id), text: label });
      b.addEventListener("click", () => {
        chFilter = id;
        draw();
      }, { signal });
      chips.appendChild(b);
    };
    addChip(0, "全部章节");
    for (const ch of dataset.chapters) {
      addChip(ch.id, `第 ${ch.id} 章`);
    }
    head.append(seg, chips);

    const body = el("section", { class: "card" });
    if (tab === "questions") {
      if (!filtered.length) {
        body.appendChild(el("p", { class: "empty", text: "暂无收藏题目。在做题页点击「☆ 收藏」或在 AI 讲解/笔记中划词存入即可自动加入。" }));
      } else {
        const ul = el("ul", { class: "qlist" });
        filtered.forEach((q) => ul.appendChild(buildQuestionRow(q, { showChapter: true, showNotes: true, signal })));
        body.appendChild(ul);
      }
    } else {
      if (!savedNotesAll.length) {
        body.appendChild(el("p", { class: "empty", text: "暂无收藏的知识点。在 AI 讲解下点击「+ 存到本题」或划词保存即可收集到这里。" }));
      } else {
        const wall = el("div", { class: "notes-wall" });
        for (const entry of savedNotesAll) {
          const q = entry.question;
          const card = el("div", { class: "notes-wall-card" }, [
            el("a", {
              href: questionHash(q.id),
              class: "notes-wall-q",
              text: `第 ${q.noteChapter} 章 · ${q.sourceLabel}：${q.stemText.slice(0, 72)}`,
            }),
          ]);
          const ul = el("ul", { class: "saved-notes-list", style: "margin-top:8px" });
          for (const item of entry.items) {
            const del = el("button", { type: "button", class: "btn small ghost saved-note-del", text: "×" });
            del.addEventListener("click", () => {
              store.removeQuestionNote(q.id, item.id);
              showToast("已删除该知识点");
            }, { signal });
            ul.appendChild(
              el("li", { class: "saved-note-item" }, [
                el("span", { class: "saved-note-text", text: item.text }),
                del,
              ])
            );
          }
          card.appendChild(ul);
          wall.appendChild(card);
        }
        body.appendChild(wall);
      }
    }

    container.replaceChildren(head, body);
  }

  draw();
  window.addEventListener("cn-exercises:changed", draw, { signal });
  return () => controller.abort();
}

/* ---------- 6. 全库搜索页（#/search?q=...） ---------- */

function renderSearch(container, route, dataset) {
  const controller = new AbortController();
  const { signal } = controller;
  let query = route.params.q || "";
  let chFilter = route.params.ch && /^[1-7]$/.test(String(route.params.ch)) ? String(route.params.ch) : "all";

  function draw() {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = terms.length
      ? dataset.questions.filter(
          (q) =>
            (chFilter === "all" || q.noteChapter === Number(chFilter)) &&
            terms.every((t) => q.searchHaystack.includes(t))
        )
      : [];

    const head = el("section", { class: "card" }, [
      el("h1", { text: query ? `搜索：${query}` : "全库搜索" }),
      el("p", { class: "sub", text: terms.length ? `共匹配 ${matches.length} 道题目` : "输入关键词（支持空格分隔多词，如 TCP 拥塞）" }),
    ]);

    const bar = el("div", { class: "filters" });
    const input = el("input", {
      type: "search",
      class: "setting-input",
      style: "max-width:340px",
      placeholder: "搜索题干、选项、考点或题号…",
      value: query,
    });
    const sel = el("select", { class: "select" });
    sel.innerHTML = `<option value="all">全部 7 章</option>${dataset.chapters.map((c) => `<option value="${c.id}">第 ${c.id} 章 · ${c.titleZh}</option>`).join("")}`;
    sel.value = chFilter;
    const goBtn = el("button", { type: "button", class: "btn primary small", text: "搜索" });

    const currentSearchHash = (nextQ, nextCh) => buildHash("#/search", {
      ...(nextQ ? { q: nextQ } : {}),
      ...(nextCh !== "all" ? { ch: nextCh } : {}),
    });

    const trigger = () => {
      const nextQuery = input.value.trim();
      const nextHash = currentSearchHash(nextQuery, chFilter);
      if (nextHash === location.hash) {
        query = nextQuery;
        draw();
      } else {
        // 由路由重新挂载当前搜索页，绝不在 navigate 后调用已中止 signal 的旧 draw()
        navigate(nextHash, { replace: true });
      }
    };
    goBtn.addEventListener("click", trigger, { signal });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); trigger(); } }, { signal });
    sel.addEventListener("change", () => {
      chFilter = sel.value;
      const nextUrl = new URL(location.href);
      nextUrl.hash = currentSearchHash(query, chFilter);
      history.replaceState(null, "", nextUrl);
      draw();
    }, { signal });

    bar.append(input, sel, goBtn);
    if (matches.length) {
      const queueBtn = el("button", { type: "button", class: "btn small", text: `连刷这 ${matches.length} 题 →` });
      queueBtn.addEventListener("click", () => {
        navigate(createCustomQueue(`搜索「${query}」`, matches.map((q) => q.id), { backHref: currentSearchHash(query, chFilter) }));
      }, { signal });
      bar.appendChild(queueBtn);
    }
    head.appendChild(bar);

    const listCard = el("section", { class: "card" });
    if (!terms.length) {
      listCard.appendChild(el("p", { class: "empty", text: "按 Ctrl+K 还可同时检索本地 Obsidian 笔记全文。" }));
    } else if (!matches.length) {
      listCard.appendChild(el("p", { class: "empty", text: "未找到匹配题目，换个关键词试试。" }));
    } else {
      const ul = el("ul", { class: "qlist" });
      matches.slice(0, 120).forEach((q) => ul.appendChild(buildQuestionRow(q, { terms, showChapter: true, signal })));
      listCard.appendChild(ul);
      if (matches.length > 120) {
        listCard.appendChild(el("p", { class: "foot-note sub", text: `仅展示前 120 条，共 ${matches.length} 条；可点击上方「连刷」或增加关键词缩小范围。` }));
      }
    }

    container.replaceChildren(head, listCard);
  }

  draw();
  return () => controller.abort();
}

/* ---------- 7. 设置、跨设备同步与备份恢复（#/settings） ---------- */

function renderSettings(container) {
  const controller = new AbortController();
  const { signal } = controller;

  function draw() {
    const cfg = getSettings();
    const prefs = getPrefs();
    const detected = getDetectedNotesConfig();
    const connected = store.isSyncConnected();

    container.replaceChildren();

    // 卡片 1：GitHub 私有仓库同步
    const syncCard = el("section", { class: "card" });
    syncCard.append(
      el("h1", { text: "设置与跨设备同步" }),
      el("h2", { style: "margin-top:16px", text: "手机与电脑自动同步（GitHub 私有仓库）" }),
      el("p", { class: "sub", text: "连接同一私有仓库后自动合并作答、收藏、草稿、知识点与已学状态；令牌仅保存在本机浏览器，不上传仓库。" })
    );

    const form = el("form");
    const repoInput = el("input", { class: "setting-input", value: cfg.syncRepo || "dou307/cn-exercises-progress", required: true, autocomplete: "off" });
    const tokenInput = el("input", {
      class: "setting-input",
      type: "password",
      autocomplete: "off",
      placeholder: connected ? "已保存本机令牌（留空保留）" : "粘贴 Fine-grained Personal Access Token",
    });
    const sessionCheck = el("input", { type: "checkbox" });
    sessionCheck.checked = Boolean(cfg.syncTokenSessionOnly);
    const statusBox = el("p", { class: "notice", id: "settingsSyncStatus", role: "status", text: store.getSyncStatus() });

    const connectBtn = el("button", { type: "submit", class: "btn primary small", text: connected ? "保存并立即同步" : "连接并同步" });
    const disconnectBtn = el("button", { type: "button", class: "btn small", text: "断开此设备" });

    form.append(
      el("label", { class: "setting-field" }, [el("span", { text: "私有进度仓库" }), repoInput]),
      el("label", { class: "setting-field" }, [el("span", { text: "GitHub 访问令牌" }), tokenInput]),
      el("label", { class: "setting-check-row" }, [sessionCheck, el("span", { text: "仅本次标签页会话保存（公共电脑推荐勾选；默认本机持久化记住）" })]),
      statusBox,
      el("div", { class: "actions" }, [connectBtn, disconnectBtn])
    );

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      try {
        await store.connectSync({
          repository: repoInput.value,
          token: tokenInput.value,
          sessionOnly: sessionCheck.checked,
        });
        tokenInput.value = "";
        showToast("同步完成");
        draw();
      } catch (err) {
        statusBox.textContent = err.message || "同步失败";
      }
    }, { signal });

    disconnectBtn.addEventListener("click", () => {
      store.disconnectSync();
      showToast("已断开此设备同步");
      draw();
    }, { signal });

    const tokenHelp = el("details", { class: "plan-tip-fold", style: "margin-top:12px" }, [
      el("summary", { text: "首次如何创建令牌与冲突合并规则？" }),
      el("p", {
        class: "plan-ch-tip",
        html: `打开 <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener noreferrer">GitHub 令牌创建页 ↗</a>，Repository access 选 <strong>Only select repositories</strong> 并仅勾选 <code>cn-exercises-progress</code>，Permissions 中将 <strong>Contents</strong> 设为 <strong>Read and write</strong>，生成后粘贴到上方输入框即可。<br>冲突规则：作答历史逐条去重合并，每日作答数取较大值；同一题的收藏知识点按该题最近一次修改时间整体同步，建议在一台设备编辑同步后再到另一台设备编辑同一题的知识点。`,
      }),
    ]);

    syncCard.append(form, tokenHelp);

    // 卡片 2：本地 Obsidian 笔记服务
    const notesCard = el("section", { class: "card" });
    const redetectBtn = el("button", { type: "button", class: "btn small", text: "重新检测本机服务" });
    redetectBtn.addEventListener("click", async () => {
      const h = await checkNotesHealth(true);
      appState.notesOnline = h.available;
      appState.notesCount = h.fileCount;
      updateTopbarNotesPill();
      showToast(h.available ? `已直连 Obsidian（${h.fileCount} 篇笔记）` : "未检测到本机 127.0.0.1:8766 服务");
      draw();
    }, { signal });

    const vaultInput = el("input", { class: "setting-input", value: cfg.notesVault || "", placeholder: detected.vault || "例如 Obsidian（自动探测时可留空）" });
    const prefixInput = el("input", { class: "setting-input", value: cfg.notesPrefix || "", placeholder: detected.prefix || "例如 1大三秋冬/CN（自动探测时可留空）" });
    const saveNotesBtn = el("button", { type: "button", class: "btn small primary", text: "保存笔记配置" });
    saveNotesBtn.addEventListener("click", () => {
      saveSettings({ notesVault: vaultInput.value.trim(), notesPrefix: prefixInput.value.trim() });
      showToast("已保存 Obsidian 跳转配置");
    }, { signal });

    notesCard.append(
      el("h2", { text: "本地 Obsidian 笔记直连" }),
      el("p", {
        class: `notice ${appState.notesOnline ? "ok-notice" : ""}`,
        text: appState.notesOnline
          ? `已实时直连本机 Obsidian（库：${detected.vault || "已探测"} · 目录：${detected.prefix || "根目录"} · ${detected.fileCount} 篇笔记）`
          : "当前未连上本机服务（127.0.0.1:8766）。运行 .\\scripts\\start.ps1 或 .\\scripts\\install-autostart.ps1 后即可在线/本地直读笔记与 AI 讲解。",
      }),
      el("label", { class: "setting-field" }, [el("span", { text: "Obsidian 库名（留空自动探测）" }), vaultInput]),
      el("label", { class: "setting-field" }, [el("span", { text: "库内相对目录（留空自动探测）" }), prefixInput]),
      el("div", { class: "actions" }, [saveNotesBtn, redetectBtn])
    );

    // 卡片 3：刷题偏好
    const prefCard = el("section", { class: "card" });
    const instantCk = el("input", { type: "checkbox" });
    instantCk.checked = prefs.instantSubmit;
    instantCk.addEventListener("change", () => saveSettings({ instantSubmit: instantCk.checked }), { signal });

    const autoNextCk = el("input", { type: "checkbox" });
    autoNextCk.checked = prefs.autoNext;
    autoNextCk.addEventListener("change", () => saveSettings({ autoNext: autoNextCk.checked }), { signal });

    const autoStarWrongCk = el("input", { type: "checkbox" });
    autoStarWrongCk.checked = prefs.autoStarWrong;
    autoStarWrongCk.addEventListener("change", () => saveSettings({ autoStarWrong: autoStarWrongCk.checked }), { signal });

    const aiNotesCk = el("input", { type: "checkbox" });
    aiNotesCk.checked = prefs.aiUseNotes;
    aiNotesCk.addEventListener("change", () => saveSettings({ aiUseNotes: aiNotesCk.checked }), { signal });

    const goalInput = el("input", { type: "number", class: "setting-input", style: "max-width:140px", min: "1", max: "300", value: String(prefs.dailyGoal) });
    goalInput.addEventListener("change", () => {
      const n = Number.parseInt(goalInput.value, 10);
      if (Number.isFinite(n) && n >= 1 && n <= 300) {
        saveSettings({ dailyGoal: n });
        showToast(`已将保温日目标设为 ${n} 题`);
      }
    }, { signal });

    prefCard.append(
      el("h2", { text: "刷题偏好" }),
      el("label", { class: "setting-check-row" }, [instantCk, el("span", { text: "秒刷模式（点选单选选项立即判分）" })]),
      el("label", { class: "setting-check-row" }, [autoNextCk, el("span", { text: "答对后自动进入下一题" })]),
      el("label", { class: "setting-check-row" }, [autoStarWrongCk, el("span", { text: "做错自动收藏（答错或自评需要复习时加入收藏夹）" })]),
      el("label", { class: "setting-check-row" }, [aiNotesCk, el("span", { text: "AI 讲解默认结合本地 Obsidian 笔记小节" })]),
      el("label", { class: "setting-field" }, [el("span", { text: "全覆盖后的每日保温目标题量" }), goalInput])
    );

    // 卡片 4：JSON 备份与恢复 & 文档
    const backupCard = el("section", { class: "card" });
    const expBtn = el("button", { type: "button", class: "btn small", text: "下载 JSON 记录备份" });
    expBtn.addEventListener("click", () => {
      const payload = store.exportPayload();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `cn-exercises-${store.localDateKey()}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("已下载记录备份");
    }, { signal });

    const fileInput = el("input", { type: "file", accept: "application/json,.json", hidden: true });
    const impBtn = el("button", { type: "button", class: "btn small", text: "从 JSON 备份恢复（合并）" });
    impBtn.addEventListener("click", () => fileInput.click(), { signal });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        store.importPayload(parsed);
        showToast("记录已安全合并恢复");
        draw();
      } catch (err) {
        showToast(`恢复失败：${err.message || "文件格式无效"}`);
      }
    }, { signal });

    backupCard.append(
      el("h2", { text: "备份恢复与题库文档" }),
      el("div", { class: "actions" }, [expBtn, impBtn, fileInput]),
      el("div", { class: "chapter-sub-links", style: "margin-top:14px" }, [
        el("a", { href: "../docs/来源与边界.md", target: "_blank", rel: "noopener", text: "来源与边界 ↗" }),
        el("span", { text: " · " }),
        el("a", { href: "../docs/35道争议题原因与迁移核查.md", target: "_blank", rel: "noopener", text: "35 道争议题说明 ↗" }),
        el("span", { text: " · " }),
        el("a", { href: "../docs/48道争议题重点复核.md", target: "_blank", rel: "noopener", text: "48 题复核记录 ↗" }),
      ])
    );

    container.append(syncCard, notesCard, prefCard, backupCard);
  }

  draw();
  const onSyncStatus = (ev) => {
    const node = document.getElementById("settingsSyncStatus");
    if (node) node.textContent = ev.detail?.text || store.getSyncStatus();
  };
  window.addEventListener("cn-exercises:sync-status", onSyncStatus, { signal });
  return () => controller.abort();
}

/* ---------- 路由分发 ---------- */

function renderRoute() {
  const dataset = appState.dataset;
  if (!dataset) return;
  const version = ++appState.routeVersion;
  const route = parseHash(location.hash);

  appState.disposeView?.();
  appState.disposeView = null;
  setQuestionProgress(null);

  const isRailView =
    route.view === "practice" || route.view === "zju-practice" || route.view === "question" || route.view === "queue";
  if (!isRailView) hideRightRail();

  renderSidebar(route);
  const container = mainEl();
  if (!container) return;

  if (route.view === "home") appState.disposeView = renderHome(container, dataset);
  else if (route.view === "plan") appState.disposeView = renderPlanPage(container, dataset);
  else if (route.view === "notes") {
    appState.disposeView = renderNotesPage(container, route, dataset, {
      onHealthChange(h) {
        appState.notesOnline = Boolean(h?.available);
        appState.notesCount = Number(h?.fileCount) || 0;
        updateTopbarNotesPill();
        renderSidebar(parseHash(location.hash));
      },
    });
  } else if (route.view === "chapter") appState.disposeView = renderChapter(container, route, dataset);
  else if (route.view === "zju") appState.disposeView = renderZjuHub(container, route, dataset);
  else if (route.view === "practice") appState.disposeView = renderChapterPlayer(container, route, dataset);
  else if (route.view === "zju-practice") appState.disposeView = renderZjuPlayer(container, route, dataset);
  else if (route.view === "question") appState.disposeView = renderSingleQuestion(container, route, dataset);
  else if (route.view === "queue") appState.disposeView = renderQueuePlayer(container, route, dataset);
  else if (route.view === "topic") appState.disposeView = renderTopicView(container, route, dataset);
  else if (route.view === "wrong") appState.disposeView = renderWrong(container, dataset);
  else if (route.view === "favorites") appState.disposeView = renderFavorites(container, dataset);
  else if (route.view === "exam") appState.disposeView = renderExam(container, route, dataset);
  else if (route.view === "stats") appState.disposeView = renderStats(container, route, dataset);
  else if (route.view === "search") appState.disposeView = renderSearch(container, route, dataset);
  else if (route.view === "settings") appState.disposeView = renderSettings(container);
  else appState.disposeView = renderHome(container, dataset);

  if (version === appState.routeVersion) {
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

/* ---------- 应用启动 ---------- */

async function bootstrap() {
  loadSettings();
  applyLayoutPrefs();

  const themeBtn = document.getElementById("themeToggle");
  initTheme(themeBtn);

  // 顶栏按钮绑定
  document.getElementById("navToggle")?.addEventListener("click", () => {
    setNavDrawer(!document.body.classList.contains("nav-open"));
  });
  document.getElementById("tocToggle")?.addEventListener("click", () => {
    const open = !document.body.classList.contains("toc-open");
    document.body.classList.toggle("toc-open", open);
    document.getElementById("tocToggle")?.setAttribute("aria-expanded", String(open));
  });
  document.addEventListener("click", (e) => {
    if (document.body.classList.contains("nav-open") && !e.target.closest("#sidebar, #navToggle")) {
      setNavDrawer(false);
    }
    if (document.body.classList.contains("toc-open") && !e.target.closest("#questionToc, #tocToggle")) {
      document.body.classList.remove("toc-open");
      document.getElementById("tocToggle")?.setAttribute("aria-expanded", "false");
    }
  });

  const toggleSidebarCollapsed = () => {
    const next = !getPrefs().sidebarCollapsed;
    saveSettings({ sidebarCollapsed: next });
    applyLayoutPrefs();
  };
  const toggleFocusMode = () => {
    const next = !getPrefs().focusMode;
    saveSettings({ focusMode: next });
    applyLayoutPrefs();
    showToast(next ? "已进入专注模式（按 z 退出）" : "已退出专注模式");
  };

  document.getElementById("sidebarCollapseBtn")?.addEventListener("click", toggleSidebarCollapsed);
  document.getElementById("focusToggle")?.addEventListener("click", toggleFocusMode);
  document.getElementById("shortcutsBtn")?.addEventListener("click", openShortcutsHelp);

  document.getElementById("searchForm")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = (document.getElementById("searchInput")?.value || "").trim();
    navigate(buildHash("#/search", q ? { q } : {}));
  });

  // 加载题库与初始化存储
  try {
    appState.dataset = await loadDataset();
  } catch (err) {
    const container = mainEl();
    if (container) {
      container.replaceChildren(
        el("section", { class: "card" }, [
          el("h2", { text: "题库加载失败" }),
          el("p", { class: "sub", text: `${err.message || "网络或路径异常"}。本地预览请通过 .\\scripts\\start.ps1 启动 HTTP 服务打开。` }),
        ])
      );
    }
    return;
  }

  const warningBox = document.getElementById("storageWarning");
  store.initStore(appState.dataset, (msg) => {
    if (!warningBox) return;
    warningBox.hidden = !msg;
    warningBox.textContent = msg || "";
  });
  store.initSyncController();

  // 兼容旧版 ?q= / ?view= URL
  migrateLegacyQuery(appState.dataset.byId);

  // 初始化全局命令面板 & 快捷键
  appState.palette = initCommandPalette({
    getDataset: () => appState.dataset,
    onAction(action) {
      if (action === "toggle-theme") showToast(`外观已切换为：${cycleTheme(themeBtn)}`);
      else if (action === "toggle-focus") toggleFocusMode();
      else if (action === "toggle-instant") {
        const next = !getPrefs().instantSubmit;
        saveSettings({ instantSubmit: next });
        showToast(next ? "已开启秒刷模式" : "已关闭秒刷模式");
      } else if (action === "open-shortcuts") openShortcutsHelp();
    },
  });

  document.getElementById("cmdPaletteTrigger")?.addEventListener("click", () => appState.palette?.open());

  initShortcuts({
    onPalette: () => appState.palette?.open(),
    onTheme: () => showToast(`外观已切换为：${cycleTheme(themeBtn)}`),
    onFocus: toggleFocusMode,
    onSidebar: toggleSidebarCollapsed,
    onEscape: () => {
      setNavDrawer(false);
      document.body.classList.remove("toc-open");
      document.getElementById("tocToggle")?.setAttribute("aria-expanded", "false");
      appState.palette?.close();
    },
  });

  window.addEventListener("hashchange", renderRoute);
  window.addEventListener("cn-exercises:changed", () => renderSidebar(parseHash(location.hash)));

  // 立即渲染首屏，并行异步探测本机 Obsidian 服务
  renderRoute();
  checkNotesHealth(false).then((h) => {
    appState.notesOnline = Boolean(h.available);
    appState.notesCount = Number(h.fileCount) || 0;
    updateTopbarNotesPill();
    renderSidebar(parseHash(location.hash));
  });
}

bootstrap();
