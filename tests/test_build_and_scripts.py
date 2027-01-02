import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import build_pages  # noqa: E402


class BuildAndScriptsTest(unittest.TestCase):
    def test_verify_dist_privacy_redacts_token_and_catches_json_escaped_paths(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            fake_token = "github_pat_FAKE1234567890SECRET"
            (out / "leak.js").write_text(f'const tok = "{fake_token}";\n', encoding="utf-8")
            with self.assertRaises(SystemExit) as ctx:
                build_pages.verify_dist_privacy(out)
            msg = str(ctx.exception)
            self.assertIn("leak.js:1", msg)
            self.assertIn("GitHub 访问令牌", msg)
            self.assertNotIn(fake_token, msg)
            self.assertNotIn("FAKE1234567890", msg)

        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            sample_path = "\\".join(["X:", "Users", "sample", "Notes", "CN"])
            escaped_json = json.dumps({"notePath": sample_path}, ensure_ascii=False)
            (out / "meta.json").write_text(escaped_json, encoding="utf-8")
            with self.assertRaises(SystemExit) as ctx:
                build_pages.verify_dist_privacy(out)
            msg = str(ctx.exception)
            self.assertIn("meta.json:1", msg)
            self.assertIn("Windows 绝对路径", msg)
            self.assertNotIn("sample", msg)

        with tempfile.TemporaryDirectory() as td:
            out = Path(td)
            (out / "ok.json").write_text('{"note":"1-概述.md"}', encoding="utf-8")
            build_pages.verify_dist_privacy(out)

    def test_autostart_process_matcher_precision(self) -> None:
        pwsh = shutil.which("pwsh") or shutil.which("powershell")
        if not pwsh:
            self.skipTest("未检测到 PowerShell 运行时")

        helper = (ROOT / "scripts" / "serve-process.ps1").resolve()
        serve_py = (ROOT / "scripts" / "serve.py").resolve()
        drive_rel = f"{serve_py.drive}scripts\\serve.py"
        root_rel = str(serve_py)[len(serve_py.drive):]
        cases = [
            ("pythonw.exe", f'pythonw.exe -X utf8 "{serve_py}" --port 8766 --bind 127.0.0.1 --directory dist --quiet', 8766, True),
            ("python.exe", f'python.exe "{serve_py}"', 8766, True),
            ("python.exe", f'python.exe -u -Xutf8 "{serve_py}" --port=8766 --directory=dist', 8766, True),
            ("py.exe", f'py.exe -3 -X utf8 "{serve_py}" --port 8766', 8766, True),
            # Windows 转义引号：实际端口为 9999，对 8766 必须 False，对 9999 必须 True
            ("python.exe", f'python.exe "{serve_py}" --port=9999 --allow-origin "test\\" --port 8766"', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --port=9999 --allow-origin "test\\" --port 8766"', 9999, True),
            # 未闭合引号：必须保守返回 False（无论目标端口）
            ("python.exe", f'python.exe "{serve_py}" --port=9999 --directory "D:\\data\\" --port 8766', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --directory "D:\\test dir\\" --port 9999', 9999, False),
            # 非完整绝对路径（盘符相对路径 & 缺失盘符的根路径）：必须返回 False
            ("python.exe", f'python.exe "{drive_rel}" --port 8766', 8766, False),
            ("python.exe", f'python.exe "{root_rel}" --port 8766', 8766, False),
            # 已知值选项后接形如开关的参数：与 argparse 一致拒绝
            ("python.exe", f'python.exe "{serve_py}" --bind --p=9999', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --directory --port=9999', 8766, False),
            # 其他脚本、解释器选项与端口反例
            ("python.exe", f'python.exe "{serve_py}.bak" --port 8766', 8766, False),
            ("python.exe", f'python.exe "D:\\tools\\other.py" "{serve_py}" --port 8766', 8766, False),
            ("python.exe", f'python.exe -m ruff check "{serve_py}"', 8766, False),
            ("python.exe", f'python.exe -mpdb "{serve_py}"', 8766, False),
            ("python.exe", f'python.exe -i -cpass "{serve_py}"', 8766, False),
            ("python.exe", f'python.exe -x "D:\\tools\\other.py" "{serve_py}" --port 8766', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --p=9999', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --por 9999', 8766, False),
            ("python.exe", f'python.exe -c "print(\'{serve_py}\')" --port 8766', 8766, False),
            ("python.exe", f'python.exe "{serve_py}" --port 9999 --directory dist', 8766, False),
            ("python.exe", 'python.exe scripts/serve.py --port 8766', 8766, False),
            ("node.exe", f'node.exe "{serve_py}" --port 8766', 8766, False),
        ]
        ps_lines = [
            f". '{str(helper)}'",
            f"$expected = '{str(serve_py)}'",
            "$results = @()",
        ]
        for proc_name, cmdline, port, _ in cases:
            safe_cmd = cmdline.replace("'", "''")
            ps_lines.append(
                f"$results += (Test-IsOwnServeProcess -ProcessName '{proc_name}' -CommandLine '{safe_cmd}' -ExpectedScriptPath $expected -ExpectedPort {port})"
            )
        ps_lines.append("$results | ConvertTo-Json -Compress")

        proc = subprocess.run(
            [pwsh, "-NoProfile", "-Command", "\n".join(ps_lines)],
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=True,
        )
        actual = json.loads(proc.stdout.strip())
        expected = [c[3] for c in cases]
        self.assertEqual(actual, expected)

    def test_serve_cli_disallows_abbreviated_options(self) -> None:
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(ROOT / "scripts" / "serve.py"), "--p=9999"],
            capture_output=True,
            text=True,
            encoding="utf-8",
        )
        self.assertNotEqual(proc.returncode, 0)
        self.assertIn("unrecognized arguments", proc.stderr)

    def test_zju_bank_bundle_integrity(self) -> None:
        import build_zju_bank  # noqa: E402

        bundle = build_zju_bank.build_zju(write=False)
        disk_bundle = json.loads((ROOT / "data" / "zju-bundle.json").read_text(encoding="utf-8"))
        self.assertEqual(bundle, disk_bundle)
        questions = bundle["questions"]
        reviews = bundle["reviews"]
        mappings = bundle["mappings"]
        banks = bundle["banks"]
        self.assertEqual(
            [bank["id"] for bank in banks],
            ["lkj100", "xht-quiz", "xht-hw", "lkj-hw", "hjs-hw", "zju-past", "zju-extra"],
        )
        self.assertEqual(len(questions), 339)
        self.assertEqual(len(reviews), len(questions))
        self.assertEqual(len(mappings), len(questions))
        ids = {q["id"] for q in questions}
        self.assertEqual(len(ids), 339)
        # Ensure zero overlap with 408 / ch7 IDs
        core_ids = {q["id"] for q in json.loads((ROOT / "data" / "questions.json").read_text(encoding="utf-8"))}
        ch7_ids = {q["id"] for q in json.loads((ROOT / "data" / "ch7-bundle.json").read_text(encoding="utf-8"))["questions"]}
        self.assertTrue(ids.isdisjoint(core_ids))
        self.assertTrue(ids.isdisjoint(ch7_ids))
        # Verify all hashes are 64-char lowercase hex and all images exist under app/
        for q in questions:
            self.assertRegex(q["hash"], r"^[a-f0-9]{64}$")
            self.assertIn(q["noteChapter"], range(1, 8))
            self.assertTrue(q["isZjuBank"])
        review_by_id = {r["questionId"]: r for r in reviews}
        # Q40 corrected to A, Q83 corrected to C, Q52/Q70 option D clean, Q75 self-contained
        q40 = next(q for q in questions if q["id"] == "zju-lkj-040")
        q52 = next(q for q in questions if q["id"] == "zju-lkj-052")
        q70 = next(q for q in questions if q["id"] == "zju-lkj-070")
        q75 = next(q for q in questions if q["id"] == "zju-lkj-075")
        q83 = next(q for q in questions if q["id"] == "zju-lkj-083")
        q2_1 = next(q for q in questions if q["id"] == "zju-xht-q2-01")
        self.assertEqual(q40["answer"], "A")
        self.assertEqual(q83["answer"], "C")
        self.assertEqual(q52["optionsHtml"][3], "<li>D. 32B</li>")
        self.assertEqual(q70["optionsHtml"][3], "<li>D. RSA</li>")
        self.assertIn("100 kbps", q75["stemHtml"])
        self.assertIn("1 Gbps", q75["stemHtml"])
        self.assertNotIn("符合 IEEE 802.3 约定", q2_1["answerHtml"])
        self.assertEqual(review_by_id["zju-xht-q1-09"]["status"], "disputed")
        self.assertEqual(review_by_id["zju-xht-q2-05"]["status"], "disputed")
        self.assertEqual(sum(q["bankId"] == "hjs-hw" for q in questions), 51)
        self.assertEqual(sum(q["bankId"] == "zju-past" for q in questions), 57)
        self.assertEqual(sum(q["bankId"] == "zju-extra" for q in questions), 17)
        self.assertEqual(
            Counter(q["noteChapter"] for q in questions),
            Counter({1: 34, 2: 44, 3: 85, 4: 72, 5: 51, 6: 38, 7: 15}),
        )
        for qid in (
            "zju-hjs-hw2-04",
            "zju-hjs-hw2-05",
            "zju-hjs-hw5-03",
            "zju-hjs-hw6-06",
            "zju-past-2425-27",
            "zju-past-2526-09",
            "zju-extra-zy-01",
            "zju-past-2425-31",
            "zju-past-2425-35",
        ):
            self.assertIn(qid, ids)
        self.assertEqual(next(q for q in questions if q["id"] == "zju-hjs-hw6-06")["answer"], None)
        self.assertIn("8.704 kbps", next(q for q in questions if q["id"] == "zju-hjs-hw6-06")["answerHtml"])
        self.assertEqual(next(q for q in questions if q["id"] == "zju-past-2425-27")["answer"], "A")
        self.assertEqual(next(q for q in questions if q["id"] == "zju-past-2425-31")["optionsHtml"], ["<li>A. True</li>", "<li>B. False</li>"])
        self.assertEqual(next(q for q in questions if q["id"] == "zju-past-2425-31")["answer"], "B")
        self.assertEqual(next(q for q in questions if q["id"] == "zju-past-2425-03")["answer"], "C")

    def test_en_overlay_integrity(self) -> None:
        import validate_en_overlay  # noqa: E402

        stats = validate_en_overlay.validate_en_overlay(ROOT)
        self.assertEqual(stats["totalQuestions"], 995)
        self.assertEqual(stats["overlayEntries"], 680)
        self.assertEqual(stats["nativeEnglish"], 315)

    def test_archive_live_reconciliation_and_note_anchors(self) -> None:
        archive = json.loads(
            (ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json").read_text(encoding="utf-8")
        )
        live = json.loads((ROOT / "data" / "questions.json").read_text(encoding="utf-8"))
        self.assertEqual(len(live) + len(archive["items"]), 641)
        archived_ids = {item["id"] for item in archive["items"]}
        self.assertTrue(archived_ids.isdisjoint({q["id"] for q in live}))
        notes = json.loads((ROOT / "data" / "notes.json").read_text(encoding="utf-8"))
        self.assertTrue(all("path" not in note for note in notes))
        headings = {
            note["chapter"]: {
                re.sub(r"^(?:🔥|🟡)\s+", "", h.lstrip("# ").strip())
                for h in note["headings"]
            }
            for note in notes
        }
        self.assertTrue(any(" 🔥 " in h for note in notes for h in note["headings"]))
        self.assertTrue(any(" 🟡 " in h for note in notes for h in note["headings"]))
        mappings = json.loads((ROOT / "data" / "mappings.json").read_text(encoding="utf-8"))
        reviews = json.loads((ROOT / "data" / "reviews" / "all.json").read_text(encoding="utf-8"))
        for row in mappings:
            self.assertIn(row["primaryTopic"], headings[row["primaryNoteChapter"]])
        for row in reviews:
            self.assertIn(row["noteHeading"], headings[row["noteChapter"]])

    def test_sdn_and_exam_tip_data(self) -> None:
        source = json.loads((ROOT / "data" / "zju-bank-source.json").read_text(encoding="utf-8"))
        live = json.loads((ROOT / "data" / "questions.json").read_text(encoding="utf-8"))
        sdn = [item for item in source["items"] if item["section"] == "extra-sdn"]
        self.assertEqual(len(sdn), 10)
        self.assertEqual(sum(bool(item["options"]) for item in sdn), 8)
        self.assertEqual(sum(not item["options"] for item in sdn), 2)
        self.assertTrue(all(item["noteChapter"] == 4 and item["primaryTopic"] == "软件定义网络" for item in sdn))
        tips = json.loads((ROOT / "data" / "zju-exam-tips.json").read_text(encoding="utf-8"))
        all_ids = (
            {q["id"] for q in live}
            | {q["id"] for q in json.loads((ROOT / "data" / "ch7-bundle.json").read_text(encoding="utf-8"))["questions"]}
            | {q["id"] for q in json.loads((ROOT / "data" / "zju-bundle.json").read_text(encoding="utf-8"))["questions"]}
        )
        self.assertTrue(set(tips["entries"]) <= all_ids)
        self.assertEqual(len(tips["entries"]), 35)

    def test_answer_diagrams_integrity(self) -> None:
        import xml.etree.ElementTree as ET

        live = json.loads((ROOT / "data" / "questions.json").read_text(encoding="utf-8"))
        ch7 = json.loads((ROOT / "data" / "ch7-bundle.json").read_text(encoding="utf-8"))["questions"]
        zju = json.loads((ROOT / "data" / "zju-bundle.json").read_text(encoding="utf-8"))["questions"]
        all_ids = {q["id"] for q in (*live, *ch7, *zju)}
        manifest = json.loads((ROOT / "data" / "answer-diagrams.json").read_text(encoding="utf-8"))
        entries = manifest.get("entries", {})
        self.assertEqual(manifest.get("version"), 1)
        self.assertGreaterEqual(len(entries), 30)
        self.assertTrue(set(entries) <= all_ids)
        for qid in ("cn-2-050", "cn-3-050", "cn-3-164", "cn-4-061", "cn-4-086", "zju-hjs-hw4-02", "zju-past-2324-05"):
            self.assertIn(qid, entries)
        for qid, items in entries.items():
            self.assertIsInstance(items, list)
            self.assertTrue(items, f"empty diagrams for {qid}")
            for item in items:
                src = item.get("src", "")
                self.assertTrue(src.startswith("assets/diagrams/") and src.endswith(".svg"), src)
                svg_path = ROOT / "app" / src
                self.assertTrue(svg_path.is_file(), f"missing {src}")
                svg_text = svg_path.read_text(encoding="utf-8")
                self.assertNotRegex(svg_text, r"<\s*script\b|\bon[a-z]+\s*=|javascript:")
                ET.fromstring(svg_text.encode("utf-8"))
        # zju-past-2324-05 must not leak the answer screenshot inside its stem
        past_csma = next(q for q in zju if q["id"] == "zju-past-2324-05")
        self.assertNotIn("past-2324-csma-a.png", past_csma["stemHtml"])

    def test_restore_excluded_single_and_all_round_trip_in_temp_copy(self) -> None:
        archive = json.loads(
            (ROOT / "archive" / "excluded-out-of-scope" / "excluded-questions.json").read_text(encoding="utf-8")
        )
        live = json.loads((ROOT / "data" / "questions.json").read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as td:
            copy_root = Path(td) / "repo"
            for folder in ("app", "data", "scripts", "vendor", "archive"):
                shutil.copytree(ROOT / folder, copy_root / folder)
            restore_script = copy_root / "scripts" / "restore_excluded.py"
            proc = subprocess.run(
                [sys.executable, str(restore_script), "--id", "cn-4-150"],
                cwd=copy_root, capture_output=True, text=True, encoding="utf-8", errors="replace",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            restored = json.loads((copy_root / "data" / "questions.json").read_text(encoding="utf-8"))
            self.assertIn("cn-4-150", {q["id"] for q in restored})
            proc = subprocess.run(
                [sys.executable, str(restore_script), "--all"],
                cwd=copy_root, capture_output=True, text=True, encoding="utf-8", errors="replace",
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            restored_all = json.loads((copy_root / "data" / "questions.json").read_text(encoding="utf-8"))
            self.assertEqual(len(restored_all), 641)
            self.assertEqual(
                {q["id"] for q in restored_all},
                {q["id"] for q in live} | {item["id"] for item in archive["items"]},
            )


if __name__ == "__main__":
    unittest.main()
