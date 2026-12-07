// Unit tests for site/extras.js (pure helpers, no network): node web-tests/extras.test.cjs
const assert = require("assert");
const X = require("../site/extras.js");
const H = 3600e3, D = 864e5;
const hm = (d, offH) => { const x = new Date(d.getTime() + offH * H); return x.getUTCHours() * 60 + x.getUTCMinutes(); };

// ── prayer times ──
const order = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"];
function inOrder(t) { for (let i = 1; i < order.length; i++) assert.ok(t[order[i]] > t[order[i - 1]], order[i] + " after " + order[i - 1]); }
// Riyadh, Umm al-Qura
let t = X.prayerTimes({ y: 2026, m: 12, d: 7 }, 24.7136, 46.6753, { method: X.autoMethod("SA") });
inOrder(t);
assert.equal((t.isha - t.maghrib) / 60e3, 90, "Umm al-Qura: Isha 90 min after Maghrib");
assert.ok(hm(t.dhuhr, 3) >= 11 * 60 + 40 && hm(t.dhuhr, 3) <= 12 * 60 + 10, "Dhuhr near noon in Riyadh");
assert.ok(hm(t.fajr, 3) >= 4 * 60 + 45 && hm(t.fajr, 3) <= 5 * 60 + 30, "Fajr early morning");
assert.equal(new Date(t.dhuhr.getTime() + 3 * H).getUTCDate(), 7, "times are on the asked day");
t = X.prayerTimes({ y: 2026, m: 12, d: 7 }, 24.7136, 46.6753, { method: "makkah", ramadan: true });
assert.equal((t.isha - t.maghrib) / 60e3, 120, "Ramadan: 120 min");
// Los Angeles (west of Greenwich: evening times fall on the next UTC day)
t = X.prayerTimes({ y: 2026, m: 6, d: 21 }, 34.05, -118.24, { method: X.autoMethod("", "America/Los_Angeles") });
inOrder(t);
assert.equal(X.autoMethod("", "America/Los_Angeles"), "isna");
assert.equal(new Date(t.isha.getTime() - 7 * H).getUTCDate(), 21);
// Oslo in June: the sun never gets 18° down, the high-latitude rule still gives times
t = X.prayerTimes({ y: 2026, m: 6, d: 21 }, 59.91, 10.75, { method: "mwl" });
inOrder(t);
t = X.prayerTimes({ y: 2026, m: 6, d: 21 }, 59.91, 10.75, { method: "mwl", highLat: "none" });
assert.equal(t.fajr, null, "no rule: no Fajr time");
// adjustments in minutes
const a0 = X.prayerTimes({ y: 2026, m: 3, d: 1 }, 30.04, 31.24, { method: "egypt" });
const a1 = X.prayerTimes({ y: 2026, m: 3, d: 1 }, 30.04, 31.24, { method: "egypt", adjust: { isha: 2, fajr: -1 } });
assert.equal((a1.isha - a0.isha) / 60e3, 2); assert.equal((a1.fajr - a0.fajr) / 60e3, -1);
// Hanafi Asr is later
assert.ok(X.prayerTimes({ y: 2026, m: 3, d: 1 }, 24.86, 67.0, { method: "karachi", asr: "hanafi" }).asr > X.prayerTimes({ y: 2026, m: 3, d: 1 }, 24.86, 67.0, { method: "karachi" }).asr);

// ── pace and forecast ──
const now = Date.UTC(2026, 11, 7, 12);
const meter = (key, used, resetInMs, windowSec) => ({ key, usedPercent: used, resetsAt: new Date(now + resetInMs).toISOString(), windowSec });
let m = meter("five_hour", 19, 2.5 * H);
assert.ok(Math.abs(X.elapsed(m, now) - 0.5) < 1e-9, "half of the 5 hours passed");
assert.equal(X.elapsed(meter("x", 5, H, null), now), null, "unknown window: no pace");
assert.equal(X.forecast(m, [], now).beforeReset, false, "19% in 2.5 h lasts the window");
assert.equal(X.forecast(meter("five_hour", 70, 2.5 * H), [], now).beforeReset, true, "70% in 2.5 h runs out first");
// a long window needs enough time before guessing
m = meter("primary", 2, 30 * D - 3.3 * H, 2592000);
assert.equal(X.forecast(m, [], now).runOutAt, null, "3 h into 30 days: no guess");
m = meter("primary", 40, 27 * D, 2592000);
let f = X.forecast(m, [], now);
assert.ok(f.beforeReset && Math.abs(f.runOutAt - (now + 60 / (40 / (3 * D)))) < 1000, "3 days at 13.3%/day: runs out in 4.5 days");
// recent pace from this phone's history beats the average
m = meter("seven_day", 60, 5 * D);
f = X.forecast(m, [[now - 10 * H, 40], [now - 5 * H, 50]], now);
assert.ok(Math.abs(f.rate * H - 2) < 1e-9, "2% per hour"); assert.ok(Math.abs(f.runOutAt - (now + 20 * H)) < 1000);
// a drop in the samples = the limit reset: only count after it
f = X.forecast(meter("seven_day", 15, 6.5 * D), [[now - 20 * H, 90], [now - 10 * H, 5]], now);
assert.ok(Math.abs(f.rate * H - 1) < 1e-9, "1% per hour since the reset");
assert.equal(X.forecast(meter("seven_day", 100, D), [], now), null, "already used up");
assert.equal(X.forecast(meter("seven_day", 0, 3 * D), [], now).runOutAt, null, "nothing used");

// ── status pages ──
const page = { status: { indicator: "major" }, incidents: [
  { name: "Elevated errors on Claude Opus", status: "investigating", impact: "minor", components: [{ name: "claude.ai" }] },
  { name: "Console login issue", status: "monitoring", impact: "major", components: [{ name: "Console" }] },
  { name: "Sora video delays", status: "identified", impact: "major", components: [{ name: "Sora" }] }, null, { name: 5 }] };
let s = X.statusOf(page, /claude/i);
assert.deepEqual(s, { level: 1, items: ["Elevated errors on Claude Opus"] }, "monitoring = already fixed; filter by name");
s = X.statusOf(page, /codex|chatgpt/i);
assert.deepEqual(s, { level: 0, items: [] });
s = X.statusOf(page, null, /sora/i);
assert.equal(s.level, 2, "no filter: page-wide indicator counts"); assert.deepEqual(s.items, ["Elevated errors on Claude Opus"]);
assert.equal(X.statusOf("nope"), null);
assert.deepEqual(X.statusOf({}), { level: 0, items: [] });

// ── countdowns ──
const today = new Date(2026, 11, 7, 15);
assert.deepEqual(X.nextOccurrence({ date: "2026-12-17", repeat: "none" }, today).days, 10);
assert.equal(X.nextOccurrence({ date: "2026-12-01", repeat: "none" }, today).days, -6, "past one-off: negative");
assert.equal(X.nextOccurrence({ date: "2000-03-10", repeat: "yearly" }, today).at.getFullYear(), 2027);
let n = X.nextOccurrence({ date: "2026-01-31", repeat: "monthly" }, new Date(2027, 1, 3));
assert.equal(n.at.getMonth(), 1); assert.equal(n.at.getDate(), 28, "31st in February = the last day");
assert.equal(X.nextOccurrence({ date: "2026-12-07", repeat: "monthly" }, today).days, 0, "today counts");

// ── weather ──
assert.ok(X.wmo(61, 1).text && X.wmo(0, 0).icon !== X.wmo(0, 1).icon, "night icon differs");
assert.ok(X.wmo(12345, 1).text, "unknown codes still get a label");
assert.match(X.weatherUrl({ lat: 24.7, lon: 46.6 }, "c", "kmh"), /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=24\.7/);
console.log("extras OK");
