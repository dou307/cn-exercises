"""Verify live data, reversible exclusion archive, note anchors, and source fidelity."""
from __future__ import annotations
import hashlib
import json
import re
from pathlib import Path
from lxml import html

ROOT = Path(__file__).resolve().parents[1]
VENDOR = ROOT / "vendor" / "kaoyan-408-networks"
ARCHIVE = ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json"
LEGACY_EXCLUDED_IDS = {
    "cn-2-049", "cn-3-096", "cn-4-117", "cn-4-146", "cn-4-147",
    "cn-4-150", "cn-4-151", "cn-4-152", "cn-5-064",
}

def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))

def plain_fragment(value: str) -> str:
    return " ".join(t.strip() for t in html.fragments_fromstring(value or "") for t in (t.itertext() if hasattr(t, "itertext") else [str(t)]) if t.strip())

def main() -> None:
    live = load(ROOT / "data/questions.json")
    archive = load(ARCHIVE)["items"] if ARCHIVE.exists() else []
    archived_questions = [item["question"] for item in archive]
    all_core = sorted([*live, *archived_questions], key=lambda q: (q["sourceChapter"], q["sourceOrdinal"], q["id"]))
    manifest = load(ROOT / "data/source-manifest.json")
    registry = load(ROOT / "data/source-registry.json")
    mappings = load(ROOT / "data/mappings.json")
    reviews = load(ROOT / "data/reviews/all.json")
    baseline = load(ROOT / "data/reviews/baseline.json")
    assert len(live) + len(archived_questions) == manifest["count"] == 641, "live_core + archived_core != 641"
    assert len({q["id"] for q in live}) == len(live), "duplicate live IDs"
    assert not ({q["id"] for q in live} & {q["id"] for q in archived_questions}), "archived ID still live"
    assert len({q["id"] for q in all_core}) == 641, "core ID coverage mismatch"

    actual_files = {p.relative_to(VENDOR).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest() for p in VENDOR.rglob("*") if p.is_file()}
    assert actual_files == manifest["files"], "source snapshot changed"
    live_by_id = {q["id"]: q for q in live}
    all_by_id = {q["id"]: q for q in all_core}
    assert {r["id"]: r["hash"] for r in registry} == {q["id"]: q["hash"] for q in live}, "registry/live mismatch"
    assert {m["questionId"]: m["sourceContentHash"] for m in mappings} == {q["id"]: q["hash"] for q in live}, "mapping/live mismatch"
    assert len(reviews) == len({r["questionId"] for r in reviews}) == len(live), "review/live coverage mismatch"
    assert {r["questionId"]: r["sourceContentHash"] for r in reviews} == baseline == {q["id"]: q["hash"] for q in live}, "review coverage or hash mismatch"
    archived_by_id = {x["id"]: x for x in archive}
    assert set(archived_by_id) == set(all_by_id) - set(live_by_id), "archive ID set mismatch"
    for x in archive:
        qid = x["id"]
        assert x["question"]["id"] == qid and x["registry"]["id"] == qid
        assert x["review"]["questionId"] == qid and x["mapping"]["questionId"] == qid
        assert x["question"]["hash"] == x["registry"]["hash"] == x["review"]["sourceContentHash"] == x["mapping"]["sourceContentHash"]
        if x.get("enOverlay") is not None:
            assert x["enOverlay"].get("sourceHash") == x["question"]["hash"]

    second = load(ROOT / "data/reviews/recheck-20261024.json")
    second_by_id = {r["id"]: r for r in second["items"]}
    assert len(second_by_id) == len(second["items"]) == 48
    combined_reviews = {**{r["questionId"]: r for r in reviews}, **{qid: x["review"] for qid, x in archived_by_id.items()}}
    assert set(second_by_id) == {qid for qid, r in combined_reviews.items() if r.get("recheckId")}, "second-pass coverage differs"
    for qid, item in second_by_id.items():
        r = combined_reviews[qid]
        assert r["previousReview"]["status"] == "disputed"
        assert r["status"] == item["status"] and r["scoring"] == item["scoring"]
        assert r["answerLabel"] == item["answerLabel"] and r["conclusion"] == item["explanation"]
        assert r["reviewedAt"] == second["date"]
    for ch in range(1, 7):
        assert load(ROOT / f"data/reviews/ch{ch}.json") == [r for r in reviews if r["noteChapter"] == ch], f"chapter reviews ch{ch} differ"
    assert all(r["status"] != "disputed" or r["scoring"] == "self" for r in reviews), "disputed item auto-scored"

    offset = 0
    for chapter in range(1, 7):
        raw = (VENDOR / f"ch{chapter}" / "quiz.html").read_text(encoding="utf-8")
        count = len(re.findall(r'<div class="quiz-item">', raw))
        chapter_questions = [q for q in all_core if q["sourceChapter"] == chapter]
        assert count == len(chapter_questions), f"chapter {chapter} count"
        tree = html.fromstring(raw)
        elements = tree.xpath('//main[contains(concat(" ",normalize-space(@class)," ")," content ")]//div[contains(concat(" ",normalize-space(@class)," ")," quiz-item ")]')
        assert len(elements) == count
        for element, q in zip(elements, chapter_questions):
            raw_text = " ".join(t.strip() for t in element.itertext() if t.strip())
            assert hashlib.sha256(raw_text.encode("utf-8")).hexdigest() == q["hash"], f"full source mismatch: {q['id']}"
            original_stem = [child for child in element if child.tag not in ("ul", "details") and not (child.tag == "p" and child.xpath('.//span[contains(concat(" ",normalize-space(@class)," ")," q-no ")]'))]
            extracted_stem = html.fragment_fromstring(q["stemHtml"], create_parent="div")
            a = " ".join(t.strip() for child in original_stem for t in child.itertext() if t.strip())
            b = " ".join(t.strip() for t in extracted_stem.itertext() if t.strip())
            assert a == b, f"stem content mismatch: {q['id']}"
            original_options = element.xpath('./ul[contains(concat(" ",normalize-space(@class)," ")," choices ")]/li')
            assert len(original_options) == len(q["optionsHtml"]), f"option count mismatch: {q['id']}"
            for source_li, extracted in zip(original_options, q["optionsHtml"]):
                a = " ".join(t.strip() for t in source_li.itertext() if t.strip())
                b = " ".join(t.strip() for t in html.fragments_fromstring(extracted)[0].itertext() if t.strip())
                assert a == b, f"option content mismatch: {q['id']}"
            source_body = element.xpath('./details[contains(concat(" ",normalize-space(@class)," ")," ans ")]/div[contains(concat(" ",normalize-space(@class)," ")," ans-body ")]')
            assert len(source_body) == 1, f"answer block mismatch: {q['id']}"
            a = " ".join(t.strip() for t in source_body[0].itertext() if t.strip())
            b = " ".join(t.strip() for t in html.fragments_fromstring(q["answerHtml"])[0].itertext() if t.strip())
            assert a == b, f"answer content mismatch: {q['id']}"
            original_images = [Path(src).name for src in element.xpath('.//img/@src')]
            extracted = html.fragment_fromstring(q["stemHtml"] + "".join(q["optionsHtml"]) + q["answerHtml"], create_parent="div")
            assert original_images == [Path(src).name for src in extracted.xpath('.//img/@src')], f"image order mismatch: {q['id']}"
            assert [" ".join(e.itertext()).strip() for e in element.xpath('.//th|.//td')] == [" ".join(e.itertext()).strip() for e in extracted.xpath('.//th|.//td')], f"table structure mismatch: {q['id']}"
            offset += 1
    assert offset == 641
    for q in live:
        assert q["sourcePath"] == f'ch{q["sourceChapter"]}/quiz.html'
        assert bool(q["answer"]) == (q["grading"] == "auto")
        for src in re.findall(r'<img[^>]+src="([^"]+)"', q["stemHtml"] + q["answerHtml"] + "".join(q["optionsHtml"])):
            assert (ROOT / "app" / src).exists(), f"missing image {src}"

    notes = load(ROOT / "data/notes.json")
    headings = {
        int(n["chapter"]): {
            re.sub(r"^(?:🔥|🟡)\s+", "", h.lstrip("# ").strip())
            for h in n["headings"]
        }
        for n in notes
    }
    assert all("path" not in n for n in notes), "notes.json contains path"
    anchor_rows = []
    anchor_rows.extend((m["questionId"], m["primaryNoteChapter"], m["primaryTopic"]) for m in mappings)
    anchor_rows.extend((r["questionId"], r["noteChapter"], r["noteHeading"]) for r in reviews)
    ch7 = load(ROOT / "data/ch7-bundle.json")
    zju = load(ROOT / "data/zju-bundle.json")
    ch7_chapter = {q["id"]: q["noteChapter"] for q in ch7["questions"]}
    anchor_rows.extend((m["questionId"], ch7_chapter[m["questionId"]], m["primaryTopic"]) for m in ch7["mappings"])
    anchor_rows.extend((r["questionId"], r["noteChapter"], r["noteHeading"]) for r in ch7["reviews"])
    anchor_rows.extend((m["questionId"], next(q["noteChapter"] for q in zju["questions"] if q["id"] == m["questionId"]), m["primaryTopic"]) for m in zju["mappings"])
    anchor_rows.extend((r["questionId"], r["noteChapter"], r["noteHeading"]) for r in zju["reviews"])
    assert all(
        qid in LEGACY_EXCLUDED_IDS or topic in headings[int(ch)]
        for qid, ch, topic in anchor_rows
    ), "topic/noteHeading anchor missing"
    tips = load(ROOT / "data/zju-exam-tips.json")
    all_ids = set(live_by_id) | {q["id"] for q in ch7["questions"]} | {q["id"] for q in zju["questions"]}
    assert set(tips["entries"]) <= all_ids and not set(tips["entries"]) & set(archived_by_id), "invalid exam tips IDs"
    diagrams = load(ROOT / "data/answer-diagrams.json")
    diag_entries = diagrams.get("entries", {})
    assert set(diag_entries) <= all_ids and not set(diag_entries) & set(archived_by_id), "invalid answer diagrams IDs"
    import xml.etree.ElementTree as ET
    for qid, items in diag_entries.items():
        assert isinstance(items, list) and items, f"empty diagram list for {qid}"
        for d in items:
            src = d.get("src", "")
            assert src.startswith("assets/diagrams/") and src.endswith(".svg"), f"invalid diagram path {src} on {qid}"
            fp = ROOT / "app" / src
            assert fp.is_file(), f"missing diagram file {src} on {qid}"
            svg_txt = fp.read_text(encoding="utf-8")
            assert not re.search(r"<\s*script\b|\bon[a-z]+\s*=|javascript:", svg_txt, re.I), f"unsafe SVG {src}"
            ET.fromstring(svg_txt.encode("utf-8"))
    print(f"verified {len(actual_files)} source files, live_core={len(live)}, archived_core={len(archive)}, total_core=641, ch7={len(ch7['questions'])}, zju={len(zju['questions'])}, anchors={len(anchor_rows)}, tips={len(tips['entries'])}, diagrams={len(diag_entries)}")

if __name__ == "__main__":
    main()
