"""Tests for ish/hub.py. Run: python3 -m unittest discover -s ish/tests -v"""
import base64
import hashlib
import importlib.util
import json
import os
import tempfile
import threading
import time
import unittest
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, HTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
FIXTURES = os.path.join(HERE, "..", "..", "fixtures")


def load_hub(env):
    os.environ.update(env)
    spec = importlib.util.spec_from_file_location("hub_under_test", os.path.join(HERE, "..", "hub.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


def jwt(payload):
    return "h." + base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=") + ".s"


class Pure(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.h = load_hub({"HUB_DATA_DIR": tempfile.mkdtemp()})

    def test_pkce(self):
        v, c = self.h.make_pkce()
        self.assertRegex(v, r"^[0-9a-f]{64}$")
        self.assertEqual(c, base64.urlsafe_b64encode(hashlib.sha256(v.encode()).digest()).decode().rstrip("="))

    def test_claude_paste(self):
        self.assertEqual(self.h.parse_claude_paste("  abc_DEF-1#st8  "), {"code": "abc_DEF-1", "state": "st8"})
        self.assertEqual(self.h.parse_claude_paste("https://platform.claude.com/oauth/code/callback?code=C&state=S"), {"code": "C", "state": "S"})
        self.assertIsNone(self.h.parse_claude_paste(""))

    def test_account_id(self):
        self.assertEqual(self.h.codex_account_id(jwt({"https://api.openai.com/auth": {"chatgpt_account_id": "a1"}}), None), "a1")
        self.assertEqual(self.h.codex_account_id("bad", jwt({"https://api.openai.com/auth": {"chatgpt_account_id": "a2"}})), "a2")
        self.assertIsNone(self.h.codex_account_id(None, None))

    def test_claude_usage_fixture(self):
        with open(os.path.join(FIXTURES, "claude-usage.sample.json")) as f:
            r = self.h.parse_claude_usage(json.load(f), 0)
        self.assertEqual([(m["key"], m["label"], m["usedPercent"]) for m in r["meters"]],
                         [("five_hour", "5-hour", 34.0), ("seven_day", "Weekly", 12.0), ("seven_day_opus", "Weekly · Opus", 20.0)])
        self.assertEqual(r["meters"][0]["resetsAt"], "2026-11-28T21:00:00.000Z")
        self.assertEqual(self.h.parse_claude_usage({"five_hour": None}, 0)["meters"], [])
        self.assertEqual(self.h.to_iso("2026-11-28T21:00:00.123456+00:00"), "2026-11-28T21:00:00.000Z")

    def test_codex_usage(self):
        now = 1795900000000
        s = now // 1000
        r = self.h.parse_codex_usage({"plan_type": "go", "rate_limit": {
            "primary_window": {"used_percent": 20, "limit_window_seconds": 18000, "reset_at": s + 3600},
            "secondary_window": {"used_percent": 41, "limit_window_seconds": 604800, "reset_after_seconds": 86400, "reset_at": s + 86400}},
            "additional_rate_limits": [{"limit_name": "codex_other", "rate_limit": {"primary_window": {"used_percent": 7, "limit_window_seconds": 18000, "reset_at": s + 5}}}],
            "credits": {"balance": None, "unlimited": False}}, now)
        self.assertEqual([(m["label"], m["usedPercent"]) for m in r["meters"]], [("5-hour", 20.0), ("Weekly", 41.0), ("Codex Other · 5-hour", 7.0)])
        self.assertEqual(r["extra"], {"plan": "go"})

    def test_codex_reset_in_past_and_legacy(self):
        now = 1795900000000
        r = self.h.parse_codex_usage({"rate_limit": {"primary_window": {"used_percent": 90, "limit_window_seconds": 18000, "reset_at": now // 1000 - 5}}}, now)
        self.assertEqual((r["meters"][0]["usedPercent"], r["meters"][0]["note"]), (0.0, "reset since last check"))
        r = self.h.parse_codex_usage({"rate_limits": {"primary": {"used_percent": 22, "window_minutes": 300, "resets_in_seconds": 60}}}, now)
        self.assertEqual(r["meters"][0]["label"], "5-hour")
        self.assertEqual(self.h.parse_codex_usage(None, now)["meters"], [])

    def test_redact(self):
        r = self.h.redact_shape({"email": "a@b.c", "user_id": "u", "plan_type": "go", "n": 3, "at": "2026-11-28T21:00:00+00:00",
                                 "blob": "A" * 40, "list": [{"account_id": "x"}]})
        self.assertEqual(r, {"email": "<hidden>", "user_id": "<hidden>", "plan_type": "go", "n": 3, "at": "2026-11-28T21:00:00+00:00",
                             "blob": "<text, 40 chars>", "list": [{"account_id": "<hidden>"}]})

    def test_labels_backoff(self):
        self.assertEqual([self.h.window_label(x) for x in (18000, 604800, 86400, 7200, 900)], ["5-hour", "Weekly", "1-day", "2-hour", "15-min"])
        self.assertEqual(self.h.backoff_seconds(120, 0, None, 900), 120)
        self.assertEqual(self.h.backoff_seconds(120, 5, None, 900), 900)
        self.assertEqual(self.h.backoff_seconds(120, 0, 471, 900), 471)

    def test_icon(self):
        self.assertTrue(self.h.icon_png().startswith(b"\x89PNG"))


class FakeUpstream(BaseHTTPRequestHandler):
    """Pretends to be Claude + ChatGPT token and usage endpoints."""
    calls = []
    claude_usage_status = [401, 200]  # first call: expired access token -> refresh -> 200

    def log_message(self, *a):
        pass

    def _send(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)).decode()
        FakeUpstream.calls.append((self.path, body))
        if self.path == "/claude/token":
            j = json.loads(body)
            if j["grant_type"] == "authorization_code":
                assert j["code"] == "CLAUDECODE" and j["code_verifier"] and j["client_id"]
                return self._send(200, {"access_token": "ca1", "refresh_token": "cr1", "expires_in": 28800, "scope": "user:profile user:inference"})
            assert j["refresh_token"] == "cr1"
            return self._send(200, {"access_token": "ca2", "refresh_token": "cr2", "expires_in": 28800})
        if self.path == "/codex/token":
            if body.startswith("{"):
                return self._send(200, {"access_token": jwt({"exp": time.time() + 9e5}), "refresh_token": "xr2"})
            f = urllib.parse.parse_qs(body)
            assert f["code"] == ["CODEXCODE"] and f["redirect_uri"] == ["http://localhost:1455/auth/callback"]
            return self._send(200, {"access_token": jwt({"exp": time.time() + 9e5}), "refresh_token": "xr1",
                                    "id_token": jwt({"https://api.openai.com/auth": {"chatgpt_account_id": "acc-9"}})})
        self._send(404, {})

    def do_GET(self):
        FakeUpstream.calls.append((self.path, dict(self.headers)))
        if self.path == "/claude/usage":
            code = FakeUpstream.claude_usage_status.pop(0) if FakeUpstream.claude_usage_status else 200
            if code != 200:
                return self._send(code, {"error": {"message": "expired"}})
            assert self.headers["Authorization"] == "Bearer ca2" and self.headers["anthropic-beta"] == "oauth-2025-04-20"
            return self._send(200, {"five_hour": {"utilization": 34.0, "resets_at": "2099-01-01T00:00:00+00:00"},
                                    "seven_day": {"utilization": 12.0, "resets_at": "2099-01-05T00:00:00+00:00"}})
        if self.path == "/codex/usage":
            assert self.headers["ChatGPT-Account-Id"] == "acc-9"
            return self._send(429, {"detail": "slow down"}) if len([c for c in FakeUpstream.calls if c[0] == "/codex/usage"]) == 1 else \
                self._send(200, {"plan_type": "go", "rate_limit": {"primary_window": {"used_percent": 20, "limit_window_seconds": 18000, "reset_at": 4070908800}}})
        self._send(404, {})


class EndToEnd(unittest.TestCase):
    def test_sign_in_refresh_and_dashboard(self):
        up = HTTPServer(("127.0.0.1", 0), FakeUpstream)
        threading.Thread(target=up.serve_forever, daemon=True).start()
        base = "http://127.0.0.1:%d" % up.server_port
        h = load_hub({"HUB_DATA_DIR": tempfile.mkdtemp(), "HUB_PORT": "0",
                      "HUB_CLAUDE_TOKEN_URL": base + "/claude/token", "HUB_CLAUDE_USAGE_URL": base + "/claude/usage",
                      "HUB_CODEX_TOKEN_URL": base + "/codex/token", "HUB_CODEX_USAGE_URL": base + "/codex/usage"})
        srv = h.Server(("127.0.0.1", 0), h.Handler)
        h.PORT = srv.server_port
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        hub = "http://127.0.0.1:%d" % srv.server_port

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        opener = urllib.request.build_opener(NoRedirect)

        def get(path):
            try:
                r = opener.open(hub + path)
                return r.status, r.headers, r.read().decode("utf-8", "replace")
            except urllib.error.HTTPError as e:
                return e.code, e.headers, e.read().decode("utf-8", "replace")

        def post(path, form):
            r = urllib.request.urlopen(urllib.request.Request(hub + path, data=urllib.parse.urlencode(form).encode(), method="POST"))
            return r.read().decode()

        # pages render
        for p in ("/", "/setup", "/report", "/icon.png", "/api/state"):
            self.assertEqual(get(p)[0], 200, p)
        # Claude: authorize redirect carries PKCE + exact redirect_uri
        st, hd, _ = get("/login/claude")
        self.assertEqual(st, 302)
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(hd["Location"]).query)
        self.assertTrue(hd["Location"].startswith("https://claude.com/cai/oauth/authorize?"))
        self.assertEqual(q["redirect_uri"], ["https://platform.claude.com/oauth/code/callback"])
        self.assertEqual(q["code_challenge_method"], ["S256"])
        self.assertIn("%20", hd["Location"])  # scope uses %20, not +
        state = q["state"][0]
        self.assertIn("older sign-in", post("/login/claude/code", {"code": "CLAUDECODE#wrongstate"}))
        self.assertIn("Claude signed in", post("/login/claude/code", {"code": "CLAUDECODE#" + state}))
        # Codex: authorize -> callback handled automatically
        st, hd, _ = get("/login/codex")
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(hd["Location"]).query)
        self.assertEqual(q["redirect_uri"], ["http://localhost:1455/auth/callback"])
        self.assertIn("old", get("/auth/callback?code=CODEXCODE&state=nope")[2])
        self.assertIn("ChatGPT signed in", get("/auth/callback?code=CODEXCODE&state=" + q["state"][0])[2])
        # tokens stored privately, never served
        self.assertEqual(oct(os.stat(h.TOKENS_FILE).st_mode & 0o777), "0o600")
        # poll: Claude 401 -> refresh -> 200; Codex 429 -> backoff
        h.POLLER.run_one("claude")
        h.POLLER.run_one("codex")
        s = json.loads(get("/api/state")[2])
        self.assertEqual(s["claude"]["status"], "ok")
        self.assertEqual([m["usedPercent"] for m in s["claude"]["meters"]], [34.0, 12.0])
        self.assertEqual(h.store_get("claude")["refresh_token"], "cr2")  # rotated token saved
        self.assertEqual(s["codex"]["status"], "error")
        self.assertGreater(s["stats"]["codexNext"] - s["now"], 59000)
        h.POLLER.run_one("codex")
        s = json.loads(get("/api/state")[2])
        self.assertEqual((s["codex"]["status"], s["codex"]["meters"][0]["label"]), ("ok", "5-hour"))
        everything = json.dumps(s) + get("/report")[2] + get("/setup")[2] + get("/")[2]
        for secret in ("ca1", "ca2", "cr1", "cr2", "xr1", "xr2", "acc-9"):
            self.assertNotIn('"%s"' % secret, everything)
            self.assertNotIn(">%s<" % secret, everything)
        # cross-site POST is refused
        req = urllib.request.Request(hub + "/logout", data=b"", method="POST", headers={"Origin": "https://evil.example"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req)
        self.assertEqual(cm.exception.code, 403)
        srv.shutdown()
        up.shutdown()


if __name__ == "__main__":
    unittest.main()


class AutoUpdate(unittest.TestCase):
    def test_running_hub_updates_itself_and_restarts(self):
        import socket
        import subprocess
        import sys
        work = tempfile.mkdtemp()
        site = os.path.join(work, "site")
        os.makedirs(site)
        src = open(os.path.join(HERE, "..", "hub.py")).read()
        cur = src.split('VERSION = "')[1].split('"')[0]
        newer = src.replace('VERSION = "%s"' % cur, 'VERSION = "9.9.9"', 1).encode()
        open(os.path.join(site, "hub.py"), "wb").write(newer)
        json.dump({"version": "9.9.9", "sha256": hashlib.sha256(newer).hexdigest()}, open(os.path.join(site, "version.json"), "w"))
        web = subprocess.Popen([sys.executable, "-m", "http.server", "0", "--bind", "127.0.0.1", "--directory", site],
                               stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
        line = web.stdout.readline()
        web_port = int(line.split("port ")[1].split()[0])
        s = socket.socket(); s.bind(("127.0.0.1", 0)); hub_port = s.getsockname()[1]; s.close()
        installed = os.path.join(work, "hub.py")
        open(installed, "w").write(src)
        env = dict(os.environ, HUB_PORT=str(hub_port), HUB_DATA_DIR=os.path.join(work, "data"), HUB_NO_KEEPALIVE="1",
                   HUB_UPDATE_URL="http://127.0.0.1:%d" % web_port, HUB_UPDATE_EVERY="3600")
        hub = subprocess.Popen([sys.executable, installed], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        base = "http://127.0.0.1:%d" % hub_port
        try:
            def version():
                try:
                    return json.loads(urllib.request.urlopen(base + "/api/state", timeout=2).read())["version"]
                except Exception:
                    return None
            for _ in range(50):
                if version():
                    break
                time.sleep(0.2)
            self.assertEqual(version(), cur)
            # a damaged download must be refused
            json.dump({"version": "9.9.9", "sha256": "0" * 64}, open(os.path.join(site, "version.json"), "w"))
            body = urllib.request.urlopen(urllib.request.Request(base + "/update", data=b"", method="POST")).read().decode()
            self.assertIn("damaged", body)
            self.assertEqual(version(), cur)
            # a good one is installed and the hub restarts as the new version
            json.dump({"version": "9.9.9", "sha256": hashlib.sha256(newer).hexdigest()}, open(os.path.join(site, "version.json"), "w"))
            body = urllib.request.urlopen(urllib.request.Request(base + "/update", data=b"", method="POST")).read().decode()
            self.assertIn("updated to 9.9.9", body)
            seen = None
            for _ in range(60):
                time.sleep(0.25)
                seen = version()
                if seen == "9.9.9":
                    break
            self.assertEqual(seen, "9.9.9")
            self.assertEqual(open(installed, "rb").read(), newer)
            self.assertTrue(os.path.exists(installed + ".bak"))
        finally:
            subprocess.run(["pkill", "-f", installed])
            web.terminate()
