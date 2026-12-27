from __future__ import annotations
import argparse, json, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARCHIVE_PATH = ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json"
DATA = ROOT / "data"

def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))

def write_json(path: Path, value) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

def selected_items(args, items):
    if args.all:
        return items
    if args.id:
        wanted = set(args.id)
        return [x for x in items if x["id"] in wanted]
    if args.category:
        wanted = set(args.category)
        return [x for x in items if x["exclusionCategory"] in wanted]
    raise SystemExit("必须指定 --list、--dry-run、--id、--category 或 --all")

def list_items(items):
    for x in items:
        print(f'{x["id"]}\t{x["exclusionCategory"]}\tch{x["sourceChapter"]}\t{x["reason"]}')

def restore(items, dry_run=False):
    if not items:
        print("没有匹配的归档题")
        return
    files = {
        "questions.json": "question",
        "mappings.json": "mapping",
        "source-registry.json": "registry",
        "reviews/all.json": "review",
    }
    if dry_run:
        print(f"dry-run: 将恢复 {len(items)} 道题")
        list_items(items)
        return
    ids = {x["id"] for x in items}
    questions = read_json(DATA / "questions.json")
    mappings = read_json(DATA / "mappings.json")
    registry = read_json(DATA / "source-registry.json")
    reviews = read_json(DATA / "reviews/all.json")
    overlay = read_json(DATA / "en-overlay.json")
    existing = {q["id"] for q in questions}
    if existing & ids:
        raise SystemExit(f"无法恢复，在线已存在题目 ID：{sorted(existing & ids)}")
    questions.extend(x["question"] for x in items)
    mappings.extend(x["mapping"] for x in items)
    registry.extend(x["registry"] for x in items)
    reviews.extend(x["review"] for x in items)
    questions.sort(key=lambda q: (q.get("sourceChapter", 0), q.get("sourceOrdinal", 0), q["id"]))
    mappings.sort(key=lambda x: (x.get("primaryNoteChapter", 0), x["questionId"]))
    registry.sort(key=lambda x: (x.get("sourcePath", ""), x.get("sourceOrdinal", 0), x["id"]))
    reviews.sort(key=lambda x: (x.get("noteChapter", 0), x.get("sourceOrdinal", 0), x["questionId"]))
    write_json(DATA / "questions.json", questions)
    write_json(DATA / "mappings.json", mappings)
    write_json(DATA / "source-registry.json", registry)
    write_json(DATA / "reviews/all.json", reviews)
    write_json(DATA / "reviews/baseline.json", {q["id"]: q["hash"] for q in questions})
    for ch in range(1, 7):
        write_json(DATA / f"reviews/ch{ch}.json", [r for r in reviews if r.get("noteChapter") == ch])
    for x in items:
        if x.get("enOverlay") is not None:
            overlay.setdefault("entries", {})[x["id"]] = x["enOverlay"]
    write_json(DATA / "en-overlay.json", overlay)
    remaining = [x for x in read_json(ARCHIVE_PATH)["items"] if x["id"] not in ids]
    write_json(ARCHIVE_PATH, {"version": 1, "source": "vendor/kaoyan-408-networks", "items": remaining})
    print(f"已恢复 {len(items)} 道题")
    subprocess.run([sys.executable, str(ROOT / "scripts" / "build_supplement.py")], cwd=ROOT, check=True)
    subprocess.run([sys.executable, str(ROOT / "scripts" / "build_zju_bank.py")], cwd=ROOT, check=True)
    subprocess.run([sys.executable, str(ROOT / "scripts" / "verify.py")], cwd=ROOT, check=True)

def main():
    parser = argparse.ArgumentParser(description="恢复 excluded-out-of-scope 归档题")
    parser.add_argument("--list", action="store_true")
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--id", action="append")
    parser.add_argument("--category", action="append")
    parser.add_argument("--all", action="store_true")
    args = parser.parse_args()
    archive = read_json(ARCHIVE_PATH)
    items = archive["items"]
    if args.list:
        list_items(items)
        return
    chosen = selected_items(args, items)
    restore(chosen, args.dry_run)

if __name__ == "__main__":
    main()
