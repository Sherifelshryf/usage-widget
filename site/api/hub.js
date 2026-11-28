// /api/hub - the dashboard's only endpoint. POST {action, k, ...}
//   status  -> which services are signed in
//   usage   -> numbers for both services
//   report  -> usage plus response shapes (personal values hidden) for debugging
//   signin  -> {svc, code, state, verifier}: exchanges the sign-in code and saves the login
//   import  -> {svc, tokens}: moves a login that was saved on a phone into the link
//   signout -> removes the logins from the link
// Logins are never returned, logged, or stored unencrypted.
//
// Storage budget: Vercel Blob's free plan allows ~10k reads and ~2k writes a month. So the
// encrypted logins are kept in this server instance's memory between requests: storage is read
// on a cold start (and at most hourly), and written only when a login actually changes
// (sign-in, renewal, sign-out). Usage results are cached in memory, never stored.

const L = require("./_lib");

const TEST_TTL = Number(process.env.UH_TEST_TTL_MS) || 0; // tests only
const TTL = { claude: TEST_TTL || 110 * 1000, codex: TEST_TTL || 55 * 1000 };
const FORCE_MIN = TEST_TTL || 30 * 1000;
const MAX_BACKOFF = 15 * 60 * 1000;
const MEMO_MAX_AGE = Number(process.env.UH_TEST_MEMO_MS) || 60 * 60 * 1000;
const SVCS = ["claude", "codex"];

// link id -> { state, version, at }   (decrypted logins, this instance only)
const MEMO = new Map();
// link id -> { claude: {cache, at, failures, nextAt, inflight}, codex: {...} }
const USAGE = new Map();

async function getState(h, fresh) {
  const m = MEMO.get(h.id);
  if (m && !fresh && Date.now() - m.at < MEMO_MAX_AGE) return m;
  const cur = await L.load(h);
  const rec = { state: cur.state, version: cur.version, at: Date.now() };
  MEMO.set(h.id, rec);
  return rec;
}
// Conditional write (ETag): on conflict, re-read and apply again.
async function writeState(h, fn) {
  for (let i = 0; i < 5; i++) {
    const m = await getState(h, i > 0);
    const next = fn(JSON.parse(JSON.stringify(m.state)));
    if (next === null) return m;
    const v = await L.save(h, next, m.version);
    if (v) {
      const rec = { state: next, version: v, at: Date.now() };
      MEMO.set(h.id, rec);
      return rec;
    }
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 250));
  }
  throw new Error("busy, try again");
}

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return origin === "https://" + host || (!!process.env.UH_TEST_UPSTREAM && origin === "http://" + host);
}
async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") return JSON.parse(req.body);
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 65536) throw new Error("too large");
  }
  return JSON.parse(raw || "{}");
}

function usageSlot(h, svc) {
  let u = USAGE.get(h.id);
  if (!u) USAGE.set(h.id, (u = { claude: {}, codex: {} }));
  return u[svc];
}

// What the page may see about one service (never tokens).
function publicView(tokens, slot, withShape) {
  const c = slot.cache || {};
  if (!tokens) return { status: "signedout", message: (c.status === "signedout" && c.message) || "Not signed in.", meters: [] };
  const out = { status: c.status || "checking", meters: c.meters || [], okAt: c.okAt || null, message: c.message || null, net: !!c.net };
  if (withShape) {
    out.shape = c.shape || null; out.httpStatus = c.httpStatus; out.extra = c.extra || {};
    out.tokenExpiresIn = tokens.expiresAt ? tokens.expiresAt - Date.now() : null;
  }
  return out;
}

async function checkOnce(h, svc, tokens) {
  const usedRefresh = tokens.refreshToken;
  let out;
  try {
    out = await L.checkService(svc, tokens);
  } catch (e) {
    console.error("[hub] check failed", svc, e && e.name, e && String(e.message).slice(0, 200));
    return { tokens, result: { status: "error", message: "Server error while checking (" + (e && e.name) + ")" } };
  }
  // Renewal failed for good? Another server copy may have renewed it first: re-read and retry once.
  if (out.result.status === "signedout") {
    const fresh = await getState(h, true);
    const t = fresh.state[svc] && fresh.state[svc].tokens;
    if (t && t.refreshToken !== usedRefresh) {
      out = await L.checkService(svc, t);
      if (out.result.status !== "signedout") return { tokens: t === out.tokens ? null : out.tokens, base: t, result: out.result };
    }
  }
  return { tokens: out.tokens === tokens ? null : out.tokens, base: tokens, result: out.result };
}

async function refreshOne(h, svc, force) {
  const m = await getState(h, false);
  const tokens = m.state[svc] && m.state[svc].tokens;
  if (!tokens) return;
  const slot = usageSlot(h, svc);
  if (slot.inflight) return slot.inflight; // another device asked at the same moment: share its check
  const now = Date.now();
  const fresh = slot.cache && slot.at && now - slot.at < (force ? FORCE_MIN : TTL[svc]);
  if (fresh || (slot.nextAt && now < slot.nextAt)) return;
  slot.inflight = (async () => {
    const out = await checkOnce(h, svc, tokens);
    const r = out.result;
    // Persist only when the login itself changed (renewed or ended).
    if (out.tokens || r.status === "signedout") {
      const used = (out.base || tokens).refreshToken;
      await writeState(h, (st) => {
        const s = st[svc] || {};
        if (!s.tokens || s.tokens.refreshToken !== used) return null; // someone else changed it meanwhile
        s.tokens = r.status === "signedout" ? null : out.tokens;
        st[svc] = s;
        return st;
      });
    }
    const prev = slot.cache || {};
    if (r.status === "ok") {
      slot.cache = { status: "ok", meters: r.meters, extra: r.extra, shape: r.shape, httpStatus: 200, okAt: Date.now(), message: r.message };
      slot.failures = 0; slot.nextAt = 0;
    } else {
      slot.cache = { status: r.status, meters: r.status === "signedout" ? [] : prev.meters || [], okAt: prev.okAt || null,
        message: r.message, net: !!r.net, shape: r.shape || prev.shape, httpStatus: r.httpStatus };
      if (r.status !== "signedout") {
        slot.failures = (slot.failures || 0) + 1;
        const base = TTL[svc] * Math.pow(2, slot.failures - 1);
        const ra = r.retryAfter ? r.retryAfter * 1000 : 0;
        slot.nextAt = Date.now() + Math.min(Math.max(base, ra), MAX_BACKOFF);
      }
    }
    slot.at = Date.now();
  })();
  try { await slot.inflight; } finally { slot.inflight = null; }
}

function validTokens(svc, t) {
  if (!t || typeof t !== "object") return null;
  const s = (v, max) => (typeof v === "string" && v.length > 0 && v.length <= (max || 8192) ? v : null);
  if (!s(t.accessToken) || !s(t.refreshToken)) return null;
  const out = { accessToken: t.accessToken, refreshToken: t.refreshToken, expiresAt: L.num(t.expiresAt) || 0 };
  if (svc === "claude") out.scope = s(t.scope, 500) || L.CLAUDE.scope;
  else out.accountId = s(t.accountId, 200) || null;
  return out;
}

async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });
  if (!sameOrigin(req)) return send(res, 403, { error: "forbidden" });
  let b;
  try { b = await readJson(req); } catch (e) { return send(res, 400, { error: "bad request" }); }
  if (!b || !L.validKey(b.k)) return send(res, 400, { error: "This link is missing its key. Open the full link again." });
  const h = L.ids(b.k);
  const t0 = Date.now();
  const tag = h.id.slice(0, 6); // short, non-secret label to tell links apart in logs
  const done = (code, obj) => {
    if (b.action !== "usage" || code !== 200 || (obj.claude && obj.claude.status !== "ok") || (obj.codex && obj.codex.status !== "ok")) {
      const st = obj && obj.claude ? " claude=" + obj.claude.status + " codex=" + obj.codex.status : obj && obj.ok !== undefined ? " ok=" + obj.ok : "";
      console.log("[hub] " + b.action + " link=" + tag + " " + code + " " + (Date.now() - t0) + "ms" + st);
    }
    return send(res, code, obj);
  };
  try {
    if (b.action === "status") {
      const { state } = await getState(h, true);
      return done(200, { claude: !!(state.claude && state.claude.tokens), codex: !!(state.codex && state.codex.tokens) });
    }
    if (b.action === "usage" || b.action === "report") {
      const problems = {};
      for (const svc of SVCS) {
        try { await refreshOne(h, svc, !!b.force || b.action === "report"); }
        catch (e) {
          console.error("[hub] refresh failed", svc, e && e.name, e && String(e.message).slice(0, 200));
          problems[svc] = "Server error: " + (e && e.name);
        }
      }
      const { state } = await getState(h, false);
      const withShape = b.action === "report";
      const out = { now: Date.now() };
      for (const svc of SVCS) {
        out[svc] = publicView(state[svc] && state[svc].tokens, usageSlot(h, svc), withShape);
        if (problems[svc] && !out[svc].message) out[svc].message = problems[svc];
      }
      return done(200, out);
    }
    if (b.action === "signin" || b.action === "import") {
      const svc = b.svc;
      if (SVCS.indexOf(svc) < 0) return done(400, { error: "unknown service" });
      let tokens;
      if (b.action === "signin") {
        const str = (v) => typeof v === "string" && v.length > 0 && v.length < 4096;
        if (!str(b.code) || !str(b.verifier)) return done(400, { error: "missing code" });
        const r = await L.exchangeCode(svc, b.code, b.state || "", b.verifier);
        if (r.status !== 200 || !r.json || !r.json.access_token) {
          return done(200, { ok: false, error: (svc === "claude" ? "Claude" : "ChatGPT") + " sign-in failed: " + L.errText(r) });
        }
        tokens = L.tokensFrom(svc, r.json, null);
      } else {
        tokens = validTokens(svc, b.tokens);
        if (!tokens) return done(400, { error: "invalid login" });
      }
      await writeState(h, (st) => { st[svc] = { tokens }; return st; });
      USAGE.delete(h.id);
      return done(200, { ok: true });
    }
    if (b.action === "signout") {
      await writeState(h, (st) => (Object.keys(st).length ? {} : null));
      USAGE.delete(h.id);
      return done(200, { ok: true });
    }
    return done(400, { error: "unknown action" });
  } catch (e) {
    console.error("[hub] request failed", b.action, e && e.name, e && String(e.message).slice(0, 200));
    return done(503, { error: "Server error (" + (e && e.name) + "), retrying" });
  }
}

module.exports = handler;
module.exports._memo = MEMO;
module.exports._usage = USAGE;
