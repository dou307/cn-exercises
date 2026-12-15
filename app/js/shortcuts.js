/** 全局快捷键与帮助弹窗（?）。 */

let dialog = null;

function isTyping(target) {
  if (!target || target.nodeType !== 1) return false;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function ensureDialog() {
  if (dialog) return dialog;
  dialog = document.createElement("dialog");
  dialog.className = "help-dialog";
  dialog.setAttribute("aria-label", "键盘快捷键");
  dialog.innerHTML = `
    <div class="help-head">
      <div>
        <h2>键盘快捷键</h2>
        <p class="help-sub">在输入框以外的区域直接按键即可触发</p>
      </div>
      <button type="button" class="btn small ghost" data-close>关闭</button>
    </div>
    <div class="help-sections">
      <div class="help-section">
        <h3>全局导航</h3>
        <table class="help-table">
          <tr><td><kbd>Ctrl</kbd> + <kbd>K</kbd></td><td>打开全局命令与笔记/题库联合检索面板</td></tr>
          <tr><td><kbd>/</kbd></td><td>聚焦顶部搜索框</td></tr>
          <tr><td><kbd>t</kbd></td><td>切换外观（跟随系统 / 浅色 / 深色）</td></tr>
          <tr><td><kbd>z</kbd></td><td>切换专注模式（隐藏左侧栏）</td></tr>
          <tr><td><kbd>[</kbd></td><td>折叠或展开左侧章节栏</td></tr>
          <tr><td><kbd>?</kbd></td><td>打开或关闭本帮助弹窗</td></tr>
          <tr><td><kbd>Esc</kbd></td><td>关闭弹窗或侧边抽屉</td></tr>
        </table>
      </div>
      <div class="help-section">
        <h3>做题与模考</h3>
        <table class="help-table">
          <tr><td><kbd>A</kbd>–<kbd>D</kbd> / <kbd>1</kbd>–<kbd>4</kbd></td><td>选择对应选项（秒刷模式下即选即判）</td></tr>
          <tr><td><kbd>Enter</kbd></td><td>提交答案；已提交时进入下一题</td></tr>
          <tr><td><kbd>←</kbd> / <kbd>→</kbd></td><td>上一题 / 下一题</td></tr>
          <tr><td><kbd>n</kbd></td><td>在右侧打开或切到「本地笔记」对照</td></tr>
          <tr><td><kbd>s</kbd></td><td>收藏或取消收藏当前题</td></tr>
          <tr><td><kbd>r</kbd></td><td>重做本题</td></tr>
          <tr><td><kbd>i</kbd></td><td>切换秒刷模式</td></tr>
          <tr><td><kbd>m</kbd></td><td>模拟考试中标记/取消存疑</td></tr>
        </table>
      </div>
    </div>
  `;
  dialog.querySelector("[data-close]").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  document.body.appendChild(dialog);
  return dialog;
}

export function openShortcutsHelp() {
  const dlg = ensureDialog();
  if (dlg.open) dlg.close();
  else dlg.showModal();
}

export function initShortcuts({ onPalette, onTheme, onFocus, onSidebar, onEscape }) {
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      onPalette?.();
      return;
    }
    if (e.key === "Escape") {
      if (dialog?.open) {
        dialog.close();
        return;
      }
      onEscape?.();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;

    if (e.key === "/") {
      e.preventDefault();
      document.getElementById("searchInput")?.focus();
    } else if (e.key === "?" || (e.shiftKey && e.key === "/")) {
      e.preventDefault();
      openShortcutsHelp();
    } else if (e.key === "t" || e.key === "T") {
      onTheme?.();
    } else if (e.key === "z" || e.key === "Z") {
      onFocus?.();
    } else if (e.key === "[") {
      onSidebar?.();
    }
  });
}
