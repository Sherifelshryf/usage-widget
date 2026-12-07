// Renders a preview picture of each dashboard layout into site/previews/<layout>.jpg
// (shown in Settings → Display). Uses sample numbers and a made-up album cover.
// Run after changing a layout: node web-tests/make-previews.cjs
const http = require("http"), fs = require("fs"), path = require("path");
const { chromium } = require("playwright");
const SITE = path.join(__dirname, "..", "site");
const OUT = path.join(SITE, "previews");
const COVER = fs.readFileSync(path.join(__dirname, "assets", "sample-cover.jpg"));
const LAYOUTS = ["usage", "bar", "backdrop", "pill", "vinyl"];

const now = Date.now();
const iso = (ms) => new Date(now + ms).toISOString();
const sample = {
  now,
  claude: { status: "ok", okAt: now - 20000, meters: [
    { key: "five_hour", label: "5-hour", usedPercent: 38, resetsAt: iso(2.3 * 3600e3), windowSec: 18000 },
    { key: "seven_day", label: "Weekly", usedPercent: 52, resetsAt: iso(2.1 * 86400e3), windowSec: 604800 }] },
  codex: { status: "ok", okAt: now - 10000, meters: [
    { key: "primary", label: "30-day", usedPercent: 6, resetsAt: iso(29 * 86400e3), windowSec: 2592000 }] },
  spotify: { connected: true, playing: true, progressMs: 74000, at: now, device: { name: "Laptop", type: "Computer" },
    track: { name: "Song title", artists: "Artist", album: "Album", image: "/sample-cover.jpg", durationMs: 214000 } },
};

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const types = { ".html": "text/html", ".js": "application/javascript", ".json": "application/json", ".png": "image/png" };
  const site = http.createServer((req, res) => {
    const u = req.url.split("?")[0];
    if (u === "/sample-cover.jpg") { res.writeHead(200, { "Content-Type": "image/jpeg" }); return res.end(COVER); }
    if (u === "/api/hub") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify(Object.assign({}, sample, { now: Date.now() }))); }
    const f = path.join(SITE, u === "/" ? "index.html" : u);
    if (!f.startsWith(SITE) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": types[path.extname(f)] || "text/plain" }); fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => site.listen(0, "127.0.0.1", r));
  const base = "http://localhost:" + site.address().port;
  const browser = await chromium.launch();
  for (const l of LAYOUTS) {
    const page = await browser.newPage({ viewport: { width: 667, height: 375 }, deviceScaleFactor: 1 });
    // no outside calls (status pages): answer "all good"
    await page.route(/^https:\/\//, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify({ status: { indicator: "none" }, incidents: [] }) }));
    await page.goto(base + "/setup.html");
    await page.evaluate((l) => {
      localStorage.clear(); localStorage.setItem("uh.key", JSON.stringify("preview".repeat(7)));
      localStorage.setItem("uh.prefs", JSON.stringify({ layout: l })); localStorage.setItem("uh.seen", JSON.stringify("3.0"));
    }, l);
    await page.goto(base + "/");
    await page.addStyleTag({ content: "#hints{display:none!important}" }); // the start-up swipe hints
    await page.waitForFunction(() => document.querySelectorAll(".pct, .vinyl .v").length > 0);
    if (l !== "usage") await page.waitForFunction(() => { const e = document.querySelector('[data-sp="title"]'); return e && e.textContent === "Song title"; });
    if (l === "swipe") await page.evaluate(() => { const p = document.getElementById("pager"); p.scrollLeft = p.clientWidth; });
    await page.waitForTimeout(900); // images + ring animation
    await page.screenshot({ path: path.join(OUT, l + ".jpg"), type: "jpeg", quality: 72 });
    await page.close();
  }
  await browser.close(); site.close();
  for (const l of LAYOUTS) console.log(l, fs.statSync(path.join(OUT, l + ".jpg")).size + " bytes");
}
main().catch((e) => { console.error(e); process.exit(1); });
