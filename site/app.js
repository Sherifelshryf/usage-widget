/* Usage Hub app (Safari 15 compatible).
   The link (…/?k=KEY) is the whole setup: the server keeps the Claude and ChatGPT logins,
   encrypted with KEY, so any device that opens the link shows the dashboard.
   The page never receives logins; it only gets the usage numbers. */
(function () {
  "use strict";
  var UH = (window.UH = {});
  UH.VERSION = "2.4.0";

  var CLAUDE = {
    clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
    authorizeUrl: "https://claude.com/cai/oauth/authorize",
    redirectUri: "https://platform.claude.com/oauth/code/callback",
    scope: "user:profile user:inference"
  };
  var CODEX = {
    clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
    authorizeUrl: "https://auth.openai.com/oauth/authorize",
    redirectUri: "http://localhost:1455/auth/callback",
    scope: "openid profile email offline_access"
  };

  // ── storage ──
  function get(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function set(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  UH.get = get; UH.set = set;

  // ── helpers ──
  UH.fmt = function (ms) {
    if (ms === null || ms === undefined || isNaN(ms)) return "-";
    var s = Math.max(0, Math.floor(ms / 1000)), d = Math.floor(s / 86400); s -= d * 86400;
    var h = Math.floor(s / 3600); s -= h * 3600; var m = Math.floor(s / 60); s -= m * 60;
    if (d > 0) return d + "d " + h + "h";
    if (h > 0) return h + "h " + (m < 10 ? "0" : "") + m + "m";
    if (m > 0) return m + "m " + (s < 10 ? "0" : "") + s + "s";
    return s + "s";
  };
  UH.esc = function (t) { return String(t).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };
  function b64url(bytes) {
    var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function randBytes(n) { var a = new Uint8Array(n); crypto.getRandomValues(a); return a; }
  function randHex(n) { return Array.prototype.map.call(randBytes(Math.ceil(n / 2)), function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").slice(0, n); }

  // ── the link key ──
  function keyFromUrl() {
    var m = /[?&#]k=([A-Za-z0-9_-]{32,128})/.exec(location.search + location.hash);
    return m ? m[1] : null;
  }
  UH.key = function () {
    var k = keyFromUrl();
    if (k) { set("uh.key", k); return k; }
    return get("uh.key");
  };
  UH.newKey = function () { var k = b64url(randBytes(32)); set("uh.key", k); return k; };
  UH.useLink = function (text) {
    var m = /k=([A-Za-z0-9_-]{32,128})/.exec(String(text || ""));
    if (!m) return null;
    set("uh.key", m[1]); return m[1];
  };
  UH.forgetKey = function () { set("uh.key", null); set("uh.last", null); };
  UH.link = function (k) { return location.protocol + "//" + location.host + "/?k=" + (k || UH.key()); };
  UH.withKey = function (path) { var k = UH.key(); return k ? path + "?k=" + k : path; };

  // ── server ──
  UH.api = function (action, extra) {
    var body = { action: action, k: UH.key() };
    if (extra) for (var p in extra) body[p] = extra[p];
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 30000);
    return fetch("/api/hub", { method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        return r.json().then(function (j) { if (!r.ok) j.httpError = r.status; return j; }, function () { return { httpError: r.status, error: "Server error " + r.status }; });
      }, function () { return { net: true, error: "No internet connection" }; })
      .then(function (x) { clearTimeout(timer); return x; });
  };

  // Logins saved on this device by the previous version: move them into the link.
  UH.migrateLocal = function () {
    var c = get("uh.claude"), x = get("uh.codex");
    if (!(c && c.accessToken) && !(x && x.accessToken)) return Promise.resolve(false);
    if (!UH.key()) UH.newKey();
    var jobs = [];
    if (c && c.accessToken) jobs.push(UH.api("import", { svc: "claude", tokens: c }).then(function (r) { if (r.ok) set("uh.claude", null); return !!r.ok; }));
    if (x && x.accessToken) jobs.push(UH.api("import", { svc: "codex", tokens: x }).then(function (r) { if (r.ok) set("uh.codex", null); return !!r.ok; }));
    return Promise.all(jobs).then(function (rs) { return rs.indexOf(true) >= 0; });
  };

  // ── sign-in (PKCE secret stays on this device until the code is sent once to the server) ──
  function qs(o) { return Object.keys(o).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(o[k]); }).join("&"); }
  UH.pending = function (svc) {
    var p = get("uh.pending." + svc);
    if (p && Date.now() - p.at < 30 * 60 * 1000) return Promise.resolve(p);
    var v = randHex(64);
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)).then(function (d) {
      var challenge = b64url(new Uint8Array(d)), state = randHex(32);
      var url = svc === "claude"
        ? CLAUDE.authorizeUrl + "?" + qs({ code: "true", client_id: CLAUDE.clientId, response_type: "code", redirect_uri: CLAUDE.redirectUri,
            scope: CLAUDE.scope, code_challenge: challenge, code_challenge_method: "S256", state: state })
        : CODEX.authorizeUrl + "?" + qs({ response_type: "code", client_id: CODEX.clientId, redirect_uri: CODEX.redirectUri, scope: CODEX.scope,
            code_challenge: challenge, code_challenge_method: "S256", id_token_add_organizations: "true", codex_cli_simplified_flow: "true",
            state: state, originator: "codex_cli_rs" });
      var rec = { verifier: v, state: state, url: url, at: Date.now() };
      set("uh.pending." + svc, rec);
      return rec;
    });
  };
  function parseQuery(q) {
    var out = {};
    String(q || "").replace(/^[?#]/, "").split("&").forEach(function (pair) {
      if (!pair) return; var i = pair.indexOf("=");
      try { out[decodeURIComponent(i < 0 ? pair : pair.slice(0, i))] = decodeURIComponent((i < 0 ? "" : pair.slice(i + 1)).replace(/\+/g, " ")); } catch (e) {}
    });
    return out;
  }
  UH.parseClaudePaste = function (text) {
    var t = String(text || "").trim();
    if (!t) return null;
    if (/^https?:\/\//i.test(t)) { var q = parseQuery((t.split("?")[1] || "").split("#")[0]); return q.code ? { code: q.code, state: q.state || null } : null; }
    var parts = t.split("#");
    return parts[0] ? { code: parts[0].trim(), state: parts[1] ? parts[1].trim() : null } : null;
  };
  UH.parseCodexPaste = function (text) {
    var t = String(text || "").trim(), i = t.indexOf("?");
    if (i < 0) return null;
    var q = parseQuery(t.slice(i + 1).split("#")[0]);
    if (q.error) return { error: q.error_description || q.error };
    return q.code ? { code: q.code, state: q.state || null } : null;
  };
  UH.finishSignIn = function (svc, pasted) {
    if (!UH.key()) return Promise.reject(new Error("Create your link first (step 1)."));
    var pend = get("uh.pending." + svc);
    if (!pend) return Promise.reject(new Error("Tap the sign-in button first."));
    var p = svc === "claude" ? UH.parseClaudePaste(pasted) : UH.parseCodexPaste(pasted);
    if (!p) return Promise.reject(new Error(svc === "claude" ? "That doesn't look like a Claude code. Copy it again." :
      "That doesn't look like the address from Safari. It starts with http://localhost:1455/auth/callback?code="));
    if (p.error) return Promise.reject(new Error("ChatGPT said: " + p.error));
    if (p.state && p.state !== pend.state) return Promise.reject(new Error("That's from an older sign-in. Tap the sign-in button again."));
    return UH.api("signin", { svc: svc, code: p.code, state: pend.state, verifier: pend.verifier }).then(function (r) {
      set("uh.pending." + svc, null); // codes work once
      if (!r.ok) throw new Error((r.error || "Sign-in failed") + ". Tap the sign-in button and try again.");
      return true;
    });
  };
})();
