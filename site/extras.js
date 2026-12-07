/* Usage Hub helpers with no page or network access (Safari 15 compatible; also loaded by Node tests):
   prayer times, moon phase, weather codes and icons, pace/forecast math, status-page parsing. */
(function (root) {
  "use strict";
  var X = {};

  // ── prayer times (the PrayTimes.org method, computed here: nothing is sent anywhere) ──
  var DR = Math.PI / 180;
  function dsin(d) { return Math.sin(d * DR); }
  function dcos(d) { return Math.cos(d * DR); }
  function dtan(d) { return Math.tan(d * DR); }
  function darcsin(x) { return Math.asin(x) / DR; }
  function darccos(x) { return Math.acos(x) / DR; }
  function darctan2(y, x) { return Math.atan2(y, x) / DR; }
  function darccot(x) { return Math.atan(1 / x) / DR; }
  function fix(a, b) { a = a - b * Math.floor(a / b); return a < 0 ? a + b : a; }
  function julian(y, m, d) {
    if (m <= 2) { y -= 1; m += 12; }
    var A = Math.floor(y / 100), B = 2 - A + Math.floor(A / 4);
    return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + B - 1524.5;
  }
  function sunPos(jd) {
    var D = jd - 2451545.0, g = fix(357.529 + 0.98560028 * D, 360), q = fix(280.459 + 0.98564736 * D, 360);
    var L = fix(q + 1.915 * dsin(g) + 0.020 * dsin(2 * g), 360), e = 23.439 - 0.00000036 * D;
    var RA = darctan2(dcos(e) * dsin(L), dcos(L)) / 15;
    return { decl: darcsin(dsin(e) * dsin(L)), eqt: q / 15 - fix(RA, 24) };
  }
  // fajr/isha: sun angle below the horizon; ishaMin: minutes after maghrib; maghrib: angle (else sunset)
  var METHODS = {
    mwl: { name: "Muslim World League", fajr: 18, isha: 17 },
    isna: { name: "ISNA", fajr: 15, isha: 15 },
    egypt: { name: "Egyptian General Authority", fajr: 19.5, isha: 17.5 },
    makkah: { name: "Umm al-Qura", fajr: 18.5, ishaMin: 90 },
    karachi: { name: "Karachi", fajr: 18, isha: 18 },
    dubai: { name: "Dubai", fajr: 18.2, isha: 18.2 },
    gulf: { name: "Gulf region", fajr: 19.5, ishaMin: 90 },
    kuwait: { name: "Kuwait", fajr: 18, isha: 17.5 },
    qatar: { name: "Qatar", fajr: 18, ishaMin: 90 },
    singapore: { name: "Singapore", fajr: 20, isha: 18 },
    turkey: { name: "Diyanet", fajr: 18, isha: 17 },
    france: { name: "UOIF", fajr: 12, isha: 12 },
    russia: { name: "Russia", fajr: 16, isha: 15 },
    tehran: { name: "Tehran", fajr: 17.7, isha: 14, maghrib: 4.5 },
    jafari: { name: "Shia Ithna Ashari", fajr: 16, isha: 14, maghrib: 4 }
  };
  X.PRAYER_METHODS = METHODS;
  var BY_COUNTRY = { EG: "egypt", SA: "makkah", YE: "makkah", AE: "dubai", KW: "kuwait", QA: "qatar", BH: "gulf", OM: "gulf", US: "isna", CA: "isna",
    PK: "karachi", IN: "karachi", BD: "karachi", AF: "karachi", IR: "tehran", TR: "turkey", MY: "singapore", SG: "singapore", BN: "singapore",
    ID: "singapore", FR: "france", RU: "russia" };
  var TZ_COUNTRY = { "Africa/Cairo": "EG", "Asia/Riyadh": "SA", "Asia/Aden": "YE", "Asia/Dubai": "AE", "Asia/Kuwait": "KW", "Asia/Qatar": "QA",
    "Asia/Bahrain": "BH", "Asia/Muscat": "OM", "Asia/Karachi": "PK", "Asia/Kolkata": "IN", "Asia/Calcutta": "IN", "Asia/Dhaka": "BD", "Asia/Kabul": "AF",
    "Asia/Tehran": "IR", "Europe/Istanbul": "TR", "Asia/Kuala_Lumpur": "MY", "Asia/Singapore": "SG", "Asia/Brunei": "BN", "Asia/Jakarta": "ID",
    "Europe/Paris": "FR", "Europe/Moscow": "RU" };
  X.autoMethod = function (cc, tz) {
    var c = cc || (tz && TZ_COUNTRY[tz]) || "";
    if (!c && tz && /^America\/(New_York|Chicago|Denver|Los_Angeles|Phoenix|Anchorage|Toronto|Vancouver|Edmonton|Winnipeg|Halifax|Detroit)/.test(tz)) c = "US";
    return BY_COUNTRY[c] || "mwl";
  };
  // day: {y, m (1-12), d} = the calendar day at the location. Returns absolute Dates (null if the sun never gets there).
  X.prayerTimes = function (day, lat, lng, opt) {
    opt = opt || {};
    var M = METHODS[opt.method] || METHODS.mwl, asrF = opt.asr === "hanafi" ? 2 : 1, hl = opt.highLat || "angle";
    var jDate = julian(day.y, day.m, day.d) - lng / (15 * 24);
    function midDay(t) { return fix(12 - sunPos(jDate + t).eqt, 24); }
    function angleTime(angle, t, ccw) {
      var decl = sunPos(jDate + t).decl, noon = midDay(t);
      var v = (-dsin(angle) - dsin(decl) * dsin(lat)) / (dcos(decl) * dcos(lat));
      if (v < -1 || v > 1) return NaN;
      var tt = darccos(v) / 15;
      return noon + (ccw ? -tt : tt);
    }
    function asrTime(f, t) { var decl = sunPos(jDate + t).decl; return angleTime(-darccot(f + dtan(Math.abs(lat - decl))), t); }
    var rise = 0.833 + 0.0347 * Math.sqrt(Math.max(0, opt.elevation || 0));
    var T = { fajr: 5 / 24, sunrise: 6 / 24, dhuhr: 12 / 24, asr: 13 / 24, sunset: 18 / 24, maghrib: 18 / 24, isha: 18 / 24 };
    T = { fajr: angleTime(M.fajr, T.fajr, true), sunrise: angleTime(rise, T.sunrise, true), dhuhr: midDay(T.dhuhr), asr: asrTime(asrF, T.asr),
      sunset: angleTime(rise, T.sunset), maghrib: angleTime(M.maghrib || rise, T.maghrib), isha: M.isha ? angleTime(M.isha, T.isha) : NaN };
    var k;
    for (k in T) T[k] -= lng / 15; // hours in UTC
    function diff(a, b) { return fix(b - a, 24); }
    function portion(angle, night) { return (hl === "midnight" ? 1 / 2 : hl === "seventh" ? 1 / 7 : angle / 60) * night; }
    function adjust(time, base, angle, night, before) {
      var p = portion(angle, night), d = before ? diff(time, base) : diff(base, time);
      return isNaN(time) || d > p ? base + (before ? -p : p) : time;
    }
    if (hl !== "none" && !isNaN(T.sunrise) && !isNaN(T.sunset)) {
      var night = diff(T.sunset, T.sunrise);
      T.fajr = adjust(T.fajr, T.sunrise, M.fajr, night, true);
      if (M.isha) T.isha = adjust(T.isha, T.sunset, M.isha, night, false);
      if (M.maghrib) T.maghrib = adjust(T.maghrib, T.sunset, M.maghrib, night, false);
    }
    if (M.ishaMin) T.isha = T.maghrib + (opt.ramadan && M === METHODS.makkah ? 120 : M.ishaMin) / 60;
    var adj = opt.adjust || {}, base = Date.UTC(day.y, day.m - 1, day.d), out = {};
    for (k in T) {
      var t = T[k] + (adj[k] || 0) / 60;
      out[k] = isNaN(t) ? null : new Date(base + Math.round(t * 60) * 60000);
    }
    return out;
  };

  // ── moon ──
  X.moon = function (date) {
    var syn = 29.530588853, ref = Date.UTC(2000, 0, 6, 18, 14) / 864e5;
    var age = ((date.getTime() / 864e5 - ref) % syn + syn) % syn, p = age / syn;
    var names = [[0.0339, "New moon"], [0.216, "Waxing crescent"], [0.284, "First quarter"], [0.466, "Waxing gibbous"], [0.534, "Full moon"],
      [0.716, "Waning gibbous"], [0.784, "Last quarter"], [0.966, "Waning crescent"], [1.01, "New moon"]], name = "";
    for (var i = 0; i < names.length; i++) if (p < names[i][0]) { name = names[i][1]; break; }
    return { phase: p, age: age, illum: (1 - Math.cos(2 * Math.PI * p)) / 2, name: name };
  };
  X.moonSvg = function (p) {
    var k = Math.cos(2 * Math.PI * p), rx = (Math.abs(k) * 10).toFixed(2), waxing = p < 0.5;
    var s1 = waxing ? 1 : 0, s2 = waxing ? (k > 0 ? 0 : 1) : (k > 0 ? 1 : 0);
    var lit = p < 0.0339 || p > 0.966 ? "" : '<path d="M12 2A10 10 0 0 ' + s1 + ' 12 22A' + rx + ' 10 0 0 ' + s2 + ' 12 2Z" fill="currentColor"/>';
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor" opacity=".18"/>' + lit + "</svg>";
  };

  // ── weather (Open-Meteo, WMO codes) ──
  var ICONS = {
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    partly: '<path d="M12 2v2M4.93 4.93l1.41 1.41M20 12h2M19.07 4.93l-1.41 1.41M15.95 12.65a4 4 0 0 0-5.93-4.13"/><path d="M13 22H7a5 5 0 1 1 4.9-6H13a3 3 0 0 1 0 6Z"/>',
    partlyNight: '<path d="M13 16a3 3 0 1 1 0 6H7a5 5 0 1 1 4.9-6Z"/><path d="M10.1 9A6 6 0 0 1 16 4a4 4 0 0 0 6 6 6 6 0 0 1-3 5.2"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    fog: '<path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24"/><path d="M16 17H7M17 21H9"/>',
    drizzle: '<path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24"/><path d="M8 19v1M8 14v1M16 19v1M16 14v1M12 21v1M12 16v1"/>',
    rain: '<path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24"/><path d="M16 14v6M8 14v6M12 16v6"/>',
    snow: '<path d="M4 14.9A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.24"/><path d="M8 15h.01M8 19h.01M12 17h.01M12 21h.01M16 15h.01M16 19h.01"/>',
    thunder: '<path d="M6 16.33A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 .5 8.97"/><path d="m13 12-3 5h4l-3 5"/>',
    sunrise: '<path d="M12 2v8M4.93 10.93l1.41 1.41M2 18h2M20 18h2M19.07 10.93l-1.41 1.41M22 22H2M8 6l4-4 4 4M16 18a4 4 0 0 0-8 0"/>',
    sunset: '<path d="M12 10V2M4.93 10.93l1.41 1.41M2 18h2M20 18h2M19.07 10.93l-1.41 1.41M22 22H2M16 6l-4 4-4-4M16 18a4 4 0 0 0-8 0"/>',
    wind: '<path d="M12.8 19.6A2 2 0 1 0 14 16H2M17.5 8a2.5 2.5 0 1 1 2 4H2M9.8 4.4A2 2 0 1 1 11 8H2"/>',
    drop: '<path d="M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z"/>'
  };
  X.icon = function (name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || ICONS.cloud) + "</svg>";
  };
  X.wmo = function (code, isDay) {
    var c = +code, d = isDay !== false && isDay !== 0;
    if (c === 0) return { text: d ? "Clear" : "Clear night", icon: d ? "sun" : "moon" };
    if (c === 1) return { text: "Mostly clear", icon: d ? "sun" : "moon" };
    if (c === 2) return { text: "Partly cloudy", icon: d ? "partly" : "partlyNight" };
    if (c === 3) return { text: "Cloudy", icon: "cloud" };
    if (c === 45 || c === 48) return { text: "Fog", icon: "fog" };
    if (c >= 51 && c <= 55) return { text: "Drizzle", icon: "drizzle" };
    if (c === 56 || c === 57) return { text: "Freezing drizzle", icon: "drizzle" };
    if (c >= 61 && c <= 65) return { text: c === 65 ? "Heavy rain" : c === 61 ? "Light rain" : "Rain", icon: "rain" };
    if (c === 66 || c === 67) return { text: "Freezing rain", icon: "rain" };
    if (c >= 71 && c <= 77) return { text: c === 75 ? "Heavy snow" : "Snow", icon: "snow" };
    if (c >= 80 && c <= 82) return { text: c === 82 ? "Heavy showers" : "Showers", icon: "rain" };
    if (c === 85 || c === 86) return { text: "Snow showers", icon: "snow" };
    if (c >= 95) return { text: c === 95 ? "Thunderstorm" : "Thunderstorm, hail", icon: "thunder" };
    return { text: "—", icon: "cloud" };
  };
  X.weatherUrl = function (loc, units, wind, base) {
    var q = "latitude=" + loc.lat + "&longitude=" + loc.lon +
      "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m" +
      "&hourly=temperature_2m,weather_code,precipitation_probability,is_day" +
      "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset" +
      "&timezone=auto&forecast_days=6";
    if (units === "f") q += "&temperature_unit=fahrenheit";
    if (wind === "mph" || wind === "ms") q += "&wind_speed_unit=" + wind;
    return (base || "https://api.open-meteo.com") + "/v1/forecast?" + q;
  };
  // "2026-12-07T19:15" in the place's local time + its UTC offset -> ms
  function localMs(s, off) {
    var m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(String(s || ""));
    if (!m) return null;
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) - (off || 0) * 1000;
  }
  function n(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  X.parseWeather = function (j, now) {
    if (!j || typeof j !== "object" || !j.current) return null;
    now = now || Date.now();
    var off = n(j.utc_offset_seconds) || 0, c = j.current, out = { tz: typeof j.timezone === "string" ? j.timezone : "", offset: off,
      current: { temp: n(c.temperature_2m), feels: n(c.apparent_temperature), humidity: n(c.relative_humidity_2m), code: n(c.weather_code),
        isDay: c.is_day !== 0, wind: n(c.wind_speed_10m) }, hourly: [], daily: [] };
    var h = j.hourly || {}, ht = h.time || [];
    for (var i = 0; i < ht.length && out.hourly.length < 24; i++) {
      var t = localMs(ht[i], off);
      if (t === null || t < now - 3600e3 + 1) continue;
      out.hourly.push({ t: t, temp: n((h.temperature_2m || [])[i]), code: n((h.weather_code || [])[i]), pop: n((h.precipitation_probability || [])[i]),
        isDay: (h.is_day || [])[i] !== 0 });
    }
    var d = j.daily || {}, dt = d.time || [];
    for (i = 0; i < dt.length; i++) {
      out.daily.push({ date: String(dt[i]), code: n((d.weather_code || [])[i]), max: n((d.temperature_2m_max || [])[i]), min: n((d.temperature_2m_min || [])[i]),
        pop: n((d.precipitation_probability_max || [])[i]), sunrise: localMs((d.sunrise || [])[i], off), sunset: localMs((d.sunset || [])[i], off) });
    }
    return out;
  };

  // ── usage pace and forecast ──
  X.windowSec = function (m) {
    if (m && m.windowSec) return m.windowSec;
    if (!m) return 0;
    if (m.key === "five_hour") return 18000;
    if (/^seven_day/.test(m.key || "")) return 604800;
    return 0;
  };
  // Share of the current window that has passed (0..1), or null when unknown.
  X.elapsed = function (m, now) {
    var w = X.windowSec(m), r = m && m.resetsAt ? Date.parse(m.resetsAt) : NaN;
    if (!w || isNaN(r)) return null;
    var f = (now - (r - w * 1000)) / (w * 1000);
    return f < 0 || f > 1 ? null : f;
  };
  // samples: [[ms, usedPercent], ...] oldest first. Returns {rate (%/ms), runOutAt, beforeReset} or null.
  X.forecast = function (m, samples, now) {
    if (!m || typeof m.usedPercent !== "number" || m.usedPercent >= 100) return null;
    var used = m.usedPercent, r = m.resetsAt ? Date.parse(m.resetsAt) : NaN, w = X.windowSec(m);
    var start = w && !isNaN(r) ? r - w * 1000 : -Infinity;
    var look = w && w <= 6 * 3600 ? 60 * 60e3 : 24 * 3600e3, minSpan = w && w <= 6 * 3600 ? 10 * 60e3 : 2 * 3600e3;
    // a few hours into a long window is too little to guess from: wait for 5% of the window (at most the look-back)
    if (w) minSpan = Math.max(minSpan, Math.min(look, w * 50));
    var rate = null, from = null, i;
    // the oldest sample in the look-back period that is still in this window (and after any drop = reset)
    for (i = (samples || []).length - 1; i >= 0; i--) {
      var s = samples[i];
      if (s[0] > now) continue;
      if (s[0] < start || s[0] < now - look) break;
      if (i < samples.length - 1 && s[1] > samples[i + 1][1] + 0.5) break;
      from = s;
    }
    if (from && now - from[0] >= minSpan) rate = (used - from[1]) / (now - from[0]);
    else if (start > -Infinity && now - start >= minSpan) rate = used / (now - start);
    if (rate === null || !(rate > 0)) return { rate: rate || 0, runOutAt: null, beforeReset: false };
    var at = now + (100 - used) / rate;
    return { rate: rate, runOutAt: at, beforeReset: !isNaN(r) && at < r };
  };

  // ── status pages (Statuspage-style summary.json) ──
  var IMPACT = { none: 1, minor: 1, major: 2, critical: 3 };
  // Returns {level: 0-3, items: [incident names]}. filter: RegExp on the incident and component names, or null for all.
  X.statusOf = function (j, filter, exclude) {
    var out = { level: 0, items: [] };
    if (!j || typeof j !== "object") return null;
    (Array.isArray(j.incidents) ? j.incidents : []).forEach(function (inc) {
      if (!inc || typeof inc.name !== "string") return;
      var st = String(inc.status || "");
      if (st !== "investigating" && st !== "identified") return; // monitoring / resolved: already fixed
      var text = inc.name + " " + (Array.isArray(inc.components) ? inc.components.map(function (c) { return c && c.name ? c.name : ""; }).join(" ") : "");
      if (filter && !filter.test(text)) return;
      if (exclude && exclude.test(text)) return;
      out.items.push(inc.name.slice(0, 120));
      out.level = Math.max(out.level, IMPACT[inc.impact] || 1);
    });
    if (!filter) {
      var ind = j.status && j.status.indicator;
      if (ind === "major") out.level = Math.max(out.level, 2);
      if (ind === "critical") out.level = Math.max(out.level, 3);
    }
    return out;
  };

  // ── countdowns ──
  function ymd(s) { var p = String(s).split("-"); return { y: +p[0], m: +p[1], d: +p[2] }; }
  function dayStart(y, m, d) { var x = new Date(y, m - 1, 1); x.setDate(Math.min(d, new Date(y, m, 0).getDate())); return x; }
  // Next date this countdown happens (local midnight), today included.
  X.nextOccurrence = function (item, today) {
    var p = ymd(item.date), t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    var at = dayStart(p.y, p.m, p.d);
    if (item.repeat === "monthly" && at < t0) {
      var y = t0.getFullYear(), m = t0.getMonth() + 1;
      at = dayStart(y, m, p.d);
      if (at < t0) at = dayStart(m === 12 ? y + 1 : y, m === 12 ? 1 : m + 1, p.d);
    } else if (item.repeat === "yearly" && at < t0) {
      at = dayStart(t0.getFullYear(), p.m, p.d);
      if (at < t0) at = dayStart(t0.getFullYear() + 1, p.m, p.d);
    }
    return { at: at, days: Math.round((at - t0) / 864e5) };
  };

  if (typeof module !== "undefined" && module.exports) module.exports = X;
  else root.UHX = X;
})(this);
