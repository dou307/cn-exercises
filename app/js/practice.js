/**
 * 题目卡与高效刷题引擎。
 * 支持：秒刷模式、答对自动下一题、右键/✕ 选项排除法、划词悬浮气泡、演草纸、
 * 盲答防剧透复习（due/wrong/favorites）、多槽位固定队列快照（LRU）、完整 CN 审核与勘误语义。
 */

import * as store from "./store.js";
import { renderMath } from "./math.js";
import { noteLink, getPrefs, saveSettings, storageKey } from "./settings.js";
import { showRightRail, openRightPanel, revealRightAiCache, maskRightAiCache } from "./question-toc.js";
import { navigate, questionHash, queueHash, notesHash, chapterHash, zjuHash, buildHash } from "./router.js";
import { recordReviewOutcome, getDueReviewItems, getBeginnerChapterQueue } from "./study-plan.js";
import { isCoreTier1Chapter } from "./tiers.js";
import { showToast } from "./toast.js";

export { showToast };

const SNAPSHOT_KEY = storageKey("queue-snapshots:v1");
const MAX_SNAPSHOTS = 16;
const memorySnapshots = new Map();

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

export function setQuestionProgress(ratio) {
  const bar = document.getElementById("questionProgress");
  if (!bar) return;
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) {
    bar.hidden = true;
    return;
  }
  const clamped = Math.max(0, Math.min(1, ratio));
  bar.hidden = false;
  const fill = bar.querySelector(".question-progress-fill");
  if (fill) fill.style.width = `${Math.round(clamped * 100)}%`;
}

/* ---------- 全局划词悬浮气泡 ---------- */

let popoverEl = null;
let popoverActiveQid = null;

function hideSelectionPopover() {
  if (popoverEl) popoverEl.hidden = true;
}

function ensureSelectionPopover() {
  if (popoverEl) return popoverEl;
  popoverEl = el("div", { class: "selection-popover", role: "toolbar", "aria-label": "划词快捷操作", hidden: true });
  const saveBtn = el("button", { type: "button", class: "sel-pop-btn", text: "+ 存为本题笔记" });
  const askBtn = el("button", { type: "button", class: "sel-pop-btn is-ai", text: "✨ 问 AI 这句" });

  saveBtn.addEventListener("mousedown", (e) => e.preventDefault());
  askBtn.addEventListener("mousedown", (e) => e.preventDefault());

  saveBtn.addEventListener("click", () => {
    const text = (window.getSelection ? window.getSelection().toString() : "").trim();
    hideSelectionPopover();
    if (!text || !popoverActiveQid) return;
    const res = store.addQuestionNote(popoverActiveQid, text);
    if (res.ok) showToast(res.duplicate ? "该内容已在收藏中" : "已存入本题收藏");
    else if (res.reason === "limit") showToast("单题最多收藏 50 条知识点");
  });

  askBtn.addEventListener("click", () => {
    const text = (window.getSelection ? window.getSelection().toString() : "").trim();
    hideSelectionPopover();
    if (!text) return;
    openRightPanel("ai", {
      askText: `请结合本题通俗解释下面这句话的含义与计网易错点：\n「${text.slice(0, 400)}」`,
    });
  });

  popoverEl.append(saveBtn, askBtn);
  document.body.appendChild(popoverEl);

  document.addEventListener("mouseup", () => {
    setTimeout(() => {
      if (!popoverActiveQid) {
        hideSelectionPopover();
        return;
      }
      const sel = window.getSelection ? window.getSelection() : null;
      const text = sel ? sel.toString().trim() : "";
      if (!text || text.length < 2 || !sel.rangeCount) {
        hideSelectionPopover();
        return;
      }
      const anchorEl = sel.anchorNode && (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement);
      if (!anchorEl || !anchorEl.closest(".stem, .explain, .ai-output, .notes-pane-body")) {
        hideSelectionPopover();
        return;
      }
      const rect = sel.getRangeAt(0).getBoundingClientRect();
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideSelectionPopover();
        return;
      }
      popoverEl.hidden = false;
      const popW = popoverEl.offsetWidth || 210;
      const left = Math.min(window.innerWidth - popW / 2 - 12, Math.max(popW / 2 + 12, rect.left + rect.width / 2));
      const top = rect.top > 56 ? rect.top - 42 : rect.bottom + 10;
      popoverEl.style.left = `${left}px`;
      popoverEl.style.top = `${top}px`;
    }, 10);
  });

  document.addEventListener("mousedown", (e) => {
    if (popoverEl && !popoverEl.hidden && !popoverEl.contains(e.target)) {
      hideSelectionPopover();
    }
  });
  window.addEventListener("scroll", hideSelectionPopover, { passive: true });
  return popoverEl;
}

export function setSelectionPopoverQuestion(qId) {
  popoverActiveQid = qId || null;
  if (qId) ensureSelectionPopover();
  else hideSelectionPopover();
}

/* ---------- 刷题快捷开关条（秒刷 / 答对自动切题） ---------- */

export function buildPracticeToggles(signal, onChange) {
  const wrap = el("div", { class: "practice-toggles" });
  const prefs = getPrefs();

  const instantBtn = el("button", {
    type: "button",
    class: `toggle-chip${prefs.instantSubmit ? " is-on" : ""}`,
    "aria-pressed": String(prefs.instantSubmit),
    title: "点击选项立即判分（快捷键 i）",
    text: prefs.instantSubmit ? "⚡ 秒刷：开" : "⚡ 秒刷：关",
  });
  const autoNextBtn = el("button", {
    type: "button",
    class: `toggle-chip${prefs.autoNext ? " is-on" : ""}`,
    "aria-pressed": String(prefs.autoNext),
    title: "单选答对后短暂延迟自动进入下一题",
    text: prefs.autoNext ? "⏭ 答对自动切题" : "⏭ 自动切题：关",
  });
  const autoStarWrongBtn = el("button", {
    type: "button",
    class: `toggle-chip${prefs.autoStarWrong ? " is-on" : ""}`,
    "aria-pressed": String(prefs.autoStarWrong),
    title: "答错或自评做错时自动加入收藏夹",
    text: prefs.autoStarWrong ? "★ 错题自动收藏" : "★ 错题收藏：关",
  });

  function syncLabels() {
    const p = getPrefs();
    instantBtn.classList.toggle("is-on", p.instantSubmit);
    instantBtn.setAttribute("aria-pressed", String(p.instantSubmit));
    instantBtn.textContent = p.instantSubmit ? "⚡ 秒刷：开" : "⚡ 秒刷：关";
    autoNextBtn.classList.toggle("is-on", p.autoNext);
    autoNextBtn.setAttribute("aria-pressed", String(p.autoNext));
    autoNextBtn.textContent = p.autoNext ? "⏭ 答对自动切题" : "⏭ 自动切题：关";
    autoStarWrongBtn.classList.toggle("is-on", p.autoStarWrong);
    autoStarWrongBtn.setAttribute("aria-pressed", String(p.autoStarWrong));
    autoStarWrongBtn.textContent = p.autoStarWrong ? "★ 错题自动收藏" : "★ 错题收藏：关";
  }

  instantBtn.addEventListener("click", () => {
    const next = !getPrefs().instantSubmit;
    saveSettings({ instantSubmit: next });
    syncLabels();
    showToast(next ? "已开启秒刷模式（点选即判）" : "已关闭秒刷模式");
    onChange?.();
  }, { signal });

  autoNextBtn.addEventListener("click", () => {
    const next = !getPrefs().autoNext;
    saveSettings({ autoNext: next });
    syncLabels();
    showToast(next ? "已开启答对自动下一题" : "已关闭自动下一题");
    onChange?.();
  }, { signal });

  autoStarWrongBtn.addEventListener("click", () => {
    const next = !getPrefs().autoStarWrong;
    saveSettings({ autoStarWrong: next });
    syncLabels();
    showToast(next ? "已开启错题自动收藏" : "已关闭错题自动收藏");
    onChange?.();
  }, { signal });

  window.addEventListener("cn-exercises:settings-changed", syncLabels, { signal });
  wrap.append(instantBtn, autoNextBtn, autoStarWrongBtn);
  return wrap;
}

/* ---------- 多槽位固定队列快照（sessionStorage LRU + 内存兜底） ---------- */

const VALID_QUEUE_MODES = new Set(["due", "wrong", "favorites", "beginner", "topic", "custom"]);

function isPlainObject(v) {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

function isValidBoolMap(mapObj, idSet) {
  if (!isPlainObject(mapObj)) return false;
  for (const key of Object.keys(mapObj)) {
    if (!idSet.has(key) || typeof mapObj[key] !== "boolean") return false;
  }
  return true;
}

function isValidSnapshot(raw, expectedRun = "", dataset = null) {
  if (!isPlainObject(raw)) return false;
  if (typeof raw.run !== "string" || !raw.run || raw.run.length > 64) return false;
  if (expectedRun && raw.run !== expectedRun) return false;
  if (typeof raw.mode !== "string" || !VALID_QUEUE_MODES.has(raw.mode)) return false;
  if (typeof raw.title !== "string" || !raw.title.trim()) return false;
  if (typeof raw.blind !== "boolean") return false;
  if (!Array.isArray(raw.ids)) return false;
  const idSet = new Set();
  for (const id of raw.ids) {
    if (typeof id !== "string" || !id || idSet.has(id)) return false;
    if (dataset?.byId && !dataset.byId.has(id)) return false;
    idSet.add(id);
  }
  if (!isValidBoolMap(raw.answered, idSet) || !isValidBoolMap(raw.correct, idSet)) return false;
  if (!Number.isFinite(raw.updatedAt)) return false;
  return true;
}

function normalizeSnapshot(raw) {
  return {
    run: raw.run,
    mode: raw.mode,
    title: raw.title,
    blind: Boolean(raw.blind),
    backHref: typeof raw.backHref === "string" && raw.backHref.startsWith("#/") ? raw.backHref : "#/",
    ch: raw.ch ? String(raw.ch) : "",
    topic: typeof raw.topic === "string" ? raw.topic : "",
    ids: [...raw.ids],
    answered: { ...raw.answered },
    correct: { ...raw.correct },
    createdAt: Number(raw.createdAt) || Date.now(),
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

function readSnapshots(dataset = null) {
  const out = Object.create(null);
  try {
    const raw = sessionStorage.getItem(SNAPSHOT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (isPlainObject(parsed)) {
      for (const key of Object.keys(parsed)) {
        if (Object.hasOwn(parsed, key) && isValidSnapshot(parsed[key], key, dataset)) {
          out[key] = normalizeSnapshot(parsed[key]);
        }
      }
    }
  } catch {}
  return out;
}

function getSnapshotByRun(run, dataset = null) {
  if (!run || typeof run !== "string") return null;
  const storedMap = readSnapshots(dataset);
  const stored = Object.hasOwn(storedMap, run) ? storedMap[run] : null;
  const rawMem = memorySnapshots.get(run);
  const mem = rawMem && isValidSnapshot(rawMem, run, dataset) ? normalizeSnapshot(rawMem) : null;
  if (mem && stored) {
    // 优先使用更新的版本；同时间戳优先当前标签页内存副本，避免 sessionStorage 写入失败后回退到旧进度。
    return mem.updatedAt >= stored.updatedAt ? mem : stored;
  }
  return mem || stored;
}

function writeSnapshot(snap) {
  const all = readSnapshots();
  const prevStored = Object.hasOwn(all, snap.run) ? all[snap.run] : null;
  const prevMem = memorySnapshots.get(snap.run);
  const floorTs = Math.max(
    Number(snap.updatedAt) || 0,
    Number(prevMem?.updatedAt) || 0,
    Number(prevStored?.updatedAt) || 0
  );
  snap.updatedAt = Math.max(Date.now(), floorTs + 1);
  const clean = normalizeSnapshot(snap);
  memorySnapshots.delete(clean.run);
  memorySnapshots.set(clean.run, clean);
  while (memorySnapshots.size > MAX_SNAPSHOTS * 2) {
    memorySnapshots.delete(memorySnapshots.keys().next().value);
  }
  all[clean.run] = clean;
  const entries = Object.entries(all).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify(Object.fromEntries(entries.slice(0, MAX_SNAPSHOTS))));
    return true;
  } catch {
    showToast("浏览器会话存储不可用，本轮队列仅在当前页面保留");
    return false;
  }
}

export function createCustomQueue(title, questionIds, { blind = false, mode = "custom", backHref = "#/" } = {}) {
  const run = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const snap = {
    run,
    mode,
    title,
    blind,
    backHref,
    ch: "",
    topic: "",
    ids: [...new Set(questionIds)],
    answered: {},
    correct: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  writeSnapshot(snap);
  return queueHash({ mode, run, i: "0" });
}

/* ---------- 题目解析、CN 审核结论与收藏知识点渲染 ---------- */

function buildAnswerPanel(q, { onSelfRight, onSelfWrong, onSelfChange, answered, signal }) {
  const panel = el("div", { class: "explain" });
  const rv = q.review;
  const isRechecked = Boolean(rv?.recheckId);

  function buildReviewBox() {
    if (!rv) {
      return el("p", { class: "qmeta", text: "本题尚未独立审核；判分仅按来源答案。" });
    }
    const labelMap = {
      verified: isRechecked ? "复核确认" : "结论成立",
      qualified: "附前提 / 解析提示",
      corrected: "已勘误 · 自评",
      disputed: "答案有争议 · 不计分",
    };
    const isWarn = rv.status === "disputed" || rv.status === "corrected" || rv.status === "qualified";
    const box = el("div", { class: `review-box${isWarn ? " is-warn" : ""}` });
    box.appendChild(
      el("h4", {
        text: `审核结论：${labelMap[rv.status] || rv.status}${isRechecked ? ` · ${rv.reviewedAt}` : ""}`,
      })
    );
    if (rv.answerLabel) {
      box.appendChild(el("div", { class: "answer-line", text: `复核答案：${rv.answerLabel}` }));
    }
    if (rv.conclusion) {
      box.appendChild(el("p", { style: "margin:0", text: rv.conclusion }));
    }
    if (rv.references?.length) {
      const refs = el("div", { class: "review-refs" });
      refs.appendChild(el("span", { class: "qmeta", style: "margin:0", text: "核查依据：" }));
      for (const ref of rv.references) {
        if (/^https?:\/\//i.test(ref.url)) {
          refs.appendChild(
            el("a", { href: ref.url, target: "_blank", rel: "noopener noreferrer", text: `${ref.title} ↗` })
          );
        }
      }
      box.appendChild(refs);
    }
    return box;
  }

  const answerTitle = q.isSupplement ? "本站原创参考答案与解析" : "原来源答案与解析";
  if (isRechecked) {
    panel.appendChild(buildReviewBox());
    const fold = el("details", { class: "source-answer-fold" }, [
      el("summary", { text: "对照原来源答案与解析（保留原文）" }),
      el("div", { html: q.answerHtml || "<p>来源无可提取答案。</p>" }),
    ]);
    panel.appendChild(fold);
  } else {
    panel.appendChild(el("h4", { style: "margin:0 0 8px", text: answerTitle }));
    panel.appendChild(el("div", { html: q.answerHtml || "<p>来源无可提取答案。</p>" }));
    if (rv && rv.status !== "verified") {
      panel.appendChild(buildReviewBox());
    }
  }
  if (q.examTip) {
    const tip = el("div", { class: "exam-tip" });
    tip.appendChild(el("h4", { text: "浙大 26–27 口径提醒" }));
    tip.appendChild(el("p", { text: q.examTip }));
    panel.appendChild(tip);
  }

  // 自评按钮
  if (!q.isAuto && !q.disputed) {
    const selfRow = el("div", { class: "actions explain-actions" });
    if (!answered) {
      const rightBtn = el("button", { type: "button", class: "btn small ok-soft-btn", text: "自评：我做对了" });
      const wrongBtn = el("button", { type: "button", class: "btn small bad-soft-btn", text: "自评：需要复习" });
      rightBtn.addEventListener("click", onSelfRight, { signal });
      wrongBtn.addEventListener("click", onSelfWrong, { signal });
      selfRow.append(rightBtn, wrongBtn);
    } else {
      const toggleBtn = el("button", { type: "button", class: "btn small", text: "更正本轮自评" });
      toggleBtn.addEventListener("click", onSelfChange, { signal });
      selfRow.appendChild(toggleBtn);
    }
    panel.appendChild(selfRow);
  }

  return panel;
}

function buildSavedNotesBlock(qId, signal, { blindHidden = false, onReveal } = {}) {
  const notes = store.getQuestionNotes(qId);
  if (!notes.length) return null;
  if (blindHidden) {
    const btn = el("button", {
      type: "button",
      class: "btn small ghost blind-notes-reveal-btn",
      style: "margin-top:12px",
      text: `👁 已隐藏本题 ${notes.length} 条收藏知识点（点击查看）`,
    });
    btn.addEventListener("click", () => onReveal?.(), { signal });
    return btn;
  }

  const box = el("div", { class: "saved-notes" });
  box.appendChild(el("div", { class: "saved-notes-title", text: `本题收藏知识点（${notes.length}）` }));
  const ul = el("ul", { class: "saved-notes-list" });
  for (const item of notes) {
    const del = el("button", {
      type: "button",
      class: "btn small ghost saved-note-del",
      title: "删除这条知识点",
      text: "×",
    });
    del.addEventListener("click", () => {
      store.removeQuestionNote(qId, item.id);
      showToast("已删除该知识点");
    }, { signal });
    ul.appendChild(
      el("li", { class: "saved-note-item" }, [
        el("span", { class: "saved-note-text", text: item.text }),
        del,
      ])
    );
  }
  box.appendChild(ul);
  return box;
}

/* ---------- 单题卡片构造 ---------- */

export function buildCard(q, dataset, options = {}) {
  const {
    blind = false,
    onSubmitted,
    onAutoNext,
    signal,
  } = options;

  const card = el("article", { class: "card question-card", "data-qid": q.id });
  const controller = new AbortController();
  const localSignal = controller.signal;
  signal?.addEventListener("abort", () => controller.abort(), { once: true });

  // 卡片内部瞬时状态（盲答隔离与重做状态解耦）
  let picked = null;
  let revealed = false;
  let retrying = false;
  let submittedThisRound = false;
  let peekPrevious = false;
  let peekNotes = false;
  let scratchOpen = false;
  let scratchValue = "";
  let draftTouched = false;
  let blindDraftValue = "";
  const eliminated = new Set();
  let autoNextTimer = null;

  localSignal.addEventListener("abort", () => clearTimeout(autoNextTimer), { once: true });

  function renderCard() {
    clearTimeout(autoNextTimer);
    const rec = store.getCurrentRecord(q);
    const hasHistory = Boolean(rec && rec.hash === q.hash);
    const blindActive = blind && !submittedThisRound && !peekPrevious;
    const answered = hasHistory && !retrying && !q.disputed && (!blind || submittedThisRound || peekPrevious);
    const shown = revealed || answered;
    const starred = store.isStarred(q.id);
    const existingDraft = store.getDraft(q.id);

    card.replaceChildren();

    // 1. 精简题头（无冗长题号范围，仅核心徽标 + 收藏/对照笔记）
    const head = el("div", { class: "qhead" });
    if (q.isZjuBank) {
      head.appendChild(el("span", { class: "badge core", text: `${q.bankTitle} · ${q.sourceLabel}` }));
      head.appendChild(el("span", { class: "badge", text: `关联第 ${q.noteChapter} 章` }));
    } else {
      head.appendChild(el("span", { class: "badge core", text: `第 ${q.noteChapter} 章 · ${q.sourceLabel}` }));
      if (q.isSupplement) head.appendChild(el("span", { class: "badge is-obsidian", text: "原创补充" }));
    }
    if (q.disputed) head.appendChild(el("span", { class: "badge disputed", text: "争议 · 不计分" }));
    else if (q.corrected) head.appendChild(el("span", { class: "badge disputed", text: "已勘误 · 自评" }));
    else if (!q.isAuto) head.appendChild(el("span", { class: "badge", text: "综合 / 自评" }));
    if (q.reviewStatus === "qualified") head.appendChild(el("span", { class: "badge", text: "附前提" }));

    const headActions = el("div", { class: "qhead-actions" });
    const notePaneBtn = el("button", {
      type: "button",
      class: "btn small q-note-btn",
      title: "在右侧打开本章本地 Obsidian 笔记（快捷键 n）",
      text: "📓 对照笔记",
    });
    notePaneBtn.addEventListener("click", () => {
      openRightPanel("notes", { topic: q.primaryTopic || "" });
    }, { signal: localSignal });

    const starBtn = el("button", {
      type: "button",
      class: `btn small favorite-toggle${starred ? " is-favorite" : ""}`,
      title: "收藏或取消收藏（快捷键 s）",
      text: starred ? "★ 已收藏" : "☆ 收藏",
    });
    starBtn.addEventListener("click", () => {
      const next = store.toggleStar(q.id);
      showToast(next ? "已加入收藏夹" : "已取消收藏");
      renderCard();
    }, { signal: localSignal });

    headActions.append(notePaneBtn, starBtn);
    head.appendChild(headActions);
    card.appendChild(head);

    // 盲答提示条（仅在盲答且有历史记录时极简展示）
    if (blindActive && hasHistory) {
      const peekBtn = el("button", { type: "button", class: "btn small ghost", text: "👁 看上次结果" });
      peekBtn.addEventListener("click", () => {
        peekPrevious = true;
        retrying = false;
        picked = null;
        revealed = false;
        revealRightAiCache();
        renderCard();
      }, { signal: localSignal });
      card.appendChild(
        el("div", {
          class: "notice",
          style: "margin-bottom:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap",
        }, [
          el("span", { text: "盲答防剧透中：已隐藏上次作答与解析，重新提交后显示。" }),
          peekBtn,
        ])
      );
    }

    // 2. 题干
    card.appendChild(el("div", { class: "stem", html: q.stemHtml }));

    // 3. 选项（单选题支持点击选择、右键/✕ 排除法、秒刷即判）
    if (q.isAuto && q.options.length) {
      const optList = el("div", { class: "options", role: "group", "aria-label": "题目选项" });
      for (const opt of q.options) {
        const isElim = !shown && eliminated.has(opt.key);
        let cls = "opt";
        if (shown) {
          if (opt.key === q.answer) cls += " is-right";
          else if ((submittedThisRound ? picked : rec?.answer) === opt.key) cls += " is-wrong";
        } else if (isElim) {
          cls += " is-eliminated";
        }

        const btn = el("button", {
          type: "button",
          class: cls,
          "data-pick": opt.key,
          "aria-pressed": !shown && picked === opt.key ? "true" : "false",
          disabled: shown ? true : false,
        }, [
          el("span", { class: "key", text: opt.key }),
          el("span", { class: "opt-text", html: opt.html }),
        ]);

        if (!shown) {
          const elimBtn = el("span", {
            class: "opt-elim-btn",
            role: "button",
            tabindex: "0",
            title: isElim ? "恢复此选项" : "排除此干扰项（也可右键选项）",
            text: isElim ? "↺" : "✕",
          });
          const toggleElim = (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            if (eliminated.has(opt.key)) eliminated.delete(opt.key);
            else {
              eliminated.add(opt.key);
              if (picked === opt.key) picked = null;
            }
            renderCard();
          };
          elimBtn.addEventListener("click", toggleElim, { signal: localSignal });
          btn.addEventListener("contextmenu", toggleElim, { signal: localSignal });
          btn.appendChild(elimBtn);

          btn.addEventListener("click", () => {
            if (eliminated.has(opt.key)) eliminated.delete(opt.key);
            picked = opt.key;
            if (getPrefs().instantSubmit) {
              submitChoice();
            } else {
              renderCard();
            }
          }, { signal: localSignal });
        }
        optList.appendChild(btn);
      }
      card.appendChild(optList);
    } else if (q.optionsHtml?.length) {
      const optList = el("div", { class: "options" });
      for (const rawOpt of q.optionsHtml) {
        optList.appendChild(el("div", { class: "opt is-static", html: rawOpt }));
      }
      card.appendChild(optList);
    }

    // 4. 自评题草稿区 / 单选题可折叠演草纸
    if (!q.isAuto && !q.disputed) {
      const box = el("div", { class: "self-answer" });
      box.appendChild(el("label", { for: `draft-${q.id}`, text: "解题思路 / 草稿" }));
      if (blindActive && existingDraft) {
        box.appendChild(
          el("p", {
            class: "answer-hint",
            style: "color:var(--warn);font-weight:600",
            text: "已有历史草稿，新输入将覆盖原草稿。",
          })
        );
        box.appendChild(
          el("details", { class: "blind-old-box" }, [
            el("summary", { text: "查看上次保存的草稿" }),
            el("pre", { class: "blind-old-draft", text: existingDraft }),
          ])
        );
      }
      const ta = el("textarea", {
        id: `draft-${q.id}`,
        rows: "4",
        placeholder: "写下关键计算步骤或要点，再展开参考解答自评…",
      });
      ta.value = blindActive ? (draftTouched ? blindDraftValue : "") : existingDraft;
      ta.addEventListener("input", () => {
        if (blindActive) {
          draftTouched = true;
          blindDraftValue = ta.value;
        }
        store.setDraft(q.id, ta.value);
      }, { signal: localSignal });
      box.appendChild(ta);
      card.appendChild(box);
    } else if (q.isAuto) {
      const scratchWrap = el("div", { class: "scratchpad" });
      if (!blindActive || scratchOpen) {
        if (scratchOpen) {
          const ta = el("textarea", {
            class: "scratchpad-input",
            rows: "3",
            placeholder: "演算草稿纸：子网掩码、CRC 模 2 除、TCP 序号/窗口计算…",
          });
          ta.value = scratchValue;
          ta.addEventListener("input", () => { scratchValue = ta.value; }, { signal: localSignal });
          scratchWrap.appendChild(ta);
        }
      }
      if (scratchWrap.children.length) card.appendChild(scratchWrap);
    }

    // 5. 操作按钮区
    const actionBar = el("div", { class: "actions" });
    if (q.isAuto && !shown) {
      const submitBtn = el("button", {
        type: "button",
        class: "btn primary",
        id: "submitBtn",
        disabled: !picked,
        text: "提交答案",
      });
      submitBtn.addEventListener("click", submitChoice, { signal: localSignal });
      actionBar.appendChild(submitBtn);
    }
    if (!q.isAuto && !shown) {
      const revealBtn = el("button", {
        type: "button",
        class: "btn primary",
        id: "revealBtn",
        text: q.disputed ? "查看来源答案与争议" : "查看解析",
      });
      revealBtn.addEventListener("click", () => {
        revealed = true;
        renderCard();
      }, { signal: localSignal });
      actionBar.appendChild(revealBtn);
    }
    if (q.isAuto) {
      const scratchBtn = el("button", {
        type: "button",
        class: `btn small ghost${scratchOpen ? " is-active" : ""}`,
        text: scratchOpen ? "收起演草纸" : "🧮 演草纸",
      });
      scratchBtn.addEventListener("click", () => {
        scratchOpen = !scratchOpen;
        renderCard();
      }, { signal: localSignal });
      actionBar.appendChild(scratchBtn);
    }
    if (answered) {
      const redoBtn = el("button", { type: "button", class: "btn small", id: "redoBtn", text: "重做本题" });
      redoBtn.addEventListener("click", startRedo, { signal: localSignal });
      actionBar.appendChild(redoBtn);
    }
    card.appendChild(actionBar);

    // 6. 判分反馈 + 参考解析
    if (answered && rec) {
      const isRight = rec.answer === "self-right" || rec.answer === q.answer;
      const resText = q.isAuto
        ? (isRight ? `✓ 回答正确（选 ${rec.answer}）` : `✕ 回答错误（选 ${rec.answer}，正确答案 ${q.answer}）`)
        : (isRight ? "✓ 自评：已掌握" : "✕ 自评：需要复习");
      card.appendChild(el("div", { class: `result ${isRight ? "ok" : "bad"}`, text: resText }));
    } else if (shown && q.disputed) {
      card.appendChild(el("div", { class: "result neutral", text: "本题标记为有争议，仅作对照参考，不计入作答统计。" }));
    }

    if (shown) {
      const ansPanel = buildAnswerPanel(q, {
        answered,
        signal: localSignal,
        onSelfRight: () => submitSelf(true),
        onSelfWrong: () => submitSelf(false),
        onSelfChange: () => {
          const updated = store.toggleSelfRating(q);
          if (updated) {
            if (updated.autoStarred) showToast("自评做错已自动收藏");
            recordReviewOutcome(q.id, updated.correct, { attemptCount: store.getAttemptCount(q.id), isToggle: true });
            onSubmitted?.(q, updated.correct);
            renderCard();
          }
        },
      });
      card.appendChild(ansPanel);
    }

    // 7. 本题收藏知识点
    const notesBlock = buildSavedNotesBlock(q.id, localSignal, {
      blindHidden: blindActive && !peekNotes,
      onReveal: () => {
        peekNotes = true;
        renderCard();
      },
    });
    if (notesBlock) card.appendChild(notesBlock);

    // 8. 知识点胶囊（直连右侧 Obsidian 笔记）+ 紧凑题目信息折叠
    const topicBar = el("div", { class: "q-topics-bar" });
    const pills = el("div", { class: "q-topics-pills" });
    for (const topic of q.topicTitles) {
      const pill = el("button", {
        type: "button",
        class: "topic-pill",
        title: `在右侧打开 Obsidian 笔记「${topic}」小节`,
        text: topic,
      });
      pill.addEventListener("click", () => openRightPanel("notes", { topic }), { signal: localSignal });
      pills.appendChild(pill);
    }
    const obHref = noteLink(q.noteFile, q.noteHeadingAnchor || q.primaryTopic || "");
    if (obHref) {
      pills.appendChild(el("a", { href: obHref, class: "topic-obsidian-link", text: "↗ Obsidian" }));
    }
    topicBar.appendChild(pills);
    card.appendChild(topicBar);

    card.appendChild(
      el("details", { class: "question-info-fold" }, [
        el("summary", { text: "题目信息" }),
        el("p", { text: `ID：${q.id} · ${q.sectionTitle} · 笔记：${q.noteFile}` }),
      ])
    );

    renderMath(card);
  }

  function submitChoice() {
    if (!picked || !q.isAuto) return;
    const isCorrect = picked === q.answer;
    submittedThisRound = true;
    retrying = false;
    revealed = true;
    const recorded = store.recordAnswer(q, picked, isCorrect);
    if (recorded?.autoStarred) showToast("答错已自动收藏");
    recordReviewOutcome(q.id, isCorrect, { attemptCount: store.getAttemptCount(q.id) });
    revealRightAiCache();
    onSubmitted?.(q, isCorrect);
    renderCard();
    if (isCorrect && getPrefs().autoNext && onAutoNext) {
      autoNextTimer = setTimeout(() => onAutoNext(), 550);
    }
  }

  function submitSelf(isRight) {
    submittedThisRound = true;
    retrying = false;
    revealed = true;
    const recorded = store.recordAnswer(q, isRight ? "self-right" : "self-wrong", isRight);
    if (recorded?.autoStarred) showToast("自评做错已自动收藏");
    recordReviewOutcome(q.id, isRight, { attemptCount: store.getAttemptCount(q.id) });
    revealRightAiCache();
    onSubmitted?.(q, isRight);
    renderCard();
  }

  function startRedo() {
    picked = null;
    revealed = false;
    retrying = true;
    submittedThisRound = false;
    peekPrevious = false;
    peekNotes = false;
    eliminated.clear();
    maskRightAiCache();
    renderCard();
  }

  renderCard();

  const onStoreChange = () => {
    // 收藏知识点或收藏状态变化时刷新卡片（避免打断正在输入的草稿/演草纸）
    if (document.activeElement?.tagName === "TEXTAREA") return;
    renderCard();
  };
  window.addEventListener("cn-exercises:changed", onStoreChange, { signal: localSignal });

  return {
    node: card,
    pickLetter(letter) {
      if (!q.isAuto) return;
      const rec = store.getCurrentRecord(q);
      const answered = Boolean(rec && rec.hash === q.hash) && !retrying && !q.disputed && (!blind || submittedThisRound || peekPrevious);
      if (revealed || answered) return;
      if (!q.options.some((o) => o.key === letter)) return;
      picked = letter;
      if (getPrefs().instantSubmit) submitChoice();
      else renderCard();
    },
    confirmOrNext(goNext) {
      const rec = store.getCurrentRecord(q);
      const answered = Boolean(rec && rec.hash === q.hash) && !retrying && !q.disputed && (!blind || submittedThisRound || peekPrevious);
      if (q.isAuto && !answered && !revealed && picked) {
        submitChoice();
      } else if (answered || revealed) {
        goNext?.();
      }
    },
    toggleStar() {
      const next = store.toggleStar(q.id);
      showToast(next ? "已加入收藏夹" : "已取消收藏");
      renderCard();
    },
    redo() {
      startRedo();
    },
    dispose() {
      controller.abort();
    },
  };
}

/* ---------- 键盘绑定（单题 / 连续练习 / 队列共用） ---------- */

function bindPracticeKeys(signal, { cardCtrl, onPrev, onNext, onToggleNotes }) {
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = e.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || e.target?.isContentEditable) return;
    if (document.querySelector("dialog[open], .cmd-backdrop:not([hidden]), .lightbox-backdrop")) return;

    const k = e.key.toLowerCase();
    if (["a", "b", "c", "d"].includes(k)) {
      e.preventDefault();
      cardCtrl.pickLetter(k.toUpperCase());
    } else if (["1", "2", "3", "4"].includes(k)) {
      e.preventDefault();
      cardCtrl.pickLetter(String.fromCharCode(64 + Number(k)));
    } else if (e.key === "Enter") {
      e.preventDefault();
      cardCtrl.confirmOrNext(onNext);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      onPrev?.();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      onNext?.();
    } else if (k === "s") {
      e.preventDefault();
      cardCtrl.toggleStar();
    } else if (k === "r") {
      e.preventDefault();
      cardCtrl.redo();
    } else if (k === "n") {
      e.preventDefault();
      onToggleNotes?.();
    } else if (k === "i") {
      e.preventDefault();
      const next = !getPrefs().instantSubmit;
      saveSettings({ instantSubmit: next });
      showToast(next ? "已开启秒刷模式" : "已关闭秒刷模式");
    }
  }, { signal });
}

/* ---------- 分页导航栏 ---------- */

export function buildPager({ index, total, onPrev, onNext, onJump, signal }) {
  const bar = el("div", { class: "pager-bar" });
  const prevBtn = el("button", { type: "button", class: "btn small", disabled: index <= 0, text: "← 上一题" });
  const nextBtn = el("button", { type: "button", class: "btn small", disabled: index >= total - 1, text: "下一题 →" });
  prevBtn.addEventListener("click", onPrev, { signal });
  nextBtn.addEventListener("click", onNext, { signal });

  const jumpInput = el("input", {
    type: "number",
    class: "jump-input",
    min: "1",
    max: String(Math.max(1, total)),
    value: String(index + 1),
    "aria-label": "跳转到第几题",
  });
  jumpInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      const n = Number.parseInt(jumpInput.value, 10);
      if (Number.isInteger(n) && n >= 1 && n <= total) onJump(n - 1);
      else showToast(`请输入 1～${total} 的题号`);
    }
  }, { signal });

  bar.append(
    el("span", { class: "pos", text: `第 ${index + 1} / ${total} 题` }),
    el("label", { class: "jump" }, [el("span", { text: "跳至" }), jumpInput]),
    el("div", { class: "pager-buttons" }, [prevBtn, nextBtn])
  );
  return bar;
}

/* ---------- 章节连续练习播放器（#/practice/:chapterId） ---------- */

export function renderChapterPlayer(container, route, dataset) {
  const chId = Number(route.chapterId);
  const chapter = dataset.chapterMap.get(chId);
  if (!chapter) {
    container.replaceChildren(el("section", { class: "card" }, [el("p", { class: "empty", text: "未找到该章节。" })]));
    return () => {};
  }

  let list = chapter.questions;
  const pool = route.params.pool === "zju" || route.params.pool === "core" ? route.params.pool : "";
  if (pool === "zju") list = list.filter((q) => q.isZjuBank);
  else if (pool === "core") list = list.filter((q) => !q.isZjuBank);
  const sec = route.params.section || "";
  if (sec) list = list.filter((q) => q.chapterSectionId === sec || q.sourceSection === sec);
  if (!list.length) {
    container.replaceChildren(el("section", { class: "card" }, [el("p", { class: "empty", text: "当前范围暂无题目。" })]));
    return () => {};
  }

  let index = Math.max(0, Math.min(list.length - 1, Number.parseInt(route.params.i || "0", 10) || 0));
  const controller = new AbortController();
  const { signal } = controller;
  let renderController = null;
  let cardCtrl = null;

  const secTitle = sec ? (chapter.sections.find((s) => s.id === sec)?.title || dataset.sectionTitle(sec)) : "";
  const poolTitle =
    pool === "zju"
      ? "浙大必刷题库"
      : pool === "core"
        ? isCoreTier1Chapter(chId)
          ? "408 必刷题库"
          : chId === 7
            ? "第 7 章补充选刷"
            : "408 拓展选刷"
        : "";

  function go(nextIdx) {
    if (nextIdx < 0 || nextIdx >= list.length) return;
    index = nextIdx;
    const hash = buildHash(`#/practice/${chId}`, {
      ...(pool ? { pool } : {}),
      ...(sec ? { section: sec } : {}),
      i: String(index),
    });
    history.replaceState(null, "", hash);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    renderController?.abort();
    renderController = new AbortController();
    const renderSignal = renderController.signal;
    cardCtrl?.dispose?.();
    const q = list[index];
    store.setLastQuestionId(q.id);
    setSelectionPopoverQuestion(q.id);
    setQuestionProgress((index + 1) / list.length);

    const headCard = el("section", { class: "card practice-head-card" }, [
      el("div", { class: "practice-head-top" }, [
        el("div", {}, [
          el("div", { class: "crumbs" }, [
            el("a", { href: chapterHash(chId, pool ? { pool } : {}), text: `← 第 ${chId} 章 · ${chapter.titleZh}` }),
            poolTitle ? el("span", { text: ` / ${poolTitle}` }) : null,
            sec ? el("span", { text: ` / ${secTitle}` }) : null,
          ].filter(Boolean)),
          el("h1", {
            class: "practice-title",
            text: sec ? secTitle : poolTitle ? `第 ${chId} 章 · ${poolTitle}` : `第 ${chId} 章连续练习`,
          }),
        ]),
        buildPracticeToggles(renderSignal),
      ]),
      buildPager({
        index,
        total: list.length,
        onPrev: () => go(index - 1),
        onNext: () => go(index + 1),
        onJump: (i) => go(i),
        signal: renderSignal,
      }),
    ]);

    cardCtrl = buildCard(q, dataset, {
      blind: false,
      onAutoNext: () => go(index + 1),
      signal: renderSignal,
    });

    const footNav = buildPager({
      index,
      total: list.length,
      onPrev: () => go(index - 1),
      onNext: () => go(index + 1),
      onJump: (i) => go(i),
      signal: renderSignal,
    });

    container.replaceChildren(headCard, cardCtrl.node, el("div", { class: "card", style: "padding:6px 18px 14px" }, [footNav]));

    showRightRail({
      chapterId: chId,
      chapterTitle: `第 ${chId} 章 · ${chapter.titleZh}`,
      questions: list,
      currentId: q.id,
      currentQuestion: q,
      dataset,
      groupBy: "chapter",
      onSelectQuestion: (qId) => {
        const target = list.findIndex((item) => item.id === qId);
        if (target >= 0) go(target);
      },
    });
  }

  render();
  bindPracticeKeys(signal, {
    cardCtrl: {
      pickLetter: (l) => cardCtrl?.pickLetter(l),
      confirmOrNext: (fn) => cardCtrl?.confirmOrNext(fn),
      toggleStar: () => cardCtrl?.toggleStar(),
      redo: () => cardCtrl?.redo(),
    },
    onPrev: () => go(index - 1),
    onNext: () => go(index + 1),
    onToggleNotes: () => openRightPanel("notes", { topic: list[index]?.primaryTopic || "" }),
  });

  return () => {
    renderController?.abort();
    controller.abort();
    cardCtrl?.dispose?.();
    setSelectionPopoverQuestion(null);
    setQuestionProgress(null);
  };
}

/* ---------- 浙大计院题库连续练习播放器（#/zju-practice/:bankId） ---------- */

export function renderZjuPlayer(container, route, dataset) {
  const bank = dataset.zjuBankMap.get(route.bankId);
  if (!bank) {
    container.replaceChildren(el("section", { class: "card" }, [el("p", { class: "empty", text: "未找到该浙大计院子题库。" })]));
    return () => {};
  }

  let list = bank.questions;
  const sec = route.params.section || "";
  if (sec) list = list.filter((q) => q.chapterSectionId === sec || q.sourceSection === sec);
  if (!list.length) {
    container.replaceChildren(el("section", { class: "card" }, [el("p", { class: "empty", text: "当前范围暂无题目。" })]));
    return () => {};
  }

  const secTitle = sec ? (bank.sections.find((s) => s.id === sec)?.title || sec) : "";
  let index = Math.max(0, Math.min(list.length - 1, Number.parseInt(route.params.i || "0", 10) || 0));
  const controller = new AbortController();
  const { signal } = controller;
  let renderController = null;
  let cardCtrl = null;

  function go(nextIdx) {
    if (nextIdx < 0 || nextIdx >= list.length) return;
    index = nextIdx;
    const hash = buildHash(`#/zju-practice/${encodeURIComponent(bank.id)}`, { ...(sec ? { section: sec } : {}), i: String(index) });
    history.replaceState(null, "", hash);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    renderController?.abort();
    renderController = new AbortController();
    const renderSignal = renderController.signal;
    cardCtrl?.dispose?.();
    const q = list[index];
    store.setLastQuestionId(q.id);
    setSelectionPopoverQuestion(q.id);
    setQuestionProgress((index + 1) / list.length);

    const headCard = el("section", { class: "card practice-head-card" }, [
      el("div", { class: "practice-head-top" }, [
        el("div", {}, [
          el("div", { class: "crumbs" }, [
            el("a", { href: zjuHash(bank.id), text: `← ${bank.title}` }),
            secTitle ? el("span", { text: ` / ${secTitle}` }) : null,
          ].filter(Boolean)),
          el("h1", { class: "practice-title", text: secTitle || `${bank.title} · 连续练习` }),
        ]),
        buildPracticeToggles(renderSignal),
      ]),
      buildPager({
        index,
        total: list.length,
        onPrev: () => go(index - 1),
        onNext: () => go(index + 1),
        onJump: (i) => go(i),
        signal: renderSignal,
      }),
    ]);

    cardCtrl = buildCard(q, dataset, {
      blind: false,
      onAutoNext: () => go(index + 1),
      signal: renderSignal,
    });

    const footNav = buildPager({
      index,
      total: list.length,
      onPrev: () => go(index - 1),
      onNext: () => go(index + 1),
      onJump: (i) => go(i),
      signal: renderSignal,
    });

    container.replaceChildren(headCard, cardCtrl.node, el("div", { class: "card", style: "padding:6px 18px 14px" }, [footNav]));

    showRightRail({
      chapterId: q.noteChapter,
      chapterTitle: bank.title,
      questions: list,
      currentId: q.id,
      currentQuestion: q,
      dataset,
      groupBy: "source",
      onSelectQuestion: (qId) => {
        const target = list.findIndex((item) => item.id === qId);
        if (target >= 0) go(target);
      },
    });
  }

  render();
  bindPracticeKeys(signal, {
    cardCtrl: {
      pickLetter: (l) => cardCtrl?.pickLetter(l),
      confirmOrNext: (fn) => cardCtrl?.confirmOrNext(fn),
      toggleStar: () => cardCtrl?.toggleStar(),
      redo: () => cardCtrl?.redo(),
    },
    onPrev: () => go(index - 1),
    onNext: () => go(index + 1),
    onToggleNotes: () => openRightPanel("notes", { topic: list[index]?.primaryTopic || "" }),
  });

  return () => {
    renderController?.abort();
    controller.abort();
    cardCtrl?.dispose?.();
    setSelectionPopoverQuestion(null);
    setQuestionProgress(null);
  };
}

/* ---------- 单题直达视图（#/q/:questionId） ---------- */

export function renderSingleQuestion(container, route, dataset) {
  const q = dataset.byId.get(route.questionId);
  if (!q) {
    container.replaceChildren(el("section", { class: "card" }, [el("p", { class: "empty", text: `未找到题目：${route.questionId}` })]));
    return () => {};
  }

  const bank = q.isZjuBank ? dataset.zjuBankMap.get(q.bankId) : null;
  const chapter = dataset.chapterMap.get(q.noteChapter);
  const useChapterContext = route.params.from === "ch" || !bank;
  const siblings = useChapterContext ? (chapter ? chapter.questions : [q]) : bank.questions;
  const idx = siblings.findIndex((item) => item.id === q.id);
  const controller = new AbortController();
  const { signal } = controller;

  store.setLastQuestionId(q.id);
  setSelectionPopoverQuestion(q.id);
  setQuestionProgress((idx + 1) / Math.max(1, siblings.length));

  const paramsForSibling = (item) => (useChapterContext && item?.isZjuBank ? { from: "ch" } : {});
  const goSibling = (nextIdx) => {
    if (nextIdx >= 0 && nextIdx < siblings.length) {
      const target = siblings[nextIdx];
      navigate(questionHash(target.id, paramsForSibling(target)));
    }
  };

  const backLink = useChapterContext
    ? el("a", { href: chapterHash(q.noteChapter), text: `← 第 ${q.noteChapter} 章 · ${q.chapterTitle}` })
    : el("a", { href: zjuHash(bank.id), text: `← 浙大计院题库 · ${bank.shortTitle}` });
  const crumbSection = useChapterContext ? (q.chapterSectionTitle || q.sectionTitle) : q.sectionTitle;

  const headCard = el("section", { class: "card practice-head-card" }, [
    el("div", { class: "practice-head-top" }, [
      el("div", {}, [
        el("div", { class: "crumbs" }, [
          backLink,
          el("span", { text: ` / ${crumbSection}` }),
        ]),
        el("h1", { class: "practice-title", text: `${q.sourceLabel} · ${q.primaryTopic || q.sectionTitle}` }),
      ]),
      buildPracticeToggles(signal),
    ]),
    buildPager({
      index: idx,
      total: siblings.length,
      onPrev: () => goSibling(idx - 1),
      onNext: () => goSibling(idx + 1),
      onJump: (i) => goSibling(i),
      signal,
    }),
  ]);

  const cardCtrl = buildCard(q, dataset, {
    blind: false,
    onAutoNext: () => goSibling(idx + 1),
    signal,
  });

  const footNav = buildPager({
    index: idx,
    total: siblings.length,
    onPrev: () => goSibling(idx - 1),
    onNext: () => goSibling(idx + 1),
    onJump: (i) => goSibling(i),
    signal,
  });

  container.replaceChildren(headCard, cardCtrl.node, el("div", { class: "card", style: "padding:6px 18px 14px" }, [footNav]));

  showRightRail({
    chapterId: q.noteChapter,
    chapterTitle: useChapterContext ? `第 ${q.noteChapter} 章 · ${q.chapterTitle}` : bank.title,
    questions: siblings,
    currentId: q.id,
    currentQuestion: q,
    dataset,
    groupBy: useChapterContext ? "chapter" : "source",
    questionParamsFor: paramsForSibling,
  });

  bindPracticeKeys(signal, {
    cardCtrl,
    onPrev: () => goSibling(idx - 1),
    onNext: () => goSibling(idx + 1),
    onToggleNotes: () => openRightPanel("notes", { topic: q.primaryTopic || "" }),
  });

  return () => {
    controller.abort();
    cardCtrl.dispose();
    setSelectionPopoverQuestion(null);
    setQuestionProgress(null);
  };
}

/* ---------- 固定快照队列播放器（#/queue?mode=...） ---------- */

const REBUILDABLE_MODES = new Set(["due", "wrong", "favorites", "beginner", "topic"]);

function defaultBackHrefForMode(mode, params = {}) {
  const ch = Number(params.ch || 0);
  if (mode === "due") return "#/plan";
  if (mode === "wrong") return "#/wrong";
  if (mode === "favorites") return "#/favorites";
  if (mode === "beginner") return ch ? chapterHash(ch) : "#/plan";
  if (mode === "topic") return ch ? notesHash(ch) : "#/";
  return "#/";
}

function stableQueueHash(snap, index) {
  const query = { mode: snap.mode };
  if (snap.ch) query.ch = String(snap.ch);
  if (snap.topic) query.topic = snap.topic;
  if (snap.run) query.run = snap.run;
  if (index !== undefined) query.i = String(index);
  return queueHash(query);
}

function resolveQueueSnapshot(params, dataset) {
  const mode = params.mode || "due";
  if (params.run && params.fresh !== "1") {
    const existing = getSnapshotByRun(params.run, dataset);
    if (existing) {
      return { expired: false, snap: existing };
    }
    return {
      expired: true,
      mode,
      ch: params.ch ? String(params.ch) : "",
      topic: params.topic || "",
      backHref: defaultBackHrefForMode(mode, params),
    };
  }

  let title = "专项练习队列";
  let blind = false;
  let backHref = defaultBackHrefForMode(mode, params);
  let list = [];
  let chVal = "";
  let topicVal = "";

  if (mode === "due") {
    title = "艾宾浩斯到期盲答复习";
    blind = true;
    list = getDueReviewItems(dataset).map((item) => item.question);
  } else if (mode === "wrong") {
    const ch = Number(params.ch || 0);
    if (ch) chVal = String(ch);
    title = ch ? `第 ${ch} 章错题盲答重刷` : "全站错题盲答重刷";
    blind = true;
    list = store.wrongQuestions().filter((q) => !ch || q.noteChapter === ch);
  } else if (mode === "favorites") {
    const ch = Number(params.ch || 0);
    if (ch) chVal = String(ch);
    title = ch ? `第 ${ch} 章收藏夹盲答连刷` : "收藏夹盲答连刷";
    blind = true;
    list = store.starredQuestions().filter((q) => !ch || q.noteChapter === ch);
  } else if (mode === "beginner") {
    const ch = Number(params.ch || 1);
    chVal = String(ch);
    const chapter = dataset.chapterMap.get(ch);
    title = chapter ? `第 ${ch} 章 · 由浅入深刷` : "由浅入深刷";
    backHref = chapter ? chapterHash(ch) : "#/plan";
    list = chapter ? getBeginnerChapterQueue(chapter) : [];
  } else if (mode === "topic") {
    const ch = Number(params.ch || 0);
    if (ch) chVal = String(ch);
    const topic = params.topic || "";
    topicVal = topic;
    title = `考点专项 · ${topic}`;
    backHref = ch ? notesHash(ch) : "#/";
    list = dataset.questions.filter((q) => (!ch || q.noteChapter === ch) && q.topicTitles.includes(topic));
  }

  const run = `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const snap = {
    run,
    mode,
    title,
    blind,
    backHref,
    ch: chVal,
    topic: topicVal,
    ids: [...new Set(list.map((q) => q.id))],
    answered: {},
    correct: {},
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  if (snap.ids.length) writeSnapshot(snap);
  return { expired: false, snap };
}

export function renderQueuePlayer(container, route, dataset) {
  const resolved = resolveQueueSnapshot(route.params, dataset);
  if (resolved.expired) {
    const canRebuild = REBUILDABLE_MODES.has(resolved.mode);
    const rebuildParams = {
      mode: resolved.mode,
      ...(resolved.ch ? { ch: resolved.ch } : {}),
      ...(resolved.topic ? { topic: resolved.topic } : {}),
      fresh: "1",
    };
    const actions = [];
    if (canRebuild) {
      actions.push(el("a", { href: queueHash(rebuildParams), class: "btn primary", text: "按当前条件重新生成队列" }));
    }
    actions.push(el("a", { href: resolved.backHref, class: canRebuild ? "btn" : "btn primary", text: "返回上一页" }));
    container.replaceChildren(
      el("section", { class: "card queue-expired-card" }, [
        el("h1", { text: "本轮队列快照已过期或不可用" }),
        el("p", {
          class: "sub",
          text: canRebuild
            ? "该队列快照已超过会话保留数量（16 组）或浏览器会话已重置。为防止静默改变原筛选范围，页面未自动重建。"
            : "该自定义筛选队列的会话快照已失效，请返回来源页面重新发起连刷。",
        }),
        el("div", { class: "actions" }, actions),
      ])
    );
    return () => {};
  }

  const { snap } = resolved;
  const questions = snap.ids.map((id) => dataset.byId.get(id)).filter(Boolean);

  if (!questions.length) {
    // 空队列同样需要消费 fresh=1，防止刷新时重复带入 fresh 参数。
    if (route.params.fresh === "1") {
      const cleanUrl = new URL(location.href);
      cleanUrl.hash = queueHash({
        mode: snap.mode,
        ...(snap.ch ? { ch: snap.ch } : {}),
        ...(snap.topic ? { topic: snap.topic } : {}),
      });
      history.replaceState(null, "", cleanUrl);
    }
    container.replaceChildren(
      el("section", { class: "card" }, [
        el("h1", { text: snap.title }),
        el("p", { class: "empty", text: "当前队列暂无题目。" }),
        el("div", { class: "actions", style: "justify-content:center" }, [
          el("a", { href: snap.backHref, class: "btn primary", text: "返回" }),
        ]),
      ])
    );
    return () => {};
  }

  const scorableQuestions = questions.filter((q) => !q.disputed);
  const scorableIdSet = new Set(scorableQuestions.map((q) => q.id));
  const disputedCount = questions.length - scorableQuestions.length;

  function formatRoundSummary() {
    const roundDone = Object.keys(snap.answered).filter((id) => scorableIdSet.has(id)).length;
    const roundRight = Object.entries(snap.correct).filter(([id, ok]) => scorableIdSet.has(id) && ok).length;
    if (!scorableQuestions.length) {
      return `本轮共 ${disputedCount} 道争议题（不计分，仅供对照）`;
    }
    return `本轮进度：已答 ${roundDone}/${scorableQuestions.length} · 答对 ${roundRight}${disputedCount ? ` · 另有 ${disputedCount} 题争议不计分` : ""}${snap.blind ? " · 盲答模式" : ""}`;
  }

  function formatEndSummary() {
    const roundDone = Object.keys(snap.answered).filter((id) => scorableIdSet.has(id)).length;
    if (!scorableQuestions.length) {
      return `已到达本轮最后一题（共 ${disputedCount} 道争议题，不计分）`;
    }
    return `已到达本轮最后一题（可计分题已答 ${roundDone}/${scorableQuestions.length}）`;
  }

  let index = Math.max(0, Math.min(questions.length - 1, Number.parseInt(route.params.i || "0", 10) || 0));

  // 消费 fresh=1 并将固定 run 与可恢复筛选条件写入 URL（history.replaceState，防止刷新或后退重排队列）
  const stableUrl = new URL(location.href);
  stableUrl.hash = stableQueueHash(snap, index);
  history.replaceState(null, "", stableUrl);

  const controller = new AbortController();
  const { signal } = controller;
  let renderController = null;
  let cardCtrl = null;

  function go(nextIdx) {
    if (nextIdx < 0 || nextIdx >= questions.length) return;
    index = nextIdx;
    const url = new URL(location.href);
    url.hash = stableQueueHash(snap, index);
    history.replaceState(null, "", url);
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function render() {
    renderController?.abort();
    renderController = new AbortController();
    const renderSignal = renderController.signal;
    cardCtrl?.dispose?.();
    const q = questions[index];
    store.setLastQuestionId(q.id);
    setSelectionPopoverQuestion(q.id);
    setQuestionProgress((index + 1) / questions.length);

    const headCard = el("section", { class: "card practice-head-card" }, [
      el("div", { class: "practice-head-top" }, [
        el("div", {}, [
          el("div", { class: "crumbs" }, [el("a", { href: snap.backHref, text: "← 返回上一页" })]),
          el("h1", { class: "practice-title", text: snap.title }),
          el("p", {
            class: "sub practice-summary",
            text: formatRoundSummary(),
          }),
        ]),
        buildPracticeToggles(renderSignal),
      ]),
      buildPager({
        index,
        total: questions.length,
        onPrev: () => go(index - 1),
        onNext: () => go(index + 1),
        onJump: (i) => go(i),
        signal: renderSignal,
      }),
    ]);

    let endTextEl = null;

    cardCtrl = buildCard(q, dataset, {
      blind: snap.blind,
      onSubmitted: (submittedQ, isCorrect) => {
        if (!submittedQ.disputed && scorableIdSet.has(submittedQ.id)) {
          snap.answered[submittedQ.id] = true;
          snap.correct[submittedQ.id] = Boolean(isCorrect);
          writeSnapshot(snap);
        }
        const summaryEl = headCard.querySelector(".practice-summary");
        if (summaryEl) summaryEl.textContent = formatRoundSummary();
        if (endTextEl) endTextEl.textContent = formatEndSummary();
      },
      onAutoNext: () => go(index + 1),
      signal: renderSignal,
    });

    const parts = [headCard, cardCtrl.node];

    if (index === questions.length - 1) {
      const endActions = [el("a", { href: snap.backHref, class: "btn primary small", text: "完成并返回" })];
      if (snap.backHref !== "#/plan") {
        endActions.push(el("a", { href: "#/plan", class: "btn small ghost", text: "冲刺路线图" }));
      }
      endTextEl = el("span", { text: formatEndSummary() });
      parts.push(
        el("section", { class: "card queue-end-bar" }, [
          endTextEl,
          el("div", { class: "actions", style: "margin-top:0" }, endActions),
        ])
      );
    }

    const footNav = buildPager({
      index,
      total: questions.length,
      onPrev: () => go(index - 1),
      onNext: () => go(index + 1),
      onJump: (i) => go(i),
      signal: renderSignal,
    });
    parts.push(el("div", { class: "card", style: "padding:6px 18px 14px" }, [footNav]));

    container.replaceChildren(...parts);

    // 与题卡初始盲答状态严格保持一致：每次重新进入/刷新盲答队列题目时，右栏 AI 同样遮蔽历史防剧透，提交或主动查看后同步解锁。
    showRightRail({
      chapterId: q.noteChapter,
      chapterTitle: snap.title,
      questions,
      currentId: q.id,
      currentQuestion: q,
      dataset,
      blind: Boolean(snap.blind),
      groupBy: "chapter",
      onSelectQuestion: (qId) => {
        const target = questions.findIndex((item) => item.id === qId);
        if (target >= 0) go(target);
      },
    });
  }

  render();
  bindPracticeKeys(signal, {
    cardCtrl: {
      pickLetter: (l) => cardCtrl?.pickLetter(l),
      confirmOrNext: (fn) => cardCtrl?.confirmOrNext(fn),
      toggleStar: () => cardCtrl?.toggleStar(),
      redo: () => cardCtrl?.redo(),
    },
    onPrev: () => go(index - 1),
    onNext: () => go(index + 1),
    onToggleNotes: () => openRightPanel("notes", { topic: questions[index]?.primaryTopic || "" }),
  });

  return () => {
    renderController?.abort();
    controller.abort();
    cardCtrl?.dispose?.();
    setSelectionPopoverQuestion(null);
    setQuestionProgress(null);
  };
}
