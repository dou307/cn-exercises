/** 全局命令面板。Ctrl+K 和顶栏按钮由应用入口统一绑定。 */
import { getUI, getStatus, statusLabel } from "./store.js";
import { buildHash, chapterHash, notesHash, questionHash, queueHash, topicHash, zjuHash, navigate } from "./router.js";
import { searchLocalNotes } from "./notes-client.js";
import { headingSlug } from "./markdown.js";

function groupsFor(dataset, query) {
  const last = dataset.byId.get(getUI().lastQuestionId);
  const shortcuts = [
    { title: "浙大计院题库（核心 / 韩劲松 / 历年真题 / 智云补充）", keywords: "zju lkj 100 期末 英文 百题 许海涛 陆魁军 韩劲松 历年真题 智云", href: zjuHash() },
    { title: "冲刺路线图", href: "#/plan" },
    { title: "艾宾浩斯今日到期盲答复习", href: queueHash({ mode: "due", fresh: "1" }) },
    { title: "错题盲答重刷", href: queueHash({ mode: "wrong", fresh: "1" }) },
    { title: "收藏夹", href: "#/favorites" },
    { title: "Obsidian 笔记库", href: notesHash() },
    { title: "模拟考试", href: "#/exam" },
    { title: "学习统计", href: "#/stats" },
  ];
  if (last) shortcuts.unshift({ title: "继续上次题目", detail: last.preview || last.stemText, href: questionHash(last.id) });
  else if (!query) shortcuts.unshift({ title: "继续上次题目", detail: "暂无做题记录", disabled: true });
  const actions = [
    { title: "切换深浅主题", keywords: "外观 深色 浅色 暗色 亮色 夜间", action: "toggle-theme" },
    { title: "切换专注模式", keywords: "专心", action: "toggle-focus" },
    { title: "切换秒刷模式", keywords: "自动提交 即时提交", action: "toggle-instant" },
    { title: "键盘快捷键", keywords: "帮助", action: "open-shortcuts" },
  ];
  if (!query) return [["快捷直达", shortcuts], ["常用命令", actions]];
  const words = query.toLowerCase().split(/\s+/);
  const matches = text => words.every(word => text.includes(word));
  const sections = [];
  for (const b of dataset.zjuBanks || []) {
    if (matches(`${b.title} ${b.shortTitle} ${b.subtitle} ${b.id} zju 浙大`.toLowerCase())) {
      sections.push({ title: `浙大题库 · ${b.title}`, detail: `${b.totalCount} 题 · ${b.subtitle}`, href: zjuHash(b.id) });
    }
  }
  for (const c of dataset.chapters) {
    const title = `第${c.id}章 · ${c.titleZh}`;
    if (matches(`${title} ${c.titleEn} ${c.noteFile}`.toLowerCase())) {
      sections.push({ title, detail: c.titleEn, href: chapterHash(c.id), note: notesHash(c.id) });
    }
  }
  for (const t of dataset.topics) {
    const detail = `第${t.chapterId}章 · ${t.chapterTitle} · ${t.questionIds.length} 题`;
    if (matches(`${t.title} ${detail}`.toLowerCase())) {
      sections.push({ title: t.title, detail, href: topicHash(t.chapterId, t.title),
        note: notesHash(t.chapterId, { section: headingSlug(t.title) }) });
    }
    if (sections.length >= 8) break;
  }
  const questions = [];
  for (const q of dataset.questions) {
    if (!matches(q.searchHaystack)) continue;
    const prefix = q.isZjuBank ? `${q.bankTitle} · ${q.sourceLabel}` : `第${q.noteChapter}章 · ${q.sourceLabel}`;
    questions.push({ title: q.preview || q.stemText || q.id, detail: `${prefix} · ${statusLabel(getStatus(q))}`,
      href: questionHash(q.id) });
    if (questions.length === 8) break;
  }
  const commands = [...shortcuts, ...actions].filter(c => matches(`${c.title} ${c.keywords || ""} ${c.action || ""}`.toLowerCase()));
  return [
    ["章节与知识点", sections], ["本地 Obsidian 笔记", []], ["题库题目", questions], ["命令", commands],
    ["", [{ title: "在搜索页查看全部匹配 →", href: buildHash("#/search", { q: query }), more: true }]],
  ];
}

let disposePrevious;

export function initCommandPalette({ getDataset, onAction }) {
  disposePrevious?.();
  const controller = new AbortController();
  const { signal } = controller;
  const backdrop = document.createElement("div");
  backdrop.className = "cmd-backdrop";
  backdrop.id = "cmdPaletteBackdrop";
  backdrop.hidden = true;
  backdrop.innerHTML = `<div class="cmd-dialog" role="dialog" aria-modal="true" aria-label="搜索与命令">
    <div class="cmd-input-wrap"><input class="cmd-input" type="search" autocomplete="off" aria-label="搜索与命令"
      role="combobox" aria-expanded="true" aria-controls="cmdResults" placeholder="搜索章节、考点、笔记、题目或命令…"></div>
    <div class="cmd-list" id="cmdResults" role="listbox"></div>
    <div class="cmd-foot">↑↓ 选择 · Enter 打开 · Esc 关闭</div></div>`;
  document.body.append(backdrop);
  const input = backdrop.querySelector("input");
  const list = backdrop.querySelector(".cmd-list");
  let previous, timer, version = 0, active = -1, rows = [], moved = false;

  function select(index, scroll = true) {
    if (!rows.length) return;
    const old = rows[active]?.node;
    old?.classList.remove("is-active");
    old?.setAttribute("aria-selected", "false");
    active = (index + rows.length) % rows.length;
    const node = rows[active].node;
    node.classList.add("is-active");
    node.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", node.id);
    if (scroll) node.scrollIntoView({ block: "nearest" });
  }
  function openItem(item, note = false) {
    if (!item) return;
    close();
    if (item.action) onAction?.(item.action);
    else navigate(note ? item.note : item.href);
  }
  function draw(groups) {
    const selected = moved && rows[active]?.item;
    rows = [];
    active = -1;
    const fragment = document.createDocumentFragment();
    for (const [name, items] of groups) {
      if (!items.length) continue;
      if (name) {
        const label = document.createElement("div");
        label.className = "cmd-group-label";
        label.textContent = name;
        fragment.append(label);
      }
      for (const item of items) {
        const node = document.createElement("div");
        const index = rows.length;
        node.className = "cmd-item";
        node.setAttribute("role", "option");
        node.setAttribute("aria-selected", "false");
        node.innerHTML = '<div class="cmd-item-main"><div class="cmd-item-title"></div></div>';
        node.querySelector(".cmd-item-title").textContent = item.title;
        if (item.detail) {
          const sub = document.createElement("div");
          sub.className = "cmd-item-sub";
          sub.textContent = item.detail;
          node.firstElementChild.append(sub);
        }
        if (item.disabled) {
          node.setAttribute("aria-disabled", "true");
          node.style.cursor = "default";
          node.style.opacity = "0.6";
          fragment.append(node);
          continue;
        }
        node.id = `cmd-option-${index}`;
        if (item.note) {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn cmd-note-link";
          btn.textContent = "看笔记";
          btn.tabIndex = -1;
          btn.setAttribute("aria-label", `查看${item.title}笔记`);
          node.append(btn);
        }
        node.addEventListener("mousemove", () => { moved = true; select(index, false); });
        node.addEventListener("click", e => openItem(item, Boolean(e.target.closest(".cmd-note-link"))));
        rows.push({ node, item });
        fragment.append(node);
      }
    }
    list.replaceChildren(fragment);
    if (!selected) list.scrollTop = 0;
    select(Math.max(0, rows.findIndex(row => row.item === selected)), Boolean(selected));
  }
  function search() {
    const revision = ++version;
    clearTimeout(timer);
    moved = false;
    const query = input.value.trim();
    const dataset = getDataset();
    const groups = groupsFor(dataset, query);
    draw(groups);
    if (!query) return;
    timer = setTimeout(async () => {
      const hits = await searchLocalNotes(query, 5);
      if (revision !== version || backdrop.hidden || !hits.length) return;
      const notes = groups[1][1];
      for (const hit of hits) {
        const chapter = dataset.chapters.find(c => c.noteFile === hit.file);
        notes.push({ title: `${hit.file} · ${hit.heading}`, detail: hit.snippet,
          href: notesHash(chapter?.id || hit.file, { section: hit.slug, line: hit.headingLine || hit.line }) });
      }
      draw(groups);
    }, 180);
  }
  function open() {
    if (signal.aborted) return;
    if (backdrop.hidden) {
      previous = document.activeElement;
      backdrop.hidden = false;
      input.value = "";
      search();
    }
    input.focus();
  }
  function close() {
    if (backdrop.hidden) return;
    ++version;
    clearTimeout(timer);
    backdrop.hidden = true;
    list.replaceChildren();
    rows = [];
    previous?.focus({ preventScroll: true });
    previous = null;
  }
  function dispose() {
    close();
    controller.abort();
    backdrop.remove();
    if (disposePrevious === dispose) disposePrevious = null;
  }
  input.addEventListener("input", search, { signal });
  backdrop.addEventListener("mousedown", e => {
    if (e.target === backdrop) { e.preventDefault(); close(); }
    else if (e.target.closest(".cmd-item")) e.preventDefault();
  }, { signal });
  backdrop.addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (!["ArrowUp", "ArrowDown", "Escape", "Enter", "Tab"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "Enter") openItem(rows[active]?.item, e.altKey && Boolean(rows[active]?.item.note));
    else if (e.key === "Tab") input.focus();
    else {
      moved = true;
      select(active + (e.key === "ArrowUp" ? -1 : 1));
    }
  }, { signal });
  window.addEventListener("hashchange", close, { signal });
  disposePrevious = dispose;
  return { open, close, dispose };
}
