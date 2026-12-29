/** Hash 路由与旧版 ?q= / ?view= 链接兼容层。 */

export function buildHash(path, params = {}) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  }
  const s = qs.toString();
  return s ? `${path}?${s}` : path;
}

export function questionHash(id, params = {}) {
  return buildHash(`#/q/${encodeURIComponent(id)}`, params);
}

export function chapterHash(ch, params = {}) {
  return buildHash(`#/ch/${encodeURIComponent(ch)}`, params);
}

export function practiceHash(ch, params = {}) {
  return buildHash(`#/practice/${encodeURIComponent(ch)}`, params);
}

export function notesHash(chOrFile = "", params = {}) {
  if (!chOrFile) return buildHash("#/notes", params);
  return buildHash(`#/notes/${encodeURIComponent(chOrFile)}`, params);
}

export function topicHash(ch, topic, params = {}) {
  return buildHash(`#/topic/${encodeURIComponent(ch)}/${encodeURIComponent(topic)}`, params);
}

export function queueHash(params = {}) {
  return buildHash("#/queue", params);
}

export function examHash(params = {}) {
  return buildHash("#/exam", params);
}

export function zjuHash(bankId = "", params = {}) {
  if (!bankId) return buildHash("#/zju", params);
  return buildHash(`#/zju/${encodeURIComponent(bankId)}`, params);
}

export function zjuPracticeHash(bankId, params = {}) {
  return buildHash(`#/zju-practice/${encodeURIComponent(bankId)}`, params);
}

export function navigate(hash, { replace = false } = {}) {
  const target = hash.startsWith("#") ? hash : `#${hash}`;
  if (replace) {
    const url = new URL(location.href);
    url.hash = target;
    history.replaceState(null, "", url);
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else {
    location.hash = target;
  }
}

/** 兼容历史 ?q=cn-1-001 / ?view=wrong / ?view=starred 地址，同时保留 ?test。 */
export function migrateLegacyQuery(byId) {
  const url = new URL(location.href);
  const q = url.searchParams.get("q");
  const view = url.searchParams.get("view");
  if (!q && !view) return;
  url.searchParams.delete("q");
  url.searchParams.delete("view");
  let nextHash = location.hash;
  if (!nextHash || nextHash === "#" || nextHash === "#/") {
    if (view === "wrong") nextHash = "#/wrong";
    else if (view === "starred") nextHash = "#/favorites";
    else if (q && (!byId || byId.has(q))) nextHash = questionHash(q);
  }
  url.hash = nextHash || "#/";
  history.replaceState(null, "", url);
}

function decodePart(part) {
  try { return decodeURIComponent(part); } catch { return part; }
}

export function parseHash(rawHash = location.hash) {
  const cleaned = String(rawHash || "#/").replace(/^#/, "") || "/";
  const [rawPath, rawQuery = ""] = cleaned.split("?");
  const params = Object.fromEntries(new URLSearchParams(rawQuery).entries());
  const parts = rawPath.split("/").filter(Boolean).map(decodePart);

  if (!parts.length) return { view: "home", params };
  const [head, second = "", third = ""] = parts;

  if (head === "plan") return { view: "plan", params };
  if (head === "notes") return { view: "notes", chapterId: second || "", params };
  if ((head === "ch" || head === "chapter") && second) return { view: "chapter", chapterId: second, params };
  if (head === "practice" && second) return { view: "practice", chapterId: second, params };
  if (head === "q" && second) return { view: "question", questionId: second, params };
  if (head === "queue") return { view: "queue", params };
  if (head === "topic" && second && third) return { view: "topic", chapterId: second, topic: third, params };
  if (head === "wrong") return { view: "wrong", params };
  if (head === "favorites") return { view: "favorites", params };
  if (head === "exam") return { view: "exam", params };
  if (head === "stats") return { view: "stats", params };
  if (head === "zju") return { view: "zju", bankId: second || "", params };
  if (head === "zju-practice" && second) return { view: "zju-practice", bankId: second, params };
  if (head === "search") return { view: "search", params };
  if (head === "settings") return { view: "settings", params };
  return { view: "home", params };
}
