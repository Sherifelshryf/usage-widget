/* Usage Hub dashboard (Safari 15 compatible, no libraries). Loaded after app.js, prefs.js and extras.js.
   Every option is read with UH.P(id) (see prefs.js). /?preview=1 is the live preview inside Settings:
   it follows the Settings page as it changes and never alerts, chimes or keeps history. */
(function () {
  "use strict";
  var X = window.UHX, P = UH.P, fmt = UH.fmt, esc = UH.esc;
  var PREVIEW = /[?&]preview=1(&|$)/.test(location.search);
  var POS = ["up", "down", "left", "right"], OPP = { up: "down", down: "up", left: "right", right: "left" };
  var offset = 0, offline = false, busy = false, lastForce = 0, timer = null;
  var last = UH.get("uh.last"), sp = null, spAt = 0, built = "", toastT = null, alertT = null, lastArt = null;
  var cur = "home", prevPos = "", pageSince = Date.now(), lastTouch = Date.now(), fromTouch = false, hintT = null;
  var RW = 11, idleDimmed = false, swallowUntil = 0, bedsideOn = false, tempPage = null, themeNow = "", lastMinute = 0, shiftAt = 0;
  var ag = UH.get("uh.ag"), stat = UH.get("uh.status"), wx = UH.get("uh.wx"), wxBusy = false, wxErrAt = 0, statBusy = false;
  var hist = UH.get("uh.hist"), alerts = UH.get("uh.alerts"), counters = UH.get("uh.counters"), ac = null, chimed = "", lastChimeCheck = 0;
  if (!hist || typeof hist !== "object") hist = {};
  if (!alerts || typeof alerts !== "object") alerts = {};
  if (!counters || typeof counters !== "object" || !counters.v) counters = { day: "", v: {} };

  function $(id) { return document.getElementById(id); }
  function each(sel, fn, root) { var a = (root || document).querySelectorAll(sel); for (var i = 0; i < a.length; i++) fn(a[i], i); }
  function now() { return Date.now() + offset; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function setup() { return UH.withKey("/setup.html"); }
  function bodyCls(name, on) { document.body.classList.toggle(name, !!on); }
  function setHtml(el, h) { if (el && el._h !== h) { el._h = h; el.innerHTML = h; } }
  function dayKey(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function pageEmpty(title, text, link) {
    return '<div class="pe"><b>' + esc(title) + "</b>" + (text ? "<span>" + esc(text) + "</span>" : "") +
      (link ? '<a href="' + setup() + (typeof link === "string" ? link : "") + '">Open Settings</a>' : "") + "</div>";
  }

  // ── dates and times (English names, Western digits, the user's 12/24-hour choice) ──
  var LOC = (function () {
    try { var l = String(new Intl.DateTimeFormat().resolvedOptions().locale || "").split("-u-")[0]; return /^en(-|$)/i.test(l) ? l : "en-GB"; }
    catch (e) { return "en"; }
  })();
  var FMT = {};
  function dtf(key, o, loc) {
    if (!Object.prototype.hasOwnProperty.call(FMT, key)) {
      var f = null;
      try { o.numberingSystem = "latn"; f = new Intl.DateTimeFormat(loc || LOC, o); } catch (e) { f = null; }
      FMT[key] = f;
    }
    return FMT[key];
  }
  function tzOpt(o, tz) { if (tz) o.timeZone = tz; return o; }
  function hm(d, tz) {
    var h24 = UH.use24(), f = dtf("hm" + h24 + "|" + (tz || ""), tzOpt({ hour: "numeric", minute: "2-digit", hourCycle: h24 ? "h23" : "h12" }, tz));
    if (f) return f.format(d);
    var H = d.getHours(), M = d.getMinutes();
    return h24 ? pad(H) + ":" + pad(M) : (H % 12 || 12) + ":" + pad(M) + (H < 12 ? " AM" : " PM");
  }
  function hourOnly(d, tz) {
    var h24 = UH.use24(), f = dtf("h" + h24 + "|" + (tz || ""), tzOpt({ hour: "numeric", hourCycle: h24 ? "h23" : "h12" }, tz));
    return f ? f.format(d) : String(d.getHours());
  }
  function dateLong(d) { var f = dtf("dl", { weekday: "long", day: "numeric", month: "long" }); return f ? f.format(d) : d.toDateString(); }
  function dateShort(d) { var f = dtf("ds", { weekday: "short", day: "numeric", month: "short" }); return f ? f.format(d) : d.toDateString(); }
  function dayMonth(d) { var f = dtf("dm", { day: "numeric", month: "short" }); return f ? f.format(d) : d.toDateString(); }
  function wday(d, tz) { var f = dtf("wd|" + (tz || ""), tzOpt({ weekday: "short" }, tz)); return f ? f.format(d) : ""; }
  var hijriMemo = { k: "", v: "" };
  function hijri(d) {
    var adj = +P("hijriAdjust") || 0, k = d.toDateString() + "|" + adj;
    if (hijriMemo.k === k) return hijriMemo.v;
    var v = "";
    try {
      var f = new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn", { day: "numeric", month: "long", year: "numeric" });
      if (/islamic/.test(f.resolvedOptions().calendar)) { v = f.format(new Date(d.getTime() + adj * 864e5)); if (!/AH/.test(v)) v += " AH"; }
    } catch (e) {}
    hijriMemo = { k: k, v: v };
    return v;
  }
  function hijriMonth(day) {
    var f = dtf("hmo", { month: "numeric", timeZone: "UTC" }, "en-u-ca-islamic-umalqura");
    if (!f || !/islamic/.test(f.resolvedOptions().calendar)) return 0;
    return +f.format(new Date(Date.UTC(day.y, day.m - 1, day.d, 12) + (+P("hijriAdjust") || 0) * 864e5)) || 0;
  }

  // ── theme ──
  function hexRgb(h) { h = String(h).replace("#", ""); return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function rgbHex(a) { return "#" + a.map(function (v) { v = Math.max(0, Math.min(255, Math.round(v))); return (v < 16 ? "0" : "") + v.toString(16); }).join(""); }
  function mix(a, b, t) { var x = hexRgb(a), y = hexRgb(b); return rgbHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]); }
  function lum(h) {
    var c = hexRgb(h).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function themeName() { var t = P("theme"); if (t === "auto") return UH.isNight() ? "midnight" : "light"; return UH.THEMES[t] ? t : "midnight"; }
  function applyTheme() {
    var tn = themeName(), T = UH.THEMES[tn], o = {}, k, v;
    for (k in T) if (k !== "name") o[k] = T[k];
    var ov = { claude: "accentClaude", codex: "accentCodex", ag: "accentAg", spot: "accentSpot", bg: "bgColor", card: "cardColor", fg: "textColor" };
    for (k in ov) { v = P(ov[k]); if (v) o[k] = v; }
    if (P("textColor") || P("bgColor")) { o.muted = mix(o.fg, o.bg, 0.3); o.faint = mix(o.fg, o.bg, 0.45); }
    if (P("cardColor") || P("bgColor") || P("textColor")) { o.track = mix(o.card, o.fg, 0.15); o.chip = mix(o.card, o.fg, 0.08); }
    var lt = lum(o.bg) > 0.4, s = document.documentElement.style;
    for (k in o) s.setProperty("--" + k, o[k]);
    s.setProperty("--claude2", mix(o.claude, o.fg, 0.4));
    s.setProperty("--codex2", mix(o.codex, o.fg, 0.4));
    s.setProperty("--onspot", lum(o.spot) > 0.4 ? "#0a0b0f" : "#ffffff");
    s.setProperty("--surf", P("cardStyle") === "filled" ? o.card : o.bg);
    s.setProperty("--warnbg", lt ? "#ffe1e1" : "#2a1416");
    s.setProperty("--warnfg", lt ? "#8f1d22" : "#ffc0c0");
    s.setProperty("--link", lt ? "#2c5fd0" : "#9bb5ff");
    s.setProperty("--font", UH.FONTS[P("font")] || UH.FONTS.system);
    var ts = P("textSize") / 100;
    s.setProperty("--ts", String(ts));
    s.setProperty("--tsr", String(Math.min(ts, 1.15)));
    s.setProperty("--rad", P("radius") + "px");
    RW = P("ringWidth");
    s.setProperty("--bh", Math.max(6, RW) + "px");
    s.setProperty("--clock", P("clockColor") || o.fg);
    s.setProperty("--cs", String(P("clockSize") / 100));
    bodyCls("lt", lt);
    bodyCls("cs-outline", P("cardStyle") === "outline");
    bodyCls("cs-none", P("cardStyle") === "none");
    bodyCls("noanim", !P("animations"));
    themeNow = tn;
  }

  // ── icons ──
  var ICON = {
    prev: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 6h2v12H7zM20 6v12l-9-6z"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15 6h2v12h-2zM4 6v12l9-6z"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>'
  };
  function sv(d) { return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + "</svg>"; }
  ICON.shuffle = sv('<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>');
  ICON.repeat = sv('<path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>');
  ICON.back15 = sv('<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>');
  ICON.heart = sv('<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>');
  ICON.heartFill = ICON.heart.replace('fill="none"', 'fill="currentColor"');
  ICON.devices = sv('<rect x="4" y="2" width="16" height="20" rx="2"/><circle cx="12" cy="14" r="4"/><path d="M12 6h.01"/>');
  ICON.queue = sv('<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>');
  ICON.vol = sv('<path d="M11 5 6 9H2v6h4l5 4V5z"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/>');
  ICON.close = sv('<path d="M18 6 6 18M6 6l12 12"/>');
  ICON.pin = sv('<path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/>');
  ICON.mosque = sv('<path d="M3 21h18M5 21V11M19 21V11M12 3c-3 2.2-5 4-5 6.5V21h10V9.5C17 7 15 5.2 12 3z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4"/>');
  ICON.cal = sv('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>');
  var CHEV = { up: sv('<path d="m18 15-6-6-6 6"/>'), down: sv('<path d="m6 9 6 6 6-6"/>'), left: sv('<path d="m15 18-6-6 6-6"/>'), right: sv('<path d="m9 18 6-6-6-6"/>') };
  var WARN = '<svg class="wi" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 2 20.5h20z" fill="var(--amber)" stroke="var(--amber)" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v4.5M12 17.3h.01" stroke="#1a1200" stroke-width="2.2" stroke-linecap="round"/></svg>';
  function ctl(cls) {
    return '<div class="ctl ' + (cls || "") + '"><button class="cb" data-cmd="prev" aria-label="Previous track">' + ICON.prev + "</button>" +
      '<button class="cb play" data-cmd="toggle" aria-label="Play or pause" data-sp="toggle">' + ICON.play + "</button>" +
      '<button class="cb" data-cmd="next" aria-label="Next track">' + ICON.next + "</button></div>";
  }
  function art(cls) { return '<div class="art ' + (cls || "") + '" data-sp="art">' + ICON.note + "</div>"; }

  // ── meters: rings, bars or big numbers; % left or used; pace marker; forecast ──
  function shownOf(used) { return P("valueMode") === "used" ? used : 100 - used; }
  function word() { return P("valueMode") === "used" ? "used" : "left"; }
  function levelColor(left, accent) {
    if (!P("colorLevels")) return accent;
    var l = Math.round(left);
    return l <= P("redAt") ? "var(--red)" : l <= P("amberAt") ? "var(--amber)" : accent;
  }
  function whenText(t) {
    var d = new Date(t), n = new Date(now());
    if (d.toDateString() === n.toDateString()) return "at " + hm(d);
    if (t - now() < 6 * 864e5) return wday(d) + " " + hm(d);
    return dayMonth(d);
  }
  function resetText(ra) {
    var st = P("resetStyle");
    if (!ra || st === "none") return "";
    var t = typeof ra === "number" ? ra : Date.parse(ra);
    if (isNaN(t)) return "";
    var lm = t - now();
    if (lm <= 0) return "resetting…";
    var cd = '<b data-reset="' + t + '">' + fmt(lm) + "</b>";
    if (st === "clock") return "resets " + whenText(t);
    if (st === "both") return "resets in " + cd + " · " + whenText(t);
    return "resets in " + cd;
  }
  function fcText(fc) {
    if (!fc || !fc.beforeReset || !fc.runOutAt) return "";
    var t = Math.round(fc.runOutAt);
    return WARN + '<span>runs out in <b data-reset="' + t + '">' + fmt(t - now()) + "</b></span>";
  }
  function ringR() { return 57.5 - RW / 2; }
  function paceTick(shown, R) {
    var a = shown / 100 * 2 * Math.PI, c = Math.cos(a), s = Math.sin(a), r1 = R - RW / 2 - 2.5, r2 = Math.min(59, R + RW / 2 + 2.5);
    var xy = (60 + r1 * c).toFixed(2) + '" y1="' + (60 + r1 * s).toFixed(2) + '" x2="' + (60 + r2 * c).toFixed(2) + '" y2="' + (60 + r2 * s).toFixed(2) + '"/>';
    return '<line class="paceh" x1="' + xy + '<line class="pace" x1="' + xy;
  }
  function ringSvg(shown, col, pace) {
    var R = ringR(), C = 2 * Math.PI * R, off = C * (1 - Math.max(0, Math.min(100, shown)) / 100);
    return '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="' + R + '" fill="none" stroke-width="' + RW + '"/>' +
      '<circle class="val" cx="60" cy="60" r="' + R + '" fill="none" stroke-width="' + RW + '" stroke-linecap="round" stroke="' + col +
      '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/>' + (pace !== null ? paceTick(pace, R) : "") + "</svg>";
  }
  // v: {used 0-100, label, name, resetsAt, accent, pace (share of the window gone, 0-1) or null, fc}
  function meterHtml(v) {
    var used = Math.min(100, Math.max(0, v.used)), left = 100 - used, shown = shownOf(used), p = Math.round(shown);
    var col = levelColor(left, v.accent), st = P("meterStyle"), low = P("lowAlert") && Math.round(left) <= P("lowAt") ? " low" : "";
    var pace = v.pace === null || v.pace === undefined ? null : shownOf(v.pace * 100);
    var lbl = (v.label ? esc(v.label) + " " : "") + word(), r = resetText(v.resetsAt), f = fcText(v.fc);
    var foot = (v.name ? '<div class="mn">' + esc(v.name) + "</div>" : "") + '<div class="reset">' + (r || "&nbsp;") + "</div>" + (f ? '<div class="fc">' + f + "</div>" : "");
    var pct = '<div class="pct">' + p + "<small>%</small></div>";
    if (st === "bar") {
      return '<div class="bm' + low + '"><div class="bm-top"><span class="bm-l">' + lbl + "</span>" + pct + "</div>" +
        '<div class="bm-bar"><i class="val" style="width:' + shown.toFixed(1) + "%;background:" + col + '"></i>' +
        (pace !== null ? '<b style="left:' + pace.toFixed(1) + '%"></b>' : "") + "</div>" + foot + "</div>";
    }
    if (st === "number") {
      return '<div class="gauge nm-m' + low + '">' + pct + '<div class="lbl">' + lbl + "</div>" +
        '<div class="nbar"><i class="val" style="width:' + shown.toFixed(1) + "%;background:" + col + '"></i>' +
        (pace !== null ? '<b style="left:' + pace.toFixed(1) + '%"></b>' : "") + "</div>" + foot + "</div>";
    }
    return '<div class="gauge' + low + '"><div class="ring">' + ringSvg(shown, col, pace) +
      '<div class="mid">' + pct + '<div class="lbl">' + lbl + "</div></div></div>" + foot + "</div>";
  }
  function metersHtml(vs) {
    var st = P("meterStyle"), c = st === "bar" ? "bars" : st === "number" ? "nums" : "rings";
    return '<div class="' + c + " n" + vs.length + '">' + vs.map(meterHtml).join("") + "</div>";
  }

  // ── which services and limits ──
  function svcList() {
    var o = P("order") === "codex" ? ["codex", "claude"] : ["claude", "codex"], out = [];
    o.forEach(function (s) { if (P(s === "claude" ? "showClaude" : "showCodex")) out.push(s); });
    if (P("showAg")) out.push("ag");
    return out;
  }
  function cardName(s) { return s === "claude" ? P("nameClaude") || "Claude" : s === "codex" ? P("nameCodex") || "Codex" : "Antigravity"; }
  function pickMeters(svc, ms) {
    var sel = P(svc === "claude" ? "claudeMeters" : "codexMeters"), out = [];
    (ms || []).forEach(function (m) {
      var k = String(m.key || ""), id = svc === "codex" && /^add\d+_/.test(k) ? "extra" : k;
      if (sel.indexOf(id) >= 0) out.push(m);
    });
    if (!out.length) out = (ms || []).slice(0, 2);
    return out.slice(0, 4);
  }
  function histFor(k) { return (hist[k] || []).map(function (s) { return [s[0] * 60000, s[1]]; }); }
  function meterView(svc, m) {
    return { used: m.usedPercent, label: m.label, resetsAt: m.resetsAt, accent: "var(--" + svc + ")",
      pace: P("pace") ? X.elapsed(m, now()) : null, fc: P("forecast") ? X.forecast(m, histFor(svc + ":" + m.key), now()) : null };
  }

  // ── main cards ──
  function cardsHtml() {
    var list = svcList(), h = '<div id="cards" class="n' + list.length + '">';
    list.forEach(function (s) {
      h += '<div class="card" id="' + (s === "ag" ? "agcard" : s) + '"' + (s === "ag" ? ' data-ag="main"' : "") + '><div class="head"><div class="name"><i style="background:var(--' + s + ')"></i>' +
        '<span class="nm">' + esc(cardName(s)) + "</span>" + (s !== "ag" ? '<button class="sdot" data-status="' + s + '" hidden></button>' : "") +
        '</div><div class="status"></div></div><div class="empty">Checking…</div></div>';
    });
    if (!list.length) h += '<div class="card"><div class="empty">Nothing to show. Turn on Claude or Codex in Settings → Main screen.</div></div>';
    return h + "</div>";
  }
  function replaceBody(el, body) {
    var kids = el.querySelectorAll(".rings,.bars,.nums,.empty,.note,.meta"), i;
    for (i = 0; i < kids.length; i++) kids[i].parentNode.removeChild(kids[i]);
    el.insertAdjacentHTML("beforeend", body);
  }
  function render(svc) {
    var el = $(svc);
    if (!el) return;
    var r = last && last[svc], st = el.querySelector(".status"), body;
    if (!r || (r.status === "checking" && !(r.meters || []).length)) {
      body = '<div class="empty">Checking…' + (r && r.message ? "<br><small>" + esc(r.message) + "</small>" : "") + "</div>";
      st.className = "status"; st.innerHTML = "";
    } else {
      var cls = r.status === "ok" ? "" : (r.meters && r.meters.length ? "stale" : "error");
      st.className = "status " + cls;
      st.innerHTML = "<b></b>" + (P("showUpdated") ? "<span>" + (r.okAt ? '<span class="uw">' + (r.status === "ok" ? "updated " : "last update ") + '</span><span data-age="' + r.okAt + '">' + fmt(now() - r.okAt) + "</span> ago" :
        (r.status === "signedout" ? "not signed in" : "no data yet")) + "</span>" : "");
      var ms = pickMeters(svc, r.meters);
      if (ms.length) body = metersHtml(ms.map(function (m) { return meterView(svc, m); }));
      else body = '<div class="empty">' + (r.status === "signedout" ? esc(r.message && r.message !== "Not signed in." ? r.message : "Not signed in.") + ' <a href="' + setup() + '">Open Settings</a>' : esc(r.message || "Checking…")) + "</div>";
      if (ms.length && r.status !== "ok" && r.message && !r.net) body += '<div class="note">' + esc(r.message) + "</div>";
    }
    replaceBody(el, body);
  }

  // ── 9 · rings around the album ──
  function vinylSlots() {
    var list = svcList().filter(function (s) { return s !== "ag"; }), per = {}, out = [];
    list.forEach(function (s) { per[s] = pickMeters(s, last && last[s] && last[s].meters); });
    function add(s, i) { var m = per[s][i]; out.push({ svc: s, m: m, col: "var(--" + s + (i ? "2" : "") + ")", name: cardName(s) + (m ? " " + (i ? m.label.toLowerCase() : m.label) : "") }); }
    if (list.length === 2) {
      var a = list[0], b = list[1];
      if (per[a].length < 2 && per[b].length >= 2) { add(a, 0); add(b, 0); add(b, 1); }
      else { add(a, 0); add(a, 1); add(b, 0); }
    } else if (list.length === 1) { add(list[0], 0); add(list[0], 1); add(list[0], 2); }
    return out;
  }
  function renderVinyl() {
    var el = $("vinyl-side"), svg = $("vinyl-svg");
    if (!el || !svg) return;
    var v = vinylSlots(), R = [145, 129, 113], sw = Math.min(RW, 13), h = "", s = "";
    v.forEach(function (it, i) {
      var used = it.m ? Math.min(100, Math.max(0, it.m.usedPercent)) : null, shown = used === null ? null : shownOf(used);
      var c = 2 * Math.PI * R[i], off = c * (1 - (shown || 0) / 100), col = used === null ? it.col : levelColor(100 - used, it.col);
      s += '<circle cx="155" cy="155" r="' + R[i] + '" fill="none" stroke="var(--track)" stroke-width="' + sw + '"/>';
      if (it.m) s += '<circle cx="155" cy="155" r="' + R[i] + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-dasharray="' + c.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/>';
      var r = it.m ? resetText(it.m.resetsAt) : "";
      h += '<div><div class="k"><i style="background:' + it.col + '"></i>' + esc(it.name) + '</div><div class="v">' + (shown === null ? "–" : Math.round(shown) + "% <small>" + word() + "</small>") + "</div>" +
        '<div class="r">' + (r || "&nbsp;") + "</div></div>";
    });
    el.innerHTML = h; svg.innerHTML = s;
  }

  // ── Antigravity (numbers come from the laptop helper) ──
  function takeAg(a) {
    // A different server instance may not have the helper's numbers yet: keep the last ones we saw.
    if (a.connected && a.waiting && ag && ag.connected && ag.at && ag.since === a.since) return;
    ag = a;
    if (!PREVIEW) UH.set("uh.ag", a);
  }
  function agGroups(models, max) {
    var g = [], idx = {};
    (models || []).forEach(function (m) {
      var k = m.remaining.toFixed(3) + "|" + (m.resetsAt || ""), name = String(m.label || "Model").replace(/\s*\((high|low|medium|thinking)\)\s*$/i, "");
      if (!Object.prototype.hasOwnProperty.call(idx, k)) { idx[k] = g.length; g.push({ remaining: m.remaining, resetsAt: m.resetsAt, names: [] }); }
      var it = g[idx[k]];
      if (it.names.indexOf(name) < 0) it.names.push(name);
    });
    g.sort(function (a, b) { return a.remaining - b.remaining; });
    return g.slice(0, max || 4);
  }
  function renderAg() {
    var els = document.querySelectorAll("[data-ag]");
    if (!els.length) return;
    for (var i = 0; i < els.length; i++) {
      var el = els[i], main = el.getAttribute("data-ag") === "main", st = "", cls = "", body;
      if (!ag) body = '<div class="empty">Checking…</div>';
      else if (!ag.connected) body = '<div class="empty"><div>Antigravity isn\'t connected.<small>Settings → Antigravity sets up a small helper on your laptop.</small>' + (main ? "" : '<br><a href="' + setup() + '#acc-ag">Open Settings</a>') + "</div></div>";
      else if (!ag.at) body = '<div class="empty"><div>Waiting for your laptop…<small>Run the install command from Settings → Antigravity on the laptop, and keep Antigravity open.</small></div></div>';
      else {
        var gs = agGroups(ag.models, main ? 2 : 4), old = now() - ag.at > 5 * 60 * 1000;
        cls = ag.running && !old ? "" : "stale";
        st = "<b></b>" + (P("showUpdated") || !main ? "<span>" + '<span class="uw">' + (ag.running ? (old ? "last update " : "updated ") : "Antigravity closed · ") + '</span><span data-age="' + ag.at + '">' + fmt(now() - ag.at) + "</span> ago</span>" : "");
        if (gs.length) {
          body = metersHtml(gs.map(function (it) {
            var left = Math.round(it.remaining * 100), nm = it.names.length > 2 ? it.names[0] + " +" + (it.names.length - 1) : it.names.join(" · ");
            return { used: 100 - left, label: "", name: nm, resetsAt: it.resetsAt && left < 100 ? it.resetsAt : null, accent: "var(--ag)", pace: null, fc: null };
          }));
        } else body = '<div class="empty"><div>' + (ag.running ? "Antigravity didn't report any model limits." : "Open Antigravity on your laptop to see its limits.") + "</div></div>";
        var meta = [];
        if (ag.plan) meta.push(esc(ag.plan));
        if (ag.credits && ag.credits.available !== null && ag.credits.available !== undefined) meta.push(esc(String(ag.credits.available)) + (ag.credits.monthly ? " / " + esc(String(ag.credits.monthly)) : "") + " credits");
        if (meta.length && !main) body += '<div class="meta">' + meta.join(" · ") + "</div>";
      }
      var s = el.querySelector(".status");
      s.className = "status " + cls; s.innerHTML = st;
      replaceBody(el, body);
    }
  }

  // ── layouts ──
  function layout() { return P("layout"); }
  function spotOn() { return layout() !== "usage" || hasPage("spotify"); }
  function buildKey() { return [layout(), svcList().join(","), cardName("claude"), cardName("codex")].join("|"); }
  function build() {
    var l = layout(), a = $("app"), h;
    if (l === "bar") h = cardsHtml() + '<div class="sp-bar" data-sp="box">' + art() + '<div class="txt"><div class="t1" data-sp="title"></div><div class="t2" data-sp="artist"></div></div>' + ctl() + '<div class="prog"><i data-sp="prog"></i></div></div>';
    else if (l === "backdrop") h = cardsHtml() + '<div class="sp-under" data-sp="box"><div class="txt"><div class="t1" data-sp="title"></div><div class="t2" data-sp="artist"></div></div>' + ctl() + "</div>";
    else if (l === "pill") h = cardsHtml() + '<div class="sp-pill" data-sp="pill">' + art() + '<div class="txt"><b data-sp="title"></b> <span class="t2" data-sp="artist"></span></div>' +
      '<button class="cb" data-cmd="prev" aria-label="Previous track">' + ICON.prev + '</button><button class="cb play" data-cmd="toggle" aria-label="Play or pause" data-sp="toggle">' + ICON.play +
      '</button><button class="cb" data-cmd="next" aria-label="Next track">' + ICON.next + "</button></div>";
    else if (l === "vinyl") h = '<div class="vinyl"><div class="side" id="vinyl-side"></div><div class="disc"><svg viewBox="0 0 310 310" id="vinyl-svg" aria-hidden="true"></svg>' + art() + '<div class="hole"></div></div>' +
      '<div class="side right"><div><div class="t1" data-sp="title"></div><div class="t2" data-sp="artist"></div></div><div class="prog"><i data-sp="prog"></i></div>' + ctl() + "</div></div>";
    else h = cardsHtml();
    a.innerHTML = h;
    built = buildKey();
    lastArt = null;
    ["usage", "bar", "backdrop", "pill", "vinyl"].forEach(function (x) { bodyCls("L-" + x, x === l); });
  }

  // ── Spotify ──
  function setAll(key, fn) { each('[data-sp="' + key + '"]', fn); }
  function mmss(ms) { var s = Math.max(0, Math.floor(ms / 1000)); return Math.floor(s / 60) + ":" + ("0" + (s % 60)).slice(-2); }
  function spPos() { if (!sp || !sp.track) return 0; var p = sp.progressMs + (sp.playing ? Date.now() - spAt : 0); return Math.min(p, sp.track.durationMs || p); }
  function drawPlayer() {
    var t = sp && sp.track, l = layout();
    setAll("title", function (e) { e.textContent = t ? t.name : (sp && sp.connected === false ? "Spotify not connected" : sp && sp.error ? "Spotify unavailable" : "Nothing playing"); });
    setAll("artist", function (e) { e.textContent = t ? (t.artists || t.album || "") : (sp && sp.connected === false ? "Connect it in Settings" : sp && sp.error ? sp.error : "Start music on any device"); });
    setAll("device", function (e) { e.textContent = sp && sp.device && sp.device.name ? "Playing on " + sp.device.name : (t ? "Spotify" : "Not playing"); });
    setAll("toggle", function (e) { e.innerHTML = sp && sp.playing ? ICON.pause : ICON.play; e.setAttribute("aria-label", sp && sp.playing ? "Pause" : "Play"); });
    var img = t && t.image ? t.image : null;
    if (img !== lastArt) {
      lastArt = img;
      setAll("art", function (e) { e.innerHTML = img ? '<img alt="" src="' + esc(img) + '">' : ICON.note; });
      var bg = $("bgimg");
      if (img) bg.src = img; else bg.removeAttribute("src");
    }
    setAll("pill", function (e) { e.style.display = t ? "flex" : "none"; });
    bodyCls("has-art", !!img && l === "backdrop");
    setAll("shuffle", function (e) { e.className = "cb " + (sp && sp.shuffle ? "on" : "off"); e.setAttribute("aria-pressed", sp && sp.shuffle ? "true" : "false"); });
    setAll("repeat", function (e) {
      var r = (sp && sp.repeat) || "off";
      e.className = "cb " + (r === "off" ? "off" : "on"); e.innerHTML = ICON.repeat + (r === "track" ? "<small>1</small>" : "");
      e.setAttribute("aria-label", r === "off" ? "Repeat: off" : r === "track" ? "Repeat: this song" : "Repeat: on");
    });
    setAll("like", function (e) { var on = !!(sp && sp.liked); e.className = "cb" + (on ? " on" : ""); e.innerHTML = on ? ICON.heartFill : ICON.heart; e.setAttribute("aria-pressed", on ? "true" : "false"); });
    setAll("volbox", function (e) { e.style.visibility = sp && sp.device && sp.device.supportsVolume ? "visible" : "hidden"; });
    setAll("vol", function (e) { if (!volDrag && sp && sp.device && sp.device.volume !== null && sp.device.volume !== undefined) e.value = sp.device.volume; });
    tickPlayer();
  }
  function tickPlayer() {
    var t = sp && sp.track, p = seekDrag !== null ? seekDrag : spPos(), d = t && t.durationMs ? t.durationMs : 0, pc = d ? Math.min(100, p / d * 100) : 0;
    setAll("prog", function (e) { e.style.width = pc + "%"; });
    setAll("knob", function (e) { e.style.left = pc + "%"; });
    setAll("pos", function (e) { e.textContent = t ? mmss(p) : ""; });
    setAll("dur", function (e) { e.textContent = t ? mmss(d) : ""; });
    if (sp && sp.playing && d && p >= d - 500 && Date.now() - spAt > 3000) schedule(800); // track ended: look again soon
  }

  function welcome(msg) { $("app").innerHTML = '<div class="welcome"><b>Welcome</b>' + esc(msg) + '<a href="' + setup() + '">Open Settings</a></div>'; built = ""; }
  function draw() {
    $("settings").href = setup();
    if (!UH.key()) { welcome("Open Settings to create your link and sign in to Claude and ChatGPT."); return; }
    if (last && last.claude && last.codex && last.claude.status === "signedout" && last.codex.status === "signedout" && !(last.claude.meters || []).length) {
      welcome("Sign in to Claude and ChatGPT to see your limits here."); return;
    }
    if (built !== buildKey()) build();
    render("claude"); render("codex"); renderVinyl(); drawPlayer(); renderAg(); drawStatus();
  }

  // ── bottom line ──
  function footParts() {
    var f = P("footer"), parts = [], d = new Date(now());
    f.forEach(function (k) {
      var s = "";
      if (k === "time") s = esc(hm(d));
      else if (k === "date") s = esc(dateShort(d));
      else if (k === "weather") s = wxLine(true);
      else if (k === "prayer") s = P("prayerOn") ? prayerLine(true) : "";
      else if (k === "countdown") s = countdownLine();
      if (s) parts.push(s);
    });
    return parts;
  }
  function renderFoot() {
    var f = P("footer"), parts = footParts(), set = f.indexOf("settings") >= 0;
    setHtml($("fl"), parts.join('<span class="sep"> · </span>'));
    $("settings").hidden = !set;
    $("foot").hidden = !parts.length && !set;
  }

  // ── Claude / OpenAI status pages (fetched by this phone; nothing goes through the server) ──
  function getJson(url, ms) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var tm = setTimeout(function () { if (ctrl) ctrl.abort(); }, ms || 15000);
    return fetch(url, { cache: "no-store", credentials: "omit", signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { clearTimeout(tm); return r.ok ? r.json() : null; })
      .then(null, function () { clearTimeout(tm); return null; });
  }
  function fetchStatus() {
    if (!P("statusDots") || statBusy || PREVIEW) return;
    if (stat && Date.now() - stat.at < 5 * 60 * 1000 && stat.scope === P("statusScope")) return;
    statBusy = true;
    Promise.all([getJson("https://status.claude.com/api/v2/summary.json"), getJson("https://status.openai.com/api/v2/summary.json")]).then(function (r) {
      statBusy = false;
      var scope = P("statusScope");
      stat = { at: Date.now(), scope: scope, claude: r[0] ? X.statusOf(r[0], null) : null,
        codex: r[1] ? X.statusOf(r[1], scope === "all" ? null : /codex|chatgpt/i) : null };
      UH.set("uh.status", stat);
      drawStatus();
    });
  }
  function drawStatus() {
    var fresh = stat && Date.now() - stat.at < 30 * 60 * 1000;
    each("[data-status]", function (b) {
      var s = P("statusDots") && fresh ? stat[b.getAttribute("data-status")] : null, on = !!(s && s.level > 0);
      b.hidden = !on;
      var cd = b.closest(".card");
      if (cd) cd.classList.toggle("sd-on", on);
      if (on) { b.className = "sdot l" + s.level; b.textContent = s.level >= 3 ? "Outage" : s.level === 2 ? "Problems" : "Minor issue"; b.setAttribute("aria-label", "Service problems: tap for details"); }
    });
  }
  function showStatus(svc) {
    var s = stat && stat[svc];
    if (!s) return;
    toast((svc === "claude" ? "Claude status: " : "OpenAI status: ") + (s.items.length ? s.items.join(" • ") : "some problems reported") + " (" + fmt(Date.now() - stat.at) + " ago)");
  }

  // ── history (this device only) and alerts ──
  function addHist(svc, r) {
    var t = Math.round((r.okAt || now()) / 60000), changed = false;
    (r.meters || []).forEach(function (m) {
      if (typeof m.usedPercent !== "number") return;
      var k = svc + ":" + m.key, a = hist[k] || (hist[k] = []), l = a[a.length - 1], u = Math.round(m.usedPercent * 10) / 10;
      if (l && t <= l[0]) return;
      if (!l || l[1] !== u || t - l[0] >= 15) { a.push([t, u]); changed = true; }
    });
    if (!changed) return;
    var cut = t - 8 * 1440;
    for (var k in hist) {
      if (!Object.prototype.hasOwnProperty.call(hist, k)) continue;
      var a2 = hist[k].filter(function (s) { return s[0] >= cut; });
      if (a2.length > 1500) a2 = a2.slice(-1500);
      if (a2.length) hist[k] = a2; else delete hist[k];
    }
    UH.set("uh.hist", hist);
  }
  function checkAlerts(svc, r) {
    var changed = false;
    (r.meters || []).forEach(function (m) {
      if (typeof m.usedPercent !== "number") return;
      var k = svc + ":" + m.key, a = alerts[k], used = m.usedPercent, left = Math.round(100 - used), ra = m.resetsAt ? Date.parse(m.resetsAt) || 0 : 0;
      var name = cardName(svc) + " " + m.label, isLow = left <= P("lowAt");
      if (!a) { alerts[k] = { low: isLow, used: used, ra: ra }; changed = true; return; }
      var didReset = a.used >= 5 && (a.used - used >= 10 || (a.ra && ra && ra - a.ra > 30 * 60 * 1000 && used < a.used));
      if (didReset && P("resetAlert")) notify("ok", name + " limit reset: " + left + "% left", "ok");
      else if (isLow && !a.low && P("lowAlert")) notify("warn", name + ": only " + left + "% left" + (ra > now() ? ", resets in " + fmt(ra - now()) : ""), "warn");
      if (a.low !== isLow || a.used !== used || a.ra !== ra) { a.low = isLow; a.used = used; a.ra = ra; changed = true; }
    });
    if (changed) UH.set("uh.alerts", alerts);
  }
  function notify(kind, text, sound) {
    var el = $("alert");
    el.className = kind;
    el.innerHTML = "<i></i><span>" + esc(text) + "</span>";
    el.hidden = false;
    clearTimeout(alertT);
    alertT = setTimeout(hideAlert, 12000);
    if (P("alertSound") && sound) chime(sound);
  }
  function hideAlert() { $("alert").hidden = true; }

  // ── sounds (the iPhone allows them after the first touch) ──
  function unlockAudio() {
    try {
      if (!ac) { var A = window.AudioContext || window.webkitAudioContext; if (A) ac = new A(); }
      if (ac && ac.state === "suspended") ac.resume();
    } catch (e) {}
  }
  function tone(f, at, dur, vol) {
    var o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + at;
    o.type = "sine"; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(ac.destination); o.start(t); o.stop(t + dur + 0.05);
  }
  function chime(kind) {
    if (!ac || PREVIEW) return;
    try {
      if (kind === "warn") { tone(660, 0, 0.35, 0.25); tone(523, 0.35, 0.5, 0.25); }
      else if (kind === "ok") { tone(523, 0, 0.3, 0.2); tone(659, 0.18, 0.3, 0.2); tone(784, 0.36, 0.6, 0.2); }
      else if (kind === "prayer") { tone(523, 0, 1.6, 0.14); tone(659, 0.6, 1.6, 0.12); tone(784, 1.2, 2.2, 0.12); }
      else if (kind === "break") { tone(784, 0, 0.4, 0.22); tone(659, 0.3, 0.7, 0.22); }
      else if (kind === "work") { tone(523, 0, 0.3, 0.22); tone(784, 0.25, 0.7, 0.22); }
      else [0, 0.35, 0.7, 1.4, 1.75, 2.1].forEach(function (t) { tone(880, t, 0.22, 0.3); });
    } catch (e) {}
  }

  // ── weather (Open-Meteo, fetched by this phone, cached 20 minutes) ──
  function wxKey() { var l = P("loc"); return l ? l.lat + "," + l.lon + "," + P("units") + "," + P("windUnit") : ""; }
  function wxData() { return wx && wx.key === wxKey() ? wx.data : null; }
  function wxWanted() {
    if (!P("loc")) return false;
    return hasPage("weather") || (hasPage("clock") && P("clockWeather")) || P("footer").indexOf("weather") >= 0;
  }
  function fetchWx(force) {
    var k = wxKey();
    if (!k || wxBusy || !wxWanted()) return;
    if (!force && wx && wx.key === k && Date.now() - wx.at < 20 * 60 * 1000) return;
    if (!force && Date.now() - wxErrAt < 5 * 60 * 1000) return;
    wxBusy = true;
    getJson(X.weatherUrl(P("loc"), P("units"), P("windUnit"))).then(function (j) {
      wxBusy = false;
      var d = j ? X.parseWeather(j, Date.now()) : null;
      if (d && wxKey() === k) { wx = { at: Date.now(), key: k, data: d }; wxErrAt = 0; UH.set("uh.wx", wx); }
      else if (!d) wxErrAt = Date.now();
      renderWeather(); renderClocks();
    });
  }
  function temp(v) { return v === null || v === undefined ? "–" : Math.round(v) + "°"; }
  function wind(v) { var u = P("windUnit"); return Math.round(v) + (u === "mph" ? " mph" : u === "ms" ? " m/s" : " km/h"); }
  function wxLine(short) {
    var d = wxData();
    if (!d || !d.current) return "";
    var c = d.current, w = X.wmo(c.code, c.isDay), td = d.daily[0], s = '<span class="wli">' + X.icon(w.icon) + "</span>" + temp(c.temp);
    if (!short) { s += " " + esc(w.text); if (td && td.max !== null) s += " · H " + temp(td.max) + " L " + temp(td.min); }
    return s;
  }
  function weatherHtml() {
    var loc = P("loc");
    if (!loc) return pageEmpty("Weather", "Pick your city in Settings → Weather.", "#sec-weather");
    var d = wxData();
    if (!d) return pageEmpty(wxErrAt ? "Can't load the weather right now" : "Loading the weather…", wxErrAt ? "It tries again in a few minutes." : "");
    var c = d.current, w = X.wmo(c.code, c.isDay), tz = d.tz || loc.tz || "", t = now();
    var meta = [];
    if (c.feels !== null) meta.push("<span>Feels " + temp(c.feels) + "</span>");
    if (c.humidity !== null) meta.push("<span>Humidity " + Math.round(c.humidity) + "%</span>");
    if (c.wind !== null) meta.push("<span>Wind " + wind(c.wind) + "</span>");
    var h = '<div class="wx-now"><div class="wx-ic">' + X.icon(w.icon) + '</div><div class="wx-t">' + temp(c.temp) + '</div><div class="wx-d">' + esc(w.text) + "</div>" +
      '<div class="wx-m">' + meta.join(" · ") + '</div><div class="wx-loc">' + ICON.pin + "<span>" + esc(loc.name) + " · " + (Date.now() - wx.at < 90000 ? "updated just now" : "updated " + esc(hm(new Date(wx.at)))) + "</span></div></div>";
    var hrs = d.hourly.filter(function (x) { return x.t > t - 30 * 60 * 1000; }).slice(0, 8);
    var days = d.daily.slice(0, 5), lo = Infinity, hi = -Infinity;
    days.forEach(function (x) { if (x.min !== null && x.min < lo) lo = x.min; if (x.max !== null && x.max > hi) hi = x.max; });
    var span = hi - lo || 1;
    h += '<div class="wx-r"><div class="wx-hours">' + hrs.map(function (x, i) {
      var nowCol = i === 0 && c.temp !== null, code = nowCol && c.code !== null ? c.code : x.code, dayc = nowCol ? c.isDay : x.isDay;
      return '<div class="wh"><span>' + (i === 0 ? "Now" : esc(hourOnly(new Date(x.t), tz))) + "</span>" + X.icon(X.wmo(code, dayc).icon) + "<b>" + temp(nowCol ? c.temp : x.temp) + "</b><i>" + (x.pop ? Math.round(x.pop) + "%" : "&nbsp;") + "</i></div>";
    }).join("") + '</div><div class="wx-days">' + days.map(function (x, i) {
      var p = x.date.split("-"), dd = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2], 12)), a = x.min === null ? 0 : (x.min - lo) / span * 100, b = x.max === null ? 100 : (x.max - lo) / span * 100;
      return '<div class="wd"><span class="dn">' + (i === 0 ? "Today" : esc(wday(dd, "UTC"))) + "</span>" + X.icon(X.wmo(x.code, true).icon) + '<span class="pp">' + (x.pop ? Math.round(x.pop) + "%" : "") + "</span>" +
        '<span class="lo">' + temp(x.min) + '</span><span class="rng"><b style="left:' + a.toFixed(1) + "%;width:" + Math.max(4, b - a).toFixed(1) + '%"></b></span><span class="hi">' + temp(x.max) + "</span></div>";
    }).join("") + "</div>";
    var td = d.daily[0], mo = X.moon(new Date(t)), sun = [];
    if (td && td.sunrise) sun.push("<span>" + X.icon("sunrise") + esc(hm(new Date(td.sunrise), tz)) + "</span>");
    if (td && td.sunset) sun.push("<span>" + X.icon("sunset") + esc(hm(new Date(td.sunset), tz)) + "</span>");
    sun.push('<span class="moon">' + X.moonSvg(mo.phase) + esc(mo.name) + "</span>");
    return h + '<div class="wx-sun">' + sun.join("") + "</div></div>";
  }
  function renderWeather() { each("[data-wx]", function (el) { setHtml(el, weatherHtml()); }); }

  // ── prayer times (calculated on this phone) ──
  var PR = ["fajr", "sunrise", "dhuhr", "asr", "maghrib", "isha"], PR_NAMES = { fajr: "Fajr", sunrise: "Sunrise", dhuhr: "Dhuhr", asr: "Asr", maghrib: "Maghrib", isha: "Isha" };
  var prMemo = {}, prCount = 0;
  function locTz() { var l = P("loc"); return (l && l.tz) || ""; }
  function ymdAt(ms, tz) {
    if (tz) {
      var f = dtf("ymd|" + tz, { timeZone: tz, year: "numeric", month: "numeric", day: "numeric" }, "en-US");
      if (f && f.formatToParts) {
        var o = {};
        f.formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = p.value; });
        if (o.year && o.month && o.day) return { y: +o.year, m: +o.month, d: +o.day };
      }
    }
    var d = new Date(ms);
    return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
  }
  function addDay(day, n) { var d = new Date(Date.UTC(day.y, day.m - 1, day.d + n)); return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }; }
  function weekday(day) { return new Date(Date.UTC(day.y, day.m - 1, day.d)).getUTCDay(); }
  function prMethod() { var m = P("prayerMethod"), l = P("loc") || {}; return m === "auto" ? X.autoMethod(l.cc, locTz() || deviceTz()) : m; }
  function deviceTz() { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; } }
  function prayersFor(day) {
    var l = P("loc");
    if (!l) return null;
    var opt = { method: prMethod(), asr: P("asrMethod"), highLat: P("highLat"), adjust: P("prayerAdjust"), ramadan: hijriMonth(day) === 9 };
    var key = day.y + "-" + day.m + "-" + day.d + "|" + l.lat + "," + l.lon + "|" + JSON.stringify(opt);
    if (!prMemo[key]) {
      if (++prCount > 12) { prMemo = {}; prCount = 1; }
      prMemo[key] = X.prayerTimes(day, l.lat, l.lon, opt);
    }
    return prMemo[key];
  }
  function prayerState() {
    if (!P("loc")) return null;
    var tz = locTz(), t = now(), day = ymdAt(t, tz), today = prayersFor(day);
    if (!today) return null;
    var list = PR.map(function (k) { return { k: k, at: today[k] }; }), next = null;
    for (var i = 0; i < list.length; i++) if (list[i].k !== "sunrise" && list[i].at && list[i].at.getTime() > t) { next = list[i]; break; }
    if (!next) { var tom = prayersFor(addDay(day, 1)); if (tom && tom.fajr) next = { k: "fajr", at: tom.fajr, tomorrow: true }; }
    return { day: day, list: list, next: next, tz: tz, friday: weekday(day) === 5 };
  }
  function prName(k, friday) { return k === "dhuhr" && friday ? "Jumu'ah" : PR_NAMES[k]; }
  function prayerLine(short) {
    var s = prayerState();
    if (!s || !s.next) return "";
    var n = s.next, at = n.at.getTime();
    return (short ? "" : '<span class="wli">' + ICON.mosque + "</span>") + esc(prName(n.k, s.friday && !n.tomorrow)) + " " + esc(hm(n.at, s.tz)) +
      (short ? "" : ' · in <b data-reset="' + at + '">' + fmt(at - now()) + "</b>");
  }
  function prayerHtml() {
    var l = P("loc");
    if (!P("prayerOn")) return pageEmpty("Prayer times are off", "Turn them on in Settings → Prayer times.", "#sec-prayer");
    if (!l) return pageEmpty("Prayer times", "Pick your city in Settings → Weather, then check the method in Settings → Prayer times.", "#sec-weather");
    var s = prayerState();
    if (!s) return pageEmpty("Prayer times", "Couldn't work out the times for this place.");
    var t = now(), meth = X.PRAYER_METHODS[prMethod()], tom = !!(s.next && s.next.tomorrow), list = s.list, fri = s.friday;
    if (tom) { // after Isha: tomorrow's times, Fajr next
      var td2 = addDay(s.day, 1), tp = prayersFor(td2);
      if (tp) { list = PR.map(function (k) { return { k: k, at: tp[k] }; }); fri = weekday(td2) === 5; }
    }
    var cols = list.filter(function (x) { return x.k !== "sunrise" || P("prayerSunrise"); });
    var h = '<div class="pr-top"><span><b>' + esc(l.name) + "</b> · " + esc(meth ? meth.name : "") + (P("asrMethod") === "hanafi" ? " · Hanafi Asr" : "") + "</span><span>" +
      (tom ? '<span class="tm">Tomorrow</span> · ' : "") + esc(hijri(new Date(t + (tom ? 864e5 : 0)))) + "</span></div>";
    h += '<div class="pr-list">' + cols.map(function (x) {
      var at = x.at ? x.at.getTime() : null, isNext = s.next && s.next.k === x.k && (tom ? x.k === "fajr" : !s.next.tomorrow), past = !tom && at !== null && at <= t && !isNext;
      var txt = x.at ? hm(x.at, s.tz) : "–", m = /^(.*?)\s*([AaPp]\.?[Mm]\.?)$/.exec(txt);
      return '<div class="pp' + (isNext ? " next" : "") + (past ? " past" : "") + (x.k === "sunrise" ? " sr" : "") + '"><span class="pn">' + esc(prName(x.k, fri)) + "</span>" +
        '<span class="pt">' + esc(m ? m[1] : txt) + '</span><span class="pa">' + (m ? esc(m[2].toUpperCase()) : "&nbsp;") + "</span>" +
        '<span class="pc">' + (isNext ? 'in <b data-reset="' + at + '">' + fmt(at - t) + "</b>" : "&nbsp;") + "</span></div>";
    }).join("") + "</div>";
    return h;
  }
  function renderPrayer() { each("[data-pr]", function (el) { setHtml(el, prayerHtml()); }); }
  function prayerChimeCheck() {
    if (PREVIEW || !P("prayerOn") || !P("prayerChime") || Date.now() - lastChimeCheck < 10000) return;
    lastChimeCheck = Date.now();
    var s = prayerState();
    if (!s) return;
    var t = now();
    s.list.forEach(function (x) {
      if (x.k === "sunrise" || !x.at) return;
      var d = t - x.at.getTime(), id = x.k + x.at.getTime();
      if (d >= 0 && d < 90000 && chimed !== id) { chimed = id; chime("prayer"); toast("It's time for " + prName(x.k, s.friday)); }
    });
  }

  // ── countdowns, note, counters ──
  function cdList() {
    var t = new Date(now());
    return P("countdowns").map(function (c) { var o = X.nextOccurrence(c, t); return { name: c.name, days: o.days, at: o.at }; })
      .filter(function (x) { return x.days >= 0; }).sort(function (a, b) { return a.days - b.days; });
  }
  function cdWhen(x) { return x.days === 0 ? "today" : x.days === 1 ? "tomorrow" : "in " + x.days + " days"; }
  function countdownLine() { var l = cdList()[0]; return l ? esc(l.name) + " " + cdWhen(l) : ""; }
  function ctrs() { var k = dayKey(new Date()); if (counters.day !== k) counters = { day: k, v: {} }; return counters; }
  function counterAdd(name, d) {
    var c = ctrs(), v = Math.max(0, (c.v[name] || 0) + d);
    c.v[name] = v;
    UH.set("uh.counters", c);
    renderToday();
    if (d < 0) toast(name + ": " + v);
  }
  function miniRing(frac, col) {
    var R = 50, C = 2 * Math.PI * R, off = C * (1 - Math.max(0, Math.min(1, frac)));
    return '<svg viewBox="0 0 120 120" aria-hidden="true"><circle class="trk" cx="60" cy="60" r="50" fill="none" stroke-width="10"/>' +
      '<circle class="val" cx="60" cy="60" r="50" fill="none" stroke-width="10" stroke-linecap="round" stroke="' + col + '" stroke-dasharray="' + C.toFixed(2) + '" stroke-dashoffset="' + off.toFixed(2) + '"/></svg>';
  }
  function todayHtml() {
    var cds = cdList(), note = P("note"), cs = P("counters"), d = new Date(now()), cols = [];
    if (cds.length) cols.push('<div class="td-c"><div class="sec">Countdowns</div>' + cds.slice(0, 5).map(function (x) {
      return '<div class="cd">' + (x.days === 0 ? '<b class="tdy">Today</b>' : "<b>" + x.days + '<span class="cdu">' + (x.days === 1 ? "day" : "days") + "</span></b>") +
        '<div class="cdt"><div class="cdn">' + esc(x.name) + "</div><small>" + esc(dateShort(x.at)) + "</small></div></div>";
    }).join("") + "</div>");
    if (note) cols.push('<div class="td-c td-note"><div class="sec">Note</div><div class="note-t">' + esc(note) + "</div></div>");
    if (cs.length) {
      var c = ctrs();
      cols.push('<div class="td-c"><div class="sec">Counters</div><div class="ctrs">' + cs.map(function (x) {
        var v = c.v[x.name] || 0, g = x.goal || 0, done = g && v >= g;
        return '<button class="ctr" data-counter="' + esc(x.name) + '" data-hold="counter" aria-label="' + esc(x.name) + ": " + v + (g ? " of " + g : "") + '">' +
          '<div class="ring">' + miniRing(g ? v / g : (v ? 1 : 0), done ? "var(--ok)" : "var(--spot)") + '<div class="mid"><div class="pct">' + v + "</div>" + (g ? '<div class="lbl">of ' + g + "</div>" : "") + "</div></div>" +
          "<span>" + esc(x.name) + "</span></button>";
      }).join("") + '</div><div class="ctr-h">Tap +1 · hold −1</div></div>');
    }
    var head = '<div class="td-h"><b>' + esc(dateLong(d)) + "</b><span>" + esc(hijri(d)) + "</span></div>";
    if (!cols.length) return head + pageEmpty("Nothing here yet", "Add countdowns, a note or daily counters in Settings → Today page.", "#sec-today");
    return head + '<div class="td-cols n' + cols.length + '">' + cols.join("") + "</div>";
  }
  function renderToday() { each("[data-today]", function (el) { setHtml(el, todayHtml()); }); }

  // ── focus timer ──
  var fo = UH.get("uh.focus");
  if (!fo || typeof fo !== "object" || !fo.ph) fo = { ph: "work", n: 0, run: false, end: 0, left: null, day: "", done: 0 };
  function foSave() { if (!PREVIEW) UH.set("uh.focus", fo); }
  function foDur(ph) { return (ph === "work" ? P("focusWork") : ph === "short" ? P("focusShort") : P("focusLong")) * 60000; }
  function foLeft() { return fo.run ? fo.end - Date.now() : (fo.left === null || fo.left === undefined ? foDur(fo.ph) : fo.left); }
  function foDone() { var k = dayKey(new Date()); if (fo.day !== k) { fo.day = k; fo.done = 0; } return fo.done; }
  function foNext(finished) {
    foDone();
    if (fo.ph === "work") { if (finished) fo.done++; fo.n++; fo.ph = fo.n % P("focusRounds") === 0 ? "long" : "short"; }
    else { if (fo.ph === "long") fo.n = 0; fo.ph = "work"; }
    fo.left = null;
    fo.run = !!(finished && P("focusAuto"));
    if (fo.run) fo.end = Date.now() + foDur(fo.ph);
  }
  function foAction(a) {
    unlockAudio();
    if (a === "start") {
      if (fo.run) { fo.left = fo.end - Date.now(); fo.run = false; }
      else { var l = foLeft(); if (l <= 0) l = foDur(fo.ph); fo.end = Date.now() + l; fo.run = true; }
    } else if (a === "skip") foNext(false);
    else if (a === "reset") { fo.run = false; fo.left = null; fo.ph = "work"; fo.n = 0; }
    foSave(); renderFocus(true);
  }
  function foTick() {
    if (fo.run && Date.now() >= fo.end) {
      var was = fo.ph;
      foNext(true); foSave();
      if (!PREVIEW) {
        if (P("focusSound")) chime(was === "work" ? "break" : "work");
        toast(was === "work" ? "Focus done. Time for a break." : "Break's over. Back to focus.");
        if (idleDimmed) wake();
        var pos = posOf("focus");
        if (pos && cur !== pos) go(pos);
      }
      renderFocus(true);
    } else if (fo.run) renderFocus(false);
  }
  function foPhName(ph) { return ph === "work" ? "Focus" : ph === "short" ? "Short break" : "Long break"; }
  function renderFocus(full) {
    var els = document.querySelectorAll("[data-fo]");
    if (!els.length) return;
    var l = Math.max(0, foLeft()), dur = foDur(fo.ph), s = Math.ceil(l / 1000), txt = Math.floor(s / 60) + ":" + pad(s % 60);
    var started = fo.run || (fo.left !== null && fo.left !== undefined && fo.left < dur);
    var key = [fo.ph, fo.run, started, fo.n, foDone(), P("focusRounds"), P("focusWork"), P("focusShort"), P("textSize"), P("ringWidth")].join("|");
    if (!full) {
      var partial = true;
      for (var e = 0; e < els.length; e++) if (els[e]._fk !== key) partial = false;
      if (partial) { // only the time and the ring move: keep the buttons in place so taps land
        for (e = 0; e < els.length; e++) {
          var tEl = els[e].querySelector(".fo-time"), v = els[e].querySelector(".val");
          if (tEl) tEl.textContent = txt;
          if (v) v.setAttribute("stroke-dashoffset", (2 * Math.PI * 50 * (1 - (dur ? l / dur : 0))).toFixed(2));
        }
        return;
      }
    }
    var col = fo.ph === "work" ? "var(--claude)" : "var(--ok)", rounds = P("focusRounds"), filled = fo.ph === "long" ? rounds : fo.n % rounds, dots = "";
    for (var i = 0; i < rounds; i++) dots += "<i" + (i < filled ? ' class="on"' : "") + "></i>";
    var h = '<div class="ring fo-ring">' + miniRing(dur ? l / dur : 0, col) + '<div class="mid"><div class="fo-time">' + txt + '</div><div class="fo-ph">' + foPhName(fo.ph) + "</div></div></div>" +
      '<div class="fo-side"><div class="fo-dots" aria-label="Focus rounds">' + dots + '</div><div class="trow"><button class="pb go" data-focus="start">' + (fo.run ? "Pause" : started ? "Resume" : "Start") + "</button>" +
      '<button class="pb" data-focus="skip">Skip</button><button class="pb" data-focus="reset">Reset</button></div>' +
      '<div class="fo-today">' + (foDone() ? foDone() + " focus session" + (foDone() === 1 ? "" : "s") + " today" : "Focus " + P("focusWork") + " min · break " + P("focusShort") + " min") + "</div></div>";
    for (var j = 0; j < els.length; j++) { els[j]._fk = key; els[j]._h = h; els[j].innerHTML = h; }
  }

  // ── usage history charts (from this device's own samples) ──
  function statsItems() {
    var items = [];
    svcList().forEach(function (s) {
      if (s === "ag") return;
      var r = last && last[s];
      pickMeters(s, r && r.meters).forEach(function (m) { if (items.length < 4) items.push({ svc: s, m: m }); });
    });
    return items;
  }
  function chartData(it) {
    var k = it.svc + ":" + it.m.key, w = X.windowSec(it.m), span = w && w <= 6 * 3600 ? 864e5 : 7 * 864e5, t1 = now(), t0 = t1 - span;
    var gap = span <= 864e5 ? 2 * 3600e3 : 12 * 3600e3, pts = [], before = null;
    histFor(k).forEach(function (s) { if (s[0] < t0) before = s; else if (s[0] <= t1) pts.push(s); });
    if (before && t0 - before[0] < gap) pts.unshift([t0, before[1]]);
    if (typeof it.m.usedPercent === "number") pts.push([t1, it.m.usedPercent]);
    return { pts: pts, t0: t0, t1: t1, span: span, gap: gap };
  }
  function usedIn(pts) { var u = 0; for (var i = 1; i < pts.length; i++) { var d = pts[i][1] - pts[i - 1][1]; if (d > 0) u += d; } return u; }
  function statCard(it) {
    var d = chartData(it), lbl = d.span <= 864e5 ? "last 24 hours" : "last 7 days", u = usedIn(d.pts), nowv = Math.round(shownOf(it.m.usedPercent));
    return '<div class="stc"><div class="st-h"><i style="background:var(--' + it.svc + ')"></i>' + esc(cardName(it.svc) + " · " + it.m.label) + "<span>" + lbl + "</span></div>" +
      '<div class="st-plot" data-tap="chart" role="img" aria-label="' + esc(cardName(it.svc) + " " + it.m.label + ": " + nowv + "% " + word() + " now, used " + Math.round(u) + "% in the " + lbl) + '"></div>' +
      '<div class="st-f">' + (d.pts.length > 2 ? "used <b>" + Math.round(u) + "%</b> in the " + lbl + " · " : "Collecting history on this phone… · ") + "now <b>" + nowv + "%</b> " + word() + "</div></div>";
  }
  function drawChart(p, it) {
    var W = p.clientWidth, H = p.clientHeight;
    if (!W || !H) return;
    var d = chartData(it), col = "var(--" + it.svc + ")", padT = 6, padB = 15, padR = 38, pw = W - padR, ph = H - padT - padB;
    function xp(t) { return (t - d.t0) / d.span * pw; }
    function yp(used) { return padT + (100 - shownOf(used)) / 100 * ph; }
    var s = "";
    [0, 50, 100].forEach(function (g) { var y = (padT + (100 - g) / 100 * ph).toFixed(1); s += '<line class="gl" x1="0" x2="' + pw + '" y1="' + y + '" y2="' + y + '"/>'; });
    var segs = [], seg = [];
    d.pts.forEach(function (q, j) { if (j && q[0] - d.pts[j - 1][0] > d.gap) { segs.push(seg); seg = []; } seg.push(q); });
    if (seg.length) segs.push(seg);
    segs.forEach(function (sg) {
      if (sg.length < 2) return;
      var line = sg.map(function (q, j) { return (j ? "L" : "M") + xp(q[0]).toFixed(1) + " " + yp(q[1]).toFixed(1); }).join("");
      s += '<path d="' + line + "L" + xp(sg[sg.length - 1][0]).toFixed(1) + " " + (padT + ph) + "L" + xp(sg[0][0]).toFixed(1) + " " + (padT + ph) + 'Z" fill="' + col + '" fill-opacity=".12"/>';
      s += '<path d="' + line + '" fill="none" stroke="' + col + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>';
    });
    var lp = d.pts[d.pts.length - 1];
    if (lp) {
      var ly = yp(lp[1]);
      s += '<circle cx="' + xp(lp[0]).toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="4" fill="' + col + '" stroke="var(--surf)" stroke-width="2"/>';
      s += '<text class="dl" x="' + (pw + 7) + '" y="' + (ly + 4).toFixed(1) + '">' + Math.round(shownOf(lp[1])) + "%</text>";
    }
    var lab = d.span <= 864e5 ? ["24 h ago", "12 h", "now"] : ["7 days ago", "", "now"];
    s += '<text class="xl" x="0" y="' + (H - 2) + '">' + lab[0] + "</text>";
    if (lab[1]) s += '<text class="xl" x="' + (pw / 2).toFixed(1) + '" y="' + (H - 2) + '" text-anchor="middle">' + lab[1] + "</text>";
    s += '<text class="xl" x="' + pw + '" y="' + (H - 2) + '" text-anchor="end">' + lab[2] + "</text>";
    p.innerHTML = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">' + s + '<g class="xh"></g></svg>';
    p._chart = { d: d, pw: pw, xp: xp, yp: yp, it: it };
  }
  function chartTap(p, x) {
    var c = p._chart;
    if (!c || !c.d.pts.length) return;
    var r = p.getBoundingClientRect(), t = c.d.t0 + Math.max(0, Math.min(1, (x - r.left) / c.pw)) * c.d.span, best = null;
    c.d.pts.forEach(function (q) { if (!best || Math.abs(q[0] - t) < Math.abs(best[0] - t)) best = q; });
    var g = p.querySelector(".xh"), bx = c.xp(best[0]), by = c.yp(best[1]), label = (Date.now() - best[0] < 60000 ? "now" : wday(new Date(best[0])) + " " + hm(new Date(best[0]))) + " · " + Math.round(shownOf(best[1])) + "% " + word();
    var tw = label.length * 6.4 + 14, tx = Math.max(0, Math.min(c.pw - tw, bx - tw / 2));
    g.innerHTML = '<line x1="' + bx.toFixed(1) + '" x2="' + bx.toFixed(1) + '" y1="0" y2="' + (p.clientHeight - 15) + '" class="xhl"/><circle cx="' + bx.toFixed(1) + '" cy="' + by.toFixed(1) + '" r="5" fill="var(--' + c.it.svc + ')" stroke="var(--surf)" stroke-width="2"/>' +
      '<rect x="' + tx.toFixed(1) + '" y="0" width="' + tw.toFixed(1) + '" height="20" rx="6" class="tt"/><text x="' + (tx + tw / 2).toFixed(1) + '" y="14" text-anchor="middle" class="ttt">' + esc(label) + "</text>";
    clearTimeout(p._tt);
    p._tt = setTimeout(function () { g.innerHTML = ""; }, 5000);
  }
  function renderStats() {
    each("[data-stats]", function (el) {
      var items = statsItems();
      if (!items.length) { setHtml(el, pageEmpty("Usage history", "It fills in as this phone checks your usage.")); return; }
      el._h = null;
      el.innerHTML = '<div class="sts n' + items.length + '">' + items.map(statCard).join("") + "</div>";
      each(".st-plot", function (p, i) { drawChart(p, items[i]); }, el);
    });
  }

  // ── pages around the main screen ──
  function pageMap() { var m = P("pages"); if (tempPage) m[tempPage.pos] = tempPage.type; return m; }
  function posOf(t) { var m = pageMap(); for (var i = 0; i < POS.length; i++) if (m[POS[i]] === t) return POS[i]; return ""; }
  function hasPage(t) { return !!posOf(t); }
  function curType() { return cur === "home" ? "home" : pageMap()[cur]; }
  function clockPageHtml() {
    return '<div class="clk"><div class="clk-face" data-tap="clock" data-hold="clock" role="button" aria-label="Clock. Tap for timer, hold to change style"></div>' +
      '<div class="clk-sub"><div class="clk-date"></div><div class="clk-hijri"></div><div class="clk-lines"></div></div><div class="clk-world"></div>' +
      '<div class="tools" hidden><div class="tabs"><button data-tool="timer">Timer</button><button data-tool="stopwatch">Stopwatch</button></div><div class="tdisp"></div>' +
      '<div class="trow presets"><button class="pb" data-preset="1">1 min</button><button class="pb" data-preset="5">5</button><button class="pb" data-preset="10">10</button><button class="pb" data-preset="25">25</button><button class="pb" data-preset="+1">+1</button></div>' +
      '<div class="trow"><button class="pb go" data-tact="start">Start</button><button class="pb" data-tact="reset">Reset</button></div></div></div>';
  }
  function spotifyPageHtml() {
    return '<div class="spf">' + art() + '<div class="main"><div class="dev"><i></i><span data-sp="device"></span></div>' +
      '<div><div class="t1" data-sp="title"></div><div class="t2" data-sp="artist"></div></div>' +
      '<div class="seek" data-seek data-noswipe><div class="prog"><i data-sp="prog"></i><b class="knob" data-sp="knob"></b></div></div>' +
      '<div class="times"><span data-sp="pos"></span><span data-sp="dur"></span></div>' +
      '<div class="ctl2"><button class="cb off" data-cmd="shuffle" data-sp="shuffle" aria-label="Shuffle">' + ICON.shuffle + "</button>" +
      '<button class="cb" data-cmd="back15" aria-label="Back 15 seconds">' + ICON.back15 + "<small>15</small></button>" +
      '<button class="cb" data-cmd="prev" aria-label="Previous track">' + ICON.prev + "</button>" +
      '<button class="cb play" data-cmd="toggle" aria-label="Play or pause" data-sp="toggle">' + ICON.play + "</button>" +
      '<button class="cb" data-cmd="next" aria-label="Next track">' + ICON.next + "</button>" +
      '<button class="cb off" data-cmd="repeat" data-sp="repeat" aria-label="Repeat">' + ICON.repeat + "</button></div>" +
      '<div class="row3"><button class="cb" data-cmd="like" data-sp="like" aria-label="Save to your library">' + ICON.heart + "</button>" +
      '<label class="vol" data-sp="volbox" data-noswipe>' + ICON.vol + '<input type="range" min="0" max="100" step="1" data-sp="vol" aria-label="Volume"></label>' +
      '<button class="cb" data-panel="devices" aria-label="Choose a device">' + ICON.devices + "</button>" +
      '<button class="cb" data-panel="queue" aria-label="Up next and recently played">' + ICON.queue + "</button></div></div>" +
      '<div class="panel" data-noswipe hidden></div></div>';
  }
  function pageHtml(t) {
    if (t === "clock") return clockPageHtml();
    if (t === "spotify") return spotifyPageHtml();
    if (t === "antigravity") return '<div class="card ag" data-ag="page"><div class="head"><div class="name"><i style="background:var(--ag)"></i><span class="nm">Antigravity</span></div><div class="status"></div></div><div class="empty">Checking…</div></div>';
    if (t === "weather") return '<div class="wx" data-wx></div>';
    if (t === "prayer") return '<div class="pr" data-pr></div>';
    if (t === "stats") return '<div class="stw" data-stats></div>';
    if (t === "today") return '<div class="td" data-today></div>';
    if (t === "focus") return '<div class="fo" data-fo></div>';
    return "";
  }
  function buildPages() {
    var m = pageMap();
    if (cur !== "home" && !m[cur]) { var o = $("pg-" + cur); if (o) o.classList.remove("on"); cur = "home"; }
    POS.forEach(function (p) {
      var el = $("pg-" + p), t = m[p] || "";
      if (el.getAttribute("data-type") !== t) { el.innerHTML = t ? pageHtml(t) : ""; el.setAttribute("data-type", t); el._h = null; }
    });
    var h = "";
    if (P("hints")) POS.forEach(function (p) { if (m[p]) h += '<button class="hint h-' + p + '" data-go="' + p + '">' + CHEV[p] + esc(UH.PAGE_NAMES[m[p]] || "") + "</button>"; });
    setHtml($("hints"), h);
    navdots(); lastArt = null;
    renderClocks(); renderTools(); renderAg(); renderWeather(); renderPrayer(); renderToday(); renderFocus(true); renderStats();
  }
  function navdots() {
    var m = pageMap(), h = '<i class="nd-home' + (cur === "home" ? " on" : "") + '"></i>';
    POS.forEach(function (p) { if (m[p]) h += '<i class="nd-' + p + (cur === p ? " on" : "") + '"></i>'; });
    setHtml($("navdots"), h);
    $("navdots").hidden = !P("navDots");
  }
  function go(pos) {
    if (pos === cur) return;
    var m = pageMap();
    if (pos !== "home" && !m[pos]) return;
    var old = cur;
    prevPos = cur; cur = pos; pageSince = Date.now();
    if (old !== "home") {
      var o = $("pg-" + old);
      o.classList.add("moving"); o.classList.remove("on");
      setTimeout(function () { o.classList.remove("moving"); }, 350);
      var pl = o.querySelector(".panel");
      if (pl) pl.hidden = true;
    }
    if (pos !== "home") {
      var n = $("pg-" + pos);
      n.classList.add("moving"); void n.offsetWidth; n.classList.add("on");
      setTimeout(function () { n.classList.remove("moving"); }, 350);
    }
    bodyCls("hints", false); navdots();
    var ty = curType();
    if (ty === "spotify") { clearTimeout(timer); poll(false, true); }
    if (ty === "stats") renderStats();
    if (ty === "weather") fetchWx(false);
  }
  function onSwipe(finger) { if (cur === "home") { var pos = OPP[finger]; if (pageMap()[pos]) go(pos); } else if (finger === cur) go("home"); }
  function showHints(ms) {
    if (cur !== "home" || !P("hints")) return;
    bodyCls("hints", true);
    clearTimeout(hintT);
    hintT = setTimeout(function () { bodyCls("hints", false); }, ms || 3500);
  }
  function doubleTap() {
    var d = P("doubleTap");
    if (d === "none") return;
    if (d === "refresh") { forceRefresh(true); return; }
    if (d === "home") { if (cur !== "home") go("home"); return; }
    if (prevPos && prevPos !== cur && (prevPos === "home" || pageMap()[prevPos])) go(prevPos);
    else if (cur !== "home") go("home");
  }
  function forceRefresh(say) {
    if (Date.now() - lastForce < 30000) { if (say) toast("Checked a moment ago"); return; }
    lastForce = Date.now();
    clearTimeout(timer);
    poll(true, true);
    if (say) toast("Checking now…");
  }

  // ── idle: back to the main screen, page tour, bedside clock, dimming ──
  function toolsBusy() { return tool.sw.run || tool.tm.run || tool.alarm || (fo.run && curType() === "focus"); }
  function idleChecks() {
    if (PREVIEW) return;
    var t = Date.now(), idle = t - lastTouch, v;
    v = P("idleDim");
    if (v !== "off" && !idleDimmed && idle >= +v * 60000 && !tool.alarm) { idleDimmed = true; applyDim(); }
    var cpos = posOf("clock");
    if (P("bedside") && cpos) {
      if (UH.isNight()) { if (idle >= 60000 && cur !== cpos && !toolsBusy()) { go(cpos); bedsideOn = true; } }
      else if (bedsideOn) { bedsideOn = false; if (cur === cpos) go("home"); }
    } else bedsideOn = false;
    v = P("tour");
    if (v !== "off" && !bedsideOn && !toolsBusy()) {
      var ms = +v * 1000;
      if (idle >= ms && t - pageSince >= ms) {
        var list = ["home"], m = pageMap();
        POS.forEach(function (p) { if (m[p]) list.push(p); });
        if (list.length > 1) go(list[(list.indexOf(cur) + 1) % list.length]);
      }
      return;
    }
    v = P("autoReturn");
    if (cur !== "home" && v !== "never" && !(bedsideOn && UH.isNight()) && !toolsBusy() && t - Math.max(lastTouch, pageSince) >= +v * 1000) go("home");
  }
  function applyDim() {
    var o = 0;
    if (P("dimNight") && UH.isNight()) o = P("dimLevel") / 100;
    if (idleDimmed) o = Math.max(o, Math.min(0.92, Math.max(0.7, P("dimLevel") / 100 + 0.3)));
    var d = $("dimmer");
    d.style.opacity = String(o);
    d.classList.toggle("catch", idleDimmed || Date.now() < swallowUntil);
  }
  function wake() {
    idleDimmed = false;
    lastTouch = Date.now();
    applyDim();
    setTimeout(applyDim, 750);
  }
  function pixelShift() {
    if (!P("pixelShift") || PREVIEW) { if (document.body.style.transform) document.body.style.transform = ""; return; }
    if (Date.now() - shiftAt < 3 * 60000) return;
    shiftAt = Date.now();
    document.body.style.transform = "translate(" + Math.round(Math.random() * 8 - 4) + "px," + Math.round(Math.random() * 6 - 3) + "px)";
  }

  // ── every second / every minute ──
  function tick() {
    var t = now();
    each("[data-reset]", function (a) { a.textContent = fmt(+a.getAttribute("data-reset") - t); });
    each("[data-age]", function (a) { a.textContent = fmt(t - a.getAttribute("data-age")); });
    var dn = $("down");
    dn.style.display = offline ? "block" : "none";
    if (offline) dn.textContent = "Can't reach the server right now - showing the last numbers. Retrying…";
    renderFoot(); tickPlayer(); renderClocks(); toolTick(); foTick(); prayerChimeCheck(); idleChecks();
    if (Date.now() - lastMinute >= 60000) everyMinute();
  }
  function everyMinute() {
    lastMinute = Date.now();
    if (themeName() !== themeNow) applyTheme();
    applyDim(); pixelShift(); fetchWx(false); fetchStatus();
    renderPrayer(); renderToday(); renderWeather();
    if (curType() === "stats") renderStats();
  }
  function toast(msg) {
    var t = $("toast");
    t.textContent = msg; t.style.display = "block";
    clearTimeout(toastT);
    toastT = setTimeout(function () { t.style.display = "none"; }, 4500);
  }

  // ── polling: every 30 s by default; faster while music plays on a Spotify layout ──
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(function () { poll(false); }, ms); }
  function poll(force, spForce) {
    if (!UH.key()) { draw(); return; }
    if (busy) return;
    if (document.hidden) { schedule(5000); return; }
    busy = true;
    UH.api("usage", { force: !!force, spotify: spotOn(), spotifyForce: !!spForce, ag: hasPage("antigravity") || P("showAg") }).then(function (r) {
      busy = false;
      if (r.net || r.httpError === 503 || r.httpError === 500 || (r.httpError && r.httpError >= 502)) offline = true;
      else if (r.httpError) { offline = false; welcome(r.error || "This link doesn't work. Open Settings."); schedule(30000); return; }
      else {
        offline = false; offset = r.now - Date.now();
        last = { claude: r.claude, codex: r.codex };
        var hadSp = !!sp, wasPlaying = !!(sp && sp.playing);
        if (r.spotify) { sp = r.spotify; spAt = Date.now(); }
        if (r.antigravity) takeAg(r.antigravity);
        if (!PREVIEW) {
          UH.set("uh.last", last);
          ["claude", "codex"].forEach(function (s) { var x = last[s]; if (x && x.status === "ok") { addHist(s, x); checkAlerts(s, x); } });
          var spos = posOf("spotify");
          if (P("musicPage") && spos && hadSp && !wasPlaying && sp && sp.playing && cur === "home") go(spos);
        }
        if (r.prefsAt) syncPrefs(r.prefsAt);
      }
      draw(); tick();
      if (curType() === "stats") renderStats();
      schedule(pollMs());
    });
  }
  function pollMs() {
    var base = PREVIEW ? 60000 : (+P("pollSec") || 30) * 1000, playing = sp && sp.playing;
    if (playing && curType() === "spotify") return 5000;
    if (playing && spotOn()) return Math.min(base, 8000);
    return base;
  }
  // Settings saved to the link by another device (only when "keep this device in sync" is on)
  var syncing = false;
  function syncPrefs(at) {
    if (PREVIEW || syncing || !P("followLink") || at <= (UH.get("uh.prefsAt") || 0)) return;
    syncing = true;
    UH.api("prefs_load").then(function (r) {
      syncing = false;
      if (!r || !r.ok) return;
      UH.set("uh.prefsAt", r.at || at);
      if (r.data) { UH.applyShared(r.data); refreshAll(); toast("Settings updated from your link"); }
    });
  }
  function refreshAll() {
    FMT = {}; hijriMemo = { k: "", v: "" }; prMemo = {};
    applyTheme();
    built = "";
    buildPages(); draw(); applyDim(); pixelShift(); tick();
    fetchWx(false); fetchStatus(); drawStatus();
  }

  // ── buttons ──
  function sendCmd(cmd, extra) {
    var body = { cmd: cmd };
    if (extra) for (var k in extra) body[k] = extra[k];
    return UH.api("spotify_control", body).then(function (r) {
      if (r && r.ok === false) toast(r.error || "Spotify didn't accept that.");
      setTimeout(function () { poll(false, true); }, 700);
      return r;
    });
  }
  document.addEventListener("click", function (e) {
    if (Date.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); return; }
    var c = e.target && e.target.closest ? e.target : null;
    if (!c) return;
    lastTouch = Date.now();
    if (tool.alarm) { stopAlarm(); return; }
    var b = c.closest("[data-cmd]");
    if (b) {
      e.stopPropagation();
      var cmd = b.getAttribute("data-cmd"), extra = null;
      if (cmd === "toggle") cmd = sp && sp.playing ? "pause" : "play";
      if (cmd === "shuffle") { extra = { state: !(sp && sp.shuffle) }; if (sp) sp.shuffle = extra.state; }
      else if (cmd === "repeat") { var nx = { off: "context", context: "track", track: "off" }[(sp && sp.repeat) || "off"]; extra = { state: nx }; if (sp) sp.repeat = nx; }
      else if (cmd === "back15") { var bp = Math.max(0, spPos() - 15000); cmd = "seek"; extra = { positionMs: bp }; if (sp) { sp.progressMs = bp; spAt = Date.now(); } }
      else if (cmd === "like") {
        if (!sp || !sp.track || !sp.track.uri) return;
        if (sp.canLike === false) { toast("Reconnect Spotify once in Settings to use likes."); return; }
        extra = { uri: sp.track.uri, on: !sp.liked }; sp.liked = extra.on;
      }
      if (sp && (cmd === "pause" || cmd === "play")) { sp.progressMs = spPos(); spAt = Date.now(); sp.playing = cmd === "play"; } // feels instant
      drawPlayer(); sendCmd(cmd, extra);
      return;
    }
    var sd = c.closest("[data-status]");
    if (sd) { showStatus(sd.getAttribute("data-status")); return; }
    if (c.closest("#alert")) { hideAlert(); return; }
    var nw = c.closest("[data-news]");
    if (nw) { UH.set("uh.seen", "3.0"); $("news").hidden = true; if (nw.getAttribute("data-news") === "close") e.preventDefault(); return; }
    var g = c.closest("[data-go]");
    if (g) { go(g.getAttribute("data-go")); return; }
    var pn = c.closest("[data-panel]");
    if (pn) { openPanel(pn, pn.getAttribute("data-panel")); return; }
    if (c.closest("[data-close]")) { var pl = c.closest(".panel"); if (pl) pl.hidden = true; return; }
    var dv = c.closest("[data-device]");
    if (dv) { sendCmd("transfer", { deviceId: dv.getAttribute("data-device") }); c.closest(".panel").hidden = true; toast("Moving playback…"); return; }
    var pu = c.closest("[data-play]");
    if (pu) { sendCmd("playUri", { uri: pu.getAttribute("data-play") }); c.closest(".panel").hidden = true; return; }
    var tl = c.closest("[data-tool]");
    if (tl) { tool.mode = tl.getAttribute("data-tool"); renderTools(); return; }
    var pr = c.closest("[data-preset]");
    if (pr) { presetTimer(pr.getAttribute("data-preset")); return; }
    var ta = c.closest("[data-tact]");
    if (ta) { toolAction(ta.getAttribute("data-tact")); return; }
    var fb = c.closest("[data-focus]");
    if (fb) { foAction(fb.getAttribute("data-focus")); return; }
    var ct = c.closest("[data-counter]");
    if (ct) { if (!held) counterAdd(ct.getAttribute("data-counter"), 1); return; }
    var tp = c.closest("[data-tap]");
    if (tp && !fromTouch) { onTap(tp, e.clientX); return; }
    if (c.closest("a")) return;
    if (cur === "home" && P("tapRefresh") && c.closest("#cards,.vinyl")) forceRefresh(false);
  }, true);
  var volDrag = false;
  document.addEventListener("input", function (e) { if (e.target && e.target.getAttribute && e.target.getAttribute("data-sp") === "vol") volDrag = true; });
  document.addEventListener("change", function (e) {
    if (e.target && e.target.getAttribute && e.target.getAttribute("data-sp") === "vol") {
      volDrag = false;
      var v = +e.target.value;
      if (sp && sp.device) sp.device.volume = v;
      sendCmd("volume", { percent: v });
    }
  });
  document.addEventListener("keydown", function (e) {
    var k = e.key, map = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
    if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) return;
    lastTouch = Date.now();
    if (idleDimmed) { wake(); return; }
    if (k === "Escape") { go("home"); return; }
    if (map[k]) { e.preventDefault(); if (cur === "home") go(map[k]); else if (map[k] === OPP[cur]) go("home"); }
  });

  // ── touch: swipe, tap, double-tap, hold, seek ──
  var ts = null, holdT = null, held = false, lastTap = 0, lastTapX = 0, lastTapY = 0, singleT = null, seekDrag = null, seekEl = null;
  function seekFrac(el, x) { var r = el.querySelector(".prog").getBoundingClientRect(); return Math.max(0, Math.min(1, (x - r.left) / r.width)); }
  function seekStart(el, x) { if (!sp || !sp.track || !sp.track.durationMs) return false; seekEl = el; seekDrag = seekFrac(el, x) * sp.track.durationMs; tickPlayer(); return true; }
  function seekMove(x) { if (seekEl) { seekDrag = seekFrac(seekEl, x) * sp.track.durationMs; tickPlayer(); } }
  function seekEnd() { if (!seekEl) return; var pos = Math.round(seekDrag); seekEl = null; seekDrag = null; sp.progressMs = pos; spAt = Date.now(); tickPlayer(); sendCmd("seek", { positionMs: pos }); }
  document.addEventListener("touchstart", function (e) {
    fromTouch = true; unlockAudio();
    if (idleDimmed || Date.now() < swallowUntil) { if (idleDimmed) { swallowUntil = Date.now() + 700; wake(); } ts = null; return; } // the first touch only wakes it up
    lastTouch = Date.now(); showHints();
    if (e.touches.length !== 1) { ts = null; return; }
    var t = e.touches[0], el = e.target;
    ts = { x: t.clientX, y: t.clientY, time: Date.now(), el: el, noswipe: !!(el.closest && el.closest("[data-noswipe],input,select,textarea")) };
    var sk = el.closest && el.closest("[data-seek]");
    if (sk && seekStart(sk, t.clientX)) { ts.seek = true; return; }
    var hd = el.closest && el.closest("[data-hold]");
    held = false; clearTimeout(holdT);
    if (hd) holdT = setTimeout(function () { held = true; onHold(hd); }, 600);
    else if (cur === "home" && P("holdMain") !== "none" && !(el.closest && el.closest("button,a,input,select,label,[data-noswipe],[data-status]")))
      holdT = setTimeout(function () { held = true; onHoldMain(); }, 900);
  }, { passive: true });
  document.addEventListener("touchmove", function (e) {
    if (!ts) return;
    var t = e.touches[0];
    if (ts.seek) { seekMove(t.clientX); e.preventDefault(); return; }
    if (Math.abs(t.clientX - ts.x) > 10 || Math.abs(t.clientY - ts.y) > 10) clearTimeout(holdT);
    if (!ts.noswipe) e.preventDefault(); // no page bounce while swiping
  }, { passive: false });
  document.addEventListener("touchend", function (e) {
    clearTimeout(holdT);
    var s = ts;
    ts = null;
    if (!s) { if (Date.now() < swallowUntil) e.preventDefault(); return; }
    if (s.seek) { seekEnd(); e.preventDefault(); return; }
    if (held) { e.preventDefault(); setTimeout(function () { held = false; }, 50); return; }
    var t = e.changedTouches[0], dx = t.clientX - s.x, dy = t.clientY - s.y, ax = Math.abs(dx), ay = Math.abs(dy), dt = Date.now() - s.time;
    if (!s.noswipe && dt < 900 && Math.max(ax, ay) >= 50) { onSwipe(ax > ay ? (dx > 0 ? "right" : "left") : (dy > 0 ? "down" : "up")); return; }
    if (ax > 10 || ay > 10 || dt > 400) return;
    if (tool.alarm) { stopAlarm(); e.preventDefault(); return; }
    var inter = s.el.closest && s.el.closest("button,a,input,select,label,[data-noswipe]");
    var tn = Date.now();
    if (!inter && tn - lastTap < 320 && Math.abs(t.clientX - lastTapX) < 40 && Math.abs(t.clientY - lastTapY) < 40) { clearTimeout(singleT); lastTap = 0; e.preventDefault(); doubleTap(); return; }
    lastTap = inter ? 0 : tn; lastTapX = t.clientX; lastTapY = t.clientY;
    var tp = !inter && s.el.closest && s.el.closest("[data-tap]");
    if (tp) { e.preventDefault(); clearTimeout(singleT); var x = t.clientX; singleT = setTimeout(function () { onTap(tp, x); }, 320); }
  }, { passive: false });
  document.addEventListener("mousedown", function (e) {
    lastTouch = Date.now();
    if (idleDimmed) { swallowUntil = Date.now() + 700; wake(); e.preventDefault(); return; }
    var sk = e.target.closest && e.target.closest("[data-seek]");
    if (sk && seekStart(sk, e.clientX)) e.preventDefault();
  }, true);
  document.addEventListener("mousemove", function (e) { if (seekEl) seekMove(e.clientX); });
  document.addEventListener("mouseup", function () { if (seekEl) seekEnd(); });
  function onTap(el, x) {
    var k = el.getAttribute("data-tap");
    if (k === "clock") { var c = el.closest(".clk"), tl = c.querySelector(".tools"); tl.hidden = !tl.hidden; c.classList.toggle("tools-open", !tl.hidden); renderTools(); }
    else if (k === "chart") chartTap(el, x);
  }
  function onHold(el) {
    var k = el.getAttribute("data-hold");
    if (k === "clock") {
      var order = ["digital", "analog", "flip"], n = order[(order.indexOf(P("clockStyle")) + 1) % 3];
      UH.setP("clockStyle", n); renderClocks();
      toast("Clock style: " + n.charAt(0).toUpperCase() + n.slice(1));
    } else if (k === "counter") counterAdd(el.getAttribute("data-counter"), -1);
  }
  function onHoldMain() {
    var a = P("holdMain");
    if (a === "settings" && !PREVIEW) location.href = setup();
    else if (a === "refresh") forceRefresh(true);
  }

  // ── clock ──
  function faceKey() { return P("clockStyle") + "|" + P("clockSeconds"); }
  function faceHtml() {
    var st = P("clockStyle"), secs = P("clockSeconds");
    if (st === "analog") {
      var tk = "";
      for (var i = 0; i < 12; i++) tk += '<line x1="100" y1="' + (i % 3 ? 10 : 8) + '" x2="100" y2="' + (i % 3 ? 18 : 24) + '" stroke="var(--muted)" stroke-width="' + (i % 3 ? 2 : 4) + '" stroke-linecap="round" transform="rotate(' + i * 30 + ' 100 100)"/>';
      return '<svg class="an" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="97" fill="var(--card)"/>' + tk +
        '<line data-f="h" x1="100" y1="100" x2="100" y2="54" stroke="var(--clock)" stroke-width="7" stroke-linecap="round"/>' +
        '<line data-f="m" x1="100" y1="100" x2="100" y2="30" stroke="var(--clock)" stroke-width="4" stroke-linecap="round"/>' +
        (secs !== "none" ? '<line data-f="s" x1="100" y1="112" x2="100" y2="24" stroke="var(--claude)" stroke-width="2" stroke-linecap="round"/>' : "") +
        '<circle cx="100" cy="100" r="5" fill="var(--clock)"/></svg>';
    }
    if (st === "flip") {
      return '<div class="flip"><b data-f="d0"></b><b data-f="d1"></b><span class="colon">:</span><b data-f="d2"></b><b data-f="d3"></b>' +
        (secs === "all" ? '<span class="colon">:</span><b data-f="d4" class="sm"></b><b data-f="d5" class="sm"></b>' : "") + "</div>";
    }
    return '<div class="dg"><span data-f="hm"></span>' + (secs === "all" ? '<span class="dgs" data-f="s"></span>' : "") + '<small data-f="ap"></small></div>';
  }
  function clockLines() {
    var h = "";
    if (P("clockWeather")) { var w = wxLine(false); if (w) h += "<div>" + w + "</div>"; }
    if (P("clockPrayer") && P("prayerOn")) { var p = prayerLine(false); if (p) h += "<div>" + p + "</div>"; }
    if (P("clockCountdown")) { var c = cdList()[0]; if (c) h += "<div>" + '<span class="wli">' + ICON.cal + "</span>" + esc(c.name) + " " + cdWhen(c) + "</div>"; }
    if (P("clockMessage")) h += '<div class="msg">' + esc(P("clockMessage")) + "</div>";
    return h;
  }
  function worldHtml(d) {
    return P("worldClocks").map(function (w) {
      var nm = w.label || (UH.TZS.filter(function (z) { return z[0] === w.tz; })[0] || [w.tz, w.tz])[1];
      return '<div class="wc"><b>' + esc(hm(d, w.tz)) + "</b><span>" + esc(nm) + "</span></div>";
    }).join("");
  }
  function renderClocks() {
    var cs = document.querySelectorAll(".clk");
    if (!cs.length) return;
    var d = new Date(), st = P("clockStyle"), secs = P("clockSeconds"), h24 = UH.use24(), H = d.getHours(), M = d.getMinutes(), S = d.getSeconds();
    var hh = h24 ? pad(H) : String(H % 12 || 12), mm = pad(M), night = P("nightClock") && UH.isNight(d), key = faceKey();
    var lines = clockLines(), world = worldHtml(d);
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], face = c.querySelector(".clk-face");
      c.classList.toggle("night", night);
      c.classList.toggle("more", !!(lines || world));
      if (face.getAttribute("data-style") !== key) { face.innerHTML = faceHtml(); face.setAttribute("data-style", key); }
      var q = function (n) { return face.querySelector('[data-f="' + n + '"]'); };
      if (st === "digital") {
        q("hm").textContent = hh + ":" + mm;
        q("ap").textContent = h24 ? "" : (H < 12 ? "AM" : "PM");
        if (secs === "all") q("s").textContent = ":" + pad(S);
      } else if (st === "flip") {
        var dg = (hh.length < 2 ? " " + hh : hh) + mm + (secs === "all" ? pad(S) : "");
        for (var j = 0; j < dg.length; j++) {
          var b = q("d" + j), v = dg.charAt(j).trim();
          if (b && b.textContent !== v) { b.textContent = v; b.classList.remove("chg"); void b.offsetWidth; b.classList.add("chg"); }
        }
      } else {
        q("h").setAttribute("transform", "rotate(" + ((H % 12) * 30 + M * 0.5) + " 100 100)");
        q("m").setAttribute("transform", "rotate(" + (M * 6 + S * 0.1) + " 100 100)");
        if (q("s")) q("s").setAttribute("transform", "rotate(" + S * 6 + " 100 100)");
      }
      var dt = c.querySelector(".clk-date"), hj = c.querySelector(".clk-hijri");
      dt.textContent = P("clockDate") ? dateLong(d) : ""; dt.hidden = !P("clockDate");
      hj.textContent = P("clockHijri") ? hijri(d) : ""; hj.hidden = !P("clockHijri") || !hj.textContent;
      setHtml(c.querySelector(".clk-lines"), lines);
      setHtml(c.querySelector(".clk-world"), world);
    }
  }

  // ── timer & stopwatch (tap the clock) ──
  var tool = { mode: "timer", sw: { run: false, start: 0, acc: 0 }, tm: { dur: 300000, left: 300000, end: 0, run: false }, alarm: false };
  function fmtT(ms, up) { var s = Math.max(0, up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; return (h ? h + ":" + pad(m) : m) + ":" + pad(x); }
  function swNow() { return tool.sw.acc + (tool.sw.run ? Date.now() - tool.sw.start : 0); }
  function tmNow() { return tool.tm.run ? tool.tm.end - Date.now() : tool.tm.left; }
  function renderTools() {
    each(".tools", function (t) {
      each("[data-tool]", function (b) { b.className = b.getAttribute("data-tool") === tool.mode ? "on" : ""; }, t);
      var timerMode = tool.mode === "timer", run = timerMode ? tool.tm.run : tool.sw.run;
      t.querySelector(".tdisp").textContent = timerMode ? fmtT(tmNow(), false) : fmtT(swNow(), true);
      t.querySelector(".presets").style.display = timerMode && !run ? "flex" : "none";
      t.querySelector('[data-tact="start"]').textContent = run ? "Pause" : ((timerMode ? tool.tm.left < tool.tm.dur && tool.tm.left > 0 : tool.sw.acc > 0) ? "Resume" : "Start");
    });
  }
  function presetTimer(v) { if (tool.tm.run) return; tool.tm.dur = v === "+1" ? tool.tm.dur + 60000 : (+v) * 60000; tool.tm.left = tool.tm.dur; renderTools(); }
  function toolAction(a) {
    unlockAudio();
    var tn = Date.now();
    if (tool.mode === "timer") {
      var tm = tool.tm;
      if (a === "reset") { tm.run = false; tm.left = tm.dur; }
      else if (tm.run) { tm.left = tm.end - tn; tm.run = false; }
      else { if (tm.left <= 0) tm.left = tm.dur; tm.end = tn + tm.left; tm.run = true; }
    } else {
      var sw = tool.sw;
      if (a === "reset") { sw.run = false; sw.acc = 0; }
      else if (sw.run) { sw.acc += tn - sw.start; sw.run = false; }
      else { sw.start = tn; sw.run = true; }
    }
    renderTools(); lastTouch = Date.now();
  }
  function toolTick() {
    if (tool.tm.run && Date.now() >= tool.tm.end) {
      tool.tm.run = false; tool.tm.left = 0; tool.alarm = true;
      if (idleDimmed) wake();
      chime("timer");
      var p = posOf("clock");
      if (p && cur !== p) go(p);
      each(".clk", function (c) { c.classList.add("alarm"); });
      toast("Time's up! Tap to stop.");
    }
    if (tool.sw.run || tool.tm.run) renderTools();
  }
  function stopAlarm() { tool.alarm = false; tool.tm.left = tool.tm.dur; each(".clk", function (c) { c.classList.remove("alarm"); }); renderTools(); }

  // ── Spotify devices / queue panels ──
  function itemRow(it, playable) {
    var a = '<div class="art">' + (it.image ? '<img alt="" src="' + esc(it.image) + '">' : ICON.note) + '</div><div class="meta"><div class="t1">' + esc(it.name) + '</div><div class="t2">' + esc(it.artists || "") + "</div></div>";
    return playable && it.uri ? '<button class="item" data-play="' + esc(it.uri) + '">' + a + "</button>" : '<div class="item">' + a + "</div>";
  }
  function openPanel(btn, kind) {
    var pnl = btn.closest(".spf").querySelector(".panel");
    pnl.hidden = false;
    pnl.innerHTML = '<div class="ph"><b>' + (kind === "devices" ? "Play on" : "Up next") + '</b><button class="cb" data-close aria-label="Close">' + ICON.close + '</button></div><div class="list"><div class="muted-note">Loading…</div></div>';
    UH.api("spotify_lists").then(function (r) {
      var L = pnl.querySelector(".list");
      if (!L) return;
      if (!r.ok) { L.innerHTML = '<div class="muted-note">' + esc(r.error || "Couldn't load that.") + "</div>"; return; }
      var h = "";
      if (kind === "devices") h = r.devices.length ? r.devices.map(function (d) { return '<button class="item" data-device="' + esc(d.id) + '"><div class="meta"><div class="t1">' + esc(d.name) + '</div><div class="t2">' + esc(d.type) + "</div></div>" + (d.active ? '<span class="tag">Playing here</span>' : "") + "</button>"; }).join("") :
        '<div class="muted-note">No devices found. Open Spotify on your laptop, phone or speaker first.</div>';
      else h = '<div class="sec">Up next</div>' + (r.queue.length ? r.queue.map(function (it) { return itemRow(it, false); }).join("") : '<div class="muted-note">Nothing queued.</div>') +
        '<div class="sec">Recently played · tap to play</div>' + (r.canRecent ? (r.recent.length ? r.recent.map(function (it) { return itemRow(it, true); }).join("") : '<div class="muted-note">Nothing yet.</div>') :
        '<div class="muted-note">Reconnect Spotify once in Settings to see recently played.</div>');
      L.innerHTML = h;
    });
  }

  // ── what's new (once) ──
  function whatsNew() {
    if (PREVIEW || UH.get("uh.seen") === "3.0" || !UH.key()) return;
    var n = $("news");
    n.innerHTML = '<div class="nw" role="dialog" aria-label="What\'s new"><b>New in Usage Hub 3.0</b><ul>' +
      "<li>Themes, colors, fonts, text size</li><li>Rings, bars or big numbers; % left or used</li><li>Pace marker and “runs out in …” warning</li>" +
      "<li>Low-limit and reset alerts, outage dots</li><li>Weather, prayer times, Today, Focus timer</li><li>Usage history charts</li>" +
      "<li>World clocks, seconds, Hijri adjustment</li><li>Night dimming, bedside clock, page tour</li><li>Save your settings to your link</li></ul>" +
      '<div class="nw-b"><button class="pb" data-news="close">Got it</button><a class="pb go" data-news="open" href="' + setup() + '">Open Settings</a></div></div>';
    n.hidden = false;
  }

  // ── live preview inside Settings ──
  function showType(t) {
    if (!t || t === "home") { go("home"); return; }
    var pos = posOf(t);
    if (!pos && UH.PAGE_NAMES[t]) {
      var m = P("pages"), free = "";
      POS.forEach(function (p) { if (!free && !m[p]) free = p; });
      tempPage = { pos: free || "right", type: t };
      if (cur === tempPage.pos) cur = "home";
      buildPages();
      pos = tempPage.pos;
    }
    if (pos) { if (cur !== pos && cur !== "home") go("home"); go(pos); }
  }
  window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || !e.data || typeof e.data !== "object") return;
    if (e.data.uhShow !== undefined) showType(String(e.data.uhShow));
  });
  // Settings changed in another tab (or in the Settings page around the preview)
  window.addEventListener("storage", function (e) {
    if (e.key === "uh.prefs" || e.key === null) { UH.prefsReload(); refreshAll(); }
    else if (e.key === "uh.counters") { counters = UH.get("uh.counters") || { day: "", v: {} }; renderToday(); }
    else if (e.key === "uh.wx") { wx = UH.get("uh.wx"); renderWeather(); }
  });

  // new version published -> reload by itself
  function checkVersion() {
    if (PREVIEW) return;
    fetch("/app-version.json?t=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.version && j.version !== UH.VERSION) location.reload(); }, function () {});
  }
  setInterval(checkVersion, 10 * 60 * 1000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) { poll(false); checkVersion(); } });

  function start() {
    var k = UH.key();
    if (k && !PREVIEW && location.search.indexOf("k=" + k) < 0) { try { history.replaceState(null, "", "/?k=" + k); } catch (e) {} }
    bodyCls("preview", PREVIEW);
    applyTheme(); applyDim();
    buildPages(); draw(); tick(); poll(false);
    setInterval(tick, 1000);
    if (!PREVIEW) showHints(4000);
    whatsNew();
    var m = /[?&]show=([a-z]+)/.exec(location.search);
    if (PREVIEW && m) showType(m[1]);
  }
  applyTheme();
  UH.migrateLocal().then(start, start);
})();
