// Shared server code for /api/hub (files starting with "_" are not exposed as endpoints).
//
// A "link key" (random, only inside the user's link) identifies a hub and encrypts it:
//   row id      = sha256("usage-hub:id:"  + key)   (hex)
//   AES key     = sha256("usage-hub:enc:" + key)   (AES-256-GCM)
// Storage (private Vercel Blob) only ever sees the id and ciphertext. Logins never leave the server.

const crypto = require("crypto");

const UA = "usage-hub/2.0";
const CLAUDE = {
  clientId: "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
  redirectUri: "https://platform.claude.com/oauth/code/callback",
  scope: "user:profile user:inference",
};
const CODEX = {
  clientId: "app_EMoamEEZ73f0CkXaXp7hrann",
  redirectUri: "http://localhost:1455/auth/callback",
};

function upstream(name, real) {
  const t = process.env.UH_TEST_UPSTREAM;
  return t ? t.replace(/\/$/, "") + "/" + name : real;
}
const URLS = {
  claudeUsage: () => upstream("claude/usage", "https://api.anthropic.com/api/oauth/usage"),
  claudeToken: () => upstream("claude/token", "https://platform.claude.com/v1/oauth/token"),
  codexUsage: () => upstream("codex/usage", "https://chatgpt.com/backend-api/wham/usage"),
  codexToken: () => upstream("codex/token", "https://auth.openai.com/oauth/token"),
};

// ── helpers ──
function num(v) {
  const n = typeof v === "string" ? parseFloat(v) : v;
  return typeof n === "number" && isFinite(n) ? n : null;
}
function clampPct(n) { return Math.max(0, Math.min(100, n)); }
function toIso(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(v > 1e12 ? v : v * 1000).toISOString();
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d.toISOString();
}
function titleCase(s) { return String(s).split("_").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" "); }
function windowLabel(seconds) {
  if (!seconds) return "Window";
  const m = Math.round(seconds / 60);
  if (m === 300) return "5-hour";
  if (m === 10080) return "Weekly";
  if (m % 1440 === 0) return m / 1440 + "-day";
  if (m % 60 === 0) return m / 60 + "-hour";
  return m + "-min";
}
function jwtPayload(t) {
  try { return JSON.parse(Buffer.from(String(t).split(".")[1], "base64url").toString("utf8")); } catch (e) { return null; }
}
function codexAccountId(idToken, accessToken) {
  for (const t of [idToken, accessToken]) {
    const p = t && jwtPayload(t);
    const a = p && p["https://api.openai.com/auth"];
    if (a && a.chatgpt_account_id) return a.chatgpt_account_id;
  }
  return null;
}

// ── parsing ──
function parseClaudeUsage(j) {
  const meters = [];
  if (!j || typeof j !== "object") return { meters, extra: {} };
  const add = (key, label, w) => {
    if (!w || typeof w !== "object") return;
    const u = num(w.utilization !== undefined ? w.utilization : w.used_percent);
    if (u === null) return;
    const windowSec = key === "five_hour" ? 18000 : /^seven_day/.test(key) ? 604800 : null;
    meters.push({ key, label, usedPercent: clampPct(u), resetsAt: toIso(w.resets_at || w.resetsAt), windowSec });
  };
  add("five_hour", "5-hour", j.five_hour);
  add("seven_day", "Weekly", j.seven_day);
  Object.keys(j).forEach((k) => { if (/^seven_day_.+/.test(k)) add(k, "Weekly · " + titleCase(k.slice(10)), j[k]); });
  return { meters, extra: {} };
}
function codexWindow(key, w, now, prefix) {
  if (!w || typeof w !== "object") return null;
  const used = num(w.used_percent !== undefined ? w.used_percent : w.usedPercent);
  if (used === null) return null;
  let seconds = num(w.limit_window_seconds);
  if (seconds === null && num(w.window_minutes) !== null) seconds = num(w.window_minutes) * 60;
  let resetsAt = null;
  const at = num(w.reset_at !== undefined ? w.reset_at : w.resets_at);
  if (at !== null && at > 0) resetsAt = toIso(at);
  else {
    const after = num(w.reset_after_seconds !== undefined ? w.reset_after_seconds : w.resets_in_seconds);
    if (after !== null) resetsAt = new Date(now + after * 1000).toISOString();
  }
  const m = { key, label: (prefix ? prefix + " · " : "") + windowLabel(seconds), usedPercent: clampPct(used), resetsAt,
    windowSec: seconds !== null && seconds > 0 ? seconds : null };
  if (resetsAt && Date.parse(resetsAt) < now) { m.usedPercent = 0; m.note = "reset since last check"; }
  return m;
}
function parseCodexUsage(j, now) {
  const meters = [], extra = {};
  if (!j || typeof j !== "object") return { meters, extra };
  const pair = (d, prefix, kp) => {
    if (!d || typeof d !== "object") return;
    for (const slot of ["primary", "secondary"]) {
      const m = codexWindow(kp + slot, d[slot + "_window"] || d[slot], now, prefix);
      if (m) meters.push(m);
    }
  };
  pair(j.rate_limit || j.rateLimit || j.rate_limits, "", "");
  if (Array.isArray(j.additional_rate_limits)) j.additional_rate_limits.forEach((a, i) => {
    if (a && a.rate_limit) pair(a.rate_limit, titleCase(a.limit_name || "Limit " + (i + 1)), "add" + i + "_");
  });
  if (j.plan_type) extra.plan = String(j.plan_type);
  return { meters, extra };
}
function redactShape(v) {
  if (v === null || typeof v !== "object") {
    if (typeof v !== "string") return v;
    if (/^\d{4}-\d\d-\d\dT[\d:.]+(Z|[+-]\d\d:?\d\d)?$/.test(v)) return v;
    if (v.length <= 24 && v.indexOf("@") < 0 && !/^[A-Za-z0-9_-]{20,}$/.test(v)) return v;
    return "<text, " + v.length + " chars>";
  }
  if (Array.isArray(v)) return v.slice(0, 5).map(redactShape);
  const o = {};
  for (const k of Object.keys(v)) {
    const s = /token|secret|email|name|user|account|org|uuid|(^|_)id$/i.test(k);
    o[k] = s && typeof v[k] === "string" ? "<hidden>" : redactShape(v[k]);
  }
  return o;
}

// ── HTTP to Anthropic / OpenAI ──
async function http(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(url, Object.assign({ redirect: "manual", signal: ctrl.signal }, init));
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch (e) {}
    return { status: r.status, json, text, retryAfter: num(r.headers.get("retry-after")) };
  } catch (e) {
    return { status: 0, json: null, text: "", net: true };
  } finally {
    clearTimeout(timer);
  }
}
function errText(res) {
  if (res.net) return "Couldn't reach the service";
  const j = res.json;
  let m = "";
  if (j) m = (j.error && (j.error.message || j.error)) || j.error_description || j.detail || j.message || "";
  if (typeof m !== "string") m = "";
  if (!m && /<html/i.test(res.text || "")) m = "got a web page (possible bot check)";
  return "HTTP " + res.status + (m ? " - " + m.slice(0, 160) : "");
}
const JSON_HEADERS = { "Content-Type": "application/json", Accept: "application/json", "User-Agent": UA };

function exchangeCode(svc, code, state, verifier) {
  if (svc === "claude") {
    return http(URLS.claudeToken(), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({
      grant_type: "authorization_code", code, state, client_id: CLAUDE.clientId, redirect_uri: CLAUDE.redirectUri, code_verifier: verifier }) });
  }
  return http(URLS.codexToken(), { method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json", "User-Agent": UA },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: CODEX.redirectUri, client_id: CODEX.clientId, code_verifier: verifier }).toString() });
}
function refreshTokens(svc, tok) {
  if (svc === "claude") {
    return http(URLS.claudeToken(), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({
      grant_type: "refresh_token", refresh_token: tok.refreshToken, client_id: CLAUDE.clientId, scope: tok.scope || CLAUDE.scope }) });
  }
  return http(URLS.codexToken(), { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({
    client_id: CODEX.clientId, grant_type: "refresh_token", refresh_token: tok.refreshToken }) });
}
function tokensFrom(svc, j, prev) {
  prev = prev || {};
  if (svc === "claude") {
    return { accessToken: j.access_token, refreshToken: j.refresh_token || prev.refreshToken,
      expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000, scope: j.scope || prev.scope || CLAUDE.scope };
  }
  const p = jwtPayload(j.access_token) || {};
  return { accessToken: j.access_token, refreshToken: j.refresh_token || prev.refreshToken,
    accountId: codexAccountId(j.id_token, j.access_token) || prev.accountId || null,
    expiresAt: num(p.exp) ? p.exp * 1000 : Date.now() + 3600 * 1000 };
}
function usageCall(svc, tok) {
  if (svc === "claude") {
    return http(URLS.claudeUsage(), { method: "GET", headers: Object.assign({ Authorization: "Bearer " + tok.accessToken, "anthropic-beta": "oauth-2025-04-20" }, JSON_HEADERS) });
  }
  const h = { Authorization: "Bearer " + tok.accessToken, Accept: "application/json", "User-Agent": UA };
  if (tok.accountId) h["ChatGPT-Account-Id"] = tok.accountId;
  return http(URLS.codexUsage(), { method: "GET", headers: h });
}

// One check: renews the login when needed. Returns {tokens, result}; never throws.
async function checkService(svc, tok) {
  const name = svc === "claude" ? "Claude" : "ChatGPT";
  let tokens = tok;
  const renew = async () => {
    const r = await refreshTokens(svc, tokens);
    if (r.status === 200 && r.json && r.json.access_token) { tokens = tokensFrom(svc, r.json, tokens); return null; }
    const fatal = r.status === 400 || r.status === 401 || r.status === 403;
    return { fatal, message: name + " login renewal failed: " + errText(r) };
  };
  if (tokens.expiresAt && tokens.expiresAt - Date.now() < 5 * 60 * 1000 && tokens.refreshToken) {
    const e = await renew();
    if (e && e.fatal) return { tokens: null, result: { status: "signedout", message: e.message + ". Sign in again in Settings." } };
  }
  let res = await usageCall(svc, tokens);
  if (res.status === 401 && tokens.refreshToken) {
    const e = await renew();
    if (e) return { tokens: e.fatal ? null : tokens, result: e.fatal ? { status: "signedout", message: e.message + ". Sign in again in Settings." } : { status: "error", message: e.message } };
    res = await usageCall(svc, tokens);
  }
  if (res.status === 200 && res.json) {
    const parsed = svc === "claude" ? parseClaudeUsage(res.json) : parseCodexUsage(res.json, Date.now());
    return { tokens, result: { status: "ok", meters: parsed.meters, extra: parsed.extra, shape: redactShape(res.json), httpStatus: 200,
      message: parsed.meters.length ? null : "Connected, but no limits in the response." } };
  }
  return { tokens, result: { status: "error", httpStatus: res.status, retryAfter: res.retryAfter, net: !!res.net,
    message: res.status === 429 ? "Too many checks - slowing down." : errText(res), shape: res.json ? redactShape(res.json) : null } };
}

// ── encrypted store (Supabase RPC) ──
function validKey(k) { return typeof k === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(k); }
function ids(k) {
  return {
    id: crypto.createHash("sha256").update("usage-hub:id:" + k).digest("hex"),
    key: crypto.createHash("sha256").update("usage-hub:enc:" + k).digest(),
  };
}
function encrypt(key, obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64");
}
function decrypt(key, data) {
  const b = Buffer.from(data, "base64");
  const d = crypto.createDecipheriv("aes-256-gcm", key, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
}
function strongEtag(e) { return typeof e === "string" ? e.replace(/^W\//, "") : e; }

// One private blob per link: hubs/<id>.txt. Writes are conditional on the ETag we read
// (ifMatch), so two devices renewing a login at the same moment can't overwrite each other.
function blobStore() {
  const blob = require("@vercel/blob");
  return {
    async get(path) {
      // identity encoding: compressed responses come back with a weak ETag (W/"…"), which
      // conditional writes (If-Match) never accept. Strip "W/" as a fallback too.
      const r = await blob.get(path, { access: "private", useCache: false, headers: { "Accept-Encoding": "identity" } });
      if (!r || r.statusCode !== 200) return null;
      return { data: await new Response(r.stream).text(), etag: strongEtag(r.blob.etag) };
    },
    async put(path, data, etag) {
      try {
        const opts = { access: "private", addRandomSuffix: false, contentType: "text/plain" };
        if (etag) opts.ifMatch = etag; else opts.allowOverwrite = false;
        return (await blob.put(path, data, opts)).etag;
      } catch (e) {
        if (e instanceof blob.BlobPreconditionFailedError || /exist/i.test(String(e && e.message))) return null;
        throw e;
      }
    },
    async del(path) {
      try { await blob.del(path); } catch (e) { /* already gone */ }
    },
  };
}
// In-memory stand-in with the same conditional-write behaviour, for tests.
const MEM = new Map();
const MEM_STATS = { gets: 0, puts: 0 };
const memStore = {
  async get(path) {
    MEM_STATS.gets++;
    if (!MEM.has(path)) return null;
    const cur = MEM.get(path);
    return { data: cur.data, etag: strongEtag('W/"' + cur.etag + '"') }; // like Blob behind compression
  },
  async put(path, data, etag) {
    MEM_STATS.puts++;
    const cur = MEM.get(path);
    if (etag ? !cur || '"' + cur.etag + '"' !== etag : !!cur) return null;
    const next = { data, etag: crypto.randomBytes(8).toString("hex") };
    MEM.set(path, next);
    return next.etag;
  },
  async del(path) { MEM.delete(path); },
};
let STORE = null;
function store() { return STORE || (STORE = process.env.UH_TEST_STORE === "memory" ? memStore : blobStore()); }
function blobPath(h) { return "hubs/" + h.id + ".txt"; }

async function load(h) {
  const r = await store().get(blobPath(h));
  if (!r) return { state: {}, version: null };
  return { state: decrypt(h.key, r.data), version: r.etag };
}
// Short-lived records (e.g. a Spotify sign-in in progress), encrypted with their own key.
async function putRecord(path, key, obj) { return store().put(path, encrypt(key, obj), null); }
async function getRecord(path, key) {
  const r = await store().get(path);
  return r ? decrypt(key, r.data) : null;
}
async function delRecord(path) { return store().del(path); }

// Returns the new version, or null if someone else wrote first.
async function save(h, state, version) {
  return store().put(blobPath(h), encrypt(h.key, state), version);
}
// Read-modify-write with retries on conflicting writes from other devices.
async function update(h, fn) {
  for (let i = 0; i < 6; i++) {
    const cur = await load(h);
    const next = fn(cur.state);
    if (next === null) return cur;
    const v = await save(h, next, cur.version);
    if (v) return { state: next, version: v };
    await new Promise((r) => setTimeout(r, 120 + Math.random() * 300));
  }
  throw new Error("busy, try again");
}

module.exports = { MEM, MEM_STATS, strongEtag, putRecord, getRecord, delRecord, CLAUDE, CODEX, URLS, checkService, exchangeCode, tokensFrom, validKey, ids, encrypt, decrypt, load, save, update,
  parseClaudeUsage, parseCodexUsage, redactShape, errText, num };
