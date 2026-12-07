// /api/hub - the dashboard's only endpoint. POST {action, k, ...}
//   status  -> which services are signed in
//   usage   -> numbers for both services
//   report  -> usage plus response shapes (personal values hidden) for debugging
//   signin  -> {svc, code, state, verifier}: exchanges the sign-in code and saves the login
//   import  -> {svc, tokens}: moves a login that was saved on a phone into the link
//   signout -> removes the logins from the link
//   spotify_start {clientId, redirectUri} -> Spotify sign-in URL (the sign-in in progress is kept ~15 min)
//   spotify_finish {nonce, code}         -> called by /spotify-callback.html; saves the Spotify login
//   spotify_control {cmd: play|pause|next|prev}, spotify_disconnect
//   usage {spotify: true} also returns what's playing; {ag: true} also returns Antigravity numbers
//   ag_setup / ag_disconnect -> a key for the laptop helper (it can only send Antigravity numbers)
//   ag_push {t, data}        -> called by the laptop helper with that key (no link key)
//   prefs_save {data} / prefs_load -> the dashboard settings saved with the link (only when the user taps Save)
// Logins are never returned, logged, or stored unencrypted.
//
// Storage budget: Vercel Blob's free plan allows ~10k reads and ~2k writes a month. So the
// encrypted logins are kept in this server instance's memory between requests: storage is read
// on a cold start (and at most hourly), and written only when a login actually changes
// (sign-in, renewal, sign-out). Usage results are cached in memory, never stored.

const L = require("./_lib");
const S = require("./_spotify");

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
// link id -> { cache, at, inflight, nextAt }   (now playing, this instance only)
const SPOT = new Map();
const SPOT_TTL = TEST_TTL ? 300 : 4000;
const PENDING_MAX_AGE = 15 * 60 * 1000;
// Antigravity numbers from the laptop helper: memory only (pushed every minute, never stored)
const AG = new Map();      // link id -> { data, at }
const AGKEYS = new Map();  // helper key hash -> { k } (cached lookup; stored encrypted under agkeys/)
const AG_MIN_GAP = TEST_TTL ? 50 : 15 * 1000;
// Saving settings to the link is one storage write: at most one save per link every 10 s (this instance).
const PREFS_LAST = new Map();
const PREFS_GAP = TEST_TTL ? 50 : 10 * 1000;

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

// ── Spotify ──
async function renewSpotify(h, sp) {
  const used = sp.tokens.refreshToken;
  const r = await S.refresh(sp.clientId, used);
  if (r.status === 200 && r.json && r.json.access_token) {
    const tokens = S.tokensFrom(r.json, sp.tokens);
    const rec = await writeState(h, (st) => {
      if (!st.spotify || !st.spotify.tokens || st.spotify.tokens.refreshToken !== used) return null;
      st.spotify.tokens = tokens;
      return st;
    });
    return rec.state.spotify;
  }
  const fresh = await getState(h, true); // another server copy may have renewed it first
  const f = fresh.state.spotify;
  if (f && f.tokens && f.tokens.refreshToken !== used) return f;
  if (r.status === 400 || r.status === 401) {
    await writeState(h, (st) => {
      if (!st.spotify || !st.spotify.tokens || st.spotify.tokens.refreshToken !== used) return null;
      st.spotify.tokens = null;
      return st;
    });
    throw Object.assign(new Error("Spotify login ended. Connect Spotify again in Settings."), { signedOut: true });
  }
  throw new Error("Spotify login renewal failed: " + S.errText(r));
}
async function spotifySession(h) {
  const m = await getState(h, false);
  const sp = m.state.spotify;
  if (!sp || !sp.tokens) return null;
  if (sp.tokens.expiresAt - Date.now() > 60 * 1000) return sp;
  return renewSpotify(h, sp);
}
async function spotifyCall(h, method, path, body) {
  let sp = await spotifySession(h);
  if (!sp) return null;
  let r = await S.api(sp.tokens.accessToken, method, path, body);
  if (r.status === 401) {
    sp = await renewSpotify(h, sp);
    r = await S.api(sp.tokens.accessToken, method, path, body);
  }
  return r;
}
async function spotifyScopes(h) {
  const sp = (await getState(h, false)).state.spotify;
  const t = sp && sp.tokens;
  return { like: S.hasScope(t, "user-library-read") && S.hasScope(t, "user-library-modify"), recent: S.hasScope(t, "user-read-recently-played") };
}
function spotSlot(h) {
  let s = SPOT.get(h.id);
  if (!s) SPOT.set(h.id, (s = {}));
  return s;
}
async function spotifyNow(h, force) {
  const slot = spotSlot(h);
  if (slot.inflight) return slot.inflight;
  const now = Date.now();
  if (!force && slot.cache && now - slot.at < SPOT_TTL) return slot.cache;
  if (slot.nextAt && now < slot.nextAt) return Object.assign({}, slot.cache || { connected: true }, { error: "Spotify asked us to slow down" });
  slot.inflight = (async () => {
    try {
      const r = await spotifyCall(h, "GET", "/me/player?additional_types=episode");
      if (!r) return { connected: false };
      if (r.status === 429) {
        slot.nextAt = Date.now() + Math.min((r.retryAfter || 10) * 1000, 5 * 60 * 1000);
        return Object.assign({}, slot.cache || { connected: true }, { error: "Spotify asked us to slow down" });
      }
      if (r.status === 200 || r.status === 204) {
        const out = Object.assign({ connected: true, at: Date.now() }, S.parsePlayer(r));
        const sc = await spotifyScopes(h);
        out.canLike = sc.like;
        // liked? asked once per song, then remembered in memory
        if (sc.like && out.track && out.track.uri) {
          if (slot.likedUri !== out.track.uri) {
            const c = await spotifyCall(h, "GET", "/me/library/contains?uris=" + encodeURIComponent(out.track.uri));
            slot.likedUri = out.track.uri;
            slot.liked = c && c.status === 200 && Array.isArray(c.json) ? !!c.json[0] : null;
          }
          out.liked = slot.liked;
        }
        return out;
      }
      return Object.assign({ connected: true, playing: false, track: null }, slot.cache || {}, { error: S.errText(r) });
    } catch (e) {
      return { connected: !e.signedOut, error: String(e.message || e) };
    }
  })();
  try {
    slot.cache = await slot.inflight;
    slot.at = Date.now();
    return slot.cache;
  } finally {
    slot.inflight = null;
  }
}

// ── Antigravity laptop helper ──
const crypto = require("crypto");
function agIds(t) {
  return {
    hash: crypto.createHash("sha256").update("usage-hub:ag-id:" + t).digest("hex"),
    key: crypto.createHash("sha256").update("usage-hub:ag:" + t).digest(),
  };
}
function agPath(hash) { return "agkeys/" + hash + ".txt"; }
const clampNum = (v, lo, hi) => { const n = typeof v === "string" ? parseFloat(v) : v; return typeof n === "number" && isFinite(n) ? Math.min(hi, Math.max(lo, n)) : null; };
const shortStr = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]/g, "").slice(0, max) : "");
// Keep only quota numbers from the helper; anything else is dropped.
function cleanAg(d) {
  if (!d || typeof d !== "object") return null;
  const out = { running: d.running !== false, plan: shortStr(d.plan, 40), models: [], credits: null };
  if (Array.isArray(d.models)) {
    for (const m of d.models.slice(0, 30)) {
      if (!m || typeof m !== "object") continue;
      const remaining = clampNum(m.remaining, 0, 1);
      if (remaining === null) continue;
      let resetsAt = null;
      if (typeof m.resetTime === "string" || typeof m.resetTime === "number") {
        const n = typeof m.resetTime === "number" ? m.resetTime : Number(m.resetTime);
        const t = isFinite(n) && String(m.resetTime).trim() !== "" ? new Date(n > 1e12 ? n : n * 1000) : new Date(m.resetTime);
        if (!isNaN(t.getTime())) resetsAt = t.toISOString();
      }
      out.models.push({ label: shortStr(m.label, 60) || "Model", remaining, resetsAt, exhausted: m.exhausted === true || remaining === 0 });
    }
  }
  if (d.credits && typeof d.credits === "object") {
    const available = clampNum(d.credits.available, 0, 1e9), monthly = clampNum(d.credits.monthly, 0, 1e9);
    if (available !== null || monthly !== null) out.credits = { available, monthly };
  }
  return out;
}
function agView(state, h) {
  if (!state.ag || !state.ag.hash) return { connected: false };
  const a = AG.get(h.id), since = state.ag.at || 0;
  return a ? Object.assign({ connected: true, since, at: a.at }, a.data) : { connected: true, since, waiting: true };
}
async function agPush(req, res, b) {
  if (typeof b.t !== "string" || !/^[A-Za-z0-9_-]{32,128}$/.test(b.t)) return send(res, 400, { ok: false, error: "bad key" });
  const ids = agIds(b.t);
  let ent = AGKEYS.get(ids.hash);
  if (!ent) {
    let rec = null;
    try { rec = await L.getRecord(agPath(ids.hash), ids.key); } catch (e) { rec = null; }
    if (!rec || !L.validKey(rec.k)) return send(res, 403, { ok: false, error: "This helper key was disconnected. Set it up again in Settings." });
    ent = { k: rec.k };
    AGKEYS.set(ids.hash, ent);
  }
  const h = L.ids(ent.k);
  const st = (await getState(h, false)).state;
  if (!st.ag || st.ag.hash !== ids.hash) { AGKEYS.delete(ids.hash); return send(res, 403, { ok: false, error: "This helper key was disconnected. Set it up again in Settings." }); }
  const prev = AG.get(h.id);
  if (prev && Date.now() - prev.at < AG_MIN_GAP) return send(res, 200, { ok: true, skipped: true });
  const data = cleanAg(b.data);
  if (!data) return send(res, 400, { ok: false, error: "bad data" });
  if (!data.running && prev) { data.models = prev.data.models; data.plan = data.plan || prev.data.plan; data.credits = data.credits || prev.data.credits; }
  AG.set(h.id, { data, at: Date.now() });
  return send(res, 200, { ok: true, models: data.models.length });
}

function expectedRedirect(req) {
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return (process.env.UH_TEST_UPSTREAM ? "http://" : "https://") + host + "/spotify-callback.html";
}

async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });
  if (!sameOrigin(req)) return send(res, 403, { error: "forbidden" });
  let b;
  try { b = await readJson(req); } catch (e) { return send(res, 400, { error: "bad request" }); }
  if (b && b.action === "spotify_finish") return spotifyFinish(req, res, b);
  if (b && b.action === "ag_push") {
    try { return await agPush(req, res, b); } catch (e) { console.error("[hub] ag_push failed", e && e.name); return send(res, 503, { ok: false, error: "Server busy" }); }
  }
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
      return done(200, { claude: !!(state.claude && state.claude.tokens), codex: !!(state.codex && state.codex.tokens),
        spotify: !!(state.spotify && state.spotify.tokens), spotifyClientId: (state.spotify && state.spotify.clientId) || null,
        spotifyReconnect: !!(state.spotify && state.spotify.tokens && !S.hasScope(state.spotify.tokens, "user-library-modify")),
        agHelperKey: (state.ag && state.ag.key) || null, ag: agView(state, h), prefsAt: (state.prefs && state.prefs.at) || 0 });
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
      const out = { now: Date.now(), prefsAt: (state.prefs && state.prefs.at) || 0 };
      for (const svc of SVCS) {
        out[svc] = publicView(state[svc] && state[svc].tokens, usageSlot(h, svc), withShape);
        if (problems[svc] && !out[svc].message) out[svc].message = problems[svc];
      }
      if (b.spotify || b.action === "report") out.spotify = await spotifyNow(h, !!b.spotifyForce);
      if (b.ag || b.action === "report") out.antigravity = agView(state, h);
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
    if (b.action === "spotify_start") {
      if (!S.validClientId(b.clientId)) return done(200, { ok: false, error: "That doesn't look like a Spotify Client ID (32 letters and numbers)." });
      const redirectUri = expectedRedirect(req);
      const a = S.startAuth(b.clientId, redirectUri);
      const p = S.pendingIds(a.nonce);
      await L.putRecord(p.path, p.key, { k: b.k, verifier: a.verifier, clientId: b.clientId.trim(), redirectUri, at: Date.now() });
      return done(200, { ok: true, url: a.url });
    }
    if (b.action === "spotify_control") {
      const c = S.controlRequest(b);
      if (typeof c === "string") return done(400, { error: c });
      if (b.cmd === "like" && !(await spotifyScopes(h)).like) {
        return done(200, { ok: false, reconnect: true, error: "Reconnect Spotify once in Settings to use likes." });
      }
      let r;
      try { r = await spotifyCall(h, c[0], c[1], c[2]); } catch (e) { return done(200, { ok: false, error: String(e.message || e) }); }
      const slot = spotSlot(h);
      slot.at = 0; // show the change on the next poll
      if (!r) return done(200, { ok: false, error: "Spotify isn't connected. Open Settings." });
      if (r.status >= 200 && r.status < 300) {
        if (b.cmd === "like") { slot.likedUri = b.uri; slot.liked = !!b.on; }
        return done(200, { ok: true });
      }
      const reason = r.json && r.json.error && r.json.error.reason;
      if (r.status === 403 && reason === "PREMIUM_REQUIRED") return done(200, { ok: false, error: "Play, pause and skip need Spotify Premium." });
      if (r.status === 404) return done(200, { ok: false, error: "No active Spotify device. Start playing on your phone, laptop or speaker first." });
      return done(200, { ok: false, error: S.errText(r) });
    }
    if (b.action === "spotify_lists") {
      const sc = await spotifyScopes(h);
      let d, q, rp;
      try {
        [d, q, rp] = await Promise.all([
          spotifyCall(h, "GET", "/me/player/devices"),
          spotifyCall(h, "GET", "/me/player/queue"),
          sc.recent ? spotifyCall(h, "GET", "/me/player/recently-played?limit=20") : Promise.resolve(null),
        ]);
      } catch (e) { return done(200, { ok: false, error: String(e.message || e) }); }
      if (!d) return done(200, { ok: false, error: "Spotify isn't connected. Open Settings." });
      return done(200, { ok: true, canRecent: sc.recent,
        devices: d.status === 200 ? S.parseDevices(d.json) : [],
        queue: q && q.status === 200 ? S.parseQueue(q.json) : [],
        recent: rp && rp.status === 200 ? S.parseRecent(rp.json) : [] });
    }
    if (b.action === "ag_setup") {
      const cur = (await getState(h, true)).state.ag;
      if (cur && cur.key) return done(200, { ok: true, key: cur.key }); // already set up: same key
      const key = require("crypto").randomBytes(32).toString("base64url");
      const ids = agIds(key);
      await L.putRecord(agPath(ids.hash), ids.key, { k: b.k });
      await writeState(h, (st) => { st.ag = { hash: ids.hash, key, at: Date.now() }; return st; });
      AGKEYS.set(ids.hash, { k: b.k });
      return done(200, { ok: true, key });
    }
    if (b.action === "ag_disconnect") {
      const cur = (await getState(h, true)).state.ag;
      if (cur && cur.hash) { await L.delRecord(agPath(cur.hash)); AGKEYS.delete(cur.hash); }
      await writeState(h, (st) => { if (!st.ag) return null; delete st.ag; return st; });
      AG.delete(h.id);
      return done(200, { ok: true });
    }
    if (b.action === "prefs_save") {
      // Explicit only (the Save button in Settings): one storage write per save.
      if (!b.data || typeof b.data !== "object" || Array.isArray(b.data)) return done(400, { error: "bad settings" });
      const json = JSON.stringify(b.data);
      if (json.length > 16384) return done(200, { ok: false, error: "These settings are too big to save in the link." });
      if (Date.now() - (PREFS_LAST.get(h.id) || 0) < PREFS_GAP) return done(200, { ok: false, error: "Saved a moment ago. Try again in a few seconds." });
      PREFS_LAST.set(h.id, Date.now());
      if (PREFS_LAST.size > 5000) PREFS_LAST.clear();
      const at = Date.now();
      await writeState(h, (st) => { st.prefs = { data: JSON.parse(json), at }; return st; });
      return done(200, { ok: true, at });
    }
    if (b.action === "prefs_load") {
      const { state } = await getState(h, true);
      const p = state.prefs;
      return done(200, { ok: true, data: p ? p.data : null, at: p ? p.at : 0 });
    }
    if (b.action === "spotify_disconnect") {
      await writeState(h, (st) => { if (!st.spotify) return null; delete st.spotify; return st; });
      SPOT.delete(h.id);
      return done(200, { ok: true });
    }
    if (b.action === "signout") {
      const agCur = (await getState(h, true)).state.ag;
      if (agCur && agCur.hash) { await L.delRecord(agPath(agCur.hash)); AGKEYS.delete(agCur.hash); }
      // Logins go; the dashboard settings saved with the link stay.
      await writeState(h, (st) => {
        const keep = st.prefs ? { prefs: st.prefs } : {};
        return Object.keys(st).length === Object.keys(keep).length ? null : keep;
      });
      USAGE.delete(h.id);
      AG.delete(h.id);
      SPOT.delete(h.id);
      return done(200, { ok: true });
    }
    return done(400, { error: "unknown action" });
  } catch (e) {
    console.error("[hub] request failed", b.action, e && e.name, e && String(e.message).slice(0, 200));
    return done(503, { error: "Server error (" + (e && e.name) + "), retrying" });
  }
}

// Called by /spotify-callback.html (any browser): no link key; the sign-in in progress knows the link.
async function spotifyFinish(req, res, b) {
  const str = (v) => typeof v === "string" && v.length > 0 && v.length < 4096;
  if (!str(b.nonce) || !str(b.code)) return send(res, 400, { ok: false, error: "missing code" });
  const p = S.pendingIds(b.nonce);
  let rec;
  try { rec = await L.getRecord(p.path, p.key); } catch (e) { rec = null; }
  if (!rec || Date.now() - rec.at > PENDING_MAX_AGE) {
    await L.delRecord(p.path);
    return send(res, 200, { ok: false, error: "This Spotify sign-in expired. Tap Connect Spotify again." });
  }
  const r = await S.exchange(rec.clientId, b.code, rec.verifier, rec.redirectUri);
  await L.delRecord(p.path); // codes work once
  if (r.status !== 200 || !r.json || !r.json.access_token) {
    console.log("[hub] spotify_finish failed " + r.status);
    return send(res, 200, { ok: false, error: "Spotify sign-in failed: " + S.errText(r) });
  }
  const h = L.ids(rec.k);
  const tokens = S.tokensFrom(r.json, null);
  await writeState(h, (st) => { st.spotify = { clientId: rec.clientId, tokens }; return st; });
  SPOT.delete(h.id);
  console.log("[hub] spotify_finish link=" + h.id.slice(0, 6) + " ok");
  return send(res, 200, { ok: true });
}

module.exports = handler;
module.exports._memo = MEMO;
module.exports._usage = USAGE;
