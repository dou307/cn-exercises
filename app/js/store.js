/**
 * CN 学习记录与跨设备同步控制器。
 * 严格复用 window.CNState 与 window.CNSync，确保与已有 cn-exercises-20261023-v1
 * 本地数据及 dou307/cn-exercises-progress 私有库格式 100% 向下兼容。
 */

import { getSettings, getPrefs, saveSettings, getToken, setToken, isTestMode } from "./settings.js";

const STORAGE_KEY = isTestMode() ? "cn-exercises-test-v1" : "cn-exercises-20261023-v1";
const UI_KEY = `${STORAGE_KEY}:ui:v1`;

let dataset = null;
let state = null;
let savedState = null;
let persistBlocked = false;
let storageWarning = "";
let ui = { lastQuestionId: "" };

let syncClient = null;
let syncTimer = null;
let syncStatusText = "此设备尚未连接";
let onWarningCb = null;

export function localDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function emitChanged() {
  window.dispatchEvent(new Event("cn-exercises:changed"));
}

function setWarning(msg) {
  storageWarning = msg || "";
  if (onWarningCb) onWarningCb(storageWarning);
}

function setSyncStatus(text) {
  syncStatusText = text || "";
  window.dispatchEvent(new CustomEvent("cn-exercises:sync-status", { detail: { text: syncStatusText } }));
}

function loadUI() {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) || "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      ui = { lastQuestionId: typeof raw.lastQuestionId === "string" ? raw.lastQuestionId : "" };
    }
  } catch {
    ui = { lastQuestionId: "" };
  }
}

function saveUI() {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(ui));
  } catch {}
}

export function initStore(loadedDataset, warningCallback) {
  dataset = loadedDataset;
  onWarningCb = warningCallback || null;
  state = window.CNState.empty();
  savedState = structuredClone(state);
  persistBlocked = false;
  setWarning("");
  loadUI();

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      state = window.CNState.validateState(parsed, dataset.byId);
      savedState = structuredClone(state);
    }
  } catch {
    persistBlocked = true;
    setWarning("本机记录损坏或格式不兼容：已保留原数据。本次练习暂不写入浏览器；可在设置页导入有效备份恢复。");
  }
}

function persist(localChange = true) {
  if (persistBlocked) return false;
  try {
    if (localChange) window.CNState.stampChanges(state, savedState);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    savedState = structuredClone(state);
    emitChanged();
    if (localChange) scheduleSync();
    return true;
  } catch {
    setWarning("浏览器存储失败：本次练习仅保存在内存，请及时导出备份。");
    return false;
  }
}

export function getState() {
  return state;
}

export function isPersistBlocked() {
  return persistBlocked;
}

export function getStorageWarning() {
  return storageWarning;
}

export function getUI() {
  return { ...ui };
}

export function setLastQuestionId(qId) {
  if (!qId || ui.lastQuestionId === qId) return;
  ui.lastQuestionId = qId;
  saveUI();
}

export function getCurrentRecord(q) {
  if (!q || !state) return null;
  return window.CNState.currentRecord(q, q.review, state.records[q.id]);
}

export function getAllRecords(qId) {
  return (state?.records?.[qId]) || [];
}

export function getAttemptCount(qId) {
  return getAllRecords(qId).length;
}

export function getStatus(q) {
  if (!q) return "unanswered";
  if (q.disputed) return "disputed";
  const rec = getCurrentRecord(q);
  if (!rec || rec.hash !== q.hash) return "unanswered";
  return (rec.answer === "self-right" || rec.answer === q.answer) ? "correct" : "wrong";
}

export function statusLabel(st) {
  if (st === "correct") return "正确";
  if (st === "wrong") return "错题";
  if (st === "disputed") return "答案有争议";
  return "未作答";
}

export function statusSymbol(st) {
  if (st === "correct") return "✓";
  if (st === "wrong") return "✕";
  if (st === "disputed") return "!";
  return "—";
}

export function recordAnswer(q, answer, correct, { bumpDaily = true } = {}) {
  if (!q || !state || q.disputed) return null;
  const autoStarred = !correct && getPrefs().autoStarWrong && !Object.hasOwn(state.stars, q.id);
  const entry = {
    hash: q.hash,
    answer,
    correct: Boolean(correct),
    at: new Date().toISOString(),
    ...(q.review?.recheckId ? { reviewVersion: q.review.recheckId } : {}),
  };
  (state.records[q.id] ||= []).push(entry);
  if (autoStarred) state.stars[q.id] = true;
  if (bumpDaily) {
    const day = localDateKey();
    state.dailyActivity ||= {};
    state.dailyActivity[day] = (state.dailyActivity[day] || 0) + 1;
  }
  persist(true);
  return { ...entry, autoStarred };
}

export function toggleSelfRating(q) {
  if (!q || !state || q.disputed) return null;
  const rec = getCurrentRecord(q);
  if (!rec || (rec.answer !== "self-right" && rec.answer !== "self-wrong")) return null;
  rec.answer = rec.answer === "self-right" ? "self-wrong" : "self-right";
  rec.correct = rec.answer === "self-right";
  const autoStarred = rec.answer === "self-wrong" && getPrefs().autoStarWrong && !Object.hasOwn(state.stars, q.id);
  if (autoStarred) state.stars[q.id] = true;
  persist(true);
  return { ...rec, autoStarred };
}

export function isStarred(qId) {
  return Boolean(state?.stars?.[qId]);
}

export function toggleStar(qId, forceValue) {
  if (!state || !dataset?.byId.has(qId)) return false;
  const next = typeof forceValue === "boolean" ? forceValue : !state.stars[qId];
  state.stars[qId] = next;
  persist(true);
  return next;
}

export function getDraft(qId) {
  return (state?.drafts?.[qId]) || "";
}

export function setDraft(qId, text) {
  if (!state || !dataset?.byId.has(qId)) return;
  const clean = String(text ?? "");
  if ((state.drafts[qId] || "") === clean) return;
  state.drafts[qId] = clean;
  persist(true);
}

export function isChapterStudied(chapterId) {
  return Boolean(state?.studied?.[String(chapterId)]);
}

export function studiedChapters() {
  const out = new Set();
  for (const [ch, learned] of Object.entries(state?.studied || {})) {
    if (learned) out.add(Number(ch));
  }
  return out;
}

export function toggleChapterStudied(chapterId, forceValue) {
  const key = String(chapterId);
  if (!/^[1-7]$/.test(key) || !state) return false;
  const next = typeof forceValue === "boolean" ? forceValue : !state.studied[key];
  state.studied[key] = next;
  persist(true);
  return next;
}

export function getQuestionNotes(qId) {
  return state?.savedNotes?.[qId]?.items ? [...state.savedNotes[qId].items] : [];
}

export function addQuestionNote(qId, rawText) {
  if (!state || !dataset?.byId.has(qId)) return { ok: false, reason: "invalid" };
  const text = String(rawText || "").replace(/\s+/g, " ").trim().slice(0, 2000);
  if (!text) return { ok: false, reason: "empty" };
  state.savedNotes ||= {};
  const existing = state.savedNotes[qId]?.items || [];
  if (existing.some((item) => item.text === text)) {
    if (!state.stars[qId]) {
      state.stars[qId] = true;
      persist(true);
    }
    return { ok: true, duplicate: true };
  }
  if (existing.length >= 50) return { ok: false, reason: "limit" };
  const now = new Date().toISOString();
  const id = `n-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const items = [...existing, { id, text, createdAt: now }];
  state.savedNotes[qId] = { updatedAt: now, items };
  state.stars[qId] = true;
  persist(true);
  return { ok: true, duplicate: false, item: items[items.length - 1] };
}

export function removeQuestionNote(qId, noteId) {
  if (!state?.savedNotes?.[qId]) return false;
  const items = state.savedNotes[qId].items.filter((item) => item.id !== noteId);
  if (items.length === state.savedNotes[qId].items.length) return false;
  state.savedNotes[qId] = { updatedAt: new Date().toISOString(), items };
  persist(true);
  return true;
}

export function allSavedNotes() {
  const entries = [];
  for (const [qId, box] of Object.entries(state?.savedNotes || {})) {
    if (box?.items?.length && dataset?.byId.has(qId)) {
      entries.push({ questionId: qId, items: [...box.items], updatedAt: box.updatedAt });
    }
  }
  return entries;
}

export function getDailyActivity() {
  return { ...(state?.dailyActivity || {}) };
}

export function wrongQuestions() {
  if (!dataset) return [];
  return dataset.questions.filter((q) => getStatus(q) === "wrong");
}

export function starredQuestions() {
  if (!dataset) return [];
  return dataset.questions.filter((q) => isStarred(q.id));
}

export function exportPayload() {
  return {
    format: "cn-exercises-v1",
    exportedAt: new Date().toISOString(),
    state: structuredClone(state),
  };
}

export function importPayload(rawData) {
  const incoming = window.CNState.validateExport(rawData, dataset.byId);
  const merged = window.CNState.merge(state, incoming);
  const prevState = state;
  const wasBlocked = persistBlocked;
  state = merged;
  persistBlocked = false;
  if (!persist(true)) {
    state = prevState;
    persistBlocked = wasBlocked;
    throw new Error("浏览器存储失败，未完成导入");
  }
  setWarning("");
  return merged;
}

/* ---------- 跨设备 GitHub 私有仓库同步 ---------- */

export function scheduleSync(delay = 2500) {
  clearTimeout(syncTimer);
  if (isTestMode()) return;
  if (getToken() && syncClient) {
    syncTimer = setTimeout(() => syncClient.sync().catch(() => {}), delay);
  }
}

export function getSyncStatus() {
  return syncStatusText;
}

export function isSyncConnected() {
  if (isTestMode()) return false;
  return Boolean(getToken());
}

export async function syncNow() {
  if (isTestMode()) throw new Error("测试模式（?test）已禁用远端同步，防止污染正式进度仓库");
  if (!syncClient) throw new Error("同步尚未初始化");
  return syncClient.sync();
}

export async function connectSync({ repository, token, sessionOnly }) {
  if (isTestMode()) {
    const msg = "测试模式（?test）已禁用远端同步，防止测试数据写入正式进度仓库";
    setSyncStatus(msg);
    throw new Error(msg);
  }
  const repo = String(repository || "").trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    setSyncStatus("仓库格式应为账号/仓库名");
    throw new Error("仓库格式应为账号/仓库名");
  }
  saveSettings({ syncRepo: repo, syncTokenSessionOnly: Boolean(sessionOnly) });
  if (token && token.trim()) {
    setToken(token.trim(), Boolean(sessionOnly));
  } else if (getToken()) {
    // 切换记住方式时迁移已有令牌，同时清理新旧键的另一侧存储副本
    setToken(getToken(), Boolean(sessionOnly));
  }
  if (!getToken()) {
    setSyncStatus("请先在此设备填写 GitHub 令牌");
    throw new Error("请先在此设备填写 GitHub 令牌");
  }
  return syncClient.sync();
}

export function disconnectSync() {
  clearTimeout(syncTimer);
  setToken("");
  setSyncStatus(isTestMode() ? "测试模式（?test）已隔离，已禁用自动远端同步" : "已断开；本机与私有仓库的记录均保留");
}

export function initSyncController() {
  if (isTestMode()) {
    syncClient = null;
    setSyncStatus("测试模式（?test）已隔离，已禁用自动远端同步");
    window.addEventListener("storage", (event) => {
      if (event.key !== STORAGE_KEY || !event.newValue || persistBlocked) return;
      try {
        const incoming = window.CNState.validateState(JSON.parse(event.newValue), dataset.byId);
        state = window.CNState.merge(state, incoming);
        savedState = structuredClone(state);
        emitChanged();
      } catch {}
    });
    return;
  }

  syncClient = window.CNSync.create({
    token: () => getToken(),
    repository: () => getSettings().syncRepo,
    read: () => state,
    validate: (value) => window.CNState.validateState(value, dataset.byId),
    merge: window.CNState.merge,
    status: setSyncStatus,
    apply: async (value) => {
      if (persistBlocked) throw new Error("本机记录需要先恢复，已停止自动合并");
      state = value;
      if (!persist(false)) throw new Error("本机存储失败，未上传");
    },
  });

  if (getToken()) {
    setSyncStatus("此设备已连接，等待同步");
  }

  window.addEventListener("online", () => scheduleSync(0));
  window.addEventListener("focus", () => scheduleSync(0));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") scheduleSync(0);
  });
  setInterval(() => {
    if (document.visibilityState === "visible") scheduleSync(0);
  }, 60000);

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY || !event.newValue || persistBlocked) return;
    try {
      const incoming = window.CNState.validateState(JSON.parse(event.newValue), dataset.byId);
      state = window.CNState.merge(state, incoming);
      savedState = structuredClone(state);
      emitChanged();
      scheduleSync();
    } catch {}
  });

  scheduleSync(0);
}
