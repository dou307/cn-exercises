/**
 * 右侧三合一智慧工作台：
 * 桌面端（>1180px）：上方为可折叠/按小节分组的本章题目目录（支持筛选），下方为「AI 助手 / 本地笔记」双 Tab，支持左缘拖拽调宽。
 * 移动端（<=1180px）：滑出抽屉，顶部三 Tab 切换（题目目录 / AI 助手 / 本地笔记）。
 */

import * as store from "./store.js";
import { storageKey } from "./settings.js";
import { questionHash } from "./router.js";
import { mountAiPanel } from "./ai-panel.js";
import { mountNotesPane } from "./notes-view.js";

const RAIL_WIDTH_KEY = storageKey("rail-width");
const TOC_COLLAPSED_KEY = storageKey("toc-collapsed");

let activeController = null;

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

function setDrawer(open) {
  document.body.classList.toggle("toc-open", open);
  document.getElementById("tocToggle")?.setAttribute("aria-expanded", String(open));
}

function scrollCurrentIntoView(container, active) {
  if (!container || !active) return;
  requestAnimationFrame(() => {
    const hostBox = container.getBoundingClientRect();
    const activeBox = active.getBoundingClientRect();
    const offset = activeBox.top - hostBox.top - (container.clientHeight - activeBox.height) / 2;
    container.scrollTop = Math.max(0, container.scrollTop + offset);
  });
}

function restoreRailWidth() {
  try {
    const saved = Number(localStorage.getItem(RAIL_WIDTH_KEY));
    if (Number.isFinite(saved) && saved >= 280 && saved <= 620) {
      document.documentElement.style.setProperty("--rail-width", `${saved}px`);
    }
  } catch {}
}

function readTocCollapsed() {
  try {
    return localStorage.getItem(TOC_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeTocCollapsed(flag) {
  try {
    localStorage.setItem(TOC_COLLAPSED_KEY, flag ? "1" : "0");
  } catch {}
}

export function openRightPanel(tab = "notes", { topic = "", askText = "" } = {}) {
  if (!activeController) return false;
  activeController.activate(tab, { topic, askText });
  return true;
}

export function revealRightAiCache() {
  activeController?.revealAi?.();
}

export function maskRightAiCache() {
  activeController?.maskAi?.();
}

export function hideRightRail() {
  const host = document.getElementById("questionToc");
  activeController = null;
  if (!host) return;
  if (host._dispose) {
    host._dispose();
    host._dispose = null;
  }
  delete host.dataset.railTab;
  delete host.dataset.workTab;
  host.replaceChildren();
  host.hidden = true;
  document.body.classList.remove("question-toc-open");
  setDrawer(false);
}

export function showRightRail({
  chapterId,
  chapterTitle,
  questions,
  currentId,
  currentQuestion,
  dataset,
  blind = false,
  groupBy = "auto",
  onSelectQuestion,
  questionParams = {},
  questionParamsFor = null,
}) {
  const host = document.getElementById("questionToc");
  if (!host) return;
  if (host._dispose) {
    host._dispose();
    host._dispose = null;
  }

  restoreRailWidth();
  host.hidden = false;
  host.dataset.railTab = "toc";
  host.dataset.workTab = "ai";
  host.replaceChildren();
  document.body.classList.add("question-toc-open");

  const controller = new AbortController();
  const { signal } = controller;

  const resizer = el("div", { class: "rail-resizer", title: "拖动调整右侧栏宽度" });
  resizer.addEventListener("pointerdown", (startEvent) => {
    if (window.innerWidth <= 1180) return;
    startEvent.preventDefault();
    document.body.classList.add("is-resizing-rail");
    const onMove = (ev) => {
      const nextWidth = Math.max(280, Math.min(620, Math.round(window.innerWidth - ev.clientX - 16)));
      document.documentElement.style.setProperty("--rail-width", `${nextWidth}px`);
      try { localStorage.setItem(RAIL_WIDTH_KEY, String(nextWidth)); } catch {}
    };
    const onUp = () => {
      document.body.classList.remove("is-resizing-rail");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove, { signal });
    window.addEventListener("pointerup", onUp, { signal });
  }, { signal });

  // 窄屏三 Tab
  const railTabs = el("div", { class: "rail-tabs", role: "tablist", "aria-label": "侧栏面板切换" });
  const mobileTabButtons = [
    { key: "toc", label: "题目目录" },
    { key: "ai", label: "AI 助手" },
    { key: "notes", label: "本地笔记" },
  ].map(({ key, label }) => {
    const btn = el("button", {
      type: "button",
      class: "rail-tab",
      role: "tab",
      "data-rail-tab": key,
      "aria-selected": key === "toc" ? "true" : "false",
      text: label,
    });
    btn.addEventListener("click", () => setActiveTab(key), { signal });
    railTabs.appendChild(btn);
    return btn;
  });

  // 上方：按小节分组的题目目录
  const tocPane = el("section", { class: "toc-pane", "aria-label": "本章题目目录" });
  const collapsed = readTocCollapsed();
  if (collapsed) tocPane.classList.add("is-collapsed");

  const collapseBtn = el("button", {
    type: "button",
    class: "btn small ghost toc-collapse-btn",
    text: collapsed ? "展开" : "收起",
    "aria-expanded": String(!collapsed),
  });
  collapseBtn.addEventListener("click", () => {
    const next = tocPane.classList.toggle("is-collapsed");
    collapseBtn.textContent = next ? "展开" : "收起";
    collapseBtn.setAttribute("aria-expanded", String(!next));
    writeTocCollapsed(next);
  }, { signal });

  let filterKey = "all";
  const progressEl = el("p", { class: "question-toc-progress" });
  const filterWrap = el("div", { class: "toc-mini-filters" });
  const filterBtns = [
    { key: "all", label: "全部" },
    { key: "unanswered", label: "未答" },
    { key: "wrong", label: "错题" },
    { key: "starred", label: "收藏" },
  ].map(({ key, label }) => {
    const b = el("button", {
      type: "button",
      class: `toc-filter-btn${key === "all" ? " is-active" : ""}`,
      text: label,
    });
    b.addEventListener("click", () => {
      filterKey = key;
      filterBtns.forEach((x) => x.btn.classList.toggle("is-active", x.key === filterKey));
      renderTocBody();
    }, { signal });
    filterWrap.appendChild(b);
    return { key, btn: b };
  });

  const tocHead = el("div", { class: "question-toc-head" }, [
    el("div", { class: "question-toc-title-row" }, [
      el("h2", { text: "题目目录" }),
      collapseBtn,
    ]),
    el("p", { class: "question-toc-chapter", text: chapterTitle || `第 ${chapterId} 章` }),
    el("div", { class: "question-toc-meta-row" }, [progressEl, filterWrap]),
  ]);

  const tocBody = el("div", { class: "question-toc-body" });
  tocPane.append(tocHead, tocBody);

  function renderTocBody() {
    const list = questions || [];
    const scorable = list.filter((q) => !q.disputed);
    const done = scorable.filter((q) => ["correct", "wrong"].includes(store.getStatus(q))).length;
    progressEl.textContent = `已答 ${done}/${scorable.length}`;

    const filtered = list.filter((q) => {
      if (filterKey === "unanswered") return store.getStatus(q) === "unanswered";
      if (filterKey === "wrong") return store.getStatus(q) === "wrong";
      if (filterKey === "starred") return store.isStarred(q.id);
      return true;
    });

    tocBody.replaceChildren();
    if (!filtered.length) {
      tocBody.appendChild(el("p", { class: "ai-hint", text: "当前筛选下暂无题目。" }));
      return;
    }

    const groups = new Map();
    const useChapterGrouping =
      groupBy === "chapter" ? true : groupBy === "source" ? false : list.some((q) => !q.isZjuBank);
    for (const q of filtered) {
      const secKey = useChapterGrouping
        ? (q.chapterSectionId || q.sourceSection || String(q.noteChapter))
        : (q.sourceSection || String(q.noteChapter));
      if (!groups.has(secKey)) {
        const title = useChapterGrouping
          ? (q.chapterSectionTitle || q.sectionTitle || secKey)
          : (q.sectionTitle || secKey);
        groups.set(secKey, { title, items: [] });
      }
      groups.get(secKey).items.push(q);
    }

    let activeLink = null;
    for (const [, grp] of groups) {
      const hasCurrent = grp.items.some((q) => q.id === currentId);
      const fold = el("details", { class: "toc-section-fold" });
      if (hasCurrent || groups.size <= 3 || filterKey !== "all") fold.open = true;
      fold.appendChild(
        el("summary", {}, [
          el("span", { class: "toc-section-title", text: grp.title }),
          el("span", { class: "question-toc-count", text: String(grp.items.length) }),
        ])
      );
      const grid = el("div", { class: "question-toc-grid" });
      for (const q of grp.items) {
        const st = store.getStatus(q);
        const starred = store.isStarred(q.id);
        const shortNo = q.sourceLabel
          .replace(/^第\s*|\s*题$/g, "")
          .replace(/^补充题\s*/, "补")
          .replace(/^综合题\s*/, "综")
          .replace(/^LKJ-/, "")
          .replace(/^Quiz1-/, "Q1-")
          .replace(/^测试2-/, "测2-")
          .replace(/^HW/, "")
          .replace(/^LKJ作业/, "")
          .replace(/^抓包题\((\d+)\)$/, "抓$1");
        const itemParams = typeof questionParamsFor === "function" ? questionParamsFor(q) : questionParams;
        const a = el("a", {
          href: questionHash(q.id, itemParams),
          class: `question-toc-link${starred ? " is-fav" : ""}`,
          "data-status": st,
          "aria-current": q.id === currentId ? "page" : false,
          title: `${q.sourceLabel} · ${store.statusLabel(st)}`,
          text: shortNo,
        });
        if (onSelectQuestion) {
          a.addEventListener("click", (ev) => {
            ev.preventDefault();
            if (window.innerWidth <= 1180) setDrawer(false);
            onSelectQuestion(q.id);
          }, { signal });
        } else {
          a.addEventListener("click", () => {
            if (window.innerWidth <= 1180) setDrawer(false);
          }, { signal });
        }
        if (q.id === currentId) activeLink = a;
        grid.appendChild(a);
      }
      fold.appendChild(grid);
      tocBody.appendChild(fold);
    }
    if (activeLink) scrollCurrentIntoView(tocBody, activeLink);
  }

  // 下方：AI 助手 / 本地笔记双 Tab
  const workspace = el("div", { class: "rail-workspace" });
  const workTabs = el("div", { class: "work-tabs", role: "tablist", "aria-label": "辅助面板切换" });
  const workTabButtons = [
    { key: "ai", label: "✨ AI 助手" },
    { key: "notes", label: "📓 本地笔记" },
  ].map(({ key, label }) => {
    const btn = el("button", {
      type: "button",
      class: "work-tab",
      role: "tab",
      "data-work-tab": key,
      "aria-selected": key === "ai" ? "true" : "false",
      text: label,
    });
    btn.addEventListener("click", () => setActiveTab(key), { signal });
    workTabs.appendChild(btn);
    return btn;
  });

  const aiHost = el("section", { class: "ai-pane", "aria-label": "AI 快捷讲解" });
  const notesHost = el("section", { class: "notes-pane", "aria-label": "本地 Obsidian 笔记对照" });
  workspace.append(workTabs, aiHost, notesHost);

  host.append(resizer, railTabs, tocPane, workspace);

  let aiCtrl = null;
  let notesCtrl = null;
  let notesMounted = false;

  if (currentQuestion) {
    aiCtrl = mountAiPanel(aiHost, { question: currentQuestion, dataset, blind });
  }

  function ensureNotesMounted(initialTopic = "") {
    if (!currentQuestion) return;
    if (!notesMounted) {
      notesMounted = true;
      notesCtrl = mountNotesPane(notesHost, {
        question: currentQuestion,
        dataset,
        initialTopic: initialTopic || currentQuestion.primaryTopic || "",
      });
    } else if (initialTopic && notesCtrl?.selectTopic) {
      notesCtrl.selectTopic(initialTopic);
    }
  }

  function setActiveTab(tab, { topic = "", askText = "" } = {}) {
    if (tab === "notes") {
      host.dataset.workTab = "notes";
      host.dataset.railTab = "notes";
      ensureNotesMounted(topic);
    } else if (tab === "ai") {
      host.dataset.workTab = "ai";
      host.dataset.railTab = "ai";
      if (askText && aiCtrl?.askCustom) aiCtrl.askCustom(askText);
    } else {
      host.dataset.railTab = "toc";
    }
    workTabButtons.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.workTab === host.dataset.workTab)));
    mobileTabButtons.forEach((b) => b.setAttribute("aria-selected", String(b.dataset.railTab === host.dataset.railTab)));
    if (window.innerWidth <= 1180) setDrawer(true);
  }

  renderTocBody();
  window.addEventListener("cn-exercises:changed", renderTocBody, { signal });

  activeController = {
    activate: (tab, opts) => setActiveTab(tab, opts),
    revealAi: () => aiCtrl?.revealCached?.(),
    maskAi: () => aiCtrl?.maskCached?.(),
  };

  host._dispose = () => {
    controller.abort();
    aiCtrl?.dispose?.();
    notesCtrl?.dispose?.();
  };
}
