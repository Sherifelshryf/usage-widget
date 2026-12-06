// Spotify for /api/hub (Authorization Code + PKCE with the user's own Spotify app; no client secret).
// The login is stored with the link (encrypted), like the Claude and ChatGPT logins.

const crypto = require("crypto");

function upstream(name, real) {
  const t = process.env.UH_TEST_UPSTREAM;
  return t ? t.replace(/\/$/, "") + "/" + name : real;
}
const URLS = {
  authorize: "https://accounts.spotify.com/authorize",
  token: () => upstream("spotify/token", "https://accounts.spotify.com/api/token"),
  api: () => upstream("spotify/api", "https://api.spotify.com/v1"),
};
const SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing user-library-read user-library-modify user-read-recently-played";
const UA = "usage-hub/2.2";

function b64url(buf) { return Buffer.from(buf).toString("base64url"); }
function num(v) { const n = typeof v === "string" ? parseFloat(v) : v; return typeof n === "number" && isFinite(n) ? n : null; }

async function http(url, init) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const r = await fetch(url, Object.assign({ redirect: "manual", signal: ctrl.signal }, init));
    const text = await r.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) {}
    return { status: r.status, json, text, retryAfter: num(r.headers.get("retry-after")) };
  } catch (e) {
    return { status: 0, json: null, text: "", net: true };
  } finally {
    clearTimeout(timer);
  }
}

function hasScope(tokens, scope) {
  return !!(tokens && typeof tokens.scope === "string" && tokens.scope.split(/\s+/).indexOf(scope) >= 0);
}
function validUri(u) { return typeof u === "string" && /^spotify:(track|episode):[A-Za-z0-9]{10,40}$/.test(u); }
function validDeviceId(d) { return typeof d === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(d); }

function validClientId(id) { return typeof id === "string" && /^[0-9a-f]{32}$/i.test(id.trim()); }

// Start a sign-in: returns {url, pending} where pending is stored server-side under the state nonce.
function startAuth(clientId, redirectUri) {
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash("sha256").update(verifier).digest());
  const nonce = b64url(crypto.randomBytes(24));
  const url = URLS.authorize + "?" + new URLSearchParams({
    client_id: clientId.trim(), response_type: "code", redirect_uri: redirectUri,
    code_challenge_method: "S256", code_challenge: challenge, state: nonce, scope: SCOPES,
  }).toString();
  return { url, nonce, verifier };
}
function pendingIds(nonce) {
  return {
    path: "pending/" + crypto.createHash("sha256").update("usage-hub:pending-id:" + nonce).digest("hex") + ".txt",
    key: crypto.createHash("sha256").update("usage-hub:pending:" + nonce).digest(),
  };
}

function tokensFrom(j, prev) {
  prev = prev || {};
  return { accessToken: j.access_token, refreshToken: j.refresh_token || prev.refreshToken,
    expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000,
    scope: typeof j.scope === "string" ? j.scope : prev.scope || "" };
}
function exchange(clientId, code, verifier, redirectUri) {
  return http(URLS.token(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
    body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: clientId, code_verifier: verifier }).toString() });
}
function refresh(clientId, refreshToken) {
  return http(URLS.token(), { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: clientId }).toString() });
}
function errText(res) {
  if (res.net) return "Couldn't reach Spotify";
  const j = res.json;
  let m = "";
  if (j) m = (j.error && (j.error.message || j.error_description || j.error)) || j.error_description || "";
  if (typeof m !== "string") m = "";
  return "HTTP " + res.status + (m ? " - " + m.slice(0, 140) : "");
}

// Normalize GET /me/player into what the page shows. Nothing personal beyond the track.
function parsePlayer(res) {
  if (res.status === 204 || (res.status === 200 && !res.json)) return { playing: false, track: null };
  const j = res.json || {};
  const it = j.item || null;
  let track = null;
  if (it) {
    const imgs = (it.album && it.album.images) || it.images || (it.show && it.show.images) || [];
    const sorted = imgs.slice().sort((a, b) => (num(a.width) || 0) - (num(b.width) || 0));
    const pick = sorted.find((i) => (num(i.width) || 0) >= 280) || sorted[sorted.length - 1] || null;
    const artists = Array.isArray(it.artists) ? it.artists.map((a) => a && a.name).filter(Boolean).join(", ")
      : it.show && it.show.name ? it.show.name : "";
    track = { name: String(it.name || ""), artists, album: String((it.album && it.album.name) || ""),
      image: pick && pick.url ? String(pick.url) : null, durationMs: num(it.duration_ms) || 0,
      uri: validUri(it.uri) ? it.uri : null, kind: it.type === "episode" ? "episode" : "track" };
  }
  const d = j.device || null;
  return { playing: !!j.is_playing, track, progressMs: num(j.progress_ms) || 0,
    shuffle: !!j.shuffle_state, repeat: ["off", "context", "track"].indexOf(j.repeat_state) >= 0 ? j.repeat_state : "off",
    device: d ? { name: String(d.name || ""), type: String(d.type || ""), volume: num(d.volume_percent),
      supportsVolume: !!d.supports_volume && num(d.volume_percent) !== null } : null };
}

// Small list entries for the queue / recently played panels.
function listItem(it) {
  if (!it || typeof it !== "object") return null;
  const imgs = (it.album && it.album.images) || it.images || (it.show && it.show.images) || [];
  const sorted = imgs.slice().sort((a, b) => (num(a.width) || 0) - (num(b.width) || 0));
  const pick = sorted.find((i) => (num(i.width) || 0) >= 60) || sorted[sorted.length - 1] || null;
  const artists = Array.isArray(it.artists) ? it.artists.map((a) => a && a.name).filter(Boolean).join(", ") : it.show && it.show.name ? it.show.name : "";
  return { name: String(it.name || ""), artists, image: pick && pick.url ? String(pick.url) : null, uri: validUri(it.uri) ? it.uri : null };
}
function parseDevices(j) {
  return ((j && j.devices) || []).filter((d) => d && validDeviceId(d.id) && !d.is_restricted)
    .map((d) => ({ id: d.id, name: String(d.name || ""), type: String(d.type || ""), active: !!d.is_active }));
}
function parseQueue(j) { return ((j && j.queue) || []).slice(0, 6).map(listItem).filter(Boolean); }
function parseRecent(j) {
  const seen = {}, out = [];
  for (const x of (j && j.items) || []) {
    const it = listItem(x && x.track);
    if (it && it.uri && !seen[it.uri]) { seen[it.uri] = 1; out.push(it); }
    if (out.length >= 10) break;
  }
  return out;
}

const CONTROL = {
  play: ["PUT", "/me/player/play"],
  pause: ["PUT", "/me/player/pause"],
  next: ["POST", "/me/player/next"],
  prev: ["POST", "/me/player/previous"],
};
function api(token, method, path, body) {
  const headers = { Authorization: "Bearer " + token, "User-Agent": UA, Accept: "application/json" };
  const init = { method, headers };
  if (body !== undefined) { headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
  else if (method !== "GET") headers["Content-Length"] = "0";
  return http(URLS.api() + path, init);
}

// Turns a page command into a Spotify request: [method, path, body?] or an error string.
function controlRequest(b) {
  const int = (v, min, max) => { const n = Math.round(num(v)); return isFinite(n) && n >= min && n <= max ? n : null; };
  switch (b && b.cmd) {
    case "play": return ["PUT", "/me/player/play"];
    case "pause": return ["PUT", "/me/player/pause"];
    case "next": return ["POST", "/me/player/next"];
    case "prev": return ["POST", "/me/player/previous"];
    case "seek": { const p = int(b.positionMs, 0, 24 * 3600 * 1000); return p === null ? "bad position" : ["PUT", "/me/player/seek?position_ms=" + p]; }
    case "shuffle": return ["PUT", "/me/player/shuffle?state=" + (b.state ? "true" : "false")];
    case "repeat": return ["off", "context", "track"].indexOf(b.state) >= 0 ? ["PUT", "/me/player/repeat?state=" + b.state] : "bad repeat";
    case "volume": { const v = int(b.percent, 0, 100); return v === null ? "bad volume" : ["PUT", "/me/player/volume?volume_percent=" + v]; }
    case "transfer": return validDeviceId(b.deviceId) ? ["PUT", "/me/player", { device_ids: [b.deviceId], play: true }] : "bad device";
    case "playUri": return validUri(b.uri) ? ["PUT", "/me/player/play", { uris: [b.uri] }] : "bad song";
    case "like": return validUri(b.uri) ? [b.on ? "PUT" : "DELETE", "/me/library?uris=" + encodeURIComponent(b.uri)] : "bad song";
    default: return "unknown command";
  }
}

module.exports = { URLS, SCOPES, hasScope, validUri, validDeviceId, validClientId, startAuth, pendingIds, exchange, refresh, tokensFrom, errText,
  parsePlayer, parseDevices, parseQueue, parseRecent, controlRequest, CONTROL, api };
