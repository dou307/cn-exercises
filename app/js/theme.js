/** 手动主题切换：auto（跟随系统）→ light（浅色）→ dark（深色）。 */

import { storageKey } from "./settings.js";

const KEY = storageKey("theme");
const MODES = ["auto", "light", "dark"];
const LABELS = {
  auto: { icon: "◐", text: "跟随系统" },
  light: { icon: "☀", text: "浅色模式" },
  dark: { icon: "☾", text: "深色模式" },
};

let current = "auto";

export function getTheme() {
  return current;
}

function applyTheme(mode, button) {
  current = MODES.includes(mode) ? mode : "auto";
  if (current === "auto") {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = current;
  }
  if (button) {
    const info = LABELS[current];
    const icon = button.querySelector("[aria-hidden='true']");
    if (icon) icon.textContent = info.icon;
    button.title = `当前主题：${info.text}（点击或按 t 切换）`;
    button.setAttribute("aria-label", `切换主题（当前：${info.text}）`);
  }
}

export function initTheme(button) {
  let saved = "auto";
  try {
    const raw = localStorage.getItem(KEY);
    if (MODES.includes(raw)) saved = raw;
  } catch {}
  applyTheme(saved, button);
  if (button) {
    button.addEventListener("click", () => cycleTheme(button));
  }
}

export function cycleTheme(button) {
  const next = MODES[(MODES.indexOf(current) + 1) % MODES.length];
  try {
    if (next === "auto") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, next);
  } catch {}
  applyTheme(next, button);
  return LABELS[next].text;
}
