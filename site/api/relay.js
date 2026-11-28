// Usage Hub relay (Vercel function).
//
// The dashboard runs in Safari on the phone. Browsers can't call Anthropic's or OpenAI's
// usage/login endpoints directly (CORS), so the page sends each request here and this
// function forwards it. It is a strict pass-through:
//   * only four fixed destinations (usage + login renewal for Claude and ChatGPT),
//   * only the two official client IDs and redirect addresses,
//   * nothing is stored and nothing is logged. Logins live only on the phone.

const UA = "usage-hub/1.0 (relay)";
const CLAUDE_CLIENT = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CODEX_CLIENT = "app_EMoamEEZ73f0CkXaXp7hrann";
const CLAUDE_REDIRECT = "https://platform.claude.com/oauth/code/callback";
const CODEX_REDIRECTS = ["http://localhost:1455/auth/callback", "http://127.0.0.1:1455/auth/callback"];

// Tests point these at a fake server; production uses the real hosts.
function base(name, real) {
  const t = process.env.UH_TEST_UPSTREAM;
  return t ? t.replace(/\/$/, "") + "/" + name : real;
}
const URLS = {
  claude_usage: () => base("claude/usage", "https://api.anthropic.com/api/oauth/usage"),
  claude_token: () => base("claude/token", "https://platform.claude.com/v1/oauth/token"),
  codex_usage: () => base("codex/usage", "https://chatgpt.com/backend-api/wham/usage"),
  codex_token: () => base("codex/token", "https://auth.openai.com/oauth/token"),
};

const TOKEN_KEYS = ["grant_type", "code", "state", "client_id", "redirect_uri", "code_verifier", "refresh_token", "scope"];

function str(v, max) {
  return typeof v === "string" && v.length > 0 && v.length <= (max || 8192) ? v : null;
}

function pickTokenBody(body, clientId, redirects) {
  if (!body || typeof body !== "object") return null;
  const out = {};
  for (const k of TOKEN_KEYS) if (str(body[k])) out[k] = body[k];
  if (out.client_id !== clientId) return null;
  if (out.grant_type === "authorization_code") {
    if (!out.code || !out.code_verifier || redirects.indexOf(out.redirect_uri) < 0) return null;
  } else if (out.grant_type === "refresh_token") {
    if (!out.refresh_token) return null;
  } else return null;
  return out;
}

// Returns {url, init} for an allowed request, or an error string.
function buildUpstream(target, p) {
  p = p || {};
  if (target === "claude_usage") {
    const token = str(p.token);
    if (!token) return "missing token";
    return { url: URLS.claude_usage(), init: { method: "GET", headers: {
      Authorization: "Bearer " + token, "anthropic-beta": "oauth-2025-04-20", "Content-Type": "application/json", "User-Agent": UA, Accept: "application/json" } } };
  }
  if (target === "codex_usage") {
    const token = str(p.token);
    if (!token) return "missing token";
    const h = { Authorization: "Bearer " + token, "User-Agent": UA, Accept: "application/json" };
    if (str(p.accountId, 200)) h["ChatGPT-Account-Id"] = p.accountId;
    return { url: URLS.codex_usage(), init: { method: "GET", headers: h } };
  }
  if (target === "claude_token") {
    const body = pickTokenBody(p.body, CLAUDE_CLIENT, [CLAUDE_REDIRECT]);
    if (!body) return "invalid token request";
    return { url: URLS.claude_token(), init: { method: "POST", body: JSON.stringify(body), headers: {
      "Content-Type": "application/json", "User-Agent": UA, Accept: "application/json" } } };
  }
  if (target === "codex_token") {
    const body = pickTokenBody(p.body, CODEX_CLIENT, CODEX_REDIRECTS);
    if (!body) return "invalid token request";
    const form = p.format === "form";
    return { url: URLS.codex_token(), init: { method: "POST",
      body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
      headers: { "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json", "User-Agent": UA, Accept: "application/json" } } };
  }
  return "unknown target";
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-origin GET-less fetches from Safari always send Origin on POST; tools without it get no CORS anyway
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  return origin === "https://" + host || (process.env.UH_TEST_UPSTREAM && origin === "http://" + host);
}

function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(obj));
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

async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "POST only" });
  if (!sameOrigin(req)) return send(res, 403, { error: "forbidden" });
  let input;
  try {
    input = await readJson(req);
  } catch (e) {
    return send(res, 400, { error: "bad request" });
  }
  const up = buildUpstream(input && input.target, input && input.payload);
  if (typeof up === "string") return send(res, 400, { error: up });
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const r = await fetch(up.url, Object.assign({}, up.init, { signal: ctrl.signal, redirect: "manual" }));
    const text = await r.text();
    return send(res, 200, { status: r.status, retryAfter: r.headers.get("retry-after"), body: text.slice(0, 200000) });
  } catch (e) {
    return send(res, 200, { status: 0, error: e && e.name === "AbortError" ? "timeout" : "network error" });
  } finally {
    clearTimeout(timer);
  }
}

module.exports = handler;
module.exports.buildUpstream = buildUpstream;
module.exports.pickTokenBody = pickTokenBody;
