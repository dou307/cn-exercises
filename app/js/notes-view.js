/** 独立阅读页和做题右栏共享同一套文件定位、Markdown 渲染与滚动逻辑。 */
import { getPrefs, saveSettings } from "./settings.js";
import { notesHash, practiceHash, questionHash, queueHash, navigate } from "./router.js";
import { getStatus, statusLabel, statusSymbol, addQuestionNote } from "./store.js";
import { getChapterProgress } from "./study-plan.js";
import { checkNotesHealth, getNoteFile, getNoteSection, searchLocalNotes, noteAssetUrl, obsidianDeepLink } from "./notes-client.js";
import { headingSlug, renderObsidianMarkdown, bindMarkdownInteractions } from "./markdown.js";
import { renderMath } from "./math.js";
import { showToast } from "./toast.js";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.textContent = text;
  return node;
}

function group(cls, ...children) {
  const box = el("div", cls);
  box.append(...children.filter(Boolean));
  return box;
}

function link(text, href, cls = "btn small") {
  const a = el("a", cls, text);
  a.href = href;
  return a;
}

function button(text, run, cls = "btn small") {
  const btn = el("button", cls, text);
  btn.type = "button";
  btn.addEventListener("click", run);
  return btn;
}

function chapterOf(dataset, file) {
  return dataset.chapters.find(c => c.noteFile === file || String(c.id) === String(file));
}

function noteHref(dataset, file, section, line) {
  return notesHash(chapterOf(dataset, file)?.id || file, { section, line });
}

function setObsidianLink(a, file, title) {
  const href = obsidianDeepLink(file, title);
  a.hidden = !href;
  if (href) a.href = href;
  else a.removeAttribute("href");
}

function offline(retry, compact = false, message = "未连接到本机 Obsidian 笔记服务。") {
  const card = el("section", compact ? "notes-offline" : "card notes-offline");
  const hint = el("div", "sub");
  hint.append("在练习站目录运行 ", el("code", "", ".\\scripts\\start.ps1"), " 后重试。");
  if (!compact) hint.append("如需登录时自动启动，运行 ", el("code", "", ".\\scripts\\install-autostart.ps1"), "。");
  card.append(el("strong", "", message), hint, button(compact ? "重新检测" : "重新连接", retry, "btn small obsidian-btn"));
  return card;
}

function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function renderDocument(root, content, file, dataset) {
  const { html, headings } = renderObsidianMarkdown(content, {
    resolveAssetUrl: path => /^https?:\/\//i.test(path) ? path : noteAssetUrl(decode(path)),
    resolveInternalLink(path) {
      const [name, ...anchor] = path.split("#");
      const noteFile = decode(name).split(/[\\/]/).pop() || file;
      const section = anchor.length ? headingSlug(decode(anchor.join("#"))) : "";
      return { noteFile, section, href: noteHref(dataset, noteFile, section) };
    },
  });
  root.innerHTML = html;
  renderMath(root);
  const nodes = root.querySelectorAll(".md-heading");
  return headings.map((h, i) => ({ ...h, node: nodes[i] }));
}

function locate(headings, { section, line }) {
  const exact = headings.find(h => h.line === Number(line));
  if (exact && (!section || exact.slug === section)) return exact;
  return (section && headings.find(h => h.slug === section || h.slug === headingSlug(section)))
    || headings.findLast(h => h.line <= Number(line));
}

function reveal(heading, pane) {
  const node = heading?.node;
  if (!node) return;
  for (let p = node.parentElement; p; p = p.parentElement) {
    if (p.tagName === "DETAILS") p.open = true;
  }
  if (pane) {
    const top = pane.scrollTop + node.getBoundingClientRect().top - pane.getBoundingClientRect().top - 10;
    pane.scrollTo({ top, behavior: "smooth" });
  } else {
    node.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  node.classList.remove("is-flash-highlight");
  void node.offsetWidth;
  node.classList.add("is-flash-highlight");
}

function highlight(node, value, query) {
  const terms = query.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const parts = String(value || "").split(new RegExp(`(${terms.join("|")})`, "ig"));
  parts.forEach((part, i) => node.append(i % 2 ? el("mark", "", part) : part));
}

function renderLibrary(container, dataset, onHealthChange, signal) {
  const badge = el("span", "badge notes-status");
  badge.setAttribute("role", "status");
  const input = el("input", "notes-search-input");
  input.type = "search";
  input.placeholder = "搜索本地笔记全文，例如 TCP 拥塞控制";
  input.setAttribute("aria-label", "搜索本地笔记全文");
  const results = el("div", "notes-search-results");
  results.hidden = true;
  results.setAttribute("aria-live", "polite");
  const hero = group("card notes-hero", group("notes-hero-head", el("h1", "", "Obsidian 笔记库"), badge),
    group("notes-search-bar", input), results);
  const grid = el("div", "notes-grid");
  const status = el("div");
  container.replaceChildren(hero, status, grid);

  function drawCards() {
    grid.replaceChildren(...dataset.chapters.map(ch => {
      const { total, mastered } = getChapterProgress(ch);
      const bar = el("progress", "note-progress");
      bar.max = total || 1;
      bar.value = mastered;
      bar.setAttribute("aria-label", `第 ${ch.id} 章掌握进度`);
      return group("card note-chapter-card", el("h2", "", `第 ${ch.id} 章 · ${ch.titleZh}`), el("div", "note-file", ch.noteFile),
        el("div", "", `关联 ${ch.questions.length} 题 · 掌握 ${mastered}/${total}`), bar,
        group("actions note-card-actions", link("阅读笔记", notesHash(ch.id), "btn small obsidian-btn"),
          link("去刷本章题", practiceHash(ch.id))));
    }));
  }
  drawCards();
  window.addEventListener("cn-exercises:changed", drawCards, { signal });

  let timer, version = 0;
  function showHealth(h) {
    onHealthChange?.(h);
    badge.className = `badge notes-status ${h.available ? "online" : "offline"}`;
    badge.textContent = h.available ? `已实时直连 Obsidian · ${h.fileCount} 个文件` : "本机服务离线";
    input.disabled = !h.available;
    if (!h.available) {
      results.hidden = true;
      status.replaceChildren(offline(connect));
    }
  }
  async function connect() {
    const id = ++version;
    clearTimeout(timer);
    status.replaceChildren();
    badge.className = "badge notes-status";
    badge.textContent = "正在检测本机服务…";
    input.disabled = true;
    const h = await checkNotesHealth(true);
    if (signal.aborted || id !== version) return;
    showHealth(h);
    if (h.available && input.value.trim()) search();
  }
  function search() {
    const id = ++version;
    clearTimeout(timer);
    const q = input.value.trim();
    results.replaceChildren();
    results.hidden = !q;
    if (!q) return;
    results.append(el("div", "empty", "正在搜索…"));
    timer = setTimeout(async () => {
      const hits = await searchLocalNotes(q);
      if (signal.aborted || id !== version) return;
      results.replaceChildren();
      for (const hit of hits) {
        const a = link("", noteHref(dataset, hit.file, hit.slug, hit.headingLine || hit.line), "notes-search-hit");
        const title = el("div", "notes-search-hit-title");
        const snippet = el("div", "notes-search-hit-snippet");
        highlight(title, `${hit.file} · ${hit.heading}`, q);
        highlight(snippet, hit.snippet, q);
        a.append(title, snippet);
        results.append(a);
      }
      if (!hits.length) {
        const health = await checkNotesHealth(true);
        if (signal.aborted || id !== version) return;
        showHealth(health);
        if (health.available) results.append(el("div", "empty", "未找到匹配的笔记。"));
      }
    }, 200);
  }
  input.addEventListener("input", search, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  connect();
}

function attachTopic(heading, topic, dataset) {
  const questions = topic.questionIds.map(id => dataset.byId.get(id)).filter(Boolean);
  const count = questions.length;
  const drawer = el("div", "note-topic-drawer");
  const pill = button("", () => {
    if (drawer.parentNode) drawer.remove();
    else {
      drawDrawer();
      heading.node.after(drawer);
    }
    pill.setAttribute("aria-expanded", String(Boolean(drawer.parentNode)));
  }, "note-topic-pill");
  pill.setAttribute("aria-expanded", "false");
  heading.node.append(pill);
  function drawDrawer() {
    const href = queueHash({ mode: "topic", ch: topic.chapterId, topic: topic.title, fresh: "1" });
    drawer.replaceChildren(group("note-topic-drawer-head", el("strong", "", topic.title),
      link(`一键刷本考点 ${count} 题`, href, "btn small primary")));
    for (const q of questions) {
      const st = getStatus(q);
      const a = link("", questionHash(q.id), "qitem note-topic-question");
      const symbol = el("span", `status-sym is-${st}`, statusSymbol(st));
      symbol.title = statusLabel(st);
      a.append(symbol, el("span", "txt", `${q.sourceLabel || q.id} · ${q.preview || q.stemText}`));
      drawer.append(a);
    }
  }
  function refresh() {
    const statuses = questions.map(getStatus);
    pill.classList.toggle("has-wrong", statuses.includes("wrong"));
    pill.textContent = `关联 ${count} 题 · 掌握 ${statuses.filter(s => s === "correct").length}/${count}`;
    if (drawer.parentNode) drawDrawer();
  }
  refresh();
  return refresh;
}

function renderReader(container, route, dataset, onHealthChange, signal) {
  const chapter = chapterOf(dataset, route.chapterId);
  const file = chapter?.noteFile || route.chapterId;
  const article = el("article", "card notes-article md-content");
  const toc = el("aside", "notes-toc-panel");
  const list = el("ul", "notes-toc-list");
  toc.append(el("h3", "", "本章大纲"), list);
  const select = el("select", "notes-chapter-select");
  select.setAttribute("aria-label", "切换笔记章节");
  for (const c of dataset.chapters) select.add(new Option(`第 ${c.id} 章 · ${c.titleZh}`, c.id));
  select.add(new Option("笔记索引 · index.md", "index.md"));
  if (!chapter && file !== "index.md") select.add(new Option(file, file));
  select.value = String(chapter?.id || file);
  select.addEventListener("change", () => navigate(notesHash(select.value)), { signal });
  const fonts = el("div", "seg");
  function applyFont(size) {
    article.dataset.fontSize = size;
    for (const b of fonts.children) b.setAttribute("aria-pressed", String(b.dataset.size === size));
  }
  for (const [size, text] of [["sm", "小"], ["md", "中"], ["lg", "大"]]) {
    const b = button(text, () => {
      applyFont(size);
      saveSettings({ notesFontSize: size });
    }, "");
    b.dataset.size = size;
    b.title = `${text}字号`;
    fonts.append(b);
  }
  applyFont(getPrefs().notesFontSize);
  const ob = link("↗ Obsidian", "", "btn small obsidian-ghost");
  const reload = button("重新加载", () => load(true));
  const toolbar = group("notes-toolbar", group("notes-toolbar-group", link("← 返回笔记库", notesHash()), select),
    group("notes-toolbar-group", fonts, chapter && link("去刷本章题", practiceHash(chapter.id), "btn small primary"), ob, reload));
  container.replaceChildren(toolbar, group("notes-reader-shell", article, toc));
  const topics = new Map(dataset.topics.filter(t => t.chapterId === chapter?.id).map(t => [headingSlug(t.title), t]));
  let headings = [], refreshers = [], active, frame, revision = 0;
  const disposeMd = bindMarkdownInteractions(article, { onInternalNav({ noteFile, section }) {
    if (noteFile === file && section) {
      const h = locate(headings, { section });
      if (h) return goTo(h);
    }
    navigate(noteHref(dataset, noteFile, section));
  } });
  function goTo(h) {
    history.replaceState(null, "", noteHref(dataset, file, h.slug, h.line));
    reveal(h);
  }
  function syncToc() {
    frame = null;
    const edge = toolbar.getBoundingClientRect().bottom + 32;
    const h = headings.findLast(item => item.node.getClientRects().length && item.node.getBoundingClientRect().top <= edge) || headings[0];
    if (!h || h === active) return;
    active?.link.classList.remove("is-active");
    h.link.classList.add("is-active");
    active = h;
    setObsidianLink(ob, file, h.title);
    const rect = h.link.getBoundingClientRect(), panel = toc.getBoundingClientRect();
    if (rect.top < panel.top || rect.bottom > panel.bottom) toc.scrollTop += rect.top - panel.top - panel.height / 3;
  }
  function scheduleSync() {
    if (frame == null) frame = requestAnimationFrame(syncToc);
  }
  function draw(content, target) {
    headings = renderDocument(article, content, file, dataset);
    for (const h of headings) {
      h.node.style.scrollMarginTop = `${toolbar.getBoundingClientRect().bottom + 16}px`;
      h.link = link(h.title, noteHref(dataset, file, h.slug, h.line), `notes-toc-link lvl-${Math.min(h.level, 4)}`);
      h.link.addEventListener("click", e => {
        if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        goTo(h);
      });
      const topic = topics.get(headingSlug(h.title));
      if (topic?.questionIds.length) {
        h.link.append(el("span", "notes-toc-qcount", String(topic.questionIds.length)));
        refreshers.push(attachTopic(h, topic, dataset));
      }
      const li = el("li");
      li.append(h.link);
      list.append(li);
    }
    toc.hidden = !headings.length;
    const h = locate(headings, target);
    if (h) reveal(h);
    scheduleSync();
  }
  async function load(force) {
    const version = ++revision;
    const current = () => !signal.aborted && revision === version;
    const target = active ? { section: active.slug, line: active.line } : route.params || {};
    headings = [];
    refreshers = [];
    active = null;
    toc.hidden = true;
    list.replaceChildren();
    reload.disabled = true;
    setObsidianLink(ob, file, "");
    article.replaceChildren(el("p", "sub", "正在读取本机笔记…"));
    const health = await checkNotesHealth(true);
    if (!current()) return;
    onHealthChange?.(health);
    setObsidianLink(ob, file, "");
    try {
      if (!health.available) {
        article.replaceChildren(offline(() => load(true)));
        return;
      }
      const doc = await getNoteFile(file, { force });
      if (current()) draw(doc.content, target);
    } catch (error) {
      if (current()) article.replaceChildren(offline(() => load(true), false, `读取 ${file} 失败。${error.message}`));
    } finally {
      if (current()) reload.disabled = false;
    }
  }
  window.addEventListener("scroll", scheduleSync, { passive: true, signal });
  window.addEventListener("cn-exercises:changed", () => refreshers.forEach(refresh => refresh()), { signal });
  signal.addEventListener("abort", () => {
    cancelAnimationFrame(frame);
    disposeMd();
  }, { once: true });
  load(false);
}

export function renderNotesPage(container, route, dataset, { onHealthChange } = {}) {
  const controller = new AbortController();
  if (route.chapterId) renderReader(container, route, dataset, onHealthChange, controller.signal);
  else renderLibrary(container, dataset, onHealthChange, controller.signal);
  return () => controller.abort();
}

export function mountNotesPane(host, { question, dataset, initialTopic = "" }) {
  const file = question.noteFile;
  let title = initialTopic || question.primaryTopic || "";
  let full = !title, revision = 0, disposed = false;
  const topics = el("div", "notes-pane-topics");
  const modes = el("div", "seg notes-pane-modes");
  const body = el("div", "notes-pane-body md-content");
  const page = link("独立页阅读", "", "btn small obsidian-ghost");
  const ob = link("↗ Obsidian", "", "btn small obsidian-ghost");
  const save = button("划词存收藏", () => {
    const selection = window.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed || !body.contains(selection.getRangeAt(0).commonAncestorContainer)) {
      showToast("请先在本地笔记中选中文字。");
      return;
    }
    const result = addQuestionNote(question.id, selection.toString());
    showToast(result.ok ? (result.duplicate ? "这段内容已收藏" : "已存入本题收藏") : result.reason === "limit" ? "本题收藏已达 50 条上限" : "未能收藏，请重新选择文字");
  });
  save.addEventListener("mousedown", e => e.preventDefault());
  const sectionBtn = button("仅看本节", () => { full = false; load(); }, "");
  const chapterBtn = button("整章原文", () => { full = true; load(); }, "");
  modes.append(sectionBtn, chapterBtn);
  host.replaceChildren(group("notes-pane-head", topics, group("notes-pane-controls", modes, save, page, ob)), body);
  const disposeMd = bindMarkdownInteractions(body);
  function updateControls() {
    const choices = [...new Set([...(question.topicTitles || []), title].filter(Boolean))];
    topics.replaceChildren(...choices.map(t => {
      const b = button(t, () => selectTopic(t), "notes-pane-topic-btn");
      b.classList.toggle("is-active", t === title);
      b.setAttribute("aria-pressed", String(t === title));
      return b;
    }));
    sectionBtn.disabled = !title;
    sectionBtn.setAttribute("aria-pressed", String(!full));
    chapterBtn.setAttribute("aria-pressed", String(full));
    const resolvedTitle = title ? (dataset.resolveNoteHeading?.(file, title) || title) : "";
    page.href = noteHref(dataset, file, title ? headingSlug(title) : "");
    setObsidianLink(ob, file, resolvedTitle);
  }
  async function load(force = false) {
    if (disposed) return;
    const version = ++revision;
    const current = () => !disposed && version === revision;
    updateControls();
    body.scrollTop = 0;
    body.replaceChildren(el("p", "sub", "正在读取本机笔记…"));
    const health = await checkNotesHealth(force);
    if (!current()) return;
    const resolvedTitle = title ? (dataset.resolveNoteHeading?.(file, title) || title) : "";
    setObsidianLink(ob, file, resolvedTitle);
    const retry = () => load(true);
    if (!health.available) {
      body.replaceChildren(offline(retry, true));
      return;
    }
    try {
      const doc = full ? await getNoteFile(file, { force }) : await getNoteSection(file, { title });
      if (!current()) return;
      if (!doc) {
        const h = await checkNotesHealth(true);
        if (current()) body.replaceChildren(h.available
          ? group("notes-offline", el("p", "sub", "未找到该小节，可切换至整章原文。"), button("重新检测", retry))
          : offline(retry, true));
        return;
      }
      const headings = renderDocument(body, full ? doc.content : doc.markdown, file, dataset);
      if (!full && doc.title) setObsidianLink(ob, file, doc.title);
      if (full && title) {
        const matched = locate(headings, { section: headingSlug(title) });
        if (matched?.title) setObsidianLink(ob, file, matched.title);
        reveal(matched, body);
      }
      if (!full && doc.truncated) body.append(el("p", "sub", "本节较长，切换至整章原文可继续阅读。"));
    } catch {
      if (current()) body.replaceChildren(offline(retry, true, "无法读取这篇笔记，请确认本机服务与文件名。"));
    }
  }
  function selectTopic(topicTitle) {
    if (!topicTitle || disposed) return;
    title = topicTitle;
    load();
  }
  load();
  return { selectTopic, dispose() { disposed = true; disposeMd(); } };
}
