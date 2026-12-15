/** 本机笔记服务只读客户端。只在内存中短暂保留结果，避免切换考点时反复读盘。 */
import { getNotesApiBase, setDetectedNotesConfig, getDetectedNotesConfig, noteLink } from "./settings.js";

const requests = new Map();

async function read(path, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await fetch(getNotesApiBase() + path, { signal: controller.signal, cache: "no-store" });
    if (!response.ok) throw new Error(response.status === 404 ? "未找到笔记或小节，请核对文件名和标题。" : "本机笔记服务不可用。");
    return await response.json();
  } catch (error) {
    if (error.name === "AbortError") throw new Error("本机笔记服务响应超时。");
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// 强制刷新可以替代在途请求，旧请求不能覆盖新配置或清空新缓存。
function cached(path, parse, { force = false, ttl = 15000, timeout = 8000, fallback } = {}) {
  const previous = requests.get(path);
  if (!force && previous?.until > Date.now()) return previous.promise;
  const entry = { until: Infinity };
  requests.set(path, entry);
  const current = () => requests.get(path) === entry;
  entry.promise = read(path, timeout).then(data => {
    const result = parse(data, current());
    if (ttl && result?.available !== false) entry.until = Date.now() + ttl;
    else if (current()) requests.delete(path);
    return result;
  }).catch(error => {
    const active = current();
    if (active) requests.delete(path);
    if (fallback) return fallback(active);
    throw error;
  });
  return entry.promise;
}

export function checkNotesHealth(force = false) {
  function health(info, current) {
    const config = { available: Boolean(info.available), vault: info.vault || "", prefix: info.prefix || "", fileCount: Number(info.fileCount) || 0 };
    if (current) {
      // 短暂离线仍可通过上次检测到的库打开 Obsidian。
      setDetectedNotesConfig(config.available || config.vault ? config : { ...getDetectedNotesConfig(), available: false, fileCount: 0 });
    }
    return config;
  }
  return cached("/health", (data, current) => health(data.ok === false ? {} : data, current), {
    force, timeout: 2500, ttl: 5000, fallback: current => health({}, current),
  });
}

export function listNotes(force = false) {
  return cached("/list", data => {
    if (!data.available || !Array.isArray(data.files)) throw new Error("笔记列表不可用。");
    const { vault, prefix } = getDetectedNotesConfig();
    return { available: true, vault: data.vault ?? vault, prefix: data.prefix ?? prefix, files: data.files };
  }, { force, fallback: () => ({ available: false, files: [] }) });
}

export function getNoteFile(fileName, { force = false } = {}) {
  const params = new URLSearchParams({ name: fileName });
  return cached(`/file?${params}`, (data, current) => {
    if (typeof data.content !== "string") throw new Error("笔记内容格式异常。");
    if (current && force) {
      requests.delete("/list");
      for (const key of requests.keys()) {
        if (key === `/section?${params}` || key.startsWith(`/section?${params}&`)) requests.delete(key);
      }
    }
    return data;
  }, { force });
}

export function getNoteSection(fileName, { line, title } = {}) {
  const params = new URLSearchParams({ name: fileName });
  if (line) params.set("line", line);
  if (title) params.set("title", title);
  return cached(`/section?${params}`, data => {
    if (typeof data.markdown !== "string") throw new Error("小节内容格式异常。");
    return data;
  }, { fallback: () => null });
}

export function searchLocalNotes(query, limit = 25) {
  const q = String(query || "").trim();
  if (!q) return Promise.resolve([]);
  return cached(`/search?${new URLSearchParams({ q, limit })}`, data => Array.isArray(data.results) ? data.results : [],
    { ttl: 0, fallback: () => [] });
}

export function noteAssetUrl(relPath) {
  const parts = String(relPath || "").trim().replace(/\\/g, "/").replace(/^(?:\.\/|\/)+/, "").split("/");
  if (parts.some(part => !part || part === "." || part === ".." || part.includes(":"))) return "";
  return getNotesApiBase() + "/asset/" + parts.map(encodeURIComponent).join("/");
}

export function obsidianDeepLink(fileName, heading = "") {
  return noteLink(fileName, heading);
}

let closeLightbox;
export function openImageLightbox(src, alt = "") {
  try {
    if (!src || !/^https?:$/.test(new URL(src, document.baseURI).protocol)) return;
  } catch { return; }
  closeLightbox?.();
  const previous = document.activeElement;
  const box = document.createElement("div");
  box.className = "lightbox-backdrop";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", "图片预览");
  box.innerHTML = `<button type="button" class="lightbox-close" aria-label="关闭预览">×</button>
    <img class="lightbox-img" alt="" title="点击切换原图大小">`;
  const img = box.querySelector("img");
  img.alt = alt;
  img.src = src;
  img.style.cursor = "zoom-in";
  const controller = new AbortController();
  const { signal } = controller;
  const close = () => {
    if (signal.aborted) return;
    controller.abort();
    box.remove();
    closeLightbox = null;
    previous?.focus({ preventScroll: true });
  };
  closeLightbox = close;
  box.addEventListener("click", event => {
    if (event.target !== img) return close();
    const full = img.classList.toggle("is-original");
    img.style.cursor = full ? "zoom-out" : "zoom-in";
    img.style.maxWidth = img.style.maxHeight = full ? "none" : "";
    img.style.width = img.style.height = full ? "auto" : "";
    box.style.overflow = full ? "auto" : "";
    box.style.display = full ? "block" : "";
  }, { signal });
  document.addEventListener("keydown", event => {
    if (event.key === "Tab") event.preventDefault();
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    }
  }, { capture: true, signal });
  window.addEventListener("hashchange", close, { signal });
  document.body.append(box);
  box.querySelector("button").focus();
  return close;
}

