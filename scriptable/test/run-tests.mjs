// Runs the pure helpers from usage-hub-test.js in Node (no Scriptable APIs needed).
// Usage: node scriptable/test/run-tests.mjs
import fs from "node:fs";
import vm from "node:vm";
import crypto from "node:crypto";
import assert from "node:assert/strict";

const src = fs.readFileSync(new URL("../usage-hub-test.js", import.meta.url), "utf8");
const lib = src.split("// ── entry ──")[0];
const ctx = { console, escape, decodeURIComponent, encodeURIComponent, UUID: { string: () => crypto.randomUUID() } };
vm.createContext(ctx);
vm.runInContext(lib + "\nthis.T={sha256,asciiBytes,base64urlEncode,base64urlDecodeToString,makePkce,randomHex,parseClaudePaste,parseCodexPaste,jwtPayload,codexAccountId,parseClaudeUsage,parseCodexUsage,redactShape,fmtDuration,backoffSeconds,windowLabel,queryString,parseQuery};", ctx);
const T = ctx.T;
let n = 0;
const plain = (x) => JSON.parse(JSON.stringify(x));
const eq = (a, b) => assert.deepEqual(plain(a), b);
const test = (name, fn) => { fn(); n++; console.log("ok -", name); };

test("sha256 matches node crypto", () => {
  for (const s of ["", "abc", "a".repeat(55), "a".repeat(56), "a".repeat(64), "x".repeat(1000)]) {
    const mine = Buffer.from(T.sha256(T.asciiBytes(s))).toString("hex");
    assert.equal(mine, crypto.createHash("sha256").update(s).digest("hex"));
  }
});
test("PKCE challenge = base64url(sha256(verifier)), RFC 7636 example", () => {
  const v = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  assert.equal(T.base64urlEncode(T.sha256(T.asciiBytes(v))), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  const p = T.makePkce(T.randomHex);
  assert.match(p.verifier, /^[0-9a-f]{64}$/);
  assert.equal(p.challenge, crypto.createHash("sha256").update(p.verifier).digest("base64url"));
});
test("base64url round trip incl. UTF-8", () => {
  for (const s of ["", "f", "fo", "foo", "foob", "{\"a\":\"é ✓\"}"]) {
    const enc = Buffer.from(s).toString("base64url");
    assert.equal(T.base64urlDecodeToString(enc), s);
    assert.equal(T.base64urlEncode([...Buffer.from(s)]), enc);
  }
});
test("Claude paste: CODE#STATE and URL", () => {
  eq({ ...T.parseClaudePaste("  abcDEF123_-xyz#state123456789  ") }, { code: "abcDEF123_-xyz", state: "state123456789" });
  eq({ ...T.parseClaudePaste("https://platform.claude.com/oauth/code/callback?code=C1&state=S1") }, { code: "C1", state: "S1" });
  assert.equal(T.parseClaudePaste(""), null);
});
test("Codex paste: callback URL, error", () => {
  eq({ ...T.parseCodexPaste("http://localhost:1455/auth/callback?code=ac_123&scope=openid&state=st") }, { code: "ac_123", state: "st" });
  assert.equal(T.parseCodexPaste("http://localhost:1455/auth/callback?error=access_denied").error, "access_denied");
  assert.equal(T.parseCodexPaste("hello"), null);
});
test("Codex account id from JWT", () => {
  const jwt = (o) => "h." + Buffer.from(JSON.stringify(o)).toString("base64url") + ".s";
  assert.equal(T.codexAccountId(jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acc-1" } }), null), "acc-1");
  assert.equal(T.codexAccountId("bad", jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acc-2" } })), "acc-2");
  assert.equal(T.codexAccountId(null, null), null);
});
test("Claude usage parse (fixture shape)", () => {
  const fx = JSON.parse(fs.readFileSync(new URL("../../fixtures/claude-usage.sample.json", import.meta.url), "utf8"));
  const r = T.parseClaudeUsage(fx, Date.parse("2026-11-28T17:00:00Z"));
  eq(r.meters.map((m) => [m.key, m.label, m.usedPercent]), [["five_hour", "5-hour", 34], ["seven_day", "Weekly", 12], ["seven_day_opus", "Weekly · Opus", 20]]);
  assert.equal(r.meters[0].resetsAt, "2026-11-28T21:00:00.000Z");
  assert.equal(r.extra.extraUsageEnabled, false);
  eq([...T.parseClaudeUsage({ five_hour: null, seven_day: null }, 0).meters], []);
  assert.equal(T.parseClaudeUsage({ seven_day_new_thing: { utilization: 5 } }, 0).meters[0].label, "Weekly · New Thing");
});
test("Codex wham/usage parse", () => {
  const now = Date.parse("2026-11-28T17:00:00Z");
  const s = now / 1000;
  const r = T.parseCodexUsage({
    plan_type: "go",
    rate_limit: { allowed: true, limit_reached: false,
      primary_window: { used_percent: 20, limit_window_seconds: 18000, reset_after_seconds: 3600, reset_at: s + 3600 },
      secondary_window: { used_percent: 41, limit_window_seconds: 604800, reset_after_seconds: 86400, reset_at: s + 86400 } },
    additional_rate_limits: [{ limit_name: "codex_other", rate_limit: { primary_window: { used_percent: 70, limit_window_seconds: 18000, reset_at: s + 60 } } }],
    credits: { has_credits: false, unlimited: false, balance: null },
  }, now);
  eq(r.meters.map((m) => [m.label, m.usedPercent]), [["5-hour", 20], ["Weekly", 41], ["Codex Other · 5-hour", 70]]);
  assert.equal(r.meters[0].resetsAt, "2026-11-28T18:00:00.000Z");
  assert.equal(r.extra.plan, "go");
});
test("Codex: reset in the past -> 0%, legacy fields, missing windows", () => {
  const now = Date.parse("2026-11-28T17:00:00Z");
  const r = T.parseCodexUsage({ rate_limit: { primary_window: { used_percent: 90, limit_window_seconds: 18000, reset_at: now / 1000 - 10 }, secondary_window: null } }, now);
  assert.equal(r.meters.length, 1);
  assert.equal(r.meters[0].usedPercent, 0);
  assert.equal(r.meters[0].note, "reset since last check");
  const legacy = T.parseCodexUsage({ rate_limits: { primary: { used_percent: 22, window_minutes: 300, resets_in_seconds: 9000 } } }, now);
  assert.equal(legacy.meters[0].label, "5-hour");
  assert.equal(legacy.meters[0].resetsAt, "2026-11-28T19:30:00.000Z");
  assert.equal(T.parseCodexUsage({}, now).meters.length, 0);
  assert.equal(T.parseCodexUsage(null, now).meters.length, 0);
});
test("redactShape hides personal/secret values", () => {
  const r = T.redactShape({ email: "a@b.com", user_id: "user-abc", plan_type: "go", access_token: "x", n: 5, at: "2026-11-28T21:00:00+00:00", blob: "A".repeat(40), nested: [{ account_id: "acc" }] });
  assert.equal(r.email, "<hidden>"); assert.equal(r.user_id, "<hidden>"); assert.equal(r.access_token, "<hidden>");
  assert.equal(r.plan_type, "go"); assert.equal(r.n, 5); assert.equal(r.at, "2026-11-28T21:00:00+00:00");
  assert.equal(r.blob, "<text, 40 chars>"); assert.equal(r.nested[0].account_id, "<hidden>");
});
test("window labels, durations, backoff", () => {
  assert.equal(T.windowLabel(18000), "5-hour"); assert.equal(T.windowLabel(604800), "Weekly"); assert.equal(T.windowLabel(86400), "1-day"); assert.equal(T.windowLabel(7200), "2-hour");
  assert.equal(T.fmtDuration(3723000), "1h 2m"); assert.equal(T.fmtDuration(90061000), "1d 1h"); assert.equal(T.fmtDuration(5000), "5s");
  assert.equal(T.backoffSeconds(120, 0, null, 900), 120); assert.equal(T.backoffSeconds(120, 3, null, 900), 900); assert.equal(T.backoffSeconds(120, 0, 471, 900), 471);
});
test("authorize URL query encoding", () => {
  const q = T.queryString({ scope: "user:profile user:inference", redirect_uri: "https://platform.claude.com/oauth/code/callback" });
  assert.equal(q, "scope=user%3Aprofile%20user%3Ainference&redirect_uri=https%3A%2F%2Fplatform.claude.com%2Foauth%2Fcode%2Fcallback");
  eq({ ...T.parseQuery(q) }, { scope: "user:profile user:inference", redirect_uri: "https://platform.claude.com/oauth/code/callback" });
});
console.log(`\n${n} tests passed`);
