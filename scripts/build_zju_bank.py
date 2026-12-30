"""Generate validated ZJU Computer Networks exam question bank bundle (data/zju-bundle.json)."""
from __future__ import annotations

import hashlib
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VALID_ANSWERS = {"A", "B", "C", "D"}
VALID_STATUSES = {"verified", "qualified", "disputed"}


def render_inline(text: str) -> str:
    """Safely render inline code, bold, italic, and preserve $...$ / $$...$$ math for KaTeX."""
    placeholders: list[str] = []

    def stash(html_piece: str) -> str:
        idx = len(placeholders)
        placeholders.append(html_piece)
        return f"\x00PH{idx}\x00"

    # Protect math spans ($$...$$ then $...$) and inline code (`...`)
    def repl_code(m: re.Match[str]) -> str:
        return stash(f"<code>{html.escape(m.group(1))}</code>")

    def repl_math(m: re.Match[str]) -> str:
        return stash(html.escape(m.group(0)))

    s = re.sub(r"`([^`]+)`", repl_code, text)
    s = re.sub(r"\$\$[\s\S]+?\$\$", repl_math, s)
    s = re.sub(r"(?<!\$)\$(?!\$)([^\n$]+?)\$(?!\$)", repl_math, s)

    s = html.escape(s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"\*([^*\n]+)\*", r"<em>\1</em>", s)

    for idx, piece in enumerate(placeholders):
        s = s.replace(f"\x00PH{idx}\x00", piece)
    return s


def render_blocks(markdown_text: str, images: list[str] | None = None) -> str:
    """Render structured paragraphs, bullet lists, and Markdown tables to safe HTML."""
    lines = markdown_text.strip().splitlines()
    out: list[str] = []
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        if not line.strip():
            i += 1
            continue

        # Markdown table block
        if line.strip().startswith("|") and i + 1 < len(lines) and re.match(r"^\|\s*[-:| ]+\|$", lines[i + 1].strip()):
            headers = [c.strip() for c in line.strip().strip("|").split("|")]
            i += 2
            rows: list[list[str]] = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                rows.append(cells)
                i += 1
            th_html = "".join(f"<th>{render_inline(c)}</th>" for c in headers)
            body_html = "".join(
                "<tr>" + "".join(f"<td>{render_inline(c)}</td>" for c in row) + "</tr>"
                for row in rows
            )
            out.append(f'<div class="table-wrap"><table><thead><tr>{th_html}</tr></thead><tbody>{body_html}</tbody></table></div>')
            continue

        # Display math block $$...$$
        if line.strip().startswith("$$"):
            math_lines = [line]
            if not (line.strip().endswith("$$") and len(line.strip()) > 2):
                i += 1
                while i < len(lines):
                    math_lines.append(lines[i])
                    if lines[i].strip().endswith("$$"):
                        break
                    i += 1
            out.append(f"<p>{html.escape(' '.join(math_lines))}</p>")
            i += 1
            continue

        # Bullet list (- item)
        if re.match(r"^\s*[-*]\s+", line):
            li_items: list[str] = []
            while i < len(lines) and re.match(r"^\s*[-*]\s+", lines[i]):
                item_txt = re.sub(r"^\s*[-*]\s+", "", lines[i]).strip()
                li_items.append(f"<li>{render_inline(item_txt)}</li>")
                i += 1
            out.append("<ul>" + "".join(li_items) + "</ul>")
            continue

        # Ordered list (1. item)
        if re.match(r"^\s*\d+\.\s+", line):
            li_items = []
            while i < len(lines) and re.match(r"^\s*\d+\.\s+", lines[i]):
                item_txt = re.sub(r"^\s*\d+\.\s+", "", lines[i]).strip()
                li_items.append(f"<li>{render_inline(item_txt)}</li>")
                i += 1
            out.append("<ol>" + "".join(li_items) + "</ol>")
            continue

        # Regular paragraph (merge consecutive plain lines)
        para_lines = [line.strip()]
        i += 1
        while i < len(lines):
            nxt = lines[i].strip()
            if (
                not nxt
                or nxt.startswith("|")
                or nxt.startswith("$$")
                or re.match(r"^[-*]\s+", nxt)
                or re.match(r"^\d+\.\s+", nxt)
            ):
                break
            para_lines.append(nxt)
            i += 1
        out.append("<p>" + "<br>".join(render_inline(p) for p in para_lines) + "</p>")

    for img_rel in images or []:
        safe_src = html.escape(img_rel, quote=True)
        alt = html.escape(Path(img_rel).stem, quote=True)
        out.append(f'<figure class="zju-q-figure"><img src="{safe_src}" alt="{alt}" loading="lazy"></figure>')

    return "\n".join(out)


def build_zju(write: bool = True) -> dict:
    source_path = ROOT / "data" / "zju-bank-source.json"
    source = json.loads(source_path.read_text(encoding="utf-8"))
    notes = json.loads((ROOT / "data" / "notes.json").read_text(encoding="utf-8"))
    note_by_ch = {int(n["chapter"]): n for n in notes}
    bank_by_id = {b["id"]: b for b in source["banks"]}

    bundle = {
        "banks": source["banks"],
        "questions": [],
        "reviews": [],
        "mappings": [],
    }
    seen_ids: set[str] = set()
    ordinals: dict[str, int] = {}

    for item in source["items"]:
        qid = item["id"]
        assert qid not in seen_ids, f"duplicate id: {qid}"
        seen_ids.add(qid)

        bank_id = item["bankId"]
        assert bank_id in bank_by_id, f"unknown bankId: {bank_id}"
        bank = bank_by_id[bank_id]

        note_ch = int(item["noteChapter"])
        assert note_ch in note_by_ch, f"invalid noteChapter {note_ch} on {qid}"
        headings = {
            re.sub(r"^(?:🔥|🟡)\s+", "", h.lstrip("# ").strip())
            for h in note_by_ch[note_ch]["headings"]
        }
        topic = item["primaryTopic"].strip()
        assert topic in headings, f"unknown note heading {topic!r} in ch{note_ch} for {qid}"

        status = item.get("status", "verified")
        assert status in VALID_STATUSES, f"invalid status {status} on {qid}"

        choices = item.get("options") or []
        ans = item.get("answer")
        if status == "disputed":
            assert ans is None, f"disputed question {qid} must have answer=None"
            grading = "self"
            scoring = "self"
        elif choices:
            assert 2 <= len(choices) <= 4, f"invalid choice count {len(choices)} on {qid}"
            assert ans in VALID_ANSWERS and (ord(ans) - 65) < len(choices), f"invalid answer {ans!r} on {qid}"
            grading = "auto"
            scoring = "auto"
        else:
            assert ans is None, f"open question {qid} must have answer=None"
            grading = "self"
            scoring = "self"

        stem_imgs = item.get("stemImages") or []
        ans_imgs = item.get("answerImages") or []
        for rel in [*stem_imgs, *ans_imgs]:
            assert rel.startswith("assets/zju/"), f"unexpected image path {rel} on {qid}"
            assert (ROOT / "app" / rel).is_file(), f"missing image {rel} on {qid}"

        assert item.get("stem") and item.get("explanation"), f"empty stem/explanation on {qid}"

        ordinals[bank_id] = ordinals.get(bank_id, 0) + 1
        digest = hashlib.sha256(json.dumps(item, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()

        stem_html = render_blocks(item["stem"], stem_imgs)
        options_html = [f"<li>{chr(65 + j)}. {render_inline(opt)}</li>" for j, opt in enumerate(choices)]
        ans_prefix = f"**参考答案：{ans}**\n\n" if (grading == "auto" and ans) else ""
        answer_html = render_blocks(ans_prefix + item["explanation"], ans_imgs)

        bundle["questions"].append({
            "id": qid,
            "bankId": bank_id,
            "bankTitle": bank["title"],
            "isZjuBank": True,
            "sourceChapter": note_ch,
            "sourceSection": item["section"],
            "sourceSectionTitle": item["sectionTitle"],
            "sourceHeading": f'{bank["shortTitle"]} · {item["sectionTitle"]}',
            "sourceLabel": item["label"],
            "sourceType": bank["title"],
            "sourcePath": "data/zju-bank-source.json",
            "sourceOrdinal": ordinals[bank_id],
            "hash": digest,
            "stemHtml": stem_html,
            "optionsHtml": options_html,
            "answerHtml": answer_html,
            "answer": ans,
            "grading": grading,
            "noteChapter": note_ch,
        })

        bundle["reviews"].append({
            "questionId": qid,
            "sourceContentHash": digest,
            "status": status,
            "scoring": scoring,
            "noteHeading": topic,
            "noteChapter": note_ch,
            "conclusion": item.get("reviewNote") or source["provenance"],
            "reviewedAt": source["date"],
            "references": [],
        })

        bundle["mappings"].append({
            "questionId": qid,
            "sourceContentHash": digest,
            "primaryTopic": topic,
        })

    if write:
        out_path = ROOT / "data" / "zju-bundle.json"
        out_path.write_text(json.dumps(bundle, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        auto_cnt = sum(1 for q in bundle["questions"] if q["grading"] == "auto")
        disp_cnt = sum(1 for r in bundle["reviews"] if r["status"] == "disputed")
        print(f"zju bank: {len(seen_ids)} questions ({auto_cnt} auto MCQ, {len(seen_ids) - auto_cnt - disp_cnt} self, {disp_cnt} disputed)")
    return bundle


if __name__ == "__main__":
    build_zju()
