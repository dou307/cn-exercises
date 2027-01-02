/** 模拟考试。所有组卷入口共用同一旧卷确认流程，只有交卷才写学习记录。 */
import * as store from "./store.js";
import { storageKey } from "./settings.js";
import { createCustomQueue, setQuestionProgress } from "./practice.js";
import { CHAPTER_QUIZ_LIMIT, recordReviewOutcome, sprintQuestions } from "./study-plan.js";
import { uniquePractice, kinds } from "./catalog.js";
import { renderMath } from "./math.js";
import { openImageLightbox } from "./notes-client.js";
import { showToast } from "./toast.js";
import { navigate, examHash } from "./router.js";

const ACTIVE_KEY = storageKey("exam-active");
const LAST_KEY = storageKey("exam-last");
const HISTORY_KEY = storageKey("exam-history:v1");

function node(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function button(text, action, cls = "btn") {
  const btn = node("button", cls, text);
  btn.type = "button";
  btn.onclick = action;
  return btn;
}
function clock(seconds) {
  const fmt = n => String(n).padStart(2, "0");
  return `${fmt(Math.floor(seconds / 60))}:${fmt(seconds % 60)}`;
}
function readActive() {
  try {
    const raw = sessionStorage.getItem(ACTIVE_KEY);
    if (raw === null) return null;
    return JSON.parse(raw) || {};
  } catch { return {}; } // 无法读取的旧卷也不得直接覆盖。
}
function saveActive(active) {
  try {
    sessionStorage.setItem(ACTIVE_KEY, JSON.stringify(active));
    return true;
  } catch {
    showToast("试卷保存失败，请检查浏览器存储空间并保留本页。");
    return false;
  }
}
function saveHistory(summary) {
  try {
    const rows = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    rows.push(summary);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(rows.slice(-50)));
  } catch { showToast("本次成绩未能写入考试历史，请检查本机存储。"); }
}
function shuffle(pool) {
  const arr = pool.slice();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function priority(q) {
  return Number(store.getStatus(q) === "wrong" || store.isStarred(q.id));
}
function selectQuestions({ pool, count, source, coverAll }) {
  const list = shuffle(pool);
  if (source === "wrong_fav") {
    list.sort((a, b) => priority(b) - priority(a));
  }
  if (!coverAll) return list.slice(0, count);
  // 全真卷先为每章留一题，再从剩余题池补齐并随机排序。
  const first = new Map();
  const rest = [];
  for (const q of list) {
    if (first.has(q.noteChapter)) rest.push(q);
    else first.set(q.noteChapter, q);
  }
  return shuffle([...first.values(), ...rest].slice(0, count));
}

// 与练习页共用 CN 题库内的题干、选项和解析 HTML。用户输入与存储内容只以文本显示。
function questionBody(q, selected, onPick) {
  const wrap = node("div");
  const stem = node("div", "stem");
  stem.innerHTML = q.stemHtml;
  const options = node("div", "options");
  for (const opt of q.options) {
    const row = onPick ? button("", () => onPick(opt.key), "opt") : node("div", "opt");
    row.dataset.pick = opt.key;
    if (onPick) row.setAttribute("aria-pressed", String(selected === opt.key));
    else if (opt.key === q.answer) row.classList.add("is-right");
    else if (opt.key === selected) row.classList.add("is-wrong");
    const content = node("span", "opt-text");
    content.innerHTML = opt.html;
    row.append(node("span", "key", opt.key), content);
    options.append(row);
  }
  wrap.append(stem, options);
  if (!onPick) {
    const explain = node("div", "explain");
    explain.append(node("strong", "answer-line", `你的答案：${selected || "未答"} · 参考答案：${q.answer}`));
    const source = node("div", "explain-body");
    source.innerHTML = q.answerHtml || "暂无解析";
    explain.append(node("h4", "", "参考解析"), source);
    const review = q.review;
    if (review && review.status !== "verified") {
      const box = node("div", "review-box is-warn");
      const labels = { qualified: "注意前提", corrected: "已勘误 · 自评", disputed: "答案有争议 · 不计分" };
      box.append(node("h4", "", labels[review.status] || "答题提示"));
      if (review.answerLabel) box.append(node("div", "answer-line", `参考结论：${review.answerLabel}`));
      if (review.conclusion) box.append(node("p", "", review.conclusion));
      explain.append(box);
    }
    if (q.examTip) {
      const tip = node("div", "exam-tip");
      tip.append(node("h4", "", "浙大 26–27 口径提醒"), node("p", "", q.examTip));
      explain.append(tip);
    }
    wrap.append(explain);
  }
  if (typeof wrap.addEventListener === "function") {
    wrap.addEventListener("click", (event) => {
      const img = event.target?.closest?.(".stem img, .explain img");
      if (!img || !img.src) return;
      openImageLightbox(img.src, img.alt || "");
    });
  }
  renderMath(wrap);
  return wrap;
}

export function renderExam(container, route, dataset) {
  const params = route.params || {};
  const { chapters, byId } = dataset;
  const eligible = dataset.questions.filter(q => q.isAuto && !q.disputed);
  const banks = {
    sprint: sprintQuestions(dataset.questions).filter(q => q.isAuto),
    core: eligible.filter(q => !q.isZjuBank),
    zju: eligible.filter(q => q.isZjuBank),
    all: eligible,
  };
  const all = chapters.map(ch => ch.id);
  const learned = all.filter(id => store.isChapterStudied(id));
  const chParam = all.find(id => id === Number(params.ch));
  const defaults = chParam ? [chParam] : learned.length ? learned : all;
  function poolFor(ids, source, bank) {
    const pool = banks[bank].filter(q => ids.includes(q.noteChapter)
      && (source !== "unanswered" || store.getStatus(q) === "unanswered"));
    if (bank === "sprint") return pool;
    // 自选卷先限定题源，错题抽测优先保留同组中实际答错或收藏的 ID。
    return uniquePractice(source === "wrong_fav" ? [...pool.filter(priority), ...pool] : pool);
  }
  let screen = new AbortController();
  let timer;
  function cleanup() {
    clearInterval(timer);
    screen.abort();
    setQuestionProgress(null);
  }
  function show(...cards) {
    cleanup();
    screen = new AbortController();
    container.replaceChildren(...cards);
    window.scrollTo(0, 0);
  }
  function consumeParams() {
    if (location.hash.startsWith("#/exam?")) history.replaceState(history.state, "", examHash());
  }
  function preset(kind, chapter) {
    const single = [chapter || chParam || defaults[0]];
    const config = {
      mock40: { ids: all, count: 40, timed: true, coverAll: true, bank: "sprint", title: "40 题第一梯队混合模考" },
      zju40: { ids: all, count: 40, timed: true, coverAll: true, bank: "zju", title: "40 题浙大计院英文仿真" },
      daily: { ids: learned.length ? learned : all, count: 20, timed: true, bank: "sprint", title: "第一梯队速测" },
      chapter: { ids: single, count: CHAPTER_QUIZ_LIMIT, timed: true, bank: "sprint", title: `第 ${single[0]} 章第一梯队过关小测` },
      wrong: { ids: all, count: 20, source: "wrong_fav", timed: false, bank: "all", title: "错题巩固抽测" },
    }[kind];
    const pool = poolFor(config.ids, config.source, config.bank);
    const count = Math.min(config.count, pool.length);
    return { ...config, pool, count, title: kind === "daily" ? `${count} 题${config.title}` : config.title };
  }
  function start(config, confirmed = null) {
    const old = readActive();
    if (old && JSON.stringify(old) !== JSON.stringify(confirmed)) return conflict(old, config);
    const picked = selectQuestions(config);
    if (!picked.length) { setup(); showToast("当前题池为空，请调整章节或题源。"); return; }
    const now = Date.now();
    const active = {
      v: 1, title: config.title, ids: picked.map(q => q.id), chapters: config.ids,
      answers: {}, flagged: {}, current: 0, startedAt: new Date(now).toISOString(),
      deadline: config.timed ? now + picked.length * 90000 : null,
    };
    if (saveActive(active)) play(active);
  }
  function canResume(old) {
    return Array.isArray(old.ids) && old.ids.length && old.ids.every(id => byId.get(id)?.isAuto);
  }
  function conflict(old, config) {
    const card = node("section", "card exam-conflict-card");
    const expired = old.deadline && old.deadline <= Date.now();
    card.append(node("h1", "", "有一份未完成的试卷"));
    if (expired) card.append(node("span", "badge bad", "原试卷已超时，继续后可查看并手动交卷"));
    const valid = canResume(old);
    card.append(node("p", "sub", valid
      ? `旧卷共 ${old.ids.length} 题，已答 ${old.ids.filter(id => old.answers?.[id]).length} 题。开始「${config.title}」将放弃旧卷，不计入学习记录。`
      : "旧卷数据无法完整读取，已保留原记录。放弃旧卷后才能开始新卷。"));
    const actions = node("div", "actions");
    const resume = button("继续未完成试卷", () => play(old), "btn primary");
    resume.disabled = !valid;
    actions.append(resume, button("放弃旧卷并开始新卷", () => start(config, old), "btn bad-soft-btn"));
    card.append(actions);
    show(card);
  }

  function setup() {
    consumeParams();
    const card = node("section", "card");
    card.innerHTML = `<h1>模拟考试</h1><p class="sub">只抽取自动判分的单选和判断题。交卷后计入学习记录。</p>
      <div class="exam-presets"></div>
      <div class="exam-section"><strong>题库范围</strong><div class="exam-radios" data-bank></div></div>
      <div class="exam-section"><div class="exam-section-head"><strong>选择章节</strong><div class="exam-mini-actions"></div></div><div class="exam-chapters"></div></div>
      <div class="exam-section"><strong>题量</strong><div class="exam-radios" data-count></div></div>
      <div class="exam-section"><strong>题源</strong><div class="exam-radios" data-source></div></div>
      <div class="exam-section exam-toggle-row"><label class="exam-check"><input type="checkbox" id="examTimed" checked>限时（每题 1.5 分钟）</label></div>
      <div class="actions"><span class="exam-pool-hint" role="status"></span></div>`;
    const find = s => card.querySelector(s);
    const old = readActive();
    if (old && canResume(old)) find(".exam-presets").before(button("继续未完成试卷", () => play(old), "btn primary"));
    const boxes = chapters.map(ch => {
      const label = node("label", "exam-check");
      const input = node("input");
      input.type = "checkbox";
      input.value = ch.id;
      input.checked = defaults.includes(ch.id);
      const textSpan = node("span");
      label.append(input, textSpan);
      find(".exam-chapters").append(label);
      return { input, textSpan, ch };
    });
    for (const [label, ids] of [["全选", all], ["只选已学章", learned], ["清空", []]]) {
      find(".exam-mini-actions").append(button(label, () => {
        boxes.forEach(({ input }) => { input.checked = ids.includes(Number(input.value)); });
        update();
      }, "btn small ghost"));
    }
    function radios(parent, name, options, initial) {
      for (const [value, text] of options) {
        const label = node("label", "exam-radio");
        const input = node("input");
        Object.assign(input, { type: "radio", name, value, checked: value === initial });
        label.append(input, text);
        find(parent).append(label);
      }
    }
    const defaultBank = params.bank && ["core", "zju", "all"].includes(params.bank) ? params.bank : "core";
    const zjuCount = poolFor(all, "all", "zju").length;
    radios("[data-bank]", "examBank", [
      ["core", `408 + 第 7 章（${poolFor(all, "all", "core").length} 题）`],
      ["zju", `浙大计院英文题库（${zjuCount} 题）`],
      ["all", `全站合并（${poolFor(all, "all", "all").length} 题）`],
    ], defaultBank);
    radios("[data-count]", "examCount", [10, 15, 20, 40].map(n => [n, `${n} 题`]), 20);
    radios("[data-source]", "examSource", [["all", "全部"], ["unanswered", "只出未做过"], ["wrong_fav", "优先错题与收藏"]], "all");
    const selection = () => {
      const bank = find('[name="examBank"]:checked').value;
      const ids = boxes.filter(({ input }) => input.checked).map(({ input }) => Number(input.value));
      const count = Number(find('[name="examCount"]:checked').value);
      const source = find('[name="examSource"]:checked').value;
      const bankLabel = bank === "zju" ? "浙大计院自选卷" : bank === "all" ? "全站自选卷" : "自选模拟卷";
      return { ids, count, source, bank, timed: find("#examTimed").checked, pool: poolFor(ids, source, bank), title: bankLabel };
    };
    const begin = button("开始考试", () => start(selection()), "btn primary");
    find(".actions").prepend(begin);
    const singleCh = () => selection().ids[0] || chParam || defaults[0];
    const daily = preset("daily");
    for (const [key, title, desc] of [
      ["mock40", "40 题第一梯队混合模考", "浙大题与第 3–5 章 408 题 · 60 分钟"],
      ["zju40", "40 题浙大计院英文仿真", `核心题库 / 韩劲松 / 历年真题 / 智云补充（${zjuCount} 题池）· 60 分钟`],
      ["daily", daily.title, `${learned.length ? "已学章节" : "全 7 章"} · ${daily.count * 1.5} 分钟`],
      ["chapter", "第一梯队单章过关小测", ""],
      ["wrong", "错题巩固抽测", "全站优先错题与收藏 · 20 题 · 不限时"],
    ]) {
      const btn = button("", () => start(preset(key, singleCh())), "exam-preset");
      btn.dataset.preset = key;
      btn.append(node("strong", "", title), node("span", "", desc));
      find(".exam-presets").append(btn);
    }
    function update() {
      const { pool, count, timed, bank } = selection();
      boxes.forEach(({ textSpan, ch }) => {
        textSpan.textContent = `第 ${ch.id} 章 ${ch.titleZh}（${poolFor([ch.id], "all", bank).length} 题）`;
      });
      const size = Math.min(pool.length, count);
      begin.disabled = !size;
      find(".exam-pool-hint").textContent = `当前题池可用：${pool.length} 题 · ` + (size
        ? `本卷 ${size} 题 · ${timed ? `限时 ${size * 1.5} 分钟` : "不限时"}` : "请调整章节或题源");
      const ch = singleCh();
      const n = Math.min(CHAPTER_QUIZ_LIMIT, poolFor([ch], "all", "sprint").length);
      find('[data-preset="chapter"]').disabled = !n;
      find('[data-preset="chapter"] span').textContent = `第 ${ch} 章 · ${n} 题 · ${n * 1.5} 分钟`;
    }
    card.onchange = update;
    update();
    show(card);
    window.addEventListener("cn-exercises:changed", update, { signal: screen.signal });
  }

  function play(active) {
    consumeParams();
    const { ids, deadline } = active;
    active.answers ||= {};
    active.flagged ||= {};
    if (!Number.isInteger(active.current) || !ids[active.current]) active.current = 0;
    const started = new Date(active.startedAt).getTime() || Date.now();
    const expired = () => Boolean(deadline && Date.now() >= deadline);
    const head = node("section", "card");
    head.innerHTML = `<div class="exam-head-row"><h1>模拟考试</h1><span class="exam-timer" role="timer"></span></div>
      <p class="sub" id="examAnsweredStatus" role="status"></p><nav class="exam-grid" aria-label="题目序号"></nav>`;
    const time = head.querySelector(".exam-timer");
    const status = head.querySelector("#examAnsweredStatus");
    const card = node("article", "card exam-card");
    head.firstElementChild.append(button("重新组卷", setup, "btn small ghost"));
    const grid = ids.map((id, i) => button(i + 1, () => jump(i), "exam-grid-btn"));
    head.querySelector("nav").append(...grid);
    show(head, card);
    const { signal } = screen;
    const routeHash = location.hash;
    const visible = () => !signal.aborted && card.isConnected && !document.hidden && location.hash === routeHash;
    // 在后台、冲突页或刷新前已到时的卷子只锁定答案，必须显式交卷。
    let watching = visible() && !expired();
    let finished = false;
    const answered = () => ids.filter(id => active.answers[id]).length;
    function finish(auto) {
      if (signal.aborted || finished) return;
      if (!auto && !window.confirm(`已答 ${answered()} / ${ids.length} 题，未答 ${ids.length - answered()} 题。确认交卷吗？`)) return;
      const current = readActive();
      if (!current || current.startedAt !== active.startedAt || JSON.stringify(current.ids) !== JSON.stringify(ids)) {
        clearInterval(timer);
        showToast("当前试卷已变化，请刷新后查看。");
        return;
      }
      finished = true;
      clearInterval(timer);
      const items = ids.map(id => {
        const q = byId.get(id);
        const sel = active.answers[id] || "";
        return { id, ch: q.noteChapter, sel, correct: sel === q.answer, flagged: Boolean(active.flagged[id]) };
      });
      const now = Date.now();
      const summary = {
        title: active.title || "模拟考试", at: new Date(now).toISOString(), total: ids.length,
        correct: items.filter(item => item.correct).length, unanswered: ids.length - answered(),
        durationSec: Math.max(0, Math.round((Math.min(now, deadline || now) - started) / 1000)),
      };
      const result = { ...summary, items };
      try {
        sessionStorage.setItem(LAST_KEY, JSON.stringify(result));
        sessionStorage.removeItem(ACTIVE_KEY);
      } catch {
        finished = false;
        showToast("成绩保存失败，已保留试卷，请清理浏览器存储后手动交卷。");
        return;
      }
      for (const { id, sel, correct } of items) {
        if (!sel) continue;
        const q = byId.get(id);
        store.recordAnswer(q, sel, correct);
        recordReviewOutcome(q.id, correct, { attemptCount: store.getAttemptCount(q.id) });
      }
      saveHistory(summary);
      results(result);
      if (auto) showToast("考试时间到，已自动交卷。");
    }
    function tick() {
      if (!visible()) { watching = false; return; }
      const seconds = deadline ? Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        : Math.max(0, Math.floor((Date.now() - started) / 1000));
      time.textContent = `${deadline ? "剩余" : "用时"} ${clock(seconds)}`;
      time.classList.toggle("is-urgent", Boolean(deadline && seconds <= 120));
      if (expired()) {
        clearInterval(timer);
        if (watching) { watching = false; finish(true); }
        if (!signal.aborted) {
          time.textContent = "时间已到，请手动交卷";
          card.querySelectorAll(".opt, .exam-flag-btn").forEach(btn => { btn.disabled = true; });
        }
      } else watching = true;
    }
    function update() {
      const id = ids[active.current];
      const flagged = Boolean(active.flagged[id]);
      const flag = card.querySelector(".exam-flag-btn");
      flag.textContent = flagged ? "⚑ 取消存疑" : "⚑ 标记存疑";
      flag.setAttribute("aria-pressed", String(flagged));
      flag.classList.toggle("is-flagged", flagged);
      card.querySelectorAll(".opt").forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.pick === active.answers[id])));
      grid.forEach((btn, i) => {
        btn.classList.toggle("is-answered", Boolean(active.answers[ids[i]]));
        btn.classList.toggle("is-flagged", Boolean(active.flagged[ids[i]]));
        btn.setAttribute("aria-current", String(i === active.current));
        btn.title = `${active.answers[ids[i]] ? "已答" : "未答"}${active.flagged[ids[i]] ? " · 存疑" : ""}`;
      });
      status.textContent = `已答 ${answered()} / ${ids.length} · 存疑 ${ids.filter(key => active.flagged[key]).length}`;
      setQuestionProgress((active.current + 1) / ids.length);
    }
    function jump(i) {
      if (signal.aborted || !ids[i]) return;
      active.current = i;
      saveActive(active);
      paint();
      window.scrollTo(0, 0);
    }
    function paint() {
      const i = active.current;
      const q = byId.get(ids[i]);
      function change(fn) {
        if (signal.aborted || expired()) return;
        fn();
        saveActive(active);
        update();
      }
      card.dataset.qid = q.id;
      const title = node("div", "exam-section-head");
      const flag = button("", () => change(() => { active.flagged[q.id] = !active.flagged[q.id]; }), "btn small exam-flag-btn exam-flag");
      flag.setAttribute("aria-keyshortcuts", "M");
      title.append(node("strong", "", `第 ${i + 1} / ${ids.length} 题 · ${kinds[q.kind]}`), flag);
      const body = questionBody(q, active.answers[q.id], key => change(() => { active.answers[q.id] = key; }));
      const pager = node("div", "pager-bar");
      const prev = button("← 上一题", () => jump(i - 1));
      const next = button("下一题 →", () => jump(i + 1));
      prev.disabled = !i;
      next.disabled = i === ids.length - 1;
      const nav = node("div", "pager-buttons");
      nav.append(prev, next);
      pager.append(nav, button("交卷", () => finish(false), "btn primary"));
      card.replaceChildren(title, body, pager);
      update();
      tick();
    }
    document.addEventListener("keydown", e => {
      if (!visible() || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
      if (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
      const key = e.key.toUpperCase();
      if (["ARROWLEFT", "ARROWRIGHT"].includes(key)) jump(active.current + (key === "ARROWLEFT" ? -1 : 1));
      else if (key === "M") { if (!e.repeat) card.querySelector(".exam-flag-btn").click(); }
      else if (/^[1-4A-D]$/.test(key)) card.querySelector(`[data-pick="${"ABCD"[Number(key) - 1] || key}"]`)?.click();
      else return;
      e.preventDefault();
    }, { signal });
    document.addEventListener("visibilitychange", tick, { signal });
    timer = setInterval(tick, 500);
    paint();
  }

  function results(result) {
    const { items, correct, total, durationSec, unanswered } = result;
    const wrong = items.filter(item => item.sel && !item.correct).map(item => item.id);
    const hero = node("section", "card exam-result-hero");
    const score = Math.round(100 * correct / total);
    hero.append(node("h1", "", "考试结果"), node("div", "exam-score", `${correct} / ${total} 分 · 正确率 ${score}%`),
      node("p", "sub", `答错 ${wrong.length} 题 · 未答 ${unanswered} 题 · 用时 ${clock(durationSec)}`));
    const actions = node("div", "actions");
    if (wrong.length) actions.append(button(`重刷本卷错题（${wrong.length} 题）`, () => {
      navigate(createCustomQueue("模拟考试错题重刷", wrong, { blind: true, backHref: examHash() }));
    }, "btn primary"));
    const stats = node("a", "btn ghost", "学习统计");
    stats.href = "#/stats";
    actions.append(button("再来一套", setup), stats);
    hero.append(actions);
    const breakdown = node("section", "card");
    breakdown.innerHTML = `<h2>分章统计</h2><div class="table-wrap"><table class="exam-table"><thead><tr><th>章节</th><th>题数</th><th>答对</th><th>未答</th><th>正确率</th></tr></thead><tbody></tbody></table></div>`;
    for (const ch of chapters) {
      const group = items.filter(item => Number(item.ch) === ch.id);
      if (!group.length) continue;
      const n = group.filter(item => item.correct).length;
      const tr = node("tr");
      for (const value of [`第 ${ch.id} 章 ${ch.titleZh}`, group.length, n, group.filter(item => !item.sel).length, `${Math.round(n / group.length * 100)}%`]) tr.append(node("td", "", value));
      breakdown.querySelector("tbody").append(tr);
    }
    const details = node("section", "card");
    const list = node("ul", "qlist");
    details.append(node("h2", "", "逐题明细"), list);
    items.forEach((item, i) => {
      const q = byId.get(item.id);
      if (!q) return;
      const li = node("li");
      const btn = button("", () => {
        if (li.lastElementChild === btn) {
          const detail = questionBody(q, item.sel);
          detail.classList.add("exam-inline-detail");
          li.append(detail);
        } else li.lastElementChild.hidden = !li.lastElementChild.hidden;
        const open = !li.lastElementChild.hidden;
        btn.setAttribute("aria-expanded", String(open));
        btn.lastElementChild.textContent = open ? "收起解析" : "展开解析";
      }, "qitem");
      btn.style.cssText = "width:100%;background:transparent;border:0;text-align:left;font:inherit;cursor:pointer";
      btn.setAttribute("aria-expanded", "false");
      btn.append(node("span", "no", i + 1), node("span", `badge ${item.correct ? "ok" : item.sel ? "bad" : ""}`, item.correct ? "答对" : item.sel ? "答错" : "未答"),
        node("span", "txt", `${item.flagged ? "⚑ " : ""}${q.stemText}`), node("span", "meta", "展开解析"));
      li.append(btn);
      list.append(li);
    });
    show(hero, breakdown, details);
  }

  const old = readActive();
  let last;
  try { last = JSON.parse(sessionStorage.getItem(LAST_KEY)); } catch {}
  if (["mock40", "zju40", "chapter", "daily", "wrong"].includes(params.preset)) start(preset(params.preset));
  else if (old && canResume(old)) play(old);
  else if (!old && !chParam && Array.isArray(last?.items) && last.items.length) results(last);
  else setup();
  return cleanup;
}
