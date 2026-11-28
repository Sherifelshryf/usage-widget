// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-blue; icon-glyph: tachometer-alt;

// Usage Hub — phone test (Scriptable, iPhone only, nothing on the laptop).
//
// What it does:
//   * Signs in to Claude and to ChatGPT (for Codex) once, on this phone.
//   * Reads your Claude and Codex usage limits. Reading limits does NOT use them up:
//     it never sends a message to Claude or ChatGPT.
//   * "Run test now"     -> one check of both, shows a report you can copy.
//   * "Start live screen" -> full-screen dashboard that keeps checking
//                            (Claude every 2 min, Codex every 1 min).
//
// Privacy: tokens are stored only in this phone's Keychain. They are never shown,
// logged, or included in the report.

const VERSION = "0.1.0";
const UA = "usage-hub/" + VERSION + " (Scriptable; iOS)";

const CLAUDE = {
  clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
  authorizeUrl: "https://claude.com/cai/oauth/authorize",
  tokenUrl: "https://platform.claude.com/v1/oauth/token",
  redirectUri: "https://platform.claude.com/oauth/code/callback",
  scope: "user:profile user:inference",
  usageUrl: "https://api.anthropic.com/api/oauth/usage",
  beta: "oauth-2025-04-20",
};

const CODEX = {
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  authorizeUrl: "https://auth.openai.com/oauth/authorize",
  tokenUrl: "https://auth.openai.com/oauth/token",
  redirectUris: ["http://localhost:1455/auth/callback", "http://127.0.0.1:1455/auth/callback"],
  scope: "openid profile email offline_access",
  usageUrl: "https://chatgpt.com/backend-api/wham/usage",
};

const POLL = { claudeSec: 120, codexSec: 60, maxBackoffSec: 900, tickMs: 5000 };

const KC = {
  claude: "usagehub.claude.v1",
  codex: "usagehub.codex.v1",
  pendingClaude: "usagehub.pending.claude.v1",
  pendingCodex: "usagehub.pending.codex.v1",
};

// ───────────────────────────── pure helpers (no I/O) ─────────────────────────────

function asciiBytes(s) {
  const out = [];
  for (let i = 0; i < s.length; i++) out.push(s.charCodeAt(i) & 0xff);
  return out;
}

function sha256(bytes) {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const msg = bytes.slice();
  const bitLen = bytes.length * 8;
  msg.push(0x80);
  while (msg.length % 64 !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  msg.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  const W = new Array(64);
  for (let off = 0; off < msg.length; off += 64) {
    for (let t = 0; t < 16; t++) {
      const j = off + t * 4;
      W[t] = ((msg[j] << 24) | (msg[j + 1] << 16) | (msg[j + 2] << 8) | msg[j + 3]) >>> 0;
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const mj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0;
      d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0; H[1] = (H[1] + b) >>> 0; H[2] = (H[2] + c) >>> 0; H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0; H[5] = (H[5] + f) >>> 0; H[6] = (H[6] + g) >>> 0; H[7] = (H[7] + h) >>> 0;
  }
  const out = [];
  for (const v of H) out.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  return out;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64urlEncode(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    s += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "";
    s += i + 2 < bytes.length ? B64[n & 63] : "";
  }
  return s.replace(/\+/g, "-").replace(/\//g, "_");
}

function base64urlDecodeToString(str) {
  const clean = String(str).replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "");
  const bytes = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c = [0, 1, 2, 3].map((k) => (i + k < clean.length ? B64.indexOf(clean[i + k]) : -1));
    const n = (c[0] << 18) | (c[1] << 12) | ((c[2] < 0 ? 0 : c[2]) << 6) | (c[3] < 0 ? 0 : c[3]);
    bytes.push((n >> 16) & 0xff);
    if (c[2] >= 0) bytes.push((n >> 8) & 0xff);
    if (c[3] >= 0) bytes.push(n & 0xff);
  }
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  try {
    return decodeURIComponent(escape(bin));
  } catch (_) {
    return bin;
  }
}

function makePkce(randomHex) {
  const verifier = randomHex(64);
  const challenge = base64urlEncode(sha256(asciiBytes(verifier)));
  return { verifier, challenge };
}

function queryString(params) {
  return Object.keys(params)
    .map((k) => encodeURIComponent(k) + "=" + encodeURIComponent(params[k]))
    .join("&");
}

function parseQuery(q) {
  const out = {};
  String(q || "")
    .replace(/^[?#]/, "")
    .split("&")
    .forEach((pair) => {
      if (!pair) return;
      const i = pair.indexOf("=");
      const k = i < 0 ? pair : pair.slice(0, i);
      const v = i < 0 ? "" : pair.slice(i + 1);
      try {
        out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
      } catch (_) {
        out[k] = v;
      }
    });
  return out;
}

// Claude's page shows "CODE#STATE". Also accept a full callback URL.
function parseClaudePaste(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  if (/^https?:\/\//i.test(t)) {
    const qIndex = t.indexOf("?");
    if (qIndex < 0) return null;
    const q = parseQuery(t.slice(qIndex + 1).split("#")[0]);
    return q.code ? { code: q.code, state: q.state || null } : null;
  }
  const parts = t.split("#");
  return parts[0] ? { code: parts[0].trim(), state: parts[1] ? parts[1].trim() : null } : null;
}

// ChatGPT redirects to http://localhost:1455/auth/callback?code=...&state=...
function parseCodexPaste(text) {
  const t = String(text || "").trim();
  if (!t) return null;
  const qIndex = t.indexOf("?");
  if (qIndex < 0) return null;
  const q = parseQuery(t.slice(qIndex + 1).split("#")[0]);
  if (q.error) return { error: q.error_description || q.error };
  return q.code ? { code: q.code, state: q.state || null } : null;
}

function jwtPayload(token) {
  try {
    const part = String(token).split(".")[1];
    return part ? JSON.parse(base64urlDecodeToString(part)) : null;
  } catch (_) {
    return null;
  }
}

function codexAccountId(idToken, accessToken) {
  for (const t of [idToken, accessToken]) {
    const p = t && jwtPayload(t);
    const auth = p && p["https://api.openai.com/auth"];
    if (auth && auth.chatgpt_account_id) return auth.chatgpt_account_id;
  }
  return null;
}

function num(v) {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return typeof n === "number" && isFinite(n) ? n : null;
}

function clampPct(n) {
  return Math.max(0, Math.min(100, n));
}

function toIso(v, nowMs) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(v > 1e12 ? v : v * 1000).toISOString();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}

function titleCase(s) {
  return String(s)
    .split("_")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function windowLabel(seconds) {
  if (!seconds) return "Window";
  const m = Math.round(seconds / 60);
  if (m === 300) return "5-hour";
  if (m === 10080) return "Weekly";
  if (m % 1440 === 0) return m / 1440 + "-day";
  if (m % 60 === 0) return m / 60 + "-hour";
  return m + "-min";
}

// Claude /api/oauth/usage -> meters. utilization is 0–100.
function parseClaudeUsage(j, nowMs) {
  const meters = [];
  if (!j || typeof j !== "object") return { meters, extra: {} };
  const add = (key, label, w) => {
    if (!w || typeof w !== "object") return;
    const u = num(w.utilization !== undefined ? w.utilization : w.used_percent);
    if (u === null) return;
    meters.push({ key, label, usedPercent: clampPct(u), resetsAt: toIso(w.resets_at || w.resetsAt, nowMs) });
  };
  add("five_hour", "5-hour", j.five_hour);
  add("seven_day", "Weekly", j.seven_day);
  Object.keys(j).forEach((k) => {
    if (/^seven_day_.+/.test(k)) add(k, "Weekly · " + titleCase(k.slice("seven_day_".length)), j[k]);
  });
  const extra = {};
  if (j.extra_usage && typeof j.extra_usage === "object") extra.extraUsageEnabled = !!j.extra_usage.is_enabled;
  return { meters, extra };
}

function codexWindow(key, w, nowMs, labelPrefix) {
  if (!w || typeof w !== "object") return null;
  const used = num(w.used_percent !== undefined ? w.used_percent : w.usedPercent);
  if (used === null) return null;
  let seconds = num(w.limit_window_seconds);
  if (seconds === null && num(w.window_minutes) !== null) seconds = num(w.window_minutes) * 60;
  if (seconds === null && num(w.windowDurationMins) !== null) seconds = num(w.windowDurationMins) * 60;
  let resetsAt = null;
  const at = num(w.reset_at !== undefined ? w.reset_at : w.resets_at !== undefined ? w.resets_at : w.resetsAt);
  if (at !== null && at > 0) resetsAt = toIso(at, nowMs);
  else {
    const after = num(w.reset_after_seconds !== undefined ? w.reset_after_seconds : w.resets_in_seconds);
    if (after !== null) resetsAt = new Date(nowMs + after * 1000).toISOString();
  }
  let usedPercent = clampPct(used);
  let note;
  if (resetsAt && new Date(resetsAt).getTime() < nowMs) {
    usedPercent = 0;
    note = "reset since last check";
  }
  const label = (labelPrefix ? labelPrefix + " · " : "") + windowLabel(seconds);
  const m = { key, label, usedPercent, resetsAt };
  if (note) m.note = note;
  return m;
}

// ChatGPT /backend-api/wham/usage -> meters.
function parseCodexUsage(j, nowMs) {
  const meters = [];
  const extra = {};
  if (!j || typeof j !== "object") return { meters, extra };
  const rl = j.rate_limit || j.rateLimit || j.rate_limits;
  const pushPair = (details, prefix, keyPrefix) => {
    if (!details || typeof details !== "object") return;
    const p = codexWindow(keyPrefix + "primary", details.primary_window || details.primary, nowMs, prefix);
    const s = codexWindow(keyPrefix + "secondary", details.secondary_window || details.secondary, nowMs, prefix);
    if (p) meters.push(p);
    if (s) meters.push(s);
    if (details.limit_reached === true) extra.limitReached = true;
  };
  pushPair(rl, "", "");
  const more = j.additional_rate_limits;
  if (Array.isArray(more)) {
    more.forEach((a, i) => {
      if (a && a.rate_limit) pushPair(a.rate_limit, titleCase(a.limit_name || "Limit " + (i + 1)), "add" + i + "_");
    });
  }
  if (j.plan_type) extra.plan = String(j.plan_type);
  if (j.credits && typeof j.credits === "object") {
    if (j.credits.balance !== undefined && j.credits.balance !== null) extra.credits = String(j.credits.balance);
    if (j.credits.unlimited) extra.credits = "unlimited";
  }
  if (j.rate_limit_reached_type) extra.limitReachedType = String(j.rate_limit_reached_type);
  return { meters, extra };
}

// Shows the structure of a response without anything personal or secret.
function redactShape(v) {
  if (v === null || typeof v !== "object") {
    if (typeof v !== "string") return v;
    if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)?$/.test(v)) return v;
    if (v.length <= 24 && v.indexOf("@") < 0 && !/^[A-Za-z0-9_-]{20,}$/.test(v)) return v;
    return "<text, " + v.length + " chars>";
  }
  if (Array.isArray(v)) return v.slice(0, 5).map(redactShape);
  const o = {};
  Object.keys(v).forEach((k) => {
    const sensitive = /token|secret|email|name|user|account|org|uuid|(^|_)id$/i.test(k);
    o[k] = sensitive && typeof v[k] === "string" ? "<hidden>" : redactShape(v[k]);
  });
  return o;
}

function fmtDuration(ms) {
  if (ms === null || ms === undefined || isNaN(ms)) return "—";
  const neg = ms < 0;
  let s = Math.floor(Math.abs(ms) / 1000);
  const d = Math.floor(s / 86400); s -= d * 86400;
  const h = Math.floor(s / 3600); s -= h * 3600;
  const m = Math.floor(s / 60); s -= m * 60;
  const out = d > 0 ? d + "d " + h + "h" : h > 0 ? h + "h " + m + "m" : m > 0 ? m + "m " + s + "s" : s + "s";
  return neg ? "-" + out : out;
}

function backoffSeconds(base, failures, retryAfterSec, maxSec) {
  if (retryAfterSec && retryAfterSec > 0) return Math.min(Math.max(retryAfterSec, base), maxSec);
  return Math.min(base * Math.pow(2, Math.max(0, failures)), maxSec);
}

// ───────────────────────────── Scriptable I/O ─────────────────────────────

function randomHex(len) {
  let s = "";
  while (s.length < len) s += UUID.string().replace(/-/g, "").toLowerCase();
  return s.slice(0, len);
}

function kcGet(key) {
  try {
    return Keychain.contains(key) ? JSON.parse(Keychain.get(key)) : null;
  } catch (_) {
    return null;
  }
}
function kcSet(key, obj) {
  Keychain.set(key, JSON.stringify(obj));
}
function kcDel(key) {
  if (Keychain.contains(key)) Keychain.remove(key);
}

async function http(method, url, opts) {
  const o = opts || {};
  const r = new Request(url);
  r.method = method;
  r.timeoutInterval = o.timeoutSec || 15;
  r.headers = Object.assign({ "User-Agent": UA, Accept: "application/json" }, o.headers || {});
  if (o.body !== undefined) r.body = o.body;
  const t0 = Date.now();
  try {
    const text = await r.loadString();
    const resp = r.response || {};
    let json = null;
    try {
      json = JSON.parse(text);
    } catch (_) {}
    return { status: resp.statusCode || 0, headers: resp.headers || {}, text, json, ms: Date.now() - t0 };
  } catch (e) {
    return { status: 0, headers: {}, text: "", json: null, ms: Date.now() - t0, netError: String(e && e.message ? e.message : e) };
  }
}

function header(res, name) {
  const h = res.headers || {};
  const k = Object.keys(h).find((x) => x.toLowerCase() === name.toLowerCase());
  return k ? h[k] : null;
}

function errorText(res) {
  if (res.netError) return "No connection (" + res.netError + ")";
  const j = res.json;
  const msg = j && ((j.error && (j.error.message || j.error)) || j.error_description || j.detail || j.message);
  const m = typeof msg === "string" ? msg : "";
  const looksHtml = /<html|<!doctype/i.test(res.text || "");
  return "HTTP " + res.status + (m ? " — " + m.slice(0, 160) : looksHtml ? " — got a web page (possible bot check)" : "");
}

// ── Claude tokens ──

async function claudeExchange(code, state, verifier) {
  const res = await http("POST", CLAUDE.tokenUrl, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      code,
      state,
      client_id: CLAUDE.clientId,
      redirect_uri: CLAUDE.redirectUri,
      code_verifier: verifier,
    }),
  });
  if (res.status !== 200 || !res.json || !res.json.access_token) throw new Error("Claude sign-in failed: " + errorText(res));
  saveClaudeTokens(res.json, null);
}

function saveClaudeTokens(j, previous) {
  kcSet(KC.claude, {
    accessToken: j.access_token,
    refreshToken: j.refresh_token || (previous && previous.refreshToken),
    expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000,
    scope: j.scope || (previous && previous.scope) || CLAUDE.scope,
    savedAt: Date.now(),
  });
}

async function claudeRefresh(tok) {
  const res = await http("POST", CLAUDE.tokenUrl, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "refresh_token",
      refresh_token: tok.refreshToken,
      client_id: CLAUDE.clientId,
      scope: tok.scope || CLAUDE.scope,
    }),
  });
  if (res.status === 200 && res.json && res.json.access_token) {
    saveClaudeTokens(res.json, tok); // save first: the refresh token may have rotated
    return { ok: true, tok: kcGet(KC.claude) };
  }
  const fatal = res.status === 400 || res.status === 401 || res.status === 403;
  return { ok: false, fatal, error: "Claude login renewal failed: " + errorText(res) };
}

// ── Codex (ChatGPT) tokens ──

async function codexExchange(code, verifier, redirectUri) {
  const res = await http("POST", CODEX.tokenUrl, {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: queryString({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: CODEX.clientId,
      code_verifier: verifier,
    }),
  });
  if (res.status !== 200 || !res.json || !res.json.access_token) throw new Error("ChatGPT sign-in failed: " + errorText(res));
  saveCodexTokens(res.json, null);
}

function saveCodexTokens(j, previous) {
  const p = jwtPayload(j.access_token);
  const exp = p && num(p.exp) ? p.exp * 1000 : Date.now() + 3600 * 1000;
  kcSet(KC.codex, {
    accessToken: j.access_token,
    refreshToken: j.refresh_token || (previous && previous.refreshToken),
    accountId: codexAccountId(j.id_token, j.access_token) || (previous && previous.accountId) || null,
    expiresAt: exp,
    savedAt: Date.now(),
  });
}

async function codexRefresh(tok) {
  const res = await http("POST", CODEX.tokenUrl, {
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: CODEX.clientId, grant_type: "refresh_token", refresh_token: tok.refreshToken }),
  });
  if (res.status === 200 && res.json && res.json.access_token) {
    saveCodexTokens(res.json, tok); // save first: the refresh token rotates
    return { ok: true, tok: kcGet(KC.codex) };
  }
  const fatal = res.status === 400 || res.status === 401 || res.status === 403;
  return { ok: false, fatal, error: "ChatGPT login renewal failed: " + errorText(res) };
}

// ── Usage fetchers. Return a uniform result; never throw. ──

async function withToken(kcKey, refreshFn, call, signedOutMsg) {
  let tok = kcGet(kcKey);
  if (!tok || !tok.accessToken) return { status: "error", message: signedOutMsg, signedOut: true };
  if (tok.expiresAt && tok.expiresAt - Date.now() < 5 * 60 * 1000 && tok.refreshToken) {
    const r = await refreshFn(tok);
    if (r.ok) tok = r.tok;
    else if (r.fatal) return { status: "error", message: r.error + " — sign in again.", signedOut: true };
  }
  let res = await call(tok);
  if (res.status === 401 && tok.refreshToken) {
    const r = await refreshFn(tok);
    if (!r.ok) return { status: "error", message: r.error + (r.fatal ? " — sign in again." : ""), signedOut: !!r.fatal, res };
    tok = r.tok;
    res = await call(tok);
  }
  return { res, tok };
}

async function fetchClaude() {
  const out = await withToken(
    KC.claude,
    claudeRefresh,
    (tok) =>
      http("GET", CLAUDE.usageUrl, {
        headers: { Authorization: "Bearer " + tok.accessToken, "anthropic-beta": CLAUDE.beta, "Content-Type": "application/json" },
      }),
    "Not signed in to Claude."
  );
  return finishFetch(out, parseClaudeUsage);
}

async function fetchCodex() {
  const out = await withToken(
    KC.codex,
    codexRefresh,
    (tok) => {
      const h = { Authorization: "Bearer " + tok.accessToken };
      if (tok.accountId) h["ChatGPT-Account-Id"] = tok.accountId;
      return http("GET", CODEX.usageUrl, { headers: h });
    },
    "Not signed in to ChatGPT."
  );
  return finishFetch(out, parseCodexUsage);
}

function finishFetch(out, parser) {
  if (!out.res || out.message) return Object.assign({ meters: [] }, out);
  const res = out.res;
  const base = { httpStatus: res.status, ms: res.ms, tokenExpiresIn: out.tok ? out.tok.expiresAt - Date.now() : null };
  if (res.status === 200 && res.json) {
    const parsed = parser(res.json, Date.now());
    return Object.assign(base, {
      status: "ok",
      meters: parsed.meters,
      extra: parsed.extra,
      shape: redactShape(res.json),
      message: parsed.meters.length ? null : "Connected, but no limit windows found in the response.",
    });
  }
  const retryAfter = num(header(res, "retry-after"));
  return Object.assign(base, {
    status: "error",
    meters: [],
    message: res.status === 429 ? "Too many checks — slowing down." : errorText(res),
    rateLimited: res.status === 429,
    retryAfter,
    shape: res.json ? redactShape(res.json) : null,
  });
}

// ───────────────────────────── UI ─────────────────────────────

async function alertMsg(title, message) {
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addAction("OK");
  await a.present();
}

async function askPaste(title, message, looksRight) {
  let clip = "";
  try {
    clip = Pasteboard.pasteString() || "";
  } catch (_) {}
  const a = new Alert();
  a.title = title;
  a.message = message;
  a.addTextField("Paste here", looksRight(clip) ? clip.trim() : "");
  a.addAction("Continue");
  a.addCancelAction("Cancel");
  const i = await a.present();
  return i === -1 ? null : a.textFieldValue(0);
}

async function loginClaude() {
  const pkce = makePkce(randomHex);
  const state = randomHex(32);
  const url =
    CLAUDE.authorizeUrl +
    "?" +
    queryString({
      code: "true",
      client_id: CLAUDE.clientId,
      response_type: "code",
      redirect_uri: CLAUDE.redirectUri,
      scope: CLAUDE.scope,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      state,
    });
  kcSet(KC.pendingClaude, { verifier: pkce.verifier, state, at: Date.now() });
  const a = new Alert();
  a.title = "Sign in to Claude";
  a.message =
    "1. Tap Open Safari and sign in to your Claude account.\n" +
    "2. Tap Authorize.\n" +
    "3. A page shows a code. Tap Copy Code.\n" +
    "4. Come back to Scriptable and paste it.\n\n" +
    "If Claude doesn't load in Safari on this phone, tap Copy link, open it in a browser on any other device, and send the code back to this phone.";
  a.addAction("Open Safari");
  a.addAction("Copy link");
  a.addCancelAction("Cancel");
  const i = await a.present();
  if (i === -1) return;
  if (i === 0) Safari.open(url);
  else Pasteboard.copyString(url);
  await finishClaudeLogin();
}

async function finishClaudeLogin() {
  const pending = kcGet(KC.pendingClaude);
  if (!pending) return alertMsg("Claude", "No sign-in in progress. Choose Sign in to Claude first.");
  const text = await askPaste("Paste the Claude code", "Paste the code from the Claude page (it looks like  abc…#xyz…).", (c) => /^[A-Za-z0-9_-]{10,}#[A-Za-z0-9_-]{10,}$/.test(c.trim()));
  if (text === null) return;
  const p = parseClaudePaste(text);
  if (!p) return alertMsg("Claude", "That doesn't look like a Claude code. Choose Continue Claude sign-in to try pasting again.");
  if (p.state && p.state !== pending.state) return alertMsg("Claude", "That code belongs to a different sign-in attempt. Start Sign in to Claude again.");
  try {
    await claudeExchange(p.code, pending.state, pending.verifier);
    kcDel(KC.pendingClaude);
    await alertMsg("Claude ✓", "Signed in. Choose Run test now.");
  } catch (e) {
    await alertMsg("Claude", String(e.message || e) + "\n\nStart Sign in to Claude again (codes work only once and expire quickly).");
  }
}

async function loginCodex(redirectIndex) {
  const redirectUri = CODEX.redirectUris[redirectIndex || 0];
  const pkce = makePkce(randomHex);
  const state = randomHex(32);
  const url =
    CODEX.authorizeUrl +
    "?" +
    queryString({
      response_type: "code",
      client_id: CODEX.clientId,
      redirect_uri: redirectUri,
      scope: CODEX.scope,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
      state,
      originator: "codex_cli_rs",
    });
  kcSet(KC.pendingCodex, { verifier: pkce.verifier, state, redirectUri, at: Date.now() });
  const a = new Alert();
  a.title = "Sign in to ChatGPT (Codex)";
  a.message =
    "1. Tap Open Safari and sign in to ChatGPT.\n" +
    "2. At the end Safari says it can't connect to the server. That is expected.\n" +
    "3. Tap the address bar, select the whole address and Copy it.\n" +
    "4. Come back to Scriptable and paste it.\n\n" +
    "If the ChatGPT page shows an error before you can sign in, choose More → ChatGPT sign-in (backup address).";
  a.addAction("Open Safari");
  a.addAction("Copy link");
  a.addCancelAction("Cancel");
  const i = await a.present();
  if (i === -1) return;
  if (i === 0) Safari.open(url);
  else Pasteboard.copyString(url);
  await finishCodexLogin();
}

async function finishCodexLogin() {
  const pending = kcGet(KC.pendingCodex);
  if (!pending) return alertMsg("ChatGPT", "No sign-in in progress. Choose Sign in to ChatGPT first.");
  const text = await askPaste("Paste the address", "Paste the full address from Safari (it starts with http://localhost or http://127.0.0.1).", (c) => /1455\/auth\/callback\?/.test(c));
  if (text === null) return;
  const p = parseCodexPaste(text);
  if (!p) return alertMsg("ChatGPT", "That doesn't look like the sign-in address. Choose More → Continue ChatGPT sign-in to try again.");
  if (p.error) return alertMsg("ChatGPT", "ChatGPT returned an error: " + p.error);
  if (p.state && p.state !== pending.state) return alertMsg("ChatGPT", "That address belongs to a different sign-in attempt. Start Sign in to ChatGPT again.");
  try {
    await codexExchange(p.code, pending.verifier, pending.redirectUri);
    kcDel(KC.pendingCodex);
    await alertMsg("ChatGPT ✓", "Signed in. Choose Run test now.");
  } catch (e) {
    await alertMsg("ChatGPT", String(e.message || e) + "\n\nStart Sign in to ChatGPT again (codes work only once and expire quickly).");
  }
}

function describeResult(name, r) {
  const lines = ["== " + name + " =="];
  lines.push("Result: " + (r.status === "ok" ? "OK" : "PROBLEM") + (r.message ? " — " + r.message : ""));
  if (r.httpStatus !== undefined) lines.push("HTTP " + r.httpStatus + " in " + r.ms + " ms");
  if (r.tokenExpiresIn !== undefined && r.tokenExpiresIn !== null) lines.push("Login valid for: " + fmtDuration(r.tokenExpiresIn) + " (renews automatically)");
  (r.meters || []).forEach((m) => {
    lines.push(
      "  " + m.label + ": " + Math.round(m.usedPercent) + "% used" +
        (m.resetsAt ? ", resets in " + fmtDuration(new Date(m.resetsAt).getTime() - Date.now()) : "") +
        (m.note ? " (" + m.note + ")" : "")
    );
  });
  if (r.extra && Object.keys(r.extra).length) lines.push("Extra: " + JSON.stringify(r.extra));
  if (r.shape) lines.push("Response shape (personal values hidden):\n" + JSON.stringify(r.shape, null, 1));
  return lines.join("\n");
}

async function runReport() {
  const [c, x] = await Promise.all([fetchClaude(), fetchCodex()]);
  const report = [
    "Usage Hub test v" + VERSION + " — " + new Date().toISOString(),
    "Device: " + Device.model() + ", iOS " + Device.systemVersion(),
    "",
    describeResult("Claude", c),
    "",
    describeResult("Codex (ChatGPT)", x),
  ].join("\n");
  const wv = new WebView();
  const esc = report.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  await wv.loadHTML(
    '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>' +
      "body{background:#0b0d12;color:#e8eaf0;font:14px -apple-system,system-ui,sans-serif;margin:0;padding:16px}" +
      "pre{white-space:pre-wrap;word-break:break-word;font:12px ui-monospace,Menlo,monospace;background:#151922;padding:12px;border-radius:10px}" +
      "a{display:block;text-align:center;background:#3b6cff;color:#fff;padding:14px;border-radius:10px;text-decoration:none;font-weight:600;margin:12px 0}" +
      "</style></head><body><a href=\"hub://copy\">Copy report</a><pre>" + esc + "</pre></body></html>"
  );
  wv.shouldAllowRequest = (req) => {
    if (String(req.url).indexOf("hub://copy") === 0) {
      Pasteboard.copyString(report);
      wv.evaluateJavaScript("document.querySelector('a').textContent='Copied ✓'", false).catch(() => {});
      return false;
    }
    return true;
  };
  await wv.present(false);
}

// ── Live screen ──

const LIVE_HTML = `<!doctype html><html><head>
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<style>
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:#000;color:#e8eaf0;font-family:-apple-system,system-ui,sans-serif;-webkit-user-select:none;user-select:none}
body{padding:calc(env(safe-area-inset-top) + 12px) 14px calc(env(safe-area-inset-bottom) + 10px);display:flex;flex-direction:column}
#cards{flex:1;display:flex;flex-direction:column}
.card{flex:1;background:#10131a;border-radius:16px;padding:14px 16px;margin-bottom:12px;display:flex;flex-direction:column;justify-content:center}
.head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.title{font-size:22px;font-weight:700}
.pill{font-size:12px;padding:3px 9px;border-radius:999px;background:#1f2a1f;color:#7ddc8a}
.pill.stale{background:#2d2614;color:#f0c54c}.pill.error{background:#311717;color:#ff7b7b}
.meter{margin-top:10px}
.row{display:flex;align-items:baseline;justify-content:space-between}
.label{font-size:15px;color:#a8afc0}
.pct{font-size:48px;font-weight:700;letter-spacing:-1px;font-variant-numeric:tabular-nums}
.bar{height:10px;background:#232837;border-radius:6px;overflow:hidden;margin-top:4px}
.fill{height:100%;border-radius:6px;background:#3fbf6a;width:0}
.fill.amber{background:#f0b43c}.fill.red{background:#ff5c5c}
.reset{font-size:13px;color:#8a92a6;margin-top:4px;font-variant-numeric:tabular-nums}
.msg{font-size:13px;color:#ff9b9b;margin-top:8px}
#foot{font-size:11px;color:#6b7284;text-align:center;font-variant-numeric:tabular-nums}
@media (orientation:landscape){#cards{flex-direction:row}.card{margin:0 6px 10px}.pct{font-size:44px}}
</style></head><body>
<div id="cards"><div class="card" id="claude"></div><div class="card" id="codex"></div></div>
<div id="foot">starting…</div>
<script>
var S={claude:null,codex:null,stats:null};
function fmt(ms){if(ms==null||isNaN(ms))return"—";var s=Math.max(0,Math.floor(ms/1000)),d=Math.floor(s/86400);s-=d*86400;var h=Math.floor(s/3600);s-=h*3600;var m=Math.floor(s/60);s-=m*60;
 if(d>0)return d+"d "+h+"h";if(h>0)return h+"h "+(m<10?"0":"")+m+"m";if(m>0)return m+"m "+(s<10?"0":"")+s+"s";return s+"s";}
function esc(t){return String(t).replace(/[&<>]/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;"}[c];});}
function card(id,title,r){var el=document.getElementById(id);if(!r){el.innerHTML='<div class="head"><div class="title">'+title+'</div></div><div class="reset">checking…</div>';return;}
 var now=Date.now(),cls=r.status==="ok"?"":(r.meters&&r.meters.length?"stale":"error");
 var age=r.okAt?fmt(now-r.okAt)+" ago":"never";
 var h='<div class="head"><div class="title">'+title+'</div><div class="pill '+cls+'">'+(r.status==="ok"?"live":cls)+' · '+age+'</div></div>';
 (r.meters||[]).forEach(function(m){var p=Math.round(m.usedPercent),c=p>=85?"red":p>=60?"amber":"";
  var left=m.resetsAt?new Date(m.resetsAt).getTime()-now:null;
  var reset=m.resetsAt?(left>0?"resets in "+fmt(left):"reset — refreshing…"):"";
  h+='<div class="meter"><div class="row"><div class="label">'+esc(m.label)+'</div><div class="pct">'+p+'%</div></div><div class="bar"><div class="fill '+c+'" style="width:'+p+'%"></div></div><div class="reset">'+reset+(m.note?" · "+esc(m.note):"")+'</div></div>';});
 if(r.message)h+='<div class="msg">'+esc(r.message)+'</div>';
 el.innerHTML=h;}
function draw(){card("claude","Claude",S.claude);card("codex","Codex",S.codex);var st=S.stats;if(!st)return;var now=Date.now();
 document.getElementById("foot").textContent="next: Claude "+fmt(st.claudeNext-now)+" · Codex "+fmt(st.codexNext-now)+" · up "+fmt(now-st.startedAt)+" · checks "+st.checks+" · errors "+st.errors+" · script "+(now-st.beat<20000?"alive":"NOT RESPONDING "+fmt(now-st.beat));}
function update(s){S=s;draw();}
setInterval(draw,1000);
document.body.addEventListener("click",function(){location.href="hub://refresh";});
</script></body></html>`;

async function liveScreen() {
  const wv = new WebView();
  await wv.loadHTML(LIVE_HTML);
  const state = {
    claude: null,
    codex: null,
    stats: { startedAt: Date.now(), checks: 0, errors: 0, beat: Date.now(), claudeNext: Date.now(), codexNext: Date.now() },
  };
  const sched = {
    claude: { next: Date.now(), failures: 0, busy: false, base: POLL.claudeSec, fetch: fetchClaude, last: null, lastAttempt: 0 },
    codex: { next: Date.now(), failures: 0, busy: false, base: POLL.codexSec, fetch: fetchCodex, last: null, lastAttempt: 0 },
  };
  let pushing = false;
  const push = async () => {
    if (pushing) return;
    pushing = true;
    state.stats.beat = Date.now();
    state.stats.claudeNext = sched.claude.next;
    state.stats.codexNext = sched.codex.next;
    try {
      await wv.evaluateJavaScript("update(" + JSON.stringify(state) + ")", false);
    } catch (_) {}
    pushing = false;
  };
  const runOne = async (name) => {
    const s = sched[name];
    if (s.busy) return;
    s.busy = true;
    s.lastAttempt = Date.now();
    const r = await s.fetch();
    state.stats.checks++;
    if (r.status === "ok") {
      s.failures = 0;
      s.next = Date.now() + s.base * 1000;
      s.last = { status: "ok", meters: r.meters, okAt: Date.now(), message: null };
    } else {
      state.stats.errors++;
      s.next = r.signedOut ? Date.now() + 10 * 60 * 1000 : Date.now() + backoffSeconds(s.base, s.failures, r.retryAfter, POLL.maxBackoffSec) * 1000;
      s.failures++;
      s.last = { status: "error", meters: s.last ? s.last.meters : [], okAt: s.last ? s.last.okAt : null, message: r.message };
    }
    state[name] = s.last;
    s.busy = false;
    await push();
  };
  wv.shouldAllowRequest = (req) => {
    if (String(req.url).indexOf("hub://refresh") === 0) {
      // Tap = check now. Claude only if it's not backing off and wasn't checked in the last 30 s.
      const now = Date.now();
      if (!sched.claude.failures && now - sched.claude.lastAttempt > 30000) sched.claude.next = now;
      if (!sched.codex.failures) sched.codex.next = now;
      return false;
    }
    return true;
  };
  const tick = () => {
    const now = Date.now();
    ["claude", "codex"].forEach((n) => {
      if (now >= sched[n].next) runOne(n);
    });
    push();
  };
  const timer = Timer.schedule(POLL.tickMs, true, tick);
  tick();
  await wv.present(true);
  timer.invalidate();
}

// ── Menu ──

function signedIn(key) {
  const t = kcGet(key);
  return !!(t && t.accessToken);
}

async function moreMenu() {
  const a = new Alert();
  a.title = "More";
  a.addAction("Continue Claude sign-in (paste code)");
  a.addAction("Continue ChatGPT sign-in (paste address)");
  a.addAction("ChatGPT sign-in (backup address)");
  a.addDestructiveAction("Sign out of both");
  a.addCancelAction("Back");
  const i = await a.present();
  if (i === 0) await finishClaudeLogin();
  else if (i === 1) await finishCodexLogin();
  else if (i === 2) await loginCodex(1);
  else if (i === 3) {
    [KC.claude, KC.codex, KC.pendingClaude, KC.pendingCodex].forEach(kcDel);
    await alertMsg("Signed out", "Removed both logins from this phone.");
  }
}

async function main() {
  for (;;) {
    const a = new Alert();
    a.title = "Usage Hub test v" + VERSION;
    a.message =
      "Claude: " + (signedIn(KC.claude) ? "signed in ✓" : "not signed in") +
      "\nChatGPT (Codex): " + (signedIn(KC.codex) ? "signed in ✓" : "not signed in");
    a.addAction("Sign in to Claude");
    a.addAction("Sign in to ChatGPT (Codex)");
    a.addAction("Run test now");
    a.addAction("Start live screen");
    a.addAction("More…");
    a.addCancelAction("Close");
    const i = await a.present();
    if (i === -1) return;
    try {
      if (i === 0) await loginClaude();
      else if (i === 1) await loginCodex(0);
      else if (i === 2) await runReport();
      else if (i === 3) await liveScreen();
      else if (i === 4) await moreMenu();
    } catch (e) {
      await alertMsg("Something went wrong", String(e && e.message ? e.message : e));
    }
  }
}

// ── entry ── (tests replace everything below this line)
await main();
Script.complete();
