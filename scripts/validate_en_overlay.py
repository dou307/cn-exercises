"""Validate data/en-overlay.json against all base question bundles without mutating source hashes."""
from __future__ import annotations

import json
import re
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ZH_CHAR_RE = re.compile(r"[\u4e00-\u9fff]")
ZH_PUNCT_RE = re.compile(r"[\u3000-\u303F\uFF01-\uFF5E]")
FORBIDDEN_HTML_RE = re.compile(r"<\s*(?:script|iframe|object|embed|style)\b|\bon[a-z]+\s*=|javascript:", re.IGNORECASE)
VOID_TAGS = {"img", "br", "hr", "input", "meta", "link", "col", "area", "base", "embed", "param", "source", "track", "wbr"}


class _HtmlInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.imgs: list[str] = []
        self.stack: list[str] = []
        self.errors: list[str] = []
        self.tables = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "img":
            attr_map = dict(attrs)
            self.imgs.append(attr_map.get("src") or "")
        if t == "table":
            self.tables += 1
        if t not in VOID_TAGS:
            self.stack.append(t)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in VOID_TAGS:
            return
        if not self.stack or self.stack[-1] != t:
            self.errors.append(f"mismatched </{t}> (stack={self.stack[-3:]})")
            return
        self.stack.pop()


def _inspect_html(fragment: str) -> tuple[list[str], int, list[str]]:
    p = _HtmlInspector()
    p.feed(fragment or "")
    p.close()
    errs = list(p.errors)
    if p.stack:
        errs.append(f"unclosed tags={p.stack}")
    return p.imgs, p.tables, errs


def validate_en_overlay(root: Path = ROOT) -> dict:
    """Validate that data/en-overlay.json covers every Chinese item cleanly and leaves 0 Chinese across all 879 items."""
    overlay_path = root / "data" / "en-overlay.json"
    if not overlay_path.is_file():
        raise SystemExit(f"missing {overlay_path}")

    overlay = json.loads(overlay_path.read_text(encoding="utf-8"))
    if not isinstance(overlay, dict) or overlay.get("version") != 1 or not isinstance(overlay.get("entries"), dict):
        raise SystemExit("data/en-overlay.json: invalid top-level schema")

    q408 = json.loads((root / "data" / "questions.json").read_text(encoding="utf-8"))
    ch7 = json.loads((root / "data" / "ch7-bundle.json").read_text(encoding="utf-8"))["questions"]
    zju = json.loads((root / "data" / "zju-bundle.json").read_text(encoding="utf-8"))["questions"]
    all_questions = [*q408, *ch7, *zju]
    by_id = {q["id"]: q for q in all_questions}
    assert len(by_id) == len(all_questions), "duplicate question IDs across bundles"

    entries: dict[str, dict] = overlay["entries"]
    errors: list[str] = []

    # 1. No unknown IDs in overlay
    unknown = sorted(set(entries) - set(by_id))
    if unknown:
        errors.append(f"unknown IDs in en-overlay.json: {unknown[:10]} (total {len(unknown)})")

    # 2. Validate every overlay entry against its source question
    for qid, ent in entries.items():
        if qid not in by_id:
            continue
        raw = by_id[qid]
        if ent.get("sourceHash") != raw["hash"]:
            errors.append(f"{qid}: sourceHash mismatch")
        stem = ent.get("stemHtml")
        opts = ent.get("optionsHtml")
        if not isinstance(stem, str) or not stem.strip():
            errors.append(f"{qid}: empty stemHtml")
            continue
        raw_opts = raw.get("optionsHtml") or []
        if not isinstance(opts, list) or len(opts) != len(raw_opts):
            errors.append(f"{qid}: optionsHtml length {len(opts) if isinstance(opts, list) else 'non-list'} != {len(raw_opts)}")
            continue

        # Security / HTML well-formedness / image & table fidelity
        raw_stem_imgs, raw_stem_tbls, _ = _inspect_html(raw.get("stemHtml") or "")
        en_stem_imgs, en_stem_tbls, stem_errs = _inspect_html(stem)
        if stem_errs:
            errors.append(f"{qid}: stem HTML errors {stem_errs}")
        if en_stem_imgs != raw_stem_imgs:
            errors.append(f"{qid}: stem <img> src mismatch {en_stem_imgs} != {raw_stem_imgs}")
        if en_stem_tbls != raw_stem_tbls:
            errors.append(f"{qid}: stem <table> count mismatch {en_stem_tbls} != {raw_stem_tbls}")
        if FORBIDDEN_HTML_RE.search(stem):
            errors.append(f"{qid}: forbidden HTML pattern in stemHtml")

        for idx, (ro, eo) in enumerate(zip(raw_opts, opts)):
            if not isinstance(eo, str) or not eo.strip():
                errors.append(f"{qid}: empty option {idx}")
                continue
            key = chr(65 + idx)
            if raw.get("grading") == "auto" and not re.match(rf"^\s*<li>\s*{key}\s*[.:]\s*", eo):
                errors.append(f"{qid}: option {key} missing <li>{key}. prefix")
            r_imgs, r_tbls, _ = _inspect_html(ro)
            e_imgs, e_tbls, o_errs = _inspect_html(eo)
            if o_errs:
                errors.append(f"{qid}: option {key} HTML errors {o_errs}")
            if e_imgs != r_imgs:
                errors.append(f"{qid}: option {key} <img> mismatch {e_imgs} != {r_imgs}")
            if e_tbls != r_tbls:
                errors.append(f"{qid}: option {key} <table> mismatch {e_tbls} != {r_tbls}")
            if FORBIDDEN_HTML_RE.search(eo):
                errors.append(f"{qid}: forbidden HTML pattern in option {key}")

    # 3. After overlay application, EVERY ONE of the 879 questions must have 0 Chinese characters & 0 Chinese fullwidth punctuation
    for q in all_questions:
        qid = q["id"]
        ent = entries.get(qid)
        eff_stem = ent["stemHtml"] if ent else q["stemHtml"]
        eff_opts = ent["optionsHtml"] if ent else (q.get("optionsHtml") or [])
        if ZH_CHAR_RE.search(eff_stem or ""):
            errors.append(f"{qid}: Chinese characters remain in stemHtml")
        if ZH_PUNCT_RE.search(eff_stem or ""):
            errors.append(f"{qid}: Chinese fullwidth punctuation remains in stemHtml")
        for idx, opt in enumerate(eff_opts):
            if ZH_CHAR_RE.search(opt or ""):
                errors.append(f"{qid}: Chinese characters remain in option {chr(65 + idx)}")
            if ZH_PUNCT_RE.search(opt or ""):
                errors.append(f"{qid}: Chinese fullwidth punctuation remains in option {chr(65 + idx)}")

    if errors:
        preview = "\n- ".join(errors[:40])
        raise SystemExit(f"en-overlay validation failed ({len(errors)} issues):\n- {preview}")

    return {
        "totalQuestions": len(all_questions),
        "overlayEntries": len(entries),
        "nativeEnglish": len(all_questions) - len(entries),
    }


if __name__ == "__main__":
    stats = validate_en_overlay()
    print(f"en-overlay valid: {stats['overlayEntries']} translated + {stats['nativeEnglish']} native English = {stats['totalQuestions']} total (0 Chinese remaining)")
