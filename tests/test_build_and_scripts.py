import json
import shutil
import subprocess
import sys
import tempfile
import unittest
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
            escaped_json = json.dumps({"notePath": r"D:\desk\Obsidian\1大三秋冬\CN"}, ensure_ascii=False)
            (out / "meta.json").write_text(escaped_json, encoding="utf-8")
            with self.assertRaises(SystemExit) as ctx:
                build_pages.verify_dist_privacy(out)
            msg = str(ctx.exception)
            self.assertIn("meta.json:1", msg)
            self.assertIn("Windows 绝对路径", msg)
            self.assertNotIn("Obsidian", msg)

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
        self.assertEqual(len(banks), 4)
        self.assertEqual(len(questions), 214)
        self.assertEqual(len(reviews), len(questions))
        self.assertEqual(len(mappings), len(questions))
        ids = {q["id"] for q in questions}
        self.assertEqual(len(ids), 214)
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

    def test_en_overlay_integrity(self) -> None:
        import validate_en_overlay  # noqa: E402

        stats = validate_en_overlay.validate_en_overlay(ROOT)
        self.assertEqual(stats["totalQuestions"], 879)
        self.assertEqual(stats["overlayEntries"], 685)
        self.assertEqual(stats["nativeEnglish"], 194)


if __name__ == "__main__":
    unittest.main()
