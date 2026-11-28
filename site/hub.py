#!/usr/bin/env python3
"""Usage Hub for iPhone (runs inside the iSH app; Safari shows the dashboard).

Everything runs on the phone. Nothing runs on the laptop.

  * Signs in to Claude and ChatGPT (Codex) once, from Safari.
  * Reads usage limits: Claude every 2 min, Codex every 1 min.
    Reading limits never uses them up (no messages are sent).
  * Serves the dashboard at http://localhost:1455/  (setup page: /setup)

Tokens are stored only in ~/.usage-hub/tokens.json on this phone and are never
shown, logged, or sent anywhere except to Anthropic/OpenAI.

Standard library only. Works with Python 3.8+.
"""

import base64
import hashlib
import html
import json
import os
import secrets
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, HTTPServer
from socketserver import ThreadingMixIn

VERSION = "0.3.2"
UA = "usage-hub/%s (iSH; iOS)" % VERSION
HOST = "127.0.0.1"
PORT = int(os.environ.get("HUB_PORT", "1455"))  # 1455 = the address ChatGPT sign-in returns to
DATA_DIR = os.path.expanduser(os.environ.get("HUB_DATA_DIR", "~/.usage-hub"))
TOKENS_FILE = os.path.join(DATA_DIR, "tokens.json")

CLAUDE = {
    "client_id": "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
    "authorize_url": "https://claude.com/cai/oauth/authorize",
    "token_url": os.environ.get("HUB_CLAUDE_TOKEN_URL", "https://platform.claude.com/v1/oauth/token"),
    "redirect_uri": "https://platform.claude.com/oauth/code/callback",
    "scope": "user:profile user:inference",
    "usage_url": os.environ.get("HUB_CLAUDE_USAGE_URL", "https://api.anthropic.com/api/oauth/usage"),
    "beta": "oauth-2025-04-20",
}
CODEX = {
    "client_id": "app_EMoamEEZ73f0CkXaXp7hrann",
    "authorize_url": "https://auth.openai.com/oauth/authorize",
    "token_url": os.environ.get("HUB_CODEX_TOKEN_URL", "https://auth.openai.com/oauth/token"),
    "redirect_uri": "http://localhost:1455/auth/callback",
    "scope": "openid profile email offline_access",
    "usage_url": os.environ.get("HUB_CODEX_USAGE_URL", "https://chatgpt.com/backend-api/wham/usage"),
}
POLL = {"claude": 120, "codex": 60, "max_backoff": 900, "tick": 5}
UPDATE_BASE = os.environ.get("HUB_UPDATE_URL", "https://usage-hub-phone.vercel.app").rstrip("/")
UPDATE_EVERY = int(os.environ.get("HUB_UPDATE_EVERY", "600"))  # seconds


# ───────────────────────────── pure helpers (tested) ─────────────────────────────

def b64url(data):
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def make_pkce():
    verifier = secrets.token_hex(32)
    challenge = b64url(hashlib.sha256(verifier.encode("ascii")).digest())
    return verifier, challenge


def jwt_payload(token):
    try:
        part = str(token).split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part.encode("ascii")).decode("utf-8"))
    except Exception:
        return None


def codex_account_id(id_token, access_token):
    for t in (id_token, access_token):
        p = jwt_payload(t) if t else None
        auth = p.get("https://api.openai.com/auth") if isinstance(p, dict) else None
        if isinstance(auth, dict) and auth.get("chatgpt_account_id"):
            return auth["chatgpt_account_id"]
    return None


def parse_claude_paste(text):
    """Claude's page shows CODE#STATE. Also accept a full callback URL."""
    t = (text or "").strip()
    if not t:
        return None
    if t.lower().startswith(("http://", "https://")):
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(t).query)
        code = (q.get("code") or [None])[0]
        return {"code": code, "state": (q.get("state") or [None])[0]} if code else None
    code, _, state = t.partition("#")
    code = code.strip()
    return {"code": code, "state": state.strip() or None} if code else None


def num(v):
    if isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return float(v)
    if isinstance(v, str):
        try:
            return float(v)
        except ValueError:
            return None
    return None


def clamp_pct(n):
    return max(0.0, min(100.0, n))


def to_iso(v):
    if v is None or v == "":
        return None
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        secs = v / 1000.0 if v > 1e12 else float(v)
        return datetime.fromtimestamp(secs, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    if isinstance(v, str):
        s = v.strip()
        if s.endswith("Z"):
            s = s[:-1] + "+00:00"
        try:
            d = datetime.fromisoformat(s)
        except ValueError:
            # fromisoformat in 3.8 can't parse fractional seconds of odd length
            try:
                head, _, tail = s.partition(".")
                tz = ""
                for sep in ("+", "-"):
                    if sep in tail:
                        tz = sep + tail.split(sep, 1)[1]
                d = datetime.fromisoformat(head + tz)
            except ValueError:
                return None
        if d.tzinfo is None:
            d = d.replace(tzinfo=timezone.utc)
        return d.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return None


def iso_to_ms(iso):
    if not iso:
        return None
    return int(datetime.strptime(iso, "%Y-%m-%dT%H:%M:%S.000Z").replace(tzinfo=timezone.utc).timestamp() * 1000)


def title_case(s):
    return " ".join(w[:1].upper() + w[1:] for w in str(s).split("_") if w)


def window_label(seconds):
    if not seconds:
        return "Window"
    m = int(round(seconds / 60.0))
    if m == 300:
        return "5-hour"
    if m == 10080:
        return "Weekly"
    if m % 1440 == 0:
        return "%d-day" % (m // 1440)
    if m % 60 == 0:
        return "%d-hour" % (m // 60)
    return "%d-min" % m


def parse_claude_usage(j, now_ms):
    """Claude /api/oauth/usage -> meters. utilization is a 0-100 percentage."""
    meters, extra = [], {}
    if not isinstance(j, dict):
        return {"meters": meters, "extra": extra}

    def add(key, label, w):
        if not isinstance(w, dict):
            return
        u = num(w.get("utilization", w.get("used_percent")))
        if u is None:
            return
        meters.append({"key": key, "label": label, "usedPercent": clamp_pct(u),
                       "resetsAt": to_iso(w.get("resets_at", w.get("resetsAt")))})

    add("five_hour", "5-hour", j.get("five_hour"))
    add("seven_day", "Weekly", j.get("seven_day"))
    for k in j:
        if k.startswith("seven_day_") and len(k) > len("seven_day_"):
            add(k, "Weekly · " + title_case(k[len("seven_day_"):]), j[k])
    if isinstance(j.get("extra_usage"), dict):
        extra["extraUsageEnabled"] = bool(j["extra_usage"].get("is_enabled"))
    return {"meters": meters, "extra": extra}


def codex_window(key, w, now_ms, prefix):
    if not isinstance(w, dict):
        return None
    used = num(w.get("used_percent", w.get("usedPercent")))
    if used is None:
        return None
    seconds = num(w.get("limit_window_seconds"))
    if seconds is None and num(w.get("window_minutes")) is not None:
        seconds = num(w.get("window_minutes")) * 60
    if seconds is None and num(w.get("windowDurationMins")) is not None:
        seconds = num(w.get("windowDurationMins")) * 60
    resets_at = None
    at = num(w.get("reset_at", w.get("resets_at", w.get("resetsAt"))))
    if at is not None and at > 0:
        resets_at = to_iso(at)
    else:
        after = num(w.get("reset_after_seconds", w.get("resets_in_seconds")))
        if after is not None:
            resets_at = to_iso((now_ms + after * 1000) / 1000.0)
    m = {"key": key, "label": (prefix + " · " if prefix else "") + window_label(seconds),
         "usedPercent": clamp_pct(used), "resetsAt": resets_at}
    if resets_at and iso_to_ms(resets_at) < now_ms:
        m["usedPercent"] = 0.0
        m["note"] = "reset since last check"
    return m


def parse_codex_usage(j, now_ms):
    """ChatGPT /backend-api/wham/usage -> meters."""
    meters, extra = [], {}
    if not isinstance(j, dict):
        return {"meters": meters, "extra": extra}

    def pair(details, prefix, kp):
        if not isinstance(details, dict):
            return
        for slot in ("primary", "secondary"):
            m = codex_window(kp + slot, details.get(slot + "_window", details.get(slot)), now_ms, prefix)
            if m:
                meters.append(m)
        if details.get("limit_reached") is True:
            extra["limitReached"] = True

    pair(j.get("rate_limit") or j.get("rateLimit") or j.get("rate_limits"), "", "")
    more = j.get("additional_rate_limits")
    if isinstance(more, list):
        for i, a in enumerate(more):
            if isinstance(a, dict) and isinstance(a.get("rate_limit"), dict):
                pair(a["rate_limit"], title_case(a.get("limit_name") or "Limit %d" % (i + 1)), "add%d_" % i)
    if j.get("plan_type"):
        extra["plan"] = str(j["plan_type"])
    cr = j.get("credits")
    if isinstance(cr, dict):
        if cr.get("unlimited"):
            extra["credits"] = "unlimited"
        elif cr.get("balance") is not None:
            extra["credits"] = str(cr["balance"])
    if j.get("rate_limit_reached_type"):
        extra["limitReachedType"] = str(j["rate_limit_reached_type"])
    return {"meters": meters, "extra": extra}


_ISO_RE_CHARS = set("0123456789-:T.Z+")


def redact_shape(v):
    """Structure of a response with anything personal or secret hidden."""
    if isinstance(v, dict):
        out = {}
        for k, x in v.items():
            sensitive = any(s in k.lower() for s in ("token", "secret", "email", "name", "user", "account", "org", "uuid")) \
                or k.lower() == "id" or k.lower().endswith("_id")
            out[k] = "<hidden>" if sensitive and isinstance(x, str) else redact_shape(x)
        return out
    if isinstance(v, list):
        return [redact_shape(x) for x in v[:5]]
    if isinstance(v, str):
        if len(v) <= 40 and set(v) <= _ISO_RE_CHARS and v[:4].isdigit() and "T" in v:
            return v
        if len(v) <= 24 and "@" not in v and not (len(v) >= 20 and v.replace("-", "").replace("_", "").isalnum()):
            return v
        return "<text, %d chars>" % len(v)
    return v


def backoff_seconds(base, failures, retry_after, max_s):
    if retry_after and retry_after > 0:
        return min(max(retry_after, base), max_s)
    return min(base * (2 ** max(0, failures)), max_s)


# ───────────────────────────── storage ─────────────────────────────

_store_lock = threading.Lock()


def load_store():
    try:
        with open(TOKENS_FILE) as f:
            return json.load(f)
    except Exception:
        return {}


def save_store(data):
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = TOKENS_FILE + ".tmp"
    with open(tmp, "w") as f:
        json.dump(data, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, TOKENS_FILE)


def store_get(key):
    with _store_lock:
        return load_store().get(key)


def store_set(key, value):
    with _store_lock:
        d = load_store()
        if value is None:
            d.pop(key, None)
        else:
            d[key] = value
        save_store(d)


# ───────────────────────────── HTTP client ─────────────────────────────

def http(method, url, headers=None, body=None, timeout=15):
    h = {"User-Agent": UA, "Accept": "application/json"}
    h.update(headers or {})
    data = body.encode("utf-8") if isinstance(body, str) else body
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    t0 = time.time()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            status, rh, raw = r.status, dict(r.headers), r.read()
    except urllib.error.HTTPError as e:
        status, rh, raw = e.code, dict(e.headers or {}), e.read() or b""
    except Exception as e:  # network error
        return {"status": 0, "headers": {}, "text": "", "json": None,
                "ms": int((time.time() - t0) * 1000), "net_error": e.__class__.__name__ + ": " + str(e)[:120]}
    text = raw.decode("utf-8", "replace")
    try:
        js = json.loads(text)
    except ValueError:
        js = None
    return {"status": status, "headers": rh, "text": text, "json": js, "ms": int((time.time() - t0) * 1000)}


def header(res, name):
    for k, v in (res.get("headers") or {}).items():
        if k.lower() == name.lower():
            return v
    return None


def error_text(res):
    if res.get("net_error"):
        return "No connection (%s)" % res["net_error"]
    j = res.get("json")
    msg = ""
    if isinstance(j, dict):
        e = j.get("error")
        msg = (e.get("message") if isinstance(e, dict) else e) or j.get("error_description") or j.get("detail") or j.get("message") or ""
    msg = msg if isinstance(msg, str) else ""
    if not msg and "<html" in (res.get("text") or "").lower():
        msg = "got a web page (possible bot check)"
    return "HTTP %s%s" % (res.get("status"), (" - " + msg[:160]) if msg else "")


# ───────────────────────────── tokens ─────────────────────────────

_refresh_lock = threading.Lock()


def save_claude(j, prev=None):
    prev = prev or {}
    store_set("claude", {
        "access_token": j["access_token"],
        "refresh_token": j.get("refresh_token") or prev.get("refresh_token"),
        "expires_at": int(time.time() * 1000) + int(num(j.get("expires_in")) or 3600) * 1000,
        "scope": j.get("scope") or prev.get("scope") or CLAUDE["scope"],
    })


def save_codex(j, prev=None):
    prev = prev or {}
    p = jwt_payload(j["access_token"]) or {}
    exp = int(p["exp"] * 1000) if num(p.get("exp")) else int(time.time() * 1000) + 3600 * 1000
    store_set("codex", {
        "access_token": j["access_token"],
        "refresh_token": j.get("refresh_token") or prev.get("refresh_token"),
        "account_id": codex_account_id(j.get("id_token"), j["access_token"]) or prev.get("account_id"),
        "expires_at": exp,
    })


def claude_exchange(code, state, verifier):
    res = http("POST", CLAUDE["token_url"], {"Content-Type": "application/json"}, json.dumps({
        "grant_type": "authorization_code", "code": code, "state": state, "client_id": CLAUDE["client_id"],
        "redirect_uri": CLAUDE["redirect_uri"], "code_verifier": verifier}))
    if res["status"] != 200 or not isinstance(res["json"], dict) or not res["json"].get("access_token"):
        raise RuntimeError("Claude sign-in failed: " + error_text(res))
    save_claude(res["json"])


def codex_exchange(code, verifier):
    body = urllib.parse.urlencode({"grant_type": "authorization_code", "code": code, "redirect_uri": CODEX["redirect_uri"],
                                   "client_id": CODEX["client_id"], "code_verifier": verifier})
    res = http("POST", CODEX["token_url"], {"Content-Type": "application/x-www-form-urlencoded"}, body)
    if res["status"] != 200 or not isinstance(res["json"], dict) or not res["json"].get("access_token"):
        raise RuntimeError("ChatGPT sign-in failed: " + error_text(res))
    save_codex(res["json"])


def claude_refresh(tok):
    res = http("POST", CLAUDE["token_url"], {"Content-Type": "application/json"}, json.dumps({
        "grant_type": "refresh_token", "refresh_token": tok["refresh_token"], "client_id": CLAUDE["client_id"],
        "scope": tok.get("scope") or CLAUDE["scope"]}))
    if res["status"] == 200 and isinstance(res["json"], dict) and res["json"].get("access_token"):
        save_claude(res["json"], tok)  # save at once: the refresh token may rotate
        return True, store_get("claude"), None
    return False, None, (res["status"] in (400, 401, 403), "Claude login renewal failed: " + error_text(res))


def codex_refresh(tok):
    res = http("POST", CODEX["token_url"], {"Content-Type": "application/json"}, json.dumps({
        "client_id": CODEX["client_id"], "grant_type": "refresh_token", "refresh_token": tok["refresh_token"]}))
    if res["status"] == 200 and isinstance(res["json"], dict) and res["json"].get("access_token"):
        save_codex(res["json"], tok)  # save at once: the refresh token rotates
        return True, store_get("codex"), None
    return False, None, (res["status"] in (400, 401, 403), "ChatGPT login renewal failed: " + error_text(res))


def fetch_with_token(key, refresh_fn, call, signed_out_msg, parser):
    tok = store_get(key)
    if not tok or not tok.get("access_token"):
        return {"status": "error", "message": signed_out_msg, "signedOut": True, "meters": []}
    now = int(time.time() * 1000)
    with _refresh_lock:
        if tok.get("expires_at") and tok["expires_at"] - now < 5 * 60 * 1000 and tok.get("refresh_token"):
            ok, new, err = refresh_fn(tok)
            if ok:
                tok = new
            elif err[0]:
                return {"status": "error", "message": err[1] + " - sign in again on the setup page.", "signedOut": True, "meters": []}
    res = call(tok)
    if res["status"] == 401 and tok.get("refresh_token"):
        with _refresh_lock:
            ok, new, err = refresh_fn(tok)
        if not ok:
            return {"status": "error", "message": err[1] + (" - sign in again on the setup page." if err[0] else ""),
                    "signedOut": err[0], "meters": []}
        tok = new
        res = call(tok)
    base = {"httpStatus": res["status"], "ms": res["ms"],
            "tokenExpiresInMs": (tok.get("expires_at") or 0) - int(time.time() * 1000)}
    if res["status"] == 200 and res["json"] is not None:
        parsed = parser(res["json"], int(time.time() * 1000))
        base.update({"status": "ok", "meters": parsed["meters"], "extra": parsed["extra"], "shape": redact_shape(res["json"]),
                     "message": None if parsed["meters"] else "Connected, but no limit windows in the response."})
        return base
    base.update({"status": "error", "meters": [], "rateLimited": res["status"] == 429, "retryAfter": num(header(res, "retry-after")),
                 "message": "Too many checks - slowing down." if res["status"] == 429 else error_text(res),
                 "shape": redact_shape(res["json"]) if res["json"] is not None else None})
    return base


def fetch_claude():
    return fetch_with_token(
        "claude", claude_refresh,
        lambda tok: http("GET", CLAUDE["usage_url"], {"Authorization": "Bearer " + tok["access_token"],
                                                      "anthropic-beta": CLAUDE["beta"], "Content-Type": "application/json"}),
        "Not signed in to Claude. Open the setup page.", parse_claude_usage)


def fetch_codex():
    def call(tok):
        h = {"Authorization": "Bearer " + tok["access_token"]}
        if tok.get("account_id"):
            h["ChatGPT-Account-Id"] = tok["account_id"]
        return http("GET", CODEX["usage_url"], h)
    return fetch_with_token("codex", codex_refresh, call, "Not signed in to ChatGPT. Open the setup page.", parse_codex_usage)


# ───────────────────────────── poller ─────────────────────────────

class Poller(object):
    def __init__(self):
        self.lock = threading.Lock()
        self.started = int(time.time() * 1000)
        self.checks = 0
        self.errors = 0
        self.wake = threading.Event()
        self.svc = {
            "claude": {"fetch": fetch_claude, "base": POLL["claude"], "next": 0, "failures": 0, "last": None, "lastAttempt": 0, "raw": None},
            "codex": {"fetch": fetch_codex, "base": POLL["codex"], "next": 0, "failures": 0, "last": None, "lastAttempt": 0, "raw": None},
        }

    def run_one(self, name):
        s = self.svc[name]
        s["lastAttempt"] = int(time.time() * 1000)
        try:
            r = s["fetch"]()
        except Exception as e:
            r = {"status": "error", "message": "Unexpected error: %s" % e.__class__.__name__, "meters": []}
        now = int(time.time() * 1000)
        with self.lock:
            self.checks += 1
            s["raw"] = r
            prev = s["last"] or {}
            if r.get("status") == "ok":
                s["failures"] = 0
                s["next"] = now + s["base"] * 1000
                s["last"] = {"status": "ok", "meters": r["meters"], "extra": r.get("extra") or {}, "okAt": now, "message": r.get("message")}
            else:
                self.errors += 1
                if r.get("signedOut"):
                    s["next"] = now + 60 * 1000
                else:
                    s["next"] = now + int(backoff_seconds(s["base"], s["failures"], r.get("retryAfter"), POLL["max_backoff"]) * 1000)
                    s["failures"] += 1
                s["last"] = {"status": "signedout" if r.get("signedOut") else "error", "meters": prev.get("meters") or [],
                             "extra": prev.get("extra") or {}, "okAt": prev.get("okAt"), "message": r.get("message")}

    def loop(self):
        while True:
            now = int(time.time() * 1000)
            for name in ("claude", "codex"):
                if now >= self.svc[name]["next"]:
                    self.run_one(name)
            self.wake.wait(POLL["tick"])
            self.wake.clear()

    def check_now(self):
        now = int(time.time() * 1000)
        with self.lock:
            for name, s in self.svc.items():
                # never hammer: only if not backing off and not checked in the last 30 s
                if not s["failures"] and now - s["lastAttempt"] > 30000:
                    s["next"] = now
        self.wake.set()

    def reset(self, name):
        with self.lock:
            self.svc[name]["next"] = 0
            self.svc[name]["failures"] = 0
        self.wake.set()

    def state(self):
        with self.lock:
            return {
                "version": VERSION, "now": int(time.time() * 1000),
                "claude": self.svc["claude"]["last"], "codex": self.svc["codex"]["last"],
                "stats": {"startedAt": self.started, "checks": self.checks, "errors": self.errors,
                          "claudeNext": self.svc["claude"]["next"], "codexNext": self.svc["codex"]["next"]},
            }


POLLER = Poller()
PENDING = {}  # service -> {"verifier", "state", "at"}


# ───────────────────────────── auto-update ─────────────────────────────

UPDATE = {"lastCheck": None, "status": "not checked yet", "available": None}
_update_lock = threading.Lock()


def self_test():
    """Quick checks a new version must pass before it replaces the running one."""
    v, c = make_pkce()
    assert len(v) == 64 and c
    now = 1795900000000
    r = parse_claude_usage({"five_hour": {"utilization": 34, "resets_at": "2099-01-01T00:00:00+00:00"}, "seven_day": None}, now)
    assert r["meters"][0]["usedPercent"] == 34.0
    r = parse_codex_usage({"rate_limit": {"primary_window": {"used_percent": 5, "limit_window_seconds": 18000, "reset_at": 4070908800}}}, now)
    assert r["meters"][0]["label"] == "5-hour"
    assert "<svg" in DASHBOARD_HTML or "gauge" in DASHBOARD_HTML
    assert "<html" in page("t", "x") and "Usage Hub setup" in setup_page()
    json.dumps(POLLER.state())
    return True


def check_for_update(apply=True):
    """Fetch version.json; if a different version is published, download, verify, test, swap, restart."""
    if not _update_lock.acquire(False):
        return UPDATE["status"]
    try:
        UPDATE["lastCheck"] = int(time.time() * 1000)
        res = http("GET", UPDATE_BASE + "/version.json?t=%d" % time.time(), timeout=20)
        meta = res.get("json")
        if res["status"] != 200 or not isinstance(meta, dict) or not meta.get("version") or not meta.get("sha256"):
            UPDATE["status"] = "update check failed (%s)" % error_text(res)
            return UPDATE["status"]
        if meta["version"] == VERSION:
            UPDATE["status"] = "up to date"
            UPDATE["available"] = None
            return UPDATE["status"]
        UPDATE["available"] = meta["version"]
        if not apply:
            UPDATE["status"] = "version %s available" % meta["version"]
            return UPDATE["status"]
        req = urllib.request.Request(UPDATE_BASE + "/hub.py?v=" + urllib.parse.quote(meta["version"]), headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as r:
            code = r.read()
        if hashlib.sha256(code).hexdigest() != meta["sha256"]:
            UPDATE["status"] = "download of %s was damaged; will retry" % meta["version"]
            return UPDATE["status"]
        if ('VERSION = "%s"' % meta["version"]).encode() not in code:
            UPDATE["status"] = "published file doesn't match its version; skipped"
            return UPDATE["status"]
        me = os.path.abspath(__file__)
        new = me + ".new"
        with open(new, "wb") as f:
            f.write(code)
        test = __import__("subprocess").run([sys.executable, new, "--selftest"], timeout=120,
                                             stdout=__import__("subprocess").DEVNULL, stderr=__import__("subprocess").DEVNULL)
        if test.returncode != 0:
            os.remove(new)
            UPDATE["status"] = "version %s failed its self-test; kept %s" % (meta["version"], VERSION)
            return UPDATE["status"]
        try:
            os.replace(me, me + ".bak")
        except OSError:
            pass
        os.replace(new, me)
        UPDATE["status"] = "updated to %s, restarting" % meta["version"]
        threading.Thread(target=_restart, daemon=True).start()
        return UPDATE["status"]
    except Exception as e:
        UPDATE["status"] = "update check failed (%s)" % e.__class__.__name__
        return UPDATE["status"]
    finally:
        _update_lock.release()


def _restart():
    time.sleep(1.5)  # let the current HTTP reply finish
    try:
        if SERVER[0] is not None:
            SERVER[0].server_close()
    except Exception:
        pass
    os.execv(sys.executable, [sys.executable, os.path.abspath(__file__)])


def update_loop():
    time.sleep(20)
    while True:
        if os.environ.get("HUB_NO_UPDATE") != "1":
            check_for_update()
        time.sleep(UPDATE_EVERY)


SHORTCUT_PATH = os.environ.get("HUB_SHORTCUT_PATH", "/usr/local/bin/hub")
SHORTCUT = """#!/bin/sh
# Usage Hub shortcut (written by hub.py).  hub = start/restart,  hub stop,  hub log,  hub update
HUB="$HOME/usage-hub/hub.py"
case "$1" in
  stop)   pkill -f usage-hub/hub.py && echo "Usage Hub stopped." || echo "Usage Hub was not running." ;;
  log)    tail -n 40 "$HOME/usage-hub/hub.log" ;;
  update) wget -q -O - https://usage-hub-phone.vercel.app/i | sh ;;
  status) pgrep -f usage-hub/hub.py >/dev/null && echo "Usage Hub is running." || echo "Usage Hub is not running. Type: hub" ;;
  *)      pkill -f usage-hub/hub.py 2>/dev/null; sleep 1
          (nohup python3 "$HUB" >> "$HOME/usage-hub/hub.log" 2>&1 &)
          sleep 2; echo "Usage Hub is running. Open the Usage icon (or Safari: localhost:1455)." ;;
esac
"""


def install_shortcut():
    """On iSH, keep a short 'hub' command available (start/restart, stop, log, update)."""
    if not os.path.abspath(__file__).endswith(os.path.join("usage-hub", "hub.py")):
        return  # only when installed by the installer
    try:
        try:
            with open(SHORTCUT_PATH) as f:
                if f.read() == SHORTCUT:
                    return
        except OSError:
            pass
        os.makedirs(os.path.dirname(SHORTCUT_PATH), exist_ok=True)
        with open(SHORTCUT_PATH, "w") as f:
            f.write(SHORTCUT)
        os.chmod(SHORTCUT_PATH, 0o755)
    except OSError:
        pass


SERVER = [None]


# ───────────────────────────── pages ─────────────────────────────

BASE_CSS = """
:root{--bg:#000;--card:#10131a;--fg:#e8eaf0;--muted:#8a92a6;--line:#232837;--accent:#4c7dff;--ok:#3fbf6a;--amber:#f0b43c;--red:#ff5c5c}
*{box-sizing:border-box}
html,body{margin:0;background:var(--bg);color:var(--fg);font-family:-apple-system,system-ui,sans-serif}
a{color:var(--accent)}
"""

DASHBOARD_HTML = """<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="Usage">
<link rel="apple-touch-icon" href="/icon.png">
<title>Usage</title>
<style>
:root{--bg:#0a0b0f;--card:#14161d;--track:#23262f;--fg:#f2f3f6;--muted:#8b90a0;--faint:#5d6272;
--claude:#e8875b;--codex:#5b9dff;--amber:#f2b33d;--red:#ff5a5f;--ok:#46c37b}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg);color:var(--fg);font-family:-apple-system,system-ui,sans-serif;-webkit-user-select:none;user-select:none;-webkit-tap-highlight-color:transparent}
body{padding:calc(env(safe-area-inset-top) + 14px) 14px calc(env(safe-area-inset-bottom) + 10px);display:flex;flex-direction:column}
#cards{flex:1;display:flex;flex-direction:column;min-height:0}
.card{flex:1;background:var(--card);border-radius:22px;padding:14px 12px 12px;margin-bottom:12px;display:flex;flex-direction:column;min-height:0}
.head{display:flex;align-items:center;justify-content:space-between;padding:0 6px}
.name{font-size:20px;font-weight:700;letter-spacing:.2px;display:flex;align-items:center}
.name i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:9px}
.status{font-size:12px;color:var(--muted);display:flex;align-items:center}
.status b{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--ok);margin-right:6px}
.status.stale b{background:var(--amber)}.status.error b{background:var(--red)}
.rings{flex:1;display:flex;align-items:center;justify-content:space-around;min-height:0}
.gauge{display:flex;flex-direction:column;align-items:center;width:46%}
.ring{position:relative;width:100%;max-width:150px}
.ring svg{display:block;width:100%;height:auto;transform:rotate(-90deg)}
.ring .trk{stroke:var(--track)}
.ring .val{transition:stroke-dashoffset .8s ease,stroke .4s}
.mid{position:absolute;left:0;right:0;top:0;bottom:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
.pct{font-size:34px;font-weight:700;letter-spacing:-1px;font-variant-numeric:tabular-nums;line-height:1}
.pct small{font-size:16px;font-weight:600;color:var(--muted);margin-left:1px}
.lbl{font-size:13px;color:var(--muted);margin-top:4px}
.reset{font-size:13px;color:var(--muted);margin-top:8px;font-variant-numeric:tabular-nums;text-align:center}
.reset b{color:var(--fg);font-weight:600}
.note{font-size:13px;color:#ff9b9b;text-align:center;padding:0 8px}
.note a{color:#9bb5ff}
.empty{flex:1;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:15px;text-align:center;padding:0 16px}
.empty a{color:#9bb5ff}
#foot{display:flex;justify-content:space-between;font-size:12px;color:var(--faint);padding:0 6px;font-variant-numeric:tabular-nums}
#foot a{color:var(--faint);text-decoration:none}
#down{display:none;position:fixed;left:14px;right:14px;top:calc(env(safe-area-inset-top) + 14px);background:#2a1416;color:#ffc0c0;border-radius:14px;padding:12px 14px;font-size:14px;text-align:center;z-index:5}
body.dim{filter:brightness(.4)}
@media (orientation:landscape){
body{padding:calc(env(safe-area-inset-top) + 10px) max(10px,env(safe-area-inset-right)) calc(env(safe-area-inset-bottom) + 6px) max(10px,env(safe-area-inset-left))}
#cards{flex-direction:row}
.card{margin:0 5px 8px;padding:12px 6px 10px;border-radius:24px}
.head{padding:0 10px}
.name{font-size:19px}
.gauge{width:49%}
.ring{max-width:min(170px,calc(100vh - 150px))}
.pct{font-size:38px}
.lbl{font-size:13px}
.reset{font-size:13px;margin-top:6px}
#foot{padding:0 12px}
}
</style></head><body>
<div id="down">Can't reach the hub. Open the <b>iSH</b> app once, then come back.</div>
<div id="cards">
 <div class="card" id="claude"><div class="head"><div class="name"><i style="background:var(--claude)"></i>Claude</div><div class="status"></div></div><div class="empty">Loading…</div></div>
 <div class="card" id="codex"><div class="head"><div class="name"><i style="background:var(--codex)"></i>Codex</div><div class="status"></div></div><div class="empty">Loading…</div></div>
</div>
<div id="foot"><span id="clock"></span><a href="/setup">Settings</a></div>
<script>
var S=null,offset=0,lastOk=0,boot=Date.now(),C=2*Math.PI*52;
function now(){return Date.now()+offset;}
function fmt(ms){if(ms==null||isNaN(ms))return"-";var s=Math.max(0,Math.floor(ms/1000)),d=Math.floor(s/86400);s-=d*86400;var h=Math.floor(s/3600);s-=h*3600;var m=Math.floor(s/60);s-=m*60;
 if(d>0)return d+"d "+h+"h";if(h>0)return h+"h "+(m<10?"0":"")+m+"m";if(m>0)return m+"m "+(s<10?"0":"")+s+"s";return s+"s";}
function esc(t){return String(t).replace(/[&<>]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;"}[c];});}
function color(p,accent){return p>=85?"var(--red)":p>=60?"var(--amber)":accent;}
function gauge(m,accent,left){var used=Math.min(100,Math.max(0,m.usedPercent)),shown=left?100-used:used,p=Math.round(shown),off=C*(1-shown/100);
 var left_ms=m.resetsAt?Date.parse(m.resetsAt)-now():null;
 var r=m.resetsAt?(left_ms>0?'resets in <b data-reset="'+Date.parse(m.resetsAt)+'">'+fmt(left_ms)+'</b>':'resetting…'):'&nbsp;';
 return '<div class="gauge"><div class="ring"><svg viewBox="0 0 120 120"><circle class="trk" cx="60" cy="60" r="52" fill="none" stroke-width="11"/>'+
  '<circle class="val" cx="60" cy="60" r="52" fill="none" stroke-width="11" stroke-linecap="round" stroke="'+color(Math.round(used),accent)+'" stroke-dasharray="'+C.toFixed(2)+'" stroke-dashoffset="'+off.toFixed(2)+'"/></svg>'+
  '<div class="mid"><div class="pct">'+p+'<small>%</small></div><div class="lbl">'+esc(m.label)+(left?' left':' used')+'</div></div></div><div class="reset">'+r+'</div></div>';}
function render(id,r,accent,left){var el=document.getElementById(id),st=el.querySelector(".status");
 var body;if(!r){body='<div class="empty">Checking…</div>';st.className="status";st.innerHTML="";}
 else{var cls=r.status==="ok"?"":(r.meters&&r.meters.length?"stale":"error");
  st.className="status "+cls;st.innerHTML="<b></b><span>"+(r.okAt?(r.status==="ok"?"updated ":"last update ")+'<span data-age="'+r.okAt+'">'+fmt(now()-r.okAt)+"</span> ago":(r.status==="signedout"?"not signed in":"no data yet"))+"</span>";
  var ms=(r.meters||[]).slice(0,2);
  if(ms.length){body='<div class="rings">'+ms.map(function(m){return gauge(m,accent,left);}).join("")+'</div>';}
  else{body='<div class="empty">'+(r.status==="signedout"?'Not signed in. <a href="/setup">Open Settings</a>':esc(r.message||"Checking…"))+'</div>';}
  if(ms.length&&r.status!=="ok"&&r.message)body+='<div class="note">'+esc(r.message)+(r.status==="signedout"?' <a href="/setup">Settings</a>':'')+'</div>';}
 var old=el.querySelector(".rings,.empty");var tail=el.querySelectorAll(".note");for(var i=0;i<tail.length;i++)tail[i].parentNode.removeChild(tail[i]);
 var tmp=document.createElement("div");tmp.innerHTML=body;
 if(old)old.parentNode.removeChild(old);while(tmp.firstChild)el.appendChild(tmp.firstChild);}
function tick(){var t=now(),i,a=document.querySelectorAll("[data-reset]");for(i=0;i<a.length;i++)a[i].textContent=fmt(+a[i].getAttribute("data-reset")-t);
 a=document.querySelectorAll("[data-age]");for(i=0;i<a.length;i++)a[i].textContent=fmt(t-a[i].getAttribute("data-age"));
 var d=new Date();document.getElementById("clock").textContent=d.toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"});
 var down=(lastOk&&Date.now()-lastOk>20000)||(!lastOk&&Date.now()-boot>8000);document.getElementById("down").style.display=down?"block":"none";
 var hr=d.getHours();document.body.className=(hr>=23||hr<7)?"dim":"";}
var lastKey="";
function poll(){var x=new XMLHttpRequest();x.open("GET","/api/state?t="+Date.now());x.timeout=4000;
 x.onload=function(){try{S=JSON.parse(x.responseText);offset=S.now-Date.now();lastOk=Date.now();
  if(window.V&&S.version&&S.version!==window.V){location.reload();return;}window.V=S.version;
  var key=JSON.stringify([S.claude,S.codex]);if(key!==lastKey){lastKey=key;render("claude",S.claude,"var(--claude)",false);render("codex",S.codex,"var(--codex)",true);}}catch(e){}tick();};
 x.onerror=x.ontimeout=function(){tick();};x.send();}
setInterval(poll,5000);setInterval(tick,1000);poll();
document.addEventListener("visibilitychange",function(){if(!document.hidden)poll();});
document.getElementById("cards").addEventListener("click",function(e){if(e.target.tagName==="A")return;var x=new XMLHttpRequest();x.open("POST","/api/refresh");x.onload=function(){setTimeout(poll,4000);};x.send();});
</script></body></html>
""".replace("%CSS%", BASE_CSS)


_ICON = None


def icon_png():
    """180x180 Home Screen icon: two usage rings on a dark tile. Drawn once, no files needed."""
    global _ICON
    if _ICON is not None:
        return _ICON
    import math
    import struct
    import zlib
    size = 180
    bg, track = (10, 11, 15), (35, 38, 47)
    rings = [(66, 13, (232, 135, 91), 0.72), (44, 13, (91, 157, 255), 0.45)]  # radius, width, color, fill
    rows = []
    for y in range(size):
        row = bytearray([0])
        for x in range(size):
            dx, dy = x - 89.5, y - 89.5
            d = math.hypot(dx, dy)
            ang = (math.atan2(dx, -dy) / (2 * math.pi)) % 1.0  # 0 at top, clockwise
            col = bg
            for r, w, c, f in rings:
                edge = w / 2.0 - abs(d - r)
                if edge > -1:
                    a = max(0.0, min(1.0, edge + 0.5))
                    tgt = c if ang <= f else track
                    col = tuple(int(col[i] + (tgt[i] - col[i]) * a) for i in range(3))
            row.extend(col)
        rows.append(bytes(row))
    raw = zlib.compress(b"".join(rows), 9)

    def chunk(t, data):
        return struct.pack(">I", len(data)) + t + data + struct.pack(">I", zlib.crc32(t + data) & 0xffffffff)
    _ICON = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
             + chunk(b"IDAT", raw) + chunk(b"IEND", b""))
    return _ICON


def page(title, body):
    return ("""<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>%s</title>
<style>%s
body{padding:calc(env(safe-area-inset-top) + 16px) 16px 40px;max-width:640px;margin:0 auto;font-size:16px;line-height:1.45}
h1{font-size:24px;margin:0 0 12px}h2{font-size:19px;margin:0 0 8px}
.box{background:var(--card);border-radius:14px;padding:16px;margin:0 0 14px}
.ok{color:#7ddc8a}.bad{color:#ff8b8b}.muted{color:var(--muted);font-size:14px}
.btn{display:block;text-align:center;background:var(--accent);color:#fff;text-decoration:none;font-weight:600;padding:14px;border-radius:12px;border:0;width:100%%;font-size:17px;margin-top:10px;-webkit-appearance:none}
.btn.secondary{background:#232837}
input[type=text]{width:100%%;font-size:16px;padding:12px;border-radius:10px;border:1px solid var(--line);background:#0b0d12;color:var(--fg);margin-top:10px}
ol{padding-left:20px;margin:6px 0}li{margin:4px 0}
pre{white-space:pre-wrap;word-break:break-word;font:12px ui-monospace,Menlo,monospace;background:#0b0d12;padding:12px;border-radius:10px}
.flash{background:#14301f;color:#9be3b0;padding:12px 14px;border-radius:12px;margin:0 0 14px}
.flash.err{background:#311717;color:#ffb0b0}
</style></head><body>%s</body></html>""" % (html.escape(title), BASE_CSS, body))


def setup_page(flash=None, err=False):
    st = POLLER.state()
    c_in = bool((store_get("claude") or {}).get("access_token"))
    x_in = bool((store_get("codex") or {}).get("access_token"))
    pend = "claude" in PENDING

    def status(signed, last):
        if not signed:
            return '<span class="bad">Not signed in</span>'
        if last and last.get("status") == "ok":
            return '<span class="ok">Signed in ✓ - working</span>'
        if last and last.get("message"):
            return '<span class="bad">Signed in - problem: %s</span>' % html.escape(last["message"])
        return '<span class="ok">Signed in ✓</span>'

    body = "<h1>Usage Hub setup</h1>"
    if flash:
        body += '<div class="flash%s">%s</div>' % (" err" if err else "", html.escape(flash))
    body += '<div class="box"><h2>1. Claude</h2><div>%s</div>' % status(c_in, st["claude"])
    body += """<ol><li>Tap <b>Sign in to Claude</b>. A new tab opens. Sign in and tap <b>Authorize</b>.</li>
<li>Tap <b>Copy Code</b>, then come back to this tab.</li><li>Paste the code below and tap <b>Save</b>.</li></ol>
<a class="btn%s" href="/login/claude" target="_blank">Sign in to Claude</a>""" % (" secondary" if c_in else "")
    body += """<form method="post" action="/login/claude/code"><input type="text" name="code" autocomplete="off" autocapitalize="off"
autocorrect="off" spellcheck="false" placeholder="Paste the Claude code here"><button class="btn" type="submit">Save</button></form>"""
    if pend:
        body += '<p class="muted">Waiting for the code from your last Claude sign-in.</p>'
    body += "</div>"
    body += '<div class="box"><h2>2. ChatGPT (Codex)</h2><div>%s</div>' % status(x_in, st["codex"])
    body += """<ol><li>Tap <b>Sign in to ChatGPT</b> and sign in.</li><li>You come back here automatically.</li></ol>
<a class="btn%s" href="/login/codex">Sign in to ChatGPT</a></div>""" % (" secondary" if x_in else "")
    body += """<div class="box"><h2>3. Dashboard</h2><a class="btn" href="/">Open dashboard</a>
<a class="btn secondary" href="/report">Test report (to send to Claude)</a>
<p class="muted">Tip: in Safari tap Share → Add to Home Screen on the dashboard for a full-screen app.</p></div>"""
    body += """<div class="box"><h2>Updates</h2><div>Version %s - %s</div>
<p class="muted">Updates install by themselves (checked every %d minutes). The screen reloads on its own.</p>
<form method="post" action="/update"><button class="btn secondary" type="submit">Check for updates now</button></form></div>""" % (
        VERSION, html.escape(UPDATE["status"]), UPDATE_EVERY // 60)
    body += """<div class="box"><h2>Sign out</h2><form method="post" action="/logout"><button class="btn secondary" type="submit">
Remove both logins from this phone</button></form></div><p class="muted">Usage Hub %s</p>""" % VERSION
    return page("Usage Hub setup", body)


def report_text():
    st = POLLER.state()
    lines = ["Usage Hub %s report - %s" % (VERSION, datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")),
             "Python %s, update status: %s" % (sys.version.split()[0], UPDATE["status"]), ""]
    for name, title in (("claude", "Claude"), ("codex", "Codex (ChatGPT)")):
        raw = POLLER.svc[name]["raw"] or {}
        lines.append("== %s ==" % title)
        lines.append("Result: %s%s" % ((raw.get("status") or "not checked yet").upper(), (" - " + raw["message"]) if raw.get("message") else ""))
        if raw.get("httpStatus") is not None:
            lines.append("HTTP %s in %s ms" % (raw["httpStatus"], raw.get("ms")))
        if raw.get("tokenExpiresInMs") is not None:
            lines.append("Login valid for %d min (renews automatically)" % (raw["tokenExpiresInMs"] // 60000))
        for m in raw.get("meters") or []:
            left = (iso_to_ms(m["resetsAt"]) - st["now"]) // 60000 if m.get("resetsAt") else None
            lines.append("  %s: %d%% used%s%s" % (m["label"], round(m["usedPercent"]), (", resets in %d min" % left) if left is not None else "",
                                                 (" (%s)" % m["note"]) if m.get("note") else ""))
        if raw.get("extra"):
            lines.append("Extra: " + json.dumps(raw["extra"]))
        if raw.get("shape") is not None:
            lines.append("Response shape (personal values hidden):")
            lines.append(json.dumps(raw["shape"], indent=1))
        lines.append("")
    s = st["stats"]
    lines.append("Uptime %d min, checks %d, errors %d" % ((st["now"] - s["startedAt"]) // 60000, s["checks"], s["errors"]))
    return "\n".join(lines)


def report_page():
    text = report_text()
    body = """<h1>Test report</h1><p class="muted">No tokens or personal details are included. Copy it and paste it to Claude.</p>
<button class="btn" id="copy" type="button">Copy report</button><a class="btn secondary" href="/setup">Back to setup</a>
<pre id="r">%s</pre>
<script>document.getElementById("copy").onclick=function(){var t=document.getElementById("r").textContent,b=this;
function ok(){b.textContent="Copied ✓";}
if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(t).then(ok,fb);}else fb();
function fb(){var a=document.createElement("textarea");a.value=t;document.body.appendChild(a);a.select();a.setSelectionRange(0,t.length);
try{document.execCommand("copy");ok();}catch(e){b.textContent="Select the text and copy it";}document.body.removeChild(a);}};</script>""" % html.escape(text)
    return page("Usage Hub report", body)


# ───────────────────────────── server ─────────────────────────────

class Handler(BaseHTTPRequestHandler):
    server_version = "UsageHub/" + VERSION

    def log_message(self, fmt, *args):  # quiet: never log query strings (they can hold sign-in codes)
        pass

    def send(self, code, body, ctype="text/html; charset=utf-8", extra=None):
        data = body.encode("utf-8") if isinstance(body, str) else body
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        extra = extra or {}
        if "Cache-Control" not in extra:
            self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "DENY")
        for k, v in extra.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(data)

    def redirect(self, location):
        self.send(302, "", extra={"Location": location})

    def same_origin(self):
        origin = self.headers.get("Origin")
        return origin in (None, "null", "http://localhost:%d" % PORT, "http://127.0.0.1:%d" % PORT)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        q = urllib.parse.parse_qs(u.query)
        path = u.path
        if path == "/":
            return self.send(200, DASHBOARD_HTML)
        if path in ("/icon.png", "/apple-touch-icon.png", "/apple-touch-icon-precomposed.png", "/favicon.ico"):
            return self.send(200, icon_png(), "image/png", {"Cache-Control": "max-age=86400"})
        if path == "/api/state":
            return self.send(200, json.dumps(POLLER.state()), "application/json")
        if path == "/setup":
            return self.send(200, setup_page())
        if path == "/report":
            return self.send(200, report_page())
        if path == "/login/claude":
            verifier, challenge = make_pkce()
            state = secrets.token_hex(16)
            PENDING["claude"] = {"verifier": verifier, "state": state, "at": time.time()}
            return self.redirect(CLAUDE["authorize_url"] + "?" + urllib.parse.urlencode({
                "code": "true", "client_id": CLAUDE["client_id"], "response_type": "code", "redirect_uri": CLAUDE["redirect_uri"],
                "scope": CLAUDE["scope"], "code_challenge": challenge, "code_challenge_method": "S256", "state": state},
                quote_via=urllib.parse.quote))
        if path == "/login/codex":
            verifier, challenge = make_pkce()
            state = secrets.token_hex(16)
            PENDING["codex"] = {"verifier": verifier, "state": state, "at": time.time()}
            return self.redirect(CODEX["authorize_url"] + "?" + urllib.parse.urlencode({
                "response_type": "code", "client_id": CODEX["client_id"], "redirect_uri": CODEX["redirect_uri"],
                "scope": CODEX["scope"], "code_challenge": challenge, "code_challenge_method": "S256",
                "id_token_add_organizations": "true", "codex_cli_simplified_flow": "true", "state": state,
                "originator": "codex_cli_rs"}, quote_via=urllib.parse.quote))
        if path == "/auth/callback":
            pend = PENDING.get("codex")
            if q.get("error"):
                return self.send(200, setup_page("ChatGPT sign-in was cancelled or failed: %s" % (q.get("error_description") or q["error"])[0], True))
            code, state = (q.get("code") or [None])[0], (q.get("state") or [None])[0]
            if not pend or not code or state != pend["state"]:
                return self.send(200, setup_page("That ChatGPT sign-in link is old. Tap Sign in to ChatGPT again.", True))
            try:
                codex_exchange(code, pend["verifier"])
            except Exception as e:
                return self.send(200, setup_page(str(e), True))
            PENDING.pop("codex", None)
            POLLER.reset("codex")
            return self.send(200, setup_page("ChatGPT signed in ✓"))
        return self.send(404, page("Not found", '<h1>Not found</h1><a href="/">Dashboard</a>'))

    def do_POST(self):
        if not self.same_origin():
            return self.send(403, "Forbidden", "text/plain")
        path = urllib.parse.urlsplit(self.path).path
        length = min(int(self.headers.get("Content-Length") or 0), 65536)
        form = urllib.parse.parse_qs(self.rfile.read(length).decode("utf-8", "replace")) if length else {}
        if path == "/api/refresh":
            POLLER.check_now()
            return self.send(200, "{}", "application/json")
        if path == "/login/claude/code":
            pend = PENDING.get("claude")
            p = parse_claude_paste((form.get("code") or [""])[0])
            if not pend:
                return self.send(200, setup_page("Tap Sign in to Claude first, then paste the new code.", True))
            if not p:
                return self.send(200, setup_page("That doesn't look like a Claude code. Copy it again from the Claude page.", True))
            if p["state"] and p["state"] != pend["state"]:
                return self.send(200, setup_page("That code is from an older sign-in. Tap Sign in to Claude again.", True))
            try:
                claude_exchange(p["code"], pend["state"], pend["verifier"])
            except Exception as e:
                return self.send(200, setup_page(str(e) + " Codes work once and expire quickly: tap Sign in to Claude again.", True))
            PENDING.pop("claude", None)
            POLLER.reset("claude")
            return self.send(200, setup_page("Claude signed in ✓"))
        if path == "/update":
            status = check_for_update()
            return self.send(200, setup_page("Update: " + status, status.startswith("update check failed") or "failed" in status))
        if path == "/logout":
            store_set("claude", None)
            store_set("codex", None)
            POLLER.reset("claude")
            POLLER.reset("codex")
            return self.send(200, setup_page("Both logins removed from this phone."))
        return self.send(404, "Not found", "text/plain")


class Server(ThreadingMixIn, HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def keep_alive():
    """iSH trick: reading /dev/location keeps iSH running while Safari is on screen."""
    if not os.path.exists("/dev/location"):
        return
    try:
        with open("/dev/location", "rb") as f:
            while True:
                if not f.readline():
                    time.sleep(5)
    except Exception:
        pass


def main():
    if "--selftest" in sys.argv:
        sys.exit(0 if self_test() else 1)
    os.makedirs(DATA_DIR, exist_ok=True)
    srv = None
    for attempt in range(10):  # after a self-update the old socket may need a moment
        try:
            srv = Server((HOST, PORT), Handler)
            break
        except OSError:
            time.sleep(1)
    if srv is None:
        print("Usage Hub is already running. Open http://localhost:%d/ in Safari." % PORT)
        return
    SERVER[0] = srv
    threading.Thread(target=update_loop, daemon=True).start()
    install_shortcut()
    if os.environ.get("HUB_NO_KEEPALIVE") != "1":
        threading.Thread(target=keep_alive, daemon=True).start()
    threading.Thread(target=POLLER.loop, daemon=True).start()
    print("Usage Hub %s running. In Safari open:  http://localhost:%d/setup" % (VERSION, PORT))
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
