import http.client
import json
import os
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock

from scripts import serve


class _MockUpstreamHandler(BaseHTTPRequestHandler):
    hits = 0

    def log_message(self, format: str, *args) -> None:
        return

    def do_POST(self) -> None:
        type(self).hits += 1
        length = int(self.headers.get("Content-Length", "0"))
        _ = self.rfile.read(length)
        payload = json.dumps({"choices": [{"message": {"content": "mock-ok"}}]}).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


class ServeTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.web_dir = self.root / "web"
        self.web_dir.mkdir()
        (self.web_dir / "index.html").write_text("<h1>CN OK</h1>", encoding="utf-8")

        self.notes_dir = self.root / "vault" / "1大三秋冬" / "CN"
        (self.root / "vault" / ".obsidian").mkdir(parents=True)
        self.notes_dir.mkdir(parents=True)
        (self.notes_dir / "images").mkdir()
        (self.notes_dir / "images" / "demo.png").write_bytes(b"\x89PNG\r\n\x1a\nDEMO")
        (self.notes_dir / "1-概述.md").write_text(
            "# 概述\n\n## Internet\n\n网络由链路与节点组成。\n\n> ![[images/demo.png|500]]\n\n## 🔥 性能指标\n\n速率与时延计算。\n",
            encoding="utf-8",
        )
        (self.root / "secret.txt").write_text("top-secret", encoding="utf-8")
        (self.root / "outside.md").write_text("# 机密笔记\n\n绝密关键字 OUTSIDE_SECRET_TOKEN。\n", encoding="utf-8")

        _MockUpstreamHandler.hits = 0
        self.upstream_server = ThreadingHTTPServer(("127.0.0.1", 0), _MockUpstreamHandler)
        self.upstream_port = self.upstream_server.server_address[1]
        self.upstream_thread = threading.Thread(target=self.upstream_server.serve_forever, daemon=True)
        self.upstream_thread.start()

        class Handler(serve.ExerciseHandler):
            ai_upstream = f"http://127.0.0.1:{self.upstream_port}/v1/chat/completions"
            notes_dir = self.notes_dir
            notes_vault = "vault"
            notes_prefix = "1大三秋冬/CN"
            extra_origins = ()
            quiet = True

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), partial(Handler, directory=str(self.web_dir)))
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=3)
        self.upstream_server.shutdown()
        self.upstream_server.server_close()
        self.upstream_thread.join(timeout=3)
        self.tmp.cleanup()

    def _request(
        self,
        path: str,
        method: str = "GET",
        headers: dict | None = None,
        data: bytes | None = None,
    ):
        req = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            method=method,
            headers=headers or {},
            data=data,
        )
        try:
            with urllib.request.urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers), resp.read()
        except urllib.error.HTTPError as err:
            return err.code, dict(err.headers), err.read()

    def test_ai_health_and_strict_origin_access_control(self) -> None:
        # 1. 允许正式 GitHub Pages 来源和当前服务同端口来源
        for allowed_origin in ("https://dou307.github.io", f"http://127.0.0.1:{self.port}", f"http://localhost:{self.port}"):
            status, headers, body = self._request("/api/ai/health", headers={"Origin": allowed_origin})
            self.assertEqual(status, 200)
            payload = json.loads(body.decode("utf-8"))
            self.assertTrue(payload["ok"])
            self.assertEqual(payload["service"], "cn-exercises")
            self.assertEqual(headers.get("Access-Control-Allow-Origin"), allowed_origin)
            self.assertEqual(headers.get("Access-Control-Allow-Private-Network"), "true")

        # 2. 任意其他本地端口、恶意网站或 null 来源均必须在服务端被 403 拒绝（且不附带 CORS 允许头）
        for bad_origin in ("https://evil.example", "http://127.0.0.1:3000", "http://localhost:5173", "null"):
            st_opt, h_opt, _ = self._request("/api/ai/chat/completions", method="OPTIONS", headers={"Origin": bad_origin})
            self.assertEqual(st_opt, 403)
            self.assertNotIn("Access-Control-Allow-Origin", h_opt)

            st_notes, h_notes, body_notes = self._request("/api/notes/list", headers={"Origin": bad_origin})
            self.assertEqual(st_notes, 403)
            self.assertNotIn("Access-Control-Allow-Origin", h_notes)
            self.assertNotIn("1-概述.md", body_notes.decode("utf-8", errors="ignore"))

            st_ai, h_ai, _ = self._request(
                "/api/ai/chat/completions",
                method="POST",
                headers={"Origin": bad_origin, "Content-Type": "application/json"},
                data=json.dumps({"messages": [{"role": "user", "content": "hi"}]}).encode("utf-8"),
            )
            self.assertEqual(st_ai, 403)
            self.assertNotIn("Access-Control-Allow-Origin", h_ai)
        self.assertEqual(_MockUpstreamHandler.hits, 0)

        # 3. 非 application/json 或 no-cors 绕过尝试必须在调用上游前被拒绝
        st_plain, _, _ = self._request(
            "/api/ai/chat/completions",
            method="POST",
            headers={"Origin": "https://dou307.github.io", "Content-Type": "text/plain"},
            data=b'{"messages":[]}',
        )
        self.assertEqual(st_plain, 415)

        st_nocors, _, _ = self._request(
            "/api/ai/chat/completions",
            method="POST",
            headers={
                "Origin": "https://dou307.github.io",
                "Sec-Fetch-Mode": "no-cors",
                "Content-Type": "application/json",
            },
            data=b'{"messages":[]}',
        )
        self.assertEqual(st_nocors, 403)
        self.assertEqual(_MockUpstreamHandler.hits, 0)

        # 4. 跨站无合法 Origin 请求被拒绝；合法来源 + JSON 正常转发到上游
        st_xsite, _, _ = self._request(
            "/api/notes/list",
            headers={"Sec-Fetch-Site": "cross-site"},
        )
        self.assertEqual(st_xsite, 403)

        st_ok, h_ok, body_ok = self._request(
            "/api/ai/chat/completions",
            method="POST",
            headers={"Origin": "https://dou307.github.io", "Content-Type": "application/json"},
            data=json.dumps({"model": "auto/gpt-6-luna", "messages": [{"role": "user", "content": "hi"}]}).encode("utf-8"),
        )
        self.assertEqual(st_ok, 200)
        self.assertEqual(h_ok.get("Access-Control-Allow-Origin"), "https://dou307.github.io")
        self.assertIn("mock-ok", body_ok.decode("utf-8"))
        self.assertEqual(_MockUpstreamHandler.hits, 1)

    def test_invalid_host_header_rejected(self) -> None:
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.putrequest("GET", "/api/notes/list", skip_host=True)
            conn.putheader("Host", "evil.example:8766")
            conn.endheaders()
            resp = conn.getresponse()
            body = resp.read().decode("utf-8", errors="ignore")
            self.assertEqual(resp.status, 403)
            self.assertNotIn("1-概述.md", body)
        finally:
            conn.close()

    def test_notes_health_list_file_section_search_and_asset(self) -> None:
        status, _, body = self._request("/api/notes/health")
        self.assertEqual(status, 200)
        data = json.loads(body.decode("utf-8"))
        self.assertTrue(data["available"])
        self.assertEqual(data["vault"], "vault")
        self.assertEqual(data["prefix"], "1大三秋冬/CN")
        self.assertEqual(data["fileCount"], 1)

        status, _, body = self._request("/api/notes/list")
        self.assertEqual(status, 200)
        files = json.loads(body.decode("utf-8"))["files"]
        self.assertEqual(len(files), 1)
        self.assertEqual(files[0]["name"], "1-概述.md")

        qname = urllib.parse.quote("1-概述.md")
        status, _, body = self._request(f"/api/notes/file?name={qname}")
        self.assertEqual(status, 200)
        self.assertIn("性能指标", json.loads(body.decode("utf-8"))["content"])

        qtitle = urllib.parse.quote("性能指标")
        status, _, body = self._request(f"/api/notes/section?name={qname}&title={qtitle}")
        self.assertEqual(status, 200)
        sec = json.loads(body.decode("utf-8"))
        self.assertEqual(sec["title"], "🔥 性能指标")
        self.assertIn("速率与时延计算", sec["markdown"])

        status, _, body = self._request(f"/api/notes/search?q={urllib.parse.quote('速率 时延')}")
        self.assertEqual(status, 200)
        hits = json.loads(body.decode("utf-8"))["results"]
        self.assertEqual(len(hits), 1)
        self.assertEqual(hits[0]["heading"], "🔥 性能指标")

        status, _, raw = self._request("/api/notes/asset/images/demo.png")
        self.assertEqual(status, 200)
        self.assertTrue(raw.startswith(b"\x89PNG"))

        # 跨站图片请求：无允许来源或 Referer 拒绝，携带正式站 Origin 或 Referer 放行
        st_bad_img, _, _ = self._request(
            "/api/notes/asset/images/demo.png",
            headers={"Sec-Fetch-Site": "cross-site", "Referer": "https://evil.example/page"},
        )
        self.assertEqual(st_bad_img, 403)
        st_good_img, _, raw2 = self._request(
            "/api/notes/asset/images/demo.png",
            headers={"Sec-Fetch-Site": "cross-site", "Origin": "https://dou307.github.io"},
        )
        self.assertEqual(st_good_img, 200)
        self.assertTrue(raw2.startswith(b"\x89PNG"))

    def test_symlink_escape_blocked_in_health_list_search_and_read(self) -> None:
        outside_md = self.root / "outside.md"
        link_path = self.notes_dir / "escape.md"
        created_real_symlink = False
        try:
            os.symlink(outside_md, link_path)
            created_real_symlink = True
        except OSError:
            created_real_symlink = False

        if created_real_symlink:
            st_h, _, body_h = self._request("/api/notes/health")
            self.assertEqual(st_h, 200)
            self.assertEqual(json.loads(body_h)["fileCount"], 1)

            st_l, _, body_l = self._request("/api/notes/list")
            self.assertEqual(st_l, 200)
            names = [f["name"] for f in json.loads(body_l)["files"]]
            self.assertNotIn("escape.md", names)

            st_s, _, body_s = self._request(f"/api/notes/search?q={urllib.parse.quote('OUTSIDE_SECRET_TOKEN')}")
            self.assertEqual(st_s, 200)
            self.assertEqual(json.loads(body_s)["results"], [])

            st_f, _, _ = self._request("/api/notes/file?name=escape.md")
            self.assertEqual(st_f, 404)
        else:
            # Windows 非管理员环境无法创建真实文件符号链接时，通过模拟 resolve 逃逸验证统一边界检查。
            fake_link = self.notes_dir / "escape.md"
            fake_link.write_text("# 假链接", encoding="utf-8")
            real_resolve = serve._safe_resolve_under

            def mocked_resolve(base: Path, rel: str):
                if rel == "escape.md":
                    return None
                return real_resolve(base, rel)

            with mock.patch.object(serve, "_safe_resolve_under", side_effect=mocked_resolve):
                st_h, _, body_h = self._request("/api/notes/health")
                self.assertEqual(st_h, 200)
                self.assertEqual(json.loads(body_h)["fileCount"], 1)

                st_l, _, body_l = self._request("/api/notes/list")
                self.assertEqual(st_l, 200)
                self.assertEqual([f["name"] for f in json.loads(body_l)["files"]], ["1-概述.md"])

                st_s, _, body_s = self._request(f"/api/notes/search?q={urllib.parse.quote('假链接')}")
                self.assertEqual(st_s, 200)
                self.assertEqual(json.loads(body_s)["results"], [])

                st_f, _, _ = self._request("/api/notes/file?name=escape.md")
                self.assertEqual(st_f, 404)

    def test_path_traversal_blocked(self) -> None:
        for bad in (
            "/api/notes/file?name=..%2F..%2Fsecret.txt",
            "/api/notes/file?name=..%2F..%2Fsecret.md",
            "/api/notes/asset/..%2F..%2Fsecret.txt",
            "/api/notes/asset/1-%E6%A6%82%E8%BF%B0.md",
        ):
            status, _, _ = self._request(bad)
            self.assertIn(status, (400, 404))

    def test_resolve_notes_config_from_explicit_dir(self) -> None:
        cfg = serve.resolve_notes_config(explicit_dir=str(self.notes_dir), repo_root=self.root)
        self.assertEqual(cfg["notes_dir"], self.notes_dir.resolve())
        self.assertEqual(cfg["vault"], "vault")
        self.assertEqual(cfg["prefix"], "1大三秋冬/CN")


if __name__ == "__main__":
    unittest.main()
