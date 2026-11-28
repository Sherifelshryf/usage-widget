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
const SCOPES = "user-read-playback-state user-modify-playback-state user-read-currently-playing";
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
    expiresAt: Date.now() + (num(j.expires_in) || 3600) * 1000 };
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
      image: pick && pick.url ? String(pick.url) : null, durationMs: num(it.duration_ms) || 0 };
  }
  return { playing: !!j.is_playing, track, progressMs: num(j.progress_ms) || 0,
    device: j.device ? { name: String(j.device.name || ""), type: String(j.device.type || "") } : null };
}

const CONTROL = {
  play: ["PUT", "/me/player/play"],
  pause: ["PUT", "/me/player/pause"],
  next: ["POST", "/me/player/next"],
  prev: ["POST", "/me/player/previous"],
};
function api(token, method, path) {
  return http(URLS.api() + path, { method, headers: { Authorization: "Bearer " + token, "User-Agent": UA, Accept: "application/json",
    ...(method !== "GET" ? { "Content-Length": "0" } : {}) } });
}

module.exports = { URLS, SCOPES, validClientId, startAuth, pendingIds, exchange, refresh, tokensFrom, errText, parsePlayer, CONTROL, api };
