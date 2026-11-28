// End-to-end test: real browser, local copy of the site + /api/hub, in-memory encrypted store,
// fake Claude/ChatGPT servers. Simulates several devices sharing one link.
// Run: node web-tests/e2e.cjs   (set SHOT_DIR=... to save screenshots)
const http = require("http"), fs = require("fs"), path = require("path"), assert = require("assert");
const { chromium } = require("playwright");
const SITE = path.join(__dirname, "..", "site");
const jwt = (o) => "h." + Buffer.from(JSON.stringify(o)).toString("base64url") + ".s";
const SECRETS = ["fake-spotify-access-1", "fake-spotify-refresh-1", "fake-spotify-access-2", "fake-claude-access-one", "fake-claude-access-two", "fake-claude-refresh-one", "fake-claude-refresh-two", "fake-codex-refresh-one", "fake-legacy-access", "fake-legacy-refresh", "fake-account-nine"];
const count = {};
let codex429 = false;
const spotify = { calls: [], premium: true, playing: true };

const upstream = http.createServer((req, res) => {
  let body = ""; req.on("data", (c) => (body += c)); req.on("end", () => {
    count[req.url] = (count[req.url] || 0) + 1;
    const send = (code, o) => { res.writeHead(code, { "Content-Type": "application/json", ...(code === 429 ? { "Retry-After": "600" } : {}) }); res.end(JSON.stringify(o)); };
    if (req.url === "/claude/token") {
      const j = JSON.parse(body);
      if (j.grant_type === "authorization_code") { assert.equal(j.code, "CLAUDECODE"); assert.ok(j.code_verifier); return send(200, { access_token: "fake-claude-access-one", refresh_token: "fake-claude-refresh-one", expires_in: 28800 }); }
      if (j.refresh_token === "fake-claude-refresh-one") return send(200, { access_token: "fake-claude-access-two", refresh_token: "fake-claude-refresh-two", expires_in: 28800 });
      if (j.refresh_token === "fake-legacy-refresh") return send(200, { access_token: "fake-claude-access-two", refresh_token: "fake-claude-refresh-two", expires_in: 28800 });
      return send(400, { error: "invalid_grant" }); // a refresh token used twice
    }
    if (req.url === "/claude/usage") {
      const auth = req.headers.authorization;
      if (auth === "Bearer fake-claude-access-one" || auth === "Bearer fake-legacy-access") return send(401, { error: { message: "expired" } });
      assert.equal(auth, "Bearer fake-claude-access-two");
      return send(200, { five_hour: { utilization: 19, resets_at: new Date(Date.now() + 8.8e6).toISOString() }, seven_day: { utilization: 46, resets_at: new Date(Date.now() + 1.8e8).toISOString() } });
    }
    if (req.url === "/codex/token") {
      const f = new URLSearchParams(body); assert.equal(f.get("code"), "CODEXCODE"); assert.equal(f.get("redirect_uri"), "http://localhost:1455/auth/callback");
      return send(200, { access_token: jwt({ exp: Date.now() / 1000 + 9e5 }), refresh_token: "fake-codex-refresh-one", id_token: jwt({ "https://api.openai.com/auth": { chatgpt_account_id: "fake-account-nine" } }) });
    }
    if (req.url === "/spotify/token") {
      const f = new URLSearchParams(body);
      spotify.calls.push("token:" + f.get("grant_type"));
      if (f.get("grant_type") === "authorization_code") {
        assert.equal(f.get("code"), "SPCODE"); assert.equal(f.get("client_id"), "0123456789abcdef0123456789abcdef");
        assert.equal(require("crypto").createHash("sha256").update(f.get("code_verifier")).digest("base64url"), spotify.challenge);
        assert.equal(f.get("redirect_uri"), spotify.redirect);
        return send(200, { access_token: "fake-spotify-access-1", refresh_token: "fake-spotify-refresh-1", expires_in: 3600 });
      }
      return send(200, { access_token: "fake-spotify-access-2", expires_in: 3600 });
    }
    if (req.url.indexOf("/spotify/api/") === 0) {
      assert.match(req.headers.authorization, /^Bearer fake-spotify-access-/);
      const path = req.url.slice("/spotify/api".length).split("?")[0];
      spotify.calls.push(req.method + " " + path);
      if (req.method === "GET" && path === "/me/player") {
        return send(200, { is_playing: spotify.playing, progress_ms: 61000, device: { name: "Laptop", type: "Computer", id: "dev-secret-id" },
          item: { name: "Fake Song", duration_ms: 200000, artists: [{ name: "Fake Artist" }], album: { name: "Fake Album",
            images: [{ url: spotify.image, width: 640, height: 640 }, { url: spotify.image, width: 300, height: 300 }] } } });
      }
      if (!spotify.premium) return send(403, { error: { status: 403, message: "Player command failed: Premium required", reason: "PREMIUM_REQUIRED" } });
      if (path === "/me/player/pause") spotify.playing = false;
      if (path === "/me/player/play") spotify.playing = true;
      res.writeHead(204); return res.end();
    }
    if (req.url === "/codex/usage") {
      assert.equal(req.headers["chatgpt-account-id"], "fake-account-nine");
      if (codex429) return send(429, { detail: "slow down" });
      return send(200, { plan_type: "go", rate_limit: { primary_window: { used_percent: 2, limit_window_seconds: 2592000, reset_at: Math.floor(Date.now() / 1000) + 2.58e6 } } });
    }
    send(404, {});
  });
});

async function main() {
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  process.env.UH_TEST_UPSTREAM = "http://127.0.0.1:" + upstream.address().port;
  process.env.UH_TEST_STORE = "memory";
  process.env.UH_TEST_TTL_MS = "1500";
  const hub = require(path.join(SITE, "api", "hub.js"));
  const L = require(path.join(SITE, "api", "_lib.js"));
  const types = { ".html": "text/html", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" };
  const site = http.createServer((req, res) => {
    const u = req.url.split("?")[0];
    if (u === "/api/hub") return hub(req, res);
    const f = path.join(SITE, u === "/" ? "index.html" : u);
    if (!f.startsWith(SITE) || u.startsWith("/api") || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": types[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = "http://localhost:" + site.address().port; // localhost = secure context for crypto.subtle
  const api = (body, headers) => fetch(base + "/api/hub", { method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, headers || {}), body: JSON.stringify(body) });

  assert.equal((await api({ action: "status" }, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await api({ action: "status" })).status, 400); // no key
  assert.equal((await api({ action: "status", k: "short" })).status, 400);

  const browser = await chromium.launch();
  const responses = [];
  const device = async () => {
    const ctx = await browser.newContext({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    page.errors = []; page.on("pageerror", (e) => page.errors.push(e.message));
    page.on("response", async (r) => { if (r.url().includes("/api/hub")) { try { responses.push(await r.text()); } catch (e) {} } });
    return page;
  };

  // ── Device A: first visit, create link, sign in to both ──
  const A = await device();
  await A.goto(base + "/");
  await A.waitForSelector(".welcome");
  await A.click(".welcome a");
  await A.waitForSelector("#create");
  await A.click("#create");
  await A.waitForSelector("#has-link:not([hidden])");
  const link = (await A.textContent("#link")).trim();
  assert.match(link, /\/\?k=[A-Za-z0-9_-]{43}$/);
  await A.waitForFunction(() => document.getElementById("go-claude").getAttribute("aria-disabled") === "false" && document.getElementById("go-codex").getAttribute("aria-disabled") === "false");
  const cState = new URL(await A.getAttribute("#go-claude", "href")).searchParams.get("state");
  await A.fill("#in-claude", "CLAUDECODE#wrong"); await A.click("#save-claude");
  await A.waitForSelector("#fl-claude.err");
  await A.fill("#in-claude", "CLAUDECODE#" + cState); await A.click("#save-claude");
  await A.waitForSelector("#fl-claude.ok");
  const xState = new URL(await A.getAttribute("#go-codex", "href")).searchParams.get("state");
  await A.fill("#in-codex", "http://localhost:1455/auth/callback?code=CODEXCODE&scope=openid&state=" + xState); await A.click("#save-codex");
  await A.waitForSelector("#fl-codex.ok");
  await A.waitForFunction(() => /Signed in/.test(document.getElementById("st-claude").textContent) && /Signed in/.test(document.getElementById("st-codex").textContent));

  await A.click("#open-dash");
  await A.waitForFunction(() => document.querySelectorAll("#claude .pct").length === 2 && document.querySelectorAll("#codex .pct").length === 1, null, { timeout: 15000 });
  assert.deepEqual(await A.$$eval("#claude .pct", (e) => e.map((x) => x.textContent)), ["81%", "54%"]);
  assert.deepEqual(await A.$$eval("#codex .pct", (e) => e.map((x) => x.textContent)), ["98%"]);
  if (process.env.SHOT_DIR) await A.screenshot({ path: process.env.SHOT_DIR + "/link-dashboard.png" });

  // ── Device B: just opens the link. No sign-in. ──
  const B = await device();
  await B.goto(link);
  await B.waitForFunction(() => document.querySelectorAll("#claude .pct").length === 2, null, { timeout: 15000 });
  assert.deepEqual(await B.$$eval("#claude .pct", (e) => e.map((x) => x.textContent)), ["81%", "54%"]);

  // ── many devices at once -> one upstream check (shared cache + lock) ──
  await new Promise((r) => setTimeout(r, 1700)); // let the cache expire
  const before = count["/claude/usage"];
  const k = link.split("k=")[1];
  const rs = await Promise.all([1, 2, 3, 4, 5].map(() => api({ action: "usage", k }).then((r) => r.json())));
  rs.forEach((r) => assert.equal(r.claude.status, "ok"));
  assert.equal(count["/claude/usage"] - before, 1, "5 devices at once should cause 1 Claude check");

  // ── storage budget: steady polling must not read or write storage ──
  const s0 = Object.assign({}, L.MEM_STATS);
  for (let i = 0; i < 10; i++) { await api({ action: "usage", k }); await new Promise((r) => setTimeout(r, 200)); }
  await new Promise((r) => setTimeout(r, 1700));
  for (let i = 0; i < 5; i++) await api({ action: "usage", k }); // fresh upstream checks, logins unchanged
  assert.equal(L.MEM_STATS.puts - s0.puts, 0, "no storage writes while just checking");
  assert.equal(L.MEM_STATS.gets - s0.gets, 0, "no storage reads while just checking");

  // ── 429 -> backoff: no more upstream calls for a while, last numbers kept ──
  codex429 = true;
  await new Promise((r) => setTimeout(r, 1700));
  let r1 = await (await api({ action: "usage", k })).json();
  const c429 = count["/codex/usage"];
  await new Promise((r) => setTimeout(r, 1700));
  let r2 = await (await api({ action: "usage", k })).json();
  assert.equal(count["/codex/usage"], c429, "backed off after 429");
  assert.equal(r2.codex.meters.length, 1); assert.match(r2.codex.message, /Too many/);
  codex429 = false;

  // ── Device C: has logins saved by the previous version -> moved into a new link automatically ──
  const C = await device();
  await C.goto(base + "/setup.html");
  await C.evaluate(() => { localStorage.clear(); localStorage.setItem("uh.claude", JSON.stringify({ accessToken: "fake-legacy-access", refreshToken: "fake-legacy-refresh", expiresAt: Date.now() + 3600e3, scope: "user:profile user:inference" })); });
  await C.goto(base + "/");
  await C.waitForFunction(() => document.querySelectorAll("#claude .pct").length === 2, null, { timeout: 15000 });
  assert.equal(await C.evaluate(() => localStorage.getItem("uh.claude")), null, "local login removed after moving it into the link");
  assert.match(C.url(), /\?k=[A-Za-z0-9_-]{43}$/);

  // ── Spotify: connect, every layout, controls ──
  spotify.image = base + "/icon.png";
  spotify.redirect = base + "/spotify-callback.html";
  await A.goto(base + "/setup.html");
  await A.waitForSelector("#sp-connect");
  assert.equal((await A.textContent("#sp-redirect")).trim(), spotify.redirect);
  await A.fill("#sp-client", "0123456789abcdef0123456789abcdef");
  let authUrl = null;
  await A.route("https://accounts.spotify.com/**", (route) => { authUrl = new URL(route.request().url()); route.fulfill({ status: 200, body: "spotify" }); });
  await A.click("#sp-connect");
  await A.waitForFunction(() => location.host === "accounts.spotify.com");
  assert.equal(authUrl.searchParams.get("redirect_uri"), spotify.redirect);
  assert.equal(authUrl.searchParams.get("code_challenge_method"), "S256");
  assert.match(authUrl.searchParams.get("scope"), /user-modify-playback-state/);
  spotify.challenge = authUrl.searchParams.get("code_challenge");
  const spPending = [...L.MEM.keys()].filter((x) => x.startsWith("pending/"));
  assert.equal(spPending.length, 1);
  await A.goto(base + "/spotify-callback.html?code=SPCODE&state=" + authUrl.searchParams.get("state"));
  await A.waitForSelector("h1.ok, h1.bad");
  if (await A.$("h1.bad")) throw new Error("callback said: " + (await A.textContent("h1")) + " / " + (await A.textContent("#p")));
  assert.match(await A.textContent("h1"), /Spotify connected/);
  assert.equal(A.url(), base + "/spotify-callback.html", "code removed from the address bar");
  assert.equal([...L.MEM.keys()].filter((x) => x.startsWith("pending/")).length, 0, "sign-in in progress deleted after use");
  // using the same sign-in twice fails
  const again = await (await api({ action: "spotify_finish", nonce: authUrl.searchParams.get("state"), code: "SPCODE" })).json();
  assert.equal(again.ok, false);
  await A.goto(base + "/setup.html");
  await A.waitForFunction(() => /Connected/.test(document.getElementById("st-spotify").textContent));

  // layout picker: 6 preview pictures load; tapping one picks it
  await A.waitForFunction(() => { const a = document.querySelectorAll("#layouts img"); return a.length === 6 && Array.prototype.every.call(a, (i) => i.complete && i.naturalWidth > 0); }, null, { timeout: 15000 });
  await A.click('#layouts input[value="pill"] + img');
  assert.equal(await A.evaluate(() => JSON.parse(localStorage.getItem("uh.layout"))), "pill");
  if (process.env.SHOT_DIR) {
    await A.setViewportSize({ width: 375, height: 667 });
    await A.evaluate(() => document.getElementById("layouts").scrollIntoView());
    await A.waitForTimeout(300);
    await A.screenshot({ path: process.env.SHOT_DIR + "/settings-layouts.png" });
    await A.setViewportSize({ width: 667, height: 375 });
  }

  const layouts = { bar: ".sp-bar .t1", swipe: ".big .t1", backdrop: ".sp-under .t1", pill: ".sp-pill b", vinyl: ".vinyl .side.right .t1" };
  for (const l of Object.keys(layouts)) {
    await A.evaluate((l) => localStorage.setItem("uh.layout", JSON.stringify(l)), l);
    await A.goto(link);
    await A.waitForFunction((sel) => { const e = document.querySelector(sel); return e && e.textContent === "Fake Song"; }, layouts[l], { timeout: 15000 });
    if (l === "backdrop") assert.ok(await A.evaluate(() => document.body.classList.contains("has-art") && !!document.getElementById("bgimg").getAttribute("src")));
    if (l === "vinyl") assert.ok((await A.$$eval("#vinyl-svg circle", (e) => e.length)) >= 5);
    if (l === "pill") assert.deepEqual(await A.$$eval(".sp-pill [data-cmd]", (e) => e.map((b) => b.getAttribute("data-cmd"))), ["prev", "toggle", "next"]);
    if (l === "swipe") { await A.evaluate(() => { const p = document.getElementById("pager"); p.scrollLeft = p.clientWidth; }); await A.waitForTimeout(300); }
    if (process.env.SHOT_DIR) await A.screenshot({ path: process.env.SHOT_DIR + "/layout-" + l + ".png" });
  }
  // controls: pause works; without Premium a clear message
  await A.click('.vinyl [data-cmd="toggle"]');
  await A.waitForFunction(() => document.querySelector('[data-sp="toggle"]').getAttribute("aria-label") === "Play", null, { timeout: 5000 });
  assert.ok(spotify.calls.indexOf("PUT /me/player/pause") >= 0);
  spotify.premium = false;
  await A.click('.vinyl [data-cmd="next"]');
  await A.waitForFunction(() => /Premium/.test(document.getElementById("toast").textContent), null, { timeout: 5000 });
  spotify.premium = true;
  // Spotify polling doesn't use storage either
  const s1 = Object.assign({}, L.MEM_STATS);
  for (let i = 0; i < 6; i++) { await api({ action: "usage", k, spotify: true }); await new Promise((r) => setTimeout(r, 350)); }
  assert.equal(L.MEM_STATS.puts - s1.puts, 0); assert.equal(L.MEM_STATS.gets - s1.gets, 0);
  // "usage only" layout still looks like before
  await A.evaluate(() => localStorage.setItem("uh.layout", JSON.stringify("usage")));
  await A.goto(link);
  await A.waitForFunction(() => document.querySelectorAll("#claude .pct").length === 2);
  assert.equal(await A.$(".sp-bar, .sp-pill, .vinyl, .pager"), null);

  // ── nothing secret ever reaches a page, and the store only holds ciphertext ──
  const all = responses.join("\n") + (await A.content()) + (await B.content()) + (await C.content());
  for (const s of SECRETS) assert.ok(!all.includes(s), "leaked " + s);
  for (const [, v] of L.MEM) for (const s of SECRETS) assert.ok(!v.data.includes(s), "stored in plaintext: " + s);
  assert.equal(L.MEM.size, 2);

  // ── sign out from one device signs out the link everywhere ──
  await api({ action: "signout", k });
  const st = await (await api({ action: "status", k })).json();
  assert.deepEqual(st, { claude: false, codex: false, spotify: false, spotifyClientId: null });

  for (const p of [A, B, C]) assert.deepEqual(p.errors, []);
  await browser.close(); site.close(); upstream.close();
  console.log("e2e OK", JSON.stringify(count));
}
main().catch((e) => { console.error(e); process.exit(1); });
