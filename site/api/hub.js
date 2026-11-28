// /api/hub - the dashboard's only endpoint. POST {action, k, ...}
//   status  -> which services are signed in
//   usage   -> numbers for both services (shared cache: at most one upstream check per service per TTL,
//              no matter how many devices have the link open)
//   report  -> usage plus response shapes (personal values hidden) for debugging
//   signin  -> {svc, code, state, verifier}: exchanges the sign-in code and saves the login
//   import  -> {svc, tokens}: moves a login that was saved on a phone into the link
//   signout -> removes both logins from the link
// Logins are never returned, logged, or stored unencrypted.

const L = require("./_lib");

const TEST_TTL = Number(process.env.UH_TEST_TTL_MS) || 0; // tests only
const TTL = { claude: TEST_TTL || 110 * 1000, codex: TEST_TTL || 55 * 1000 };
const FORCE_MIN = TEST_TTL || 30 * 1000;
const MAX_BACKOFF = 15 * 60 * 1000;
const SVCS = ["claude", "codex"];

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

// What the page may see about one service (never tokens).
function publicView(rec, withShape) {
  rec = rec || {};
  const c = rec.cache || {};
  if (!rec.tokens) return { status: "signedout", message: (c.status === "signedout" && c.message) || "Not signed in.", meters: [] };
  const out = { status: c.status || "checking", meters: c.meters || [], okAt: c.okAt || null, message: c.message || null, net: !!c.net };
  if (withShape) {
    out.shape = c.shape || null; out.httpStatus = c.httpStatus; out.extra = c.extra || {};
    out.tokenExpiresIn = rec.tokens.expiresAt ? rec.tokens.expiresAt - Date.now() : null;
  }
  return out;
}

async function refreshOne(h, svc, force) {
  const now = Date.now();
  let cur = await L.load(h);
  let rec = cur.state[svc] || {};
  if (!rec.tokens) return;
  const c = rec.cache;
  const fresh = c && c.at && now - c.at < (force ? FORCE_MIN : TTL[svc]);
  if (fresh || (rec.nextAt && now < rec.nextAt) || (rec.lock && rec.lock > now)) {
    if (!c) console.log("[hub] skip " + svc + " fresh=" + !!fresh + " nextAtIn=" + (rec.nextAt ? rec.nextAt - now : 0) + " lockIn=" + (rec.lock ? rec.lock - now : 0));
    return;
  }
  // take this service's lock so other devices reuse our result instead of calling again
  const locked = Object.assign({}, cur.state, { [svc]: Object.assign({}, rec, { lock: now + 25000 }) });
  const v = await L.save(h, locked, cur.version);
  if (!v) { console.log("[hub] lock conflict " + svc + " version=" + String(cur.version).slice(0, 12)); return; } // another device got there first
  const usedRefresh = rec.tokens.refreshToken;
  let out;
  try {
    out = await L.checkService(svc, rec.tokens);
  } catch (e) {
    console.error("[hub] check failed", svc, e && e.name, e && String(e.message).slice(0, 200));
    out = { tokens: rec.tokens, result: { status: "error", message: "Server error while checking (" + (e && e.name) + ")" } };
  }
  const r = out.result;
  await L.update(h, (state) => {
    const s = Object.assign({}, state[svc] || {});
    // save renewed logins, unless the user signed in again meanwhile
    if (!s.tokens || s.tokens.refreshToken === usedRefresh) s.tokens = out.tokens;
    const prev = s.cache || {};
    if (r.status === "ok") {
      s.cache = { status: "ok", meters: r.meters, extra: r.extra, shape: r.shape, httpStatus: 200, okAt: Date.now(), at: Date.now(), message: r.message };
      s.failures = 0; s.nextAt = 0;
    } else {
      s.cache = { status: r.status, meters: r.status === "signedout" ? [] : prev.meters || [], okAt: prev.okAt || null, at: Date.now(),
        message: r.message, net: !!r.net, shape: r.shape || prev.shape, httpStatus: r.httpStatus };
      if (r.status !== "signedout") {
        s.failures = (s.failures || 0) + 1;
        const base = TTL[svc] * Math.pow(2, s.failures - 1);
        const ra = r.retryAfter ? r.retryAfter * 1000 : 0;
        s.nextAt = Date.now() + Math.min(Math.max(base, ra), MAX_BACKOFF);
      }
    }
    s.lock = 0;
    return Object.assign({}, state, { [svc]: s });
  });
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
    const st = obj && obj.claude ? " claude=" + obj.claude.status + " codex=" + obj.codex.status : obj && obj.ok !== undefined ? " ok=" + obj.ok : "";
    console.log("[hub] " + b.action + " link=" + tag + " " + code + " " + (Date.now() - t0) + "ms" + st);
    return send(res, code, obj);
  };
  try {
    if (b.action === "status") {
      const { state } = await L.load(h);
      return done( 200, { claude: !!(state.claude && state.claude.tokens), codex: !!(state.codex && state.codex.tokens) });
    }
    if (b.action === "usage" || b.action === "report") {
      const problems = {};
      for (const svc of SVCS) {
        try { await refreshOne(h, svc, !!b.force || b.action === "report"); }
        catch (e) {
          console.error("[hub] refresh failed", svc, e && e.name, e && String(e.message).slice(0, 200));
          problems[svc] = "Server error: " + (e && e.name) + " " + (e && String(e.message).slice(0, 120));
        }
      }
      const { state } = await L.load(h);
      const withShape = b.action === "report";
      const out = { now: Date.now(), claude: publicView(state.claude, withShape), codex: publicView(state.codex, withShape) };
      for (const svc of SVCS) if (problems[svc] && !out[svc].message) out[svc].message = problems[svc];
      return done( 200, out);
    }
    if (b.action === "signin" || b.action === "import") {
      const svc = b.svc;
      if (SVCS.indexOf(svc) < 0) return done( 400, { error: "unknown service" });
      let tokens;
      if (b.action === "signin") {
        const str = (v) => typeof v === "string" && v.length > 0 && v.length < 4096;
        if (!str(b.code) || !str(b.verifier)) return done( 400, { error: "missing code" });
        const r = await L.exchangeCode(svc, b.code, b.state || "", b.verifier);
        if (r.status !== 200 || !r.json || !r.json.access_token) {
          return done( 200, { ok: false, error: (svc === "claude" ? "Claude" : "ChatGPT") + " sign-in failed: " + L.errText(r) });
        }
        tokens = L.tokensFrom(svc, r.json, null);
      } else {
        tokens = validTokens(svc, b.tokens);
        if (!tokens) return done( 400, { error: "invalid login" });
      }
      await L.update(h, (state) => Object.assign({}, state, { [svc]: { tokens, cache: null, failures: 0, nextAt: 0, lock: 0 } }));
      return done( 200, { ok: true });
    }
    if (b.action === "signout") {
      await L.update(h, (state) => (state.claude || state.codex ? {} : null));
      return done( 200, { ok: true });
    }
    return done( 400, { error: "unknown action" });
  } catch (e) {
    console.error("[hub] request failed", b.action, e && e.name, e && String(e.message).slice(0, 200));
    return done( 503, { error: "Server error (" + (e && e.name) + "), retrying" });
  }
}

module.exports = handler;
