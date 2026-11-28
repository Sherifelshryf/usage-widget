// End-to-end test of the web app: real browser (iPhone-sized), local copy of the site + relay,
// and fake Claude/ChatGPT servers. Run: node web-tests/e2e.cjs
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const SITE = path.join(__dirname, "..", "site");
const jwt = (o) => "h." + Buffer.from(JSON.stringify(o)).toString("base64url") + ".s";
const calls = [];
let claudeUsage401 = true, codexFirst429 = true;

const upstream = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    calls.push({ path: req.url, body, headers: req.headers });
    const send = (code, o) => { res.writeHead(code, { "Content-Type": "application/json", ...(code === 429 ? { "Retry-After": "60" } : {}) }); res.end(JSON.stringify(o)); };
    if (req.url === "/claude/token") {
      const j = JSON.parse(body);
      if (j.grant_type === "authorization_code") { assert.equal(j.code, "CLAUDECODE"); assert.ok(j.code_verifier); return send(200, { access_token: "ca1", refresh_token: "cr1", expires_in: 28800 }); }
      assert.equal(j.refresh_token, "cr1"); return send(200, { access_token: "ca2", refresh_token: "cr2", expires_in: 28800 });
    }
    if (req.url === "/claude/usage") {
      if (claudeUsage401) { claudeUsage401 = false; return send(401, { error: { message: "expired" } }); }
      assert.equal(req.headers.authorization, "Bearer ca2"); assert.equal(req.headers["anthropic-beta"], "oauth-2025-04-20");
      return send(200, { five_hour: { utilization: 19, resets_at: new Date(Date.now() + 8.8e6).toISOString() }, seven_day: { utilization: 46, resets_at: new Date(Date.now() + 1.8e8).toISOString() } });
    }
    if (req.url === "/codex/token") {
      const f = new URLSearchParams(body); assert.equal(f.get("code"), "CODEXCODE"); assert.equal(f.get("redirect_uri"), "http://localhost:1455/auth/callback");
      return send(200, { access_token: jwt({ exp: Date.now() / 1000 + 9e5 }), refresh_token: "xr1", id_token: jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "acc-9" } }) });
    }
    if (req.url === "/codex/usage") {
      assert.equal(req.headers["chatgpt-account-id"], "acc-9");
      if (codexFirst429) { codexFirst429 = false; return send(429, { detail: "slow down" }); }
      return send(200, { plan_type: "go", rate_limit: { primary_window: { used_percent: 2, limit_window_seconds: 2592000, reset_at: Math.floor(Date.now() / 1000) + 2.58e6 } } });
    }
    send(404, {});
  });
});

async function main() {
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  process.env.UH_TEST_UPSTREAM = "http://127.0.0.1:" + upstream.address().port;
  const relay = require(path.join(SITE, "api", "relay.js"));
  const types = { ".html": "text/html", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" };
  const site = http.createServer((req, res) => {
    const u = req.url.split("?")[0];
    if (u === "/api/relay") return relay(req, res);
    const f = path.join(SITE, u === "/" ? "index.html" : u);
    if (!f.startsWith(SITE) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": types[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  // crypto.subtle needs a secure context: localhost counts
  const base = "http://localhost:" + site.address().port;

  // relay rejects other sites and unknown destinations
  const bad = await fetch(base + "/api/relay", { method: "POST", headers: { Origin: "https://evil.example", "Content-Type": "application/json" }, body: "{}" });
  assert.equal(bad.status, 403);
  const unk = await fetch(base + "/api/relay", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target: "x" }) });
  assert.equal(unk.status, 400);
  const wrongClient = await fetch(base + "/api/relay", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: "claude_token", payload: { body: { grant_type: "refresh_token", refresh_token: "r", client_id: "someone-else" } } }) });
  assert.equal(wrongClient.status, 400);

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 2 });
  const errors = []; page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/");
  await page.waitForSelector(".welcome");
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + "/web-welcome.png" });

  await page.goto(base + "/setup.html");
  await page.waitForFunction(() => document.getElementById("go-claude").getAttribute("aria-disabled") === "false" && document.getElementById("go-codex").getAttribute("aria-disabled") === "false");
  const claudeUrl = new URL(await page.getAttribute("#go-claude", "href"));
  assert.equal(claudeUrl.origin + claudeUrl.pathname, "https://claude.com/cai/oauth/authorize");
  assert.equal(claudeUrl.searchParams.get("redirect_uri"), "https://platform.claude.com/oauth/code/callback");
  assert.equal(claudeUrl.searchParams.get("code_challenge_method"), "S256");
  // reload keeps the same pending sign-in (iOS reloads Home Screen apps when you switch back)
  await page.reload();
  await page.waitForFunction(() => document.getElementById("go-claude").getAttribute("aria-disabled") === "false");
  assert.equal(new URL(await page.getAttribute("#go-claude", "href")).searchParams.get("state"), claudeUrl.searchParams.get("state"));
  // wrong state is refused
  await page.fill("#in-claude", "CLAUDECODE#wrong"); await page.click("#save-claude");
  await page.waitForSelector("#fl-claude.err"); assert.match(await page.textContent("#fl-claude"), /older sign-in/);
  await page.fill("#in-claude", "CLAUDECODE#" + claudeUrl.searchParams.get("state")); await page.click("#save-claude");
  await page.waitForSelector("#fl-claude.ok");
  const codexUrl = new URL(await page.getAttribute("#go-codex", "href"));
  assert.equal(codexUrl.searchParams.get("redirect_uri"), "http://localhost:1455/auth/callback");
  await page.fill("#in-codex", "http://localhost:1455/auth/callback?code=CODEXCODE&scope=openid&state=" + codexUrl.searchParams.get("state"));
  await page.click("#save-codex"); await page.waitForSelector("#fl-codex.ok");
  assert.match(await page.textContent("#st-codex"), /Signed in/);

  await page.goto(base + "/");
  await page.waitForFunction(() => document.querySelectorAll("#claude .pct").length === 2, null, { timeout: 15000 });
  const claudePcts = await page.$$eval("#claude .pct", (e) => e.map((x) => x.textContent));
  assert.deepEqual(claudePcts, ["81%", "54%"]);
  assert.match(await page.textContent("#claude .lbl"), /5-hour left/);
  // codex first answered 429 -> shows backing off, not signed out
  const codexText = await page.textContent("#codex");
  assert.ok(/Too many checks|Checking/.test(codexText), codexText);
  // stored tokens rotated after the 401 renewal
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("uh.claude")).refreshToken);
  assert.equal(stored, "cr2");
  // no token ever rendered into the page
  const html = await page.content();
  for (const s of ["ca1", "ca2", "cr1", "cr2", "xr1", "acc-9"]) assert.ok(!html.includes(">" + s + "<") && !html.includes('"' + s + '"'), s);
  // codex retry after backoff: fast-forward its schedule
  await page.evaluate(() => { const l = JSON.parse(localStorage.getItem("uh.last")); return l; });
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll("#codex .pct").length === 1, null, { timeout: 15000 });
  assert.deepEqual(await page.$$eval("#codex .pct", (e) => e.map((x) => x.textContent)), ["98%"]);
  assert.match(await page.textContent("#codex .lbl"), /30-day left/);
  if (process.env.SHOT_DIR) await page.screenshot({ path: process.env.SHOT_DIR + "/web-dashboard.png" });
  assert.deepEqual(errors, []);
  await browser.close(); site.close(); upstream.close();
  console.log("e2e OK (" + calls.length + " upstream calls)");
}
main().catch((e) => { console.error(e); process.exit(1); });
