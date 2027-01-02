"""Package only web runtime files for GitHub Pages; keep private workspace files out."""
import json
import re
import shutil
from pathlib import Path
from build_supplement import build
from build_zju_bank import build_zju
from validate_en_overlay import validate_en_overlay

ROOT = Path(__file__).resolve().parents[1]
TEXT_EXTS = {".html", ".js", ".css", ".json", ".md", ".txt", ".svg"}
LEAK_PATTERNS = [
    ("Windows 绝对路径", re.compile(r"[A-Za-z]:(?:\\{1,2}|/)(?:desk|Users|Documents)(?:\\{1,2}|/)", re.IGNORECASE)),
    ("Unix 用户目录路径", re.compile(r"(?<!\w)/(?:Users|home)/[^/\s\"']+/")),
    ("GitHub 访问令牌", re.compile(r"\b(?:github_pat_[A-Za-z0-9_]{10,}|ghp_[A-Za-z0-9]{10,}|gho_[A-Za-z0-9]{10,})\b")),
]


def verify_dist_privacy(out: Path) -> None:
    """扫描发布目录文本文件，阻止本机绝对路径或访问令牌泄漏到 GitHub Pages；报错严禁回显敏感原文。"""
    leaks: list[str] = []
    for path in sorted(out.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in TEXT_EXTS:
            continue
        rel = path.relative_to(out).as_posix()
        if rel.startswith("vendor/"):
            continue
        text = path.read_text(encoding="utf-8", errors="ignore")
        for line_no, line in enumerate(text.splitlines(), start=1):
            for label, pattern in LEAK_PATTERNS:
                if pattern.search(line):
                    leaks.append(f"{rel}:{line_no}: 检测到{label}（内容已脱敏）")
                    break
    if leaks:
        raise SystemExit("发布目录隐私检查失败：\n- " + "\n- ".join(leaks))
    if (out / "archive").exists():
        raise SystemExit("发布目录验收失败：dist 中不得包含 archive/ 目录")
    archive_path = ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json"
    if archive_path.exists():
        archived = json.loads(archive_path.read_text(encoding="utf-8")).get("items", [])
        ids = {item.get("id") for item in archived}
        packaged_ids = set()
        for path in out.rglob("*.json"):
            try:
                value = json.loads(path.read_text(encoding="utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
            text = json.dumps(value, ensure_ascii=False)
            if any(qid and qid in text for qid in ids):
                packaged_ids.update(qid for qid in ids if qid in text)
        if packaged_ids:
            raise SystemExit("发布目录验收失败：检测到已归档题目 ID")

def copy_docs_without_archived_ids(source: Path, target: Path) -> None:
    """复制公开文档时移除已归档题目 ID 所在的整行，避免静态文档重新暴露题目。"""
    archive_path = ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json"
    archived_ids = set()
    if archive_path.exists():
        archived_ids = {
            item.get("id")
            for item in json.loads(archive_path.read_text(encoding="utf-8")).get("items", [])
            if item.get("id")
        }
    target.mkdir(parents=True, exist_ok=True)
    for path in sorted(source.rglob("*")):
        relative = path.relative_to(source)
        destination = target / relative
        if path.is_dir():
            destination.mkdir(parents=True, exist_ok=True)
        elif path.suffix.lower() in TEXT_EXTS:
            lines = path.read_text(encoding="utf-8", errors="ignore").splitlines(keepends=True)
            destination.write_text(
                "".join(line for line in lines if not any(qid in line for qid in archived_ids)),
                encoding="utf-8",
            )
        else:
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination)


def main():
    build()
    build_zju()
    validate_en_overlay(ROOT)
    out = ROOT / "dist"
    if out.exists():
        shutil.rmtree(out)
    out.mkdir()
    shutil.copytree(ROOT / "app", out / "app")
    copy_docs_without_archived_ids(ROOT / "docs", out / "docs")
    (out / "data/reviews").mkdir(parents=True)
    for filename in ("questions.json", "mappings.json", "ch7-bundle.json", "zju-bundle.json", "en-overlay.json", "zju-exam-tips.json", "answer-diagrams.json"):
        shutil.copy2(ROOT / "data" / filename, out / "data" / filename)
    shutil.copy2(ROOT / "data/reviews/all.json", out / "data/reviews/all.json")
    notes = json.loads((ROOT / "data/notes.json").read_text(encoding="utf-8"))
    for n in notes:
        n.pop("path", None)
    (out / "data/notes.json").write_text(json.dumps(notes, ensure_ascii=False), encoding="utf-8")
    # KaTeX and original quiz images are needed at their preserved relative paths.
    shutil.copytree(ROOT / "vendor/kaoyan-408-networks/assets", out / "vendor/kaoyan-408-networks/assets")
    (out / "index.html").write_text(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=app/"><title>CN练习站</title><a href="app/">进入计算机网络练习站</a></html>',
        encoding="utf-8",
    )
    (out / ".nojekyll").touch()
    (out / "SOURCE.txt").write_text(
        "Source: https://github.com/jlshdsdk/kaoyan-408-networks\n"
        "Snapshot: 4efa1e80be9d44b9485c6b2420fc26be01c0deca\n"
        "Original source notice: personal study only; no commercial use or redistribution. No additional license is granted by this site.\n"
        "Chapter 7: original supplemental exercises.\n"
        "ZJU CN Bank: curated core banks, HJS homework, past finals, and classroom supplements for personal study.\n",
        encoding="utf-8",
    )
    verify_dist_privacy(out)
    print("GitHub Pages artifact ready (privacy scan passed):", out)


if __name__ == "__main__":
    main()
