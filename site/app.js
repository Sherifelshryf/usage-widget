/* Usage Hub app logic (runs in Safari on the phone; Safari 15 compatible).
   Logins are stored only in this phone's browser storage. Each check goes through
   /api/relay on this site, which forwards it to Anthropic or OpenAI and stores nothing. */
(function () {
  "use strict";
  var UH = (window.UH = {});
  UH.VERSION = "1.0.0";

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
  UH.POLL = { claude: 120, codex: 60, maxBackoff: 900 };

  // ── storage ──
  function get(k) { try { var v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
  function set(k, v) { try { if (v === null || v === undefined) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  UH.get = get; UH.set = set;
  UH.signedIn = function (svc) { var t = get("uh." + svc); return !!(t && t.accessToken); };
  UH.signOut = function () { ["uh.claude", "uh.codex", "uh.pending.claude", "uh.pending.codex", "uh.last"].forEach(function (k) { set(k, null); }); };

  // ── helpers ──
  function num(v) { var n = typeof v === "string" ? parseFloat(v) : v; return typeof n === "number" && isFinite(n) ? n : null; }
  function clampPct(n) { return Math.max(0, Math.min(100, n)); }
  function toIso(v) {
    if (v === null || v === undefined || v === "") return null;
    if (typeof v === "number") return new Date(v > 1e12 ? v : v * 1000).toISOString();
    var d = new Date(v); return isNaN(d.getTime()) ? null : d.toISOString();
  }
  function titleCase(s) { return String(s).split("_").filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(" "); }
  function windowLabel(seconds) {
    if (!seconds) return "Window";
    var m = Math.round(seconds / 60);
    if (m === 300) return "5-hour";
    if (m === 10080) return "Weekly";
    if (m % 1440 === 0) return m / 1440 + "-day";
    if (m % 60 === 0) return m / 60 + "-hour";
    return m + "-min";
  }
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
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ── crypto (PKCE) ──
  function b64url(bytes) {
    var s = ""; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function randHex(n) {
    var a = new Uint8Array(Math.ceil(n / 2)); crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ("0" + b.toString(16)).slice(-2); }).join("").slice(0, n);
  }
  function pkce() {
    var v = randHex(64);
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)).then(function (d) {
      return { verifier: v, challenge: b64url(new Uint8Array(d)) };
    });
  }
  function jwtPayload(t) {
    try {
      var p = String(t).split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      while (p.length % 4) p += "=";
      return JSON.parse(decodeURIComponent(escape(atob(p))));
    } catch (e) { return null; }
  }
  function codexAccountId(idToken, accessToken) {
    var list = [idToken, accessToken];
    for (var i = 0; i < list.length; i++) {
      var p = list[i] && jwtPayload(list[i]);
      var a = p && p["https://api.openai.com/auth"];
      if (a && a.chatgpt_account_id) return a.chatgpt_account_id;
    }
    return null;
  }
  UH._test = { jwtPayload: jwtPayload, codexAccountId: codexAccountId, b64url: b64url };

  // ── relay ──
  function relay(target, payload) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    return fetch("/api/relay", {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: target, payload: payload }), signal: ctrl ? ctrl.signal : undefined
    }).then(function (r) {
      if (r.status !== 200) return { status: 0, net: true, message: "Relay error " + r.status };
      return r.json().then(function (j) {
        var body = null; try { body = JSON.parse(j.body); } catch (e) {}
        return { status: j.status || 0, json: body, text: j.body || "", retryAfter: num(j.retryAfter), net: !j.status, message: j.error };
      });
    }, function () { return { status: 0, net: true, message: "No internet connection" }; })
      .then(function (x) { clearTimeout(timer); return x; });
  }

  function errText(res) {
    if (res.net) return res.message || "No internet connection";
    var j = res.json, m = "";
    if (j) m = (j.error && (j.error.message || j.error)) || j.error_description || j.detail || j.message || "";
    if (typeof m !== "string") m = "";
    if (!m && /<html/i.test(res.text || "")) m = "got a web page (possible bot check)";
    return "HTTP " + res.status + (m ? " - " + m.slice(0, 160) : "");
  }

  // ── parsing ──
  function parseClaudeUsage(j) {
    var meters = [], extra = {};
    if (!j || typeof j !== "object") return { meters: meters, extra: extra };
    function add(key, label, w) {
      if (!w || typeof w !== "object") return;
      var u = num(w.utilization !== undefined ? w.utilization : w.used_percent);
      if (u === null) return;
      meters.push({ key: key, label: label, usedPercent: clampPct(u), resetsAt: toIso(w.resets_at || w.resetsAt) });
    }
    add("five_hour", "5-hour", j.five_hour);
    add("seven_day", "Weekly", j.seven_day);
    Object.keys(j).forEach(function (k) { if (/^seven_day_.+/.test(k)) add(k, "Weekly · " + titleCase(k.slice(10)), j[k]); });
    if (j.extra_usage && typeof j.extra_usage === "object") extra.extraUsageEnabled = !!j.extra_usage.is_enabled;
    return { meters: meters, extra: extra };
  }
  function codexWindow(key, w, now, prefix) {
    if (!w || typeof w !== "object") return null;
    var used = num(w.used_percent !== undefined ? w.used_percent : w.usedPercent);
    if (used === null) return null;
    var seconds = num(w.limit_window_seconds);
    if (seconds === null && num(w.window_minutes) !== null) seconds = num(w.window_minutes) * 60;
    var resetsAt = null, at = num(w.reset_at !== undefined ? w.reset_at : w.resets_at);
    if (at !== null && at > 0) resetsAt = toIso(at);
    else { var after = num(w.reset_after_seconds !== undefined ? w.reset_after_seconds : w.resets_in_seconds); if (after !== null) resetsAt = new Date(now + after * 1000).toISOString(); }
    var m = { key: key, label: (prefix ? prefix + " · " : "") + windowLabel(seconds), usedPercent: clampPct(used), resetsAt: resetsAt };
    if (resetsAt && Date.parse(resetsAt) < now) { m.usedPercent = 0; m.note = "reset since last check"; }
    return m;
  }
  function parseCodexUsage(j, now) {
    var meters = [], extra = {};
    if (!j || typeof j !== "object") return { meters: meters, extra: extra };
    function pair(d, prefix, kp) {
      if (!d || typeof d !== "object") return;
      ["primary", "secondary"].forEach(function (slot) {
        var m = codexWindow(kp + slot, d[slot + "_window"] || d[slot], now, prefix);
        if (m) meters.push(m);
      });
      if (d.limit_reached === true) extra.limitReached = true;
    }
    pair(j.rate_limit || j.rateLimit || j.rate_limits, "", "");
    if (Array.isArray(j.additional_rate_limits)) j.additional_rate_limits.forEach(function (a, i) {
      if (a && a.rate_limit) pair(a.rate_limit, titleCase(a.limit_name || "Limit " + (i + 1)), "add" + i + "_");
    });
    if (j.plan_type) extra.plan = String(j.plan_type);
    return { meters: meters, extra: extra };
  }
  UH.parseClaudeUsage = parseClaudeUsage;
  UH.parseCodexUsage = parseCodexUsage;

  UH.redactShape = function redact(v) {
    if (v === null || typeof v !== "object") {
      if (typeof v !== "string") return v;
      if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)?$/.test(v)) return v;
      if (v.length <= 24 && v.indexOf("@") < 0 && !/^[A-Za-z0-9_-]{20,}$/.test(v)) return v;
      return "<text, " + v.length + " chars>";
    }
    if (Array.isArray(v)) return v.slice(0, 5).map(redact);
    var o = {};
    Object.keys(v).forEach(function (k) {
      var s = /token|secret|email|name|user|account|org|uuid|(^|_)id$/i.test(k);
      o[k] = s && typeof v[k] === "string" ? "<hidden>" : redact(v[k]);
    });
    return o;
  };

  // ── tokens ──
  function saveClaude(j, prev) {
    set("uh.claude", {
      accessToken: j.access_token, refreshToken: j.refresh_token || (prev && prev.refreshToken),
      expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000, scope: j.scope || (prev && prev.scope) || CLAUDE.scope
    });
  }
  function saveCodex(j, prev) {
    var p = jwtPayload(j.access_token) || {};
    set("uh.codex", {
      accessToken: j.access_token, refreshToken: j.refresh_token || (prev && prev.refreshToken),
      accountId: codexAccountId(j.id_token, j.access_token) || (prev && prev.accountId) || null,
      expiresAt: num(p.exp) ? p.exp * 1000 : Date.now() + 3600 * 1000
    });
  }

  function renew(svc, tok) {
    var lockKey = "uh.lock." + svc, lock = get(lockKey);
    if (lock && lock > Date.now()) {
      // another open copy of the app is renewing right now; use its result
      return sleep(4000).then(function () {
        var cur = get("uh." + svc);
        return cur && cur.accessToken !== tok.accessToken ? { ok: true, tok: cur } : { ok: false, fatal: false, error: "Login renewal in progress" };
      });
    }
    set(lockKey, Date.now() + 30000);
    var req = svc === "claude"
      ? relay("claude_token", { body: { grant_type: "refresh_token", refresh_token: tok.refreshToken, client_id: CLAUDE.clientId, scope: tok.scope || CLAUDE.scope } })
      : relay("codex_token", { format: "json", body: { client_id: CODEX.clientId, grant_type: "refresh_token", refresh_token: tok.refreshToken } });
    return req.then(function (res) {
      set(lockKey, null);
      if (res.status === 200 && res.json && res.json.access_token) {
        (svc === "claude" ? saveClaude : saveCodex)(res.json, tok); // save at once: refresh tokens rotate
        return { ok: true, tok: get("uh." + svc) };
      }
      var cur = get("uh." + svc);
      if (cur && cur.refreshToken !== tok.refreshToken) return { ok: true, tok: cur };
      var fatal = res.status === 400 || res.status === 401 || res.status === 403;
      return { ok: false, fatal: fatal, error: (svc === "claude" ? "Claude" : "ChatGPT") + " login renewal failed: " + errText(res) };
    });
  }

  function callUsage(svc, tok) {
    return svc === "claude" ? relay("claude_usage", { token: tok.accessToken }) : relay("codex_usage", { token: tok.accessToken, accountId: tok.accountId });
  }

  // One check of one service. Never throws.
  UH.check = function (svc) {
    var tok = get("uh." + svc);
    var name = svc === "claude" ? "Claude" : "ChatGPT";
    if (!tok || !tok.accessToken) return Promise.resolve({ status: "signedout", message: "Not signed in to " + name + ".", meters: [] });
    var p = Promise.resolve(tok);
    if (tok.expiresAt && tok.expiresAt - Date.now() < 5 * 60 * 1000 && tok.refreshToken) {
      p = renew(svc, tok).then(function (r) {
        if (r.ok) return r.tok;
        if (r.fatal) throw { signedOut: true, message: r.error + " Sign in again in Settings." };
        return tok;
      });
    }
    return p.then(function (t) {
      tok = t;
      return callUsage(svc, tok).then(function (res) {
        if (res.status === 401 && tok.refreshToken) {
          return renew(svc, tok).then(function (r) {
            if (!r.ok) throw { signedOut: !!r.fatal, message: r.error + (r.fatal ? " Sign in again in Settings." : "") };
            tok = r.tok;
            return callUsage(svc, tok);
          });
        }
        return res;
      });
    }).then(function (res) {
      var base = { httpStatus: res.status, tokenExpiresIn: tok.expiresAt ? tok.expiresAt - Date.now() : null };
      if (res.status === 200 && res.json) {
        var parsed = svc === "claude" ? parseClaudeUsage(res.json) : parseCodexUsage(res.json, Date.now());
        return Object.assign(base, { status: "ok", meters: parsed.meters, extra: parsed.extra, shape: UH.redactShape(res.json),
          message: parsed.meters.length ? null : "Connected, but no limits in the response." });
      }
      return Object.assign(base, { status: "error", meters: [], retryAfter: res.retryAfter, net: !!res.net,
        message: res.status === 429 ? "Too many checks - slowing down." : errText(res), shape: res.json ? UH.redactShape(res.json) : null });
    }, function (e) {
      return { status: e && e.signedOut ? "signedout" : "error", message: (e && e.message) || "Unexpected error", meters: [] };
    });
  };

  // ── sign-in ──
  // A pending sign-in is prepared ahead of time so the sign-in button can be a plain link
  // (Safari only opens new windows straight from a tap).
  UH.pending = function (svc) {
    var p = get("uh.pending." + svc);
    if (p && Date.now() - p.at < 30 * 60 * 1000) return Promise.resolve(p);
    return pkce().then(function (k) {
      var state = randHex(32);
      var url = svc === "claude"
        ? CLAUDE.authorizeUrl + "?" + qs({ code: "true", client_id: CLAUDE.clientId, response_type: "code", redirect_uri: CLAUDE.redirectUri,
            scope: CLAUDE.scope, code_challenge: k.challenge, code_challenge_method: "S256", state: state })
        : CODEX.authorizeUrl + "?" + qs({ response_type: "code", client_id: CODEX.clientId, redirect_uri: CODEX.redirectUri, scope: CODEX.scope,
            code_challenge: k.challenge, code_challenge_method: "S256", id_token_add_organizations: "true", codex_cli_simplified_flow: "true",
            state: state, originator: "codex_cli_rs" });
      var rec = { verifier: k.verifier, state: state, url: url, at: Date.now() };
      set("uh.pending." + svc, rec);
      return rec;
    });
  };
  function qs(o) { return Object.keys(o).map(function (k) { return encodeURIComponent(k) + "=" + encodeURIComponent(o[k]); }).join("&"); }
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
    var pend = get("uh.pending." + svc);
    if (!pend) return Promise.reject(new Error("Tap the sign-in button first."));
    var p = svc === "claude" ? UH.parseClaudePaste(pasted) : UH.parseCodexPaste(pasted);
    if (!p) return Promise.reject(new Error(svc === "claude" ? "That doesn't look like a Claude code. Copy it again." :
      "That doesn't look like the address from Safari. It starts with http://localhost:1455/auth/callback?code="));
    if (p.error) return Promise.reject(new Error("ChatGPT said: " + p.error));
    if (p.state && p.state !== pend.state) return Promise.reject(new Error("That's from an older sign-in. Tap the sign-in button again."));
    var req = svc === "claude"
      ? relay("claude_token", { body: { grant_type: "authorization_code", code: p.code, state: pend.state, client_id: CLAUDE.clientId,
          redirect_uri: CLAUDE.redirectUri, code_verifier: pend.verifier } })
      : relay("codex_token", { format: "form", body: { grant_type: "authorization_code", code: p.code, redirect_uri: CODEX.redirectUri,
          client_id: CODEX.clientId, code_verifier: pend.verifier } });
    return req.then(function (res) {
      if (res.status !== 200 || !res.json || !res.json.access_token) {
        set("uh.pending." + svc, null); // codes work once; start fresh next time
        throw new Error((svc === "claude" ? "Claude" : "ChatGPT") + " sign-in failed: " + errText(res) + ". Tap the sign-in button and try again.");
      }
      (svc === "claude" ? saveClaude : saveCodex)(res.json, null);
      set("uh.pending." + svc, null);
      return true;
    });
  };

  // ── scheduler (used by the dashboard) ──
  UH.backoff = function (base, failures, retryAfter, max) {
    if (retryAfter && retryAfter > 0) return Math.min(Math.max(retryAfter, base), max);
    return Math.min(base * Math.pow(2, Math.max(0, failures)), max);
  };
})();
