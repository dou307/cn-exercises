/** 学习统计。正确率按当前有效记录统计，日历保留历次作答。 */
import * as store from "./store.js";
import { storageKey } from "./settings.js";
import { getChapterProgress } from "./study-plan.js";
import { chapterHash, notesHash, queueHash, examHash, zjuHash } from "./router.js";
import { headingSlug } from "./markdown.js";

const HISTORY_KEY = storageKey("exam-history:v1");
const WEEKDAYS = "一二三四五六日";
const WEEKS = 24;
const percent = (n, total) => total ? `${Math.round(n / total * 100)}%` : "—";

function element(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
}
function link(text, href, cls = "btn small") {
  const a = element("a", cls, text);
  a.href = href;
  return a;
}
function bar(ok, wrong, total) {
  const track = element("div", "stat-bar");
  for (const [value, cls] of [[ok, "stat-bar-ok"], [wrong, "stat-bar-bad"]]) {
    const fill = element("i", cls);
    fill.style.width = `${total ? value / total * 100 : 0}%`;
    track.append(fill);
  }
  return track;
}
function dayCounts(questions) {
  const records = {};
  for (const q of questions) {
    for (const record of store.getAllRecords(q.id)) {
      const date = new Date(record.at);
      if (Number.isNaN(date.getTime())) continue;
      const key = store.localDateKey(date);
      records[key] = (records[key] || 0) + 1;
    }
  }
  for (const [day, count] of Object.entries(store.getDailyActivity())) {
    records[day] = Math.max(records[day] || 0, Number(count) || 0);
  }
  return records;
}
function offset(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 12);
}
function streak(counts, today) {
  let date = counts[store.localDateKey(today)] ? today : offset(today, -1);
  let days = 0;
  while (counts[store.localDateKey(date)]) {
    days++;
    date = offset(date, -1);
  }
  return days;
}

function calendar(counts, today, signal) {
  const panel = element("section", "heatmap-panel");
  panel.innerHTML = `<div class="heatmap-head"><h2 class="heatmap-title">近 24 周作答</h2></div>
    <div class="heatmap-kpis"></div>
    <div class="heatmap-scroll"><div class="heatmap-cal">
      <div class="heatmap-months-wrap" aria-hidden="true"><span></span><div class="heatmap-months"></div></div>
      <div class="heatmap-grid-wrap"><div class="heatmap-weekdays" aria-hidden="true"></div><div class="heatmap"></div></div>
    </div></div>
    <div class="heatmap-foot"><span>每格代表一天</span><span class="heatmap-legend">少</span></div>
    <div class="heatmap-tooltip" role="tooltip" hidden></div>`;
  const find = selector => panel.querySelector(selector);
  const grid = find(".heatmap");
  const months = find(".heatmap-months");
  const scroller = find(".heatmap-scroll");
  const tooltip = find(".heatmap-tooltip");
  const legend = find(".heatmap-legend");
  for (let level = 0; level <= 4; level++) {
    const swatch = element("i", "heat-legend-swatch");
    swatch.dataset.level = level;
    swatch.title = ["0 次", "1–4 次", "5–14 次", "15–29 次", "至少 30 次"][level];
    legend.append(swatch);
  }
  legend.append("多");
  [...WEEKDAYS].forEach((name, i) => find(".heatmap-weekdays").append(element("span", "", i % 2 ? "" : name)));
  const todayKey = store.localDateKey(today);
  const last = (WEEKS - 1) * 7 + (today.getDay() + 6) % 7;
  let total = 0, active = 0, run = 0, longest = 0;
  let lastMonth = -1, labelWeek = -2;
  for (let i = 0; i < WEEKS * 7; i++) {
    if (i > last) {
      const pad = element("span", "heat-cell-pad");
      pad.setAttribute("aria-hidden", "true");
      grid.append(pad);
      continue;
    }
    const date = offset(today, i - last);
    const day = store.localDateKey(date);
    const week = Math.floor(i / 7);
    const month = date.getMonth();
    if (month !== lastMonth && week - labelWeek >= 2) {
      const label = element("span", "", `${month + 1}月`);
      label.style.gridColumn = String(week + 1);
      if (week === WEEKS - 1) label.style.transform = "translateX(-12px)";
      months.append(label);
      labelWeek = week;
      lastMonth = month;
    }
    const n = counts[day] || 0;
    total += n;
    if (n) active++;
    run = n ? run + 1 : 0;
    longest = Math.max(longest, run);
    const cell = element("button", "heat-cell");
    cell.type = "button";
    cell.dataset.date = day;
    cell.dataset.count = n;
    cell.dataset.level = n >= 30 ? 4 : n >= 15 ? 3 : n >= 5 ? 2 : n ? 1 : 0;
    if (day === todayKey) cell.dataset.today = "true";
    cell.setAttribute("aria-label", `${day} 周${WEEKDAYS[i % 7]} · 作答 ${n} 次`);
    grid.append(cell);
  }
  const current = counts[todayKey] || 0;
  const kpis = find(".heatmap-kpis");
  kpis.append(element("span", "heatmap-kpi", `总计 ${total} 次`), element("span", "heatmap-kpi", `活跃 ${active} 天`),
    element("span", `heatmap-kpi${current ? " is-active" : ""}`, `今日 ${current} 次`), element("span", "heatmap-kpi", `最长连续 ${longest} 天`));

  // 提示层置于横向滚动区外，同时限制在面板和可视窗口范围内。
  let anchor;
  function hide() { tooltip.hidden = true; anchor = null; }
  function position() {
    if (!anchor) return;
    const cell = anchor.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const clip = scroller.getBoundingClientRect();
    if (cell.right < clip.left || cell.left > clip.right || cell.bottom < 0 || cell.top > innerHeight) return hide();
    const half = tooltip.offsetWidth / 2 + 4;
    const left = Math.max(box.left, 0) + half;
    const right = Math.min(box.right, innerWidth) - half;
    const below = cell.top < tooltip.offsetHeight + 10;
    tooltip.dataset.placement = below ? "bottom" : "top";
    tooltip.style.left = `${Math.max(left, Math.min(right, cell.left + cell.width / 2)) - box.left}px`;
    tooltip.style.top = `${(below ? cell.bottom + 7 : cell.top - 7) - box.top}px`;
  }
  for (const event of ["mouseover", "focusin", "click"]) {
    grid.addEventListener(event, e => {
      if (!e.target.matches(".heat-cell")) return;
      anchor = e.target;
      tooltip.textContent = anchor.getAttribute("aria-label");
      tooltip.hidden = false;
      position();
    }, { signal });
  }
  grid.addEventListener("mouseout", hide, { signal });
  grid.addEventListener("focusout", hide, { signal });
  grid.addEventListener("keydown", e => { if (e.key === "Escape") hide(); }, { signal });
  window.addEventListener("scroll", position, { signal, capture: true });
  window.addEventListener("resize", position, { signal });
  requestAnimationFrame(() => { if (!signal.aborted) scroller.scrollLeft = scroller.scrollWidth; });
  return panel;
}

function weakTopics(dataset) {
  const card = element("section", "card");
  card.append(element("h2", "", "薄弱知识点 Top 12"), element("p", "sub", "按当前错题数排序，错题数相同时优先复习正确率较低的考点。"));
  const list = element("div", "weak-topics-list");
  const weak = dataset.topics.map(topic => {
    let wrong = 0, right = 0;
    for (const id of topic.questionIds) {
      const status = store.getStatus(dataset.byId.get(id));
      if (status === "wrong") wrong++;
      if (status === "correct") right++;
    }
    const answered = right + wrong;
    return { topic, wrong, right, answered, rate: answered ? right / answered : 1 };
  }).filter(t => t.answered && (t.wrong || t.rate < 0.85))
    .sort((a, b) => b.wrong - a.wrong || a.rate - b.rate).slice(0, 12);
  for (const { topic, wrong, right, answered } of weak) {
    const ch = topic.chapterId;
    const row = element("div", "weak-topic-row");
    const label = element("div");
    label.append(element("div", "weak-topic-title", topic.title), element("div", "weak-topic-sub", `第 ${ch} 章 ${topic.chapterTitle} · 已答 ${answered} 题`));
    const progress = element("div");
    progress.append(bar(right, wrong, answered), element("div", "weak-topic-sub", `错 ${wrong} 题 · 正确率 ${percent(right, answered)}`));
    const actions = element("div", "weak-topic-actions");
    actions.append(link("看笔记", notesHash(ch, { section: headingSlug(topic.title) })),
      link("专项刷题", queueHash({ mode: "topic", ch, topic: topic.title, fresh: "1" }), "btn small primary"));
    row.append(label, progress, actions);
    list.append(row);
  }
  if (!weak.length) list.append(element("p", "sub", "暂无需要巩固的考点，完成练习后可在这里查看诊断。"));
  card.append(list);
  return card;
}

function chapterCard(rows) {
  const card = element("section", "card");
  const list = element("div", "stat-chapters");
  card.append(element("h2", "", "分章进度"), list);
  for (const { chapter, total, covered, mastered, wrong } of rows) {
    const ch = chapter.id;
    const row = element("div", "stat-chapter");
    row.dataset.ch = ch;
    const meta = element("div", "stat-ch-meta", `已覆盖 ${covered} / ${total} · 正确率 ${percent(mastered, covered)}`);
    if (wrong) meta.append(link(`错 ${wrong} 题`, queueHash({ mode: "wrong", ch, fresh: "1" }), "badge bad"));
    row.append(link(`第 ${ch} 章 ${chapter.titleZh}`, chapterHash(ch), "stat-ch-name"), bar(mastered, wrong, total), meta);
    list.append(row);
  }
  return card;
}

function historyCard() {
  const card = element("section", "card");
  card.append(element("h2", "", "模拟考试历史记录"));
  let history = [];
  try {
    const stored = JSON.parse(localStorage.getItem(HISTORY_KEY));
    if (Array.isArray(stored)) history = stored.filter(row => row?.total > 0).slice(-10).reverse();
  } catch { /* 不改动异常的本地记录 */ }
  if (!history.length) {
    card.append(element("p", "sub", "还没有考试记录。"), link("去模拟考试", examHash()));
    return card;
  }
  const wrap = element("div", "table-wrap");
  wrap.innerHTML = `<table class="exam-table"><thead><tr><th>交卷时间</th><th>试卷</th><th>答对 / 总题数</th><th>正确率</th><th>用时</th></tr></thead><tbody></tbody></table>`;
  for (const row of history) {
    const tr = element("tr");
    const date = new Date(row.at || row.finishedAt);
    const seconds = Number(row.durationSec) || 0;
    for (const value of [Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("zh-CN"), row.title || "模拟考试",
      `${row.correct} / ${row.total}`, percent(row.correct, row.total), `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒`]) {
      tr.append(element("td", "", value));
    }
    wrap.querySelector("tbody").append(tr);
  }
  card.append(wrap);
  return card;
}

function zjuBankCard(dataset) {
  const banks = dataset.zjuBanks || [];
  if (!banks.length) return null;
  const card = element("section", "card");
  const list = element("div", "stat-chapters");
  card.append(
    element("h2", "", "浙大计院题库进度"),
    element("p", "sub", "以下题目已按章节并入上方 1–7 章，此处按原卷/作业分类汇总，与分章进度共享同一作答记录。"),
    list
  );
  for (const bank of banks) {
    const scorable = bank.questions.filter(q => !q.disputed && !q.unavailable);
    let mastered = 0, wrong = 0;
    for (const q of scorable) {
      const st = store.getStatus(q);
      if (st === "correct") mastered++;
      else if (st === "wrong") wrong++;
    }
    const covered = mastered + wrong;
    const total = scorable.length;
    const row = element("div", "stat-chapter");
    const meta = element("div", "stat-ch-meta", `已覆盖 ${covered} / ${total} · 正确率 ${percent(mastered, covered)}`);
    row.append(link(bank.title, zjuHash(bank.id), "stat-ch-name"), bar(mastered, wrong, total), meta);
    list.append(row);
  }
  return card;
}

export function renderStats(container, route, dataset) {
  const lifetime = new AbortController();
  let view;
  function render() {
    view?.abort();
    view = new AbortController();
    const counts = dayCounts(dataset.questions);
    const today = new Date();
    const rows = dataset.chapters.map(chapter => ({ chapter, ...getChapterProgress(chapter) }));
    let totalCovered = 0, totalMastered = 0, totalWrong = 0, totalAutoAns = 0, totalAutoRight = 0;
    for (const q of dataset.questions) {
      if (q.disputed || q.unavailable) continue;
      const st = store.getStatus(q);
      if (st === "correct" || st === "wrong") {
        totalCovered++;
        if (st === "correct") totalMastered++;
        else totalWrong++;
        if (q.isAuto) {
          totalAutoAns++;
          if (st === "correct") totalAutoRight++;
        }
      }
    }
    const hero = element("section", "card");
    hero.innerHTML = `<div class="stats-hero-head"><h1>学习统计</h1><p class="sub">按每题最新有效作答统计（含 408 七章与浙大计院题库），争议题不计分。</p></div>
      <div class="stats-hero-body"><div class="stats-metrics-grid"></div></div>`;
    const metrics = hero.querySelector(".stats-metrics-grid");
    for (const [label, value, tone] of [
      ["已作答", totalCovered], ["答对", totalMastered, "ok"], ["答错", totalWrong, "bad"],
      ["客观题正确率", percent(totalAutoRight, totalAutoAns), "accent"],
      ["收藏数", store.starredQuestions().length], ["连续学习天", streak(counts, today)],
    ]) {
      const box = element("div", tone ? `stat is-${tone}` : "stat");
      box.append(element("b", "", value), element("span", "", label));
      metrics.append(box);
    }
    metrics.after(calendar(counts, today, view.signal));
    const zCard = zjuBankCard(dataset);
    container.replaceChildren(...[hero, weakTopics(dataset), chapterCard(rows), zCard, historyCard()].filter(Boolean));
  }
  window.addEventListener("cn-exercises:changed", render, { signal: lifetime.signal });
  window.addEventListener("storage", e => { if (e.key === HISTORY_KEY) render(); }, { signal: lifetime.signal });
  render();
  return () => { lifetime.abort(); view.abort(); };
}
