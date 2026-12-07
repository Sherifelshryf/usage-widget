/* Usage Hub settings (Safari 15 compatible, no libraries).
   Every option is declared once in DEFS: Settings draws its controls from this list and the
   dashboard reads values with UH.P(id). Values are per device, in localStorage "uh.prefs"
   (only the ones that differ from the default), and can be saved to / loaded from the link. */
(function () {
  "use strict";
  var UH = window.UH || (window.UH = {});

  function hourName(h) { return h === 0 ? "12 AM (midnight)" : h === 12 ? "12 PM (noon)" : (h % 12) + (h < 12 ? " AM" : " PM"); }
  var HOURS = [];
  for (var hh = 0; hh < 24; hh++) HOURS.push([String(hh), hourName(hh)]);

  var TZS = [["UTC", "UTC"], ["Pacific/Honolulu", "Honolulu"], ["America/Anchorage", "Anchorage"], ["America/Los_Angeles", "Los Angeles / San Francisco"],
    ["America/Denver", "Denver"], ["America/Chicago", "Chicago"], ["America/New_York", "New York"], ["America/Toronto", "Toronto"],
    ["America/Mexico_City", "Mexico City"], ["America/Sao_Paulo", "São Paulo"], ["America/Argentina/Buenos_Aires", "Buenos Aires"],
    ["Atlantic/Reykjavik", "Reykjavik"], ["Europe/London", "London"], ["Europe/Dublin", "Dublin"], ["Europe/Lisbon", "Lisbon"], ["Europe/Paris", "Paris"],
    ["Europe/Berlin", "Berlin"], ["Europe/Madrid", "Madrid"], ["Europe/Rome", "Rome"], ["Europe/Amsterdam", "Amsterdam"], ["Europe/Stockholm", "Stockholm"],
    ["Europe/Athens", "Athens"], ["Europe/Istanbul", "Istanbul"], ["Europe/Moscow", "Moscow"], ["Africa/Cairo", "Cairo"], ["Africa/Casablanca", "Casablanca"],
    ["Africa/Algiers", "Algiers"], ["Africa/Tunis", "Tunis"], ["Africa/Lagos", "Lagos"], ["Africa/Nairobi", "Nairobi"], ["Africa/Johannesburg", "Johannesburg"],
    ["Asia/Jerusalem", "Jerusalem"], ["Asia/Amman", "Amman"], ["Asia/Beirut", "Beirut"], ["Asia/Baghdad", "Baghdad"], ["Asia/Riyadh", "Riyadh / Makkah"],
    ["Asia/Kuwait", "Kuwait"], ["Asia/Qatar", "Doha"], ["Asia/Dubai", "Dubai"], ["Asia/Tehran", "Tehran"], ["Asia/Karachi", "Karachi"], ["Asia/Kolkata", "India"],
    ["Asia/Dhaka", "Dhaka"], ["Asia/Bangkok", "Bangkok"], ["Asia/Jakarta", "Jakarta"], ["Asia/Singapore", "Singapore"], ["Asia/Kuala_Lumpur", "Kuala Lumpur"],
    ["Asia/Shanghai", "Beijing / Shanghai"], ["Asia/Hong_Kong", "Hong Kong"], ["Asia/Seoul", "Seoul"], ["Asia/Tokyo", "Tokyo"], ["Australia/Perth", "Perth"],
    ["Australia/Sydney", "Sydney"], ["Pacific/Auckland", "Auckland"]];

  var PAGE_TYPES = [["", "Nothing"], ["clock", "Clock"], ["spotify", "Spotify"], ["antigravity", "Antigravity"], ["weather", "Weather"],
    ["prayer", "Prayer times"], ["stats", "Usage history"], ["today", "Today"], ["focus", "Focus timer"]];
  var PAGE_OK = {};
  PAGE_TYPES.forEach(function (p) { if (p[0]) PAGE_OK[p[0]] = p[1]; });

  // Color themes. Accents are the defaults when no custom color is picked.
  var THEMES = {
    midnight: { name: "Midnight", bg: "#0a0b0f", card: "#181b23", track: "#2e323d", fg: "#f4f5f8", muted: "#b0b6c4", faint: "#8a90a0", chip: "#262a35",
      claude: "#e8875b", codex: "#5b9dff", ag: "#9b8cff", spot: "#3ccf6e", amber: "#f2b33d", red: "#ff5a5f", ok: "#46c37b" },
    black: { name: "Pure black", bg: "#000000", card: "#101114", track: "#26282e", fg: "#ffffff", muted: "#a9aeb9", faint: "#7c818c", chip: "#1c1e23",
      claude: "#e8875b", codex: "#5b9dff", ag: "#9b8cff", spot: "#3ccf6e", amber: "#f2b33d", red: "#ff5a5f", ok: "#46c37b" },
    graphite: { name: "Graphite", bg: "#17181b", card: "#232529", track: "#3b3e45", fg: "#f0f1f3", muted: "#b5b9c1", faint: "#8d919a", chip: "#2f3137",
      claude: "#ea8f66", codex: "#6aa5ff", ag: "#a597ff", spot: "#45d277", amber: "#f2b33d", red: "#ff6266", ok: "#4cc67f" },
    navy: { name: "Navy", bg: "#0a1020", card: "#131b32", track: "#26314f", fg: "#eef2ff", muted: "#aab4d4", faint: "#7f8bb0", chip: "#1e2846",
      claude: "#f0936a", codex: "#6aa8ff", ag: "#a99bff", spot: "#45d277", amber: "#f5b942", red: "#ff6469", ok: "#4cc67f" },
    forest: { name: "Forest", bg: "#0a120d", card: "#132019", track: "#24362b", fg: "#eef6f0", muted: "#a9c2b2", faint: "#7e9886", chip: "#1c2c22",
      claude: "#ec9068", codex: "#68a6ff", ag: "#a597ff", spot: "#5ad98a", amber: "#f2b33d", red: "#ff6266", ok: "#5ad98a" },
    light: { name: "Light", bg: "#eceef3", card: "#ffffff", track: "#dde1e8", fg: "#14161b", muted: "#555c6a", faint: "#7d8492", chip: "#ffffff",
      claude: "#d2683a", codex: "#2c6be0", ag: "#6a58e0", spot: "#169c45", amber: "#c98200", red: "#df3b40", ok: "#23944f" }
  };
  var FONTS = { system: "-apple-system,system-ui,sans-serif", rounded: "ui-rounded,'SF Pro Rounded',-apple-system,system-ui,sans-serif",
    mono: "ui-monospace,Menlo,'SF Mono',monospace", serif: "ui-serif,'New York',Georgia,serif" };

  var SECTIONS = [
    { id: "main", title: "Main screen", note: "What the usage screen shows and in which order." },
    { id: "meters", title: "Usage meters", note: "Rings, bars or numbers, % left or used, pace and forecast." },
    { id: "alerts", title: "Alerts", note: "Warnings when a limit runs low, resets, or Claude/ChatGPT has an outage." },
    { id: "look", title: "Colors & text", note: "Theme, colors, font, sizes." },
    { id: "pages", title: "Pages & gestures", note: "Which page opens with each swipe, and what taps and holds do.", page: "home" },
    { id: "clock", title: "Clock page", note: "Style, seconds, Hijri date, world clocks, extra lines.", page: "clock" },
    { id: "weather", title: "Weather", note: "Your location and units. Also used for prayer times.", page: "weather" },
    { id: "prayer", title: "Prayer times", note: "Calculated on this phone for your location.", page: "prayer" },
    { id: "today", title: "Today page", note: "Countdowns, a note and daily counters.", page: "today" },
    { id: "focus", title: "Focus timer", note: "Pomodoro-style focus and break lengths.", page: "focus" },
    { id: "screen", title: "Night & screen", note: "Dimming, night hours, screen savers, how often it checks." }
  ];

  var DEFS = [
    // ── main ──
    { id: "layout", sec: "main", type: "layouts", label: "Layout", def: "usage", opts: [["usage", "Usage only"], ["bar", "1 · Now-playing bar"],
      ["backdrop", "6 · Album art behind"], ["pill", "8 · Mini-player pill"], ["vinyl", "9 · Rings around the album"]] },
    { id: "order", sec: "main", type: "select", label: "Order", def: "claude", opts: [["claude", "Claude first"], ["codex", "Codex first"]] },
    { id: "showClaude", sec: "main", type: "toggle", label: "Show Claude", def: true },
    { id: "showCodex", sec: "main", type: "toggle", label: "Show Codex", def: true },
    { id: "showAg", sec: "main", type: "toggle", label: "Show Antigravity on the main screen", def: false,
      help: "Adds a third card with its lowest limits. Needs the laptop helper (Settings → Antigravity)." },
    { id: "nameClaude", sec: "main", type: "text", label: "Claude card title", def: "Claude", max: 24 },
    { id: "nameCodex", sec: "main", type: "text", label: "Codex card title", def: "Codex", max: 24 },
    { id: "showUpdated", sec: "main", type: "toggle", label: "Show “updated … ago”", def: true },
    { id: "tapRefresh", sec: "main", type: "toggle", label: "Tap the cards to check right now", def: true },
    { id: "footer", sec: "main", type: "multi", label: "Bottom line shows", def: ["time", "settings"],
      opts: [["time", "Time"], ["date", "Date"], ["weather", "Weather"], ["prayer", "Next prayer"], ["countdown", "Next countdown"], ["settings", "Settings link"]],
      help: "Without the Settings link, hold the main screen for a second to open Settings (see Pages & gestures)." },

    // ── meters ──
    { id: "meterStyle", sec: "meters", type: "select", label: "Meter style", def: "ring", opts: [["ring", "Rings"], ["bar", "Bars"], ["number", "Big numbers"]] },
    { id: "valueMode", sec: "meters", type: "select", label: "Show", def: "left",
      opts: [["left", "% left (shrinks as you use it)"], ["used", "% used (grows as you use it)"]] },
    { id: "claudeMeters", sec: "meters", type: "multi", label: "Claude limits", def: ["five_hour", "seven_day"],
      opts: [["five_hour", "5-hour"], ["seven_day", "Weekly (all models)"], ["seven_day_opus", "Weekly Opus"], ["seven_day_sonnet", "Weekly Sonnet"]],
      help: "Each one appears when Claude reports it for your plan." },
    { id: "codexMeters", sec: "meters", type: "multi", label: "Codex limits", def: ["primary", "secondary"],
      opts: [["primary", "Main limit"], ["secondary", "Second limit"], ["extra", "Other limits (if any)"]] },
    { id: "resetStyle", sec: "meters", type: "select", label: "Reset time", def: "countdown",
      opts: [["countdown", "resets in 2h 05m"], ["clock", "resets at 3:40 PM"], ["both", "Both"], ["none", "Hide it"]] },
    { id: "pace", sec: "meters", type: "toggle", label: "Pace marker", def: true,
      help: "A small tick showing where you'd be if you used the limit evenly until it resets. Ahead of the tick means you're using it faster." },
    { id: "forecast", sec: "meters", type: "toggle", label: "“Runs out in …” forecast", def: true,
      help: "At your recent pace, warns when a limit would run out before it resets. This phone keeps a short history to work it out." },
    { id: "colorLevels", sec: "meters", type: "toggle", label: "Change color when it gets low", def: true },
    { id: "amberAt", sec: "meters", type: "range", dep: "colorLevels", label: "Amber at", def: 40, min: 5, max: 90, step: 5, unit: "% left" },
    { id: "redAt", sec: "meters", type: "range", dep: "colorLevels", label: "Red at", def: 15, min: 0, max: 50, step: 5, unit: "% left" },

    // ── alerts ──
    { id: "lowAlert", sec: "alerts", type: "toggle", label: "Warn when a limit gets low", def: true, help: "A banner, and the meter pulses." },
    { id: "lowAt", sec: "alerts", type: "range", dep: "lowAlert", label: "Warn at", def: 15, min: 5, max: 50, step: 5, unit: "% left" },
    { id: "resetAlert", sec: "alerts", type: "toggle", label: "Celebrate when a limit resets", def: true },
    { id: "alertSound", sec: "alerts", type: "toggle", label: "Play a sound with alerts", def: false,
      help: "The iPhone only plays sounds after the screen has been touched once since the page opened." },
    { id: "statusDots", sec: "alerts", type: "toggle", label: "Show Claude and ChatGPT outages", def: true,
      help: "A colored dot next to the name when status.claude.com or status.openai.com reports a problem. Tap the dot for details." },
    { id: "statusScope", sec: "alerts", type: "select", dep: "statusDots", label: "OpenAI problems to show", def: "codex",
      opts: [["codex", "Only Codex and ChatGPT"], ["all", "Everything OpenAI reports"]] },

    // ── look ──
    { id: "theme", sec: "look", type: "select", label: "Theme", def: "midnight", opts: [["midnight", "Midnight"], ["black", "Pure black"], ["graphite", "Graphite"],
      ["navy", "Navy"], ["forest", "Forest"], ["light", "Light"], ["auto", "Light by day, Midnight at night"]],
      help: "Night hours are set in Night & screen." },
    { id: "accentClaude", sec: "look", type: "color", label: "Claude color", def: "", themeKey: "claude" },
    { id: "accentCodex", sec: "look", type: "color", label: "Codex color", def: "", themeKey: "codex" },
    { id: "accentAg", sec: "look", type: "color", label: "Antigravity color", def: "", themeKey: "ag" },
    { id: "accentSpot", sec: "look", type: "color", label: "Spotify & buttons color", def: "", themeKey: "spot" },
    { id: "bgColor", sec: "look", type: "color", label: "Background", def: "", themeKey: "bg" },
    { id: "cardColor", sec: "look", type: "color", label: "Cards", def: "", themeKey: "card" },
    { id: "textColor", sec: "look", type: "color", label: "Text", def: "", themeKey: "fg" },
    { id: "font", sec: "look", type: "select", label: "Font", def: "system", opts: [["system", "System"], ["rounded", "Rounded"], ["mono", "Monospace"], ["serif", "Serif"]] },
    { id: "textSize", sec: "look", type: "range", label: "Text size", def: 100, min: 80, max: 140, step: 5, unit: "%" },
    { id: "ringWidth", sec: "look", type: "range", label: "Ring thickness", def: 11, min: 4, max: 20, step: 1, unit: "" },
    { id: "radius", sec: "look", type: "range", label: "Corner roundness", def: 22, min: 0, max: 36, step: 2, unit: "" },
    { id: "cardStyle", sec: "look", type: "select", label: "Cards look", def: "filled", opts: [["filled", "Filled"], ["outline", "Outlined"], ["none", "No cards"]] },
    { id: "animations", sec: "look", type: "toggle", label: "Animations", def: true },

    // ── pages ──
    { id: "pages", sec: "pages", type: "pages", label: "Swipe map", def: { up: "clock", down: "spotify", left: "antigravity", right: "" } },
    { id: "autoReturn", sec: "pages", type: "select", label: "Go back to the main screen after", def: "60",
      opts: [["30", "30 seconds"], ["60", "1 minute"], ["300", "5 minutes"], ["900", "15 minutes"], ["never", "Never"]] },
    { id: "doubleTap", sec: "pages", type: "select", label: "Double-tap", def: "last",
      opts: [["last", "Jump to the last page"], ["home", "Go to the main screen"], ["refresh", "Check usage now"], ["none", "Nothing"]] },
    { id: "holdMain", sec: "pages", type: "select", label: "Hold the main screen for a second", def: "settings",
      opts: [["settings", "Open Settings"], ["refresh", "Check usage now"], ["none", "Nothing"]] },
    { id: "tour", sec: "pages", type: "select", label: "Page tour when nobody touches it", def: "off",
      opts: [["off", "Off"], ["20", "Every 20 seconds"], ["60", "Every minute"], ["300", "Every 5 minutes"]],
      help: "Shows each page in turn, then the main screen again." },
    { id: "musicPage", sec: "pages", type: "toggle", label: "Open the Spotify page when music starts", def: false },
    { id: "hints", sec: "pages", type: "toggle", label: "Edge arrows after a touch", def: true },
    { id: "navDots", sec: "pages", type: "toggle", label: "Page dots", def: true },

    // ── clock ──
    { id: "clockStyle", sec: "clock", type: "select", label: "Style", def: "digital", opts: [["digital", "Digital"], ["analog", "Analog"], ["flip", "Flip"]],
      help: "Hold the clock to switch styles. Tap it for a timer or stopwatch." },
    { id: "clock24", sec: "clock", type: "select", label: "Hours", def: "auto", opts: [["auto", "Automatic"], ["12", "12-hour"], ["24", "24-hour"]] },
    { id: "clockSeconds", sec: "clock", type: "select", label: "Seconds", def: "analog",
      opts: [["analog", "Analog clock only"], ["all", "On every style"], ["none", "Never"]] },
    { id: "clockSize", sec: "clock", type: "range", label: "Clock size", def: 100, min: 60, max: 140, step: 10, unit: "%" },
    { id: "clockColor", sec: "clock", type: "color", label: "Clock color", def: "", themeKey: "fg" },
    { id: "clockDate", sec: "clock", type: "toggle", label: "Date", def: true },
    { id: "clockHijri", sec: "clock", type: "toggle", label: "Hijri date", def: true },
    { id: "hijriAdjust", sec: "clock", type: "select", label: "Hijri date adjustment", def: "0",
      opts: [["-2", "2 days earlier"], ["-1", "1 day earlier"], ["0", "None (Umm al-Qura)"], ["1", "1 day later"], ["2", "2 days later"]] },
    { id: "clockWeather", sec: "clock", type: "toggle", label: "Weather line", def: true, help: "Needs a location in Weather." },
    { id: "clockPrayer", sec: "clock", type: "toggle", label: "Next prayer line", def: true, help: "When prayer times are on." },
    { id: "clockCountdown", sec: "clock", type: "toggle", label: "Next countdown line", def: true },
    { id: "clockMessage", sec: "clock", type: "text", label: "Message under the clock", def: "", max: 80, ph: "e.g. Ship it today" },
    { id: "worldClocks", sec: "clock", type: "list", label: "World clocks", def: [], maxItems: 4, add: "Add a city",
      fields: [{ k: "label", type: "text", max: 16, label: "Name", ph: "e.g. Mom" }, { k: "tz", type: "select", label: "Time zone", opts: TZS, req: true }] },
    { id: "nightClock", sec: "clock", type: "toggle", label: "Warm red clock at night", def: false },

    // ── weather ──
    { id: "loc", sec: "weather", type: "loc", label: "Location", def: null },
    { id: "units", sec: "weather", type: "select", label: "Temperature", def: "c", opts: [["c", "°C"], ["f", "°F"]] },
    { id: "windUnit", sec: "weather", type: "select", label: "Wind", def: "kmh", opts: [["kmh", "km/h"], ["mph", "mph"], ["ms", "m/s"]] },

    // ── prayer ──
    { id: "prayerOn", sec: "prayer", type: "toggle", label: "Prayer times", def: false,
      help: "Uses the location in Weather. Calculated on this phone; nothing is sent anywhere." },
    { id: "prayerMethod", sec: "prayer", dep: "prayerOn", type: "select", label: "Calculation method", def: "auto", opts: [["auto", "Automatic for your country"],
      ["egypt", "Egyptian General Authority"], ["makkah", "Umm al-Qura, Makkah"], ["mwl", "Muslim World League"], ["isna", "ISNA (North America)"],
      ["karachi", "Karachi"], ["dubai", "Dubai"], ["gulf", "Gulf region"], ["kuwait", "Kuwait"], ["qatar", "Qatar"], ["singapore", "Singapore / Malaysia"],
      ["turkey", "Turkey (Diyanet)"], ["france", "France (UOIF)"], ["russia", "Russia"], ["tehran", "Tehran"], ["jafari", "Shia Ithna Ashari"]] },
    { id: "asrMethod", sec: "prayer", dep: "prayerOn", type: "select", label: "Asr", def: "standard", opts: [["standard", "Standard (Shafi, Maliki, Hanbali)"], ["hanafi", "Hanafi"]] },
    { id: "highLat", sec: "prayer", dep: "prayerOn", type: "select", label: "Far north or south", def: "angle",
      opts: [["angle", "Angle-based (recommended)"], ["midnight", "Middle of the night"], ["seventh", "One seventh of the night"], ["none", "No adjustment"]] },
    { id: "prayerAdjust", sec: "prayer", dep: "prayerOn", type: "offsets", label: "Adjust by minutes", def: { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 },
      keys: [["fajr", "Fajr"], ["dhuhr", "Dhuhr"], ["asr", "Asr"], ["maghrib", "Maghrib"], ["isha", "Isha"]],
      help: "If your mosque's times differ by a minute or two." },
    { id: "prayerSunrise", sec: "prayer", dep: "prayerOn", type: "toggle", label: "Show sunrise", def: true },
    { id: "prayerChime", sec: "prayer", dep: "prayerOn", type: "toggle", label: "Gentle chime at prayer time", def: false },

    // ── today ──
    { id: "countdowns", sec: "today", type: "list", label: "Countdowns", def: [], maxItems: 8, add: "Add a countdown",
      help: "Days until a trip, an exam or a renewal. “Every month” works for subscriptions.",
      fields: [{ k: "name", type: "text", max: 30, label: "Name", ph: "e.g. Claude Pro renews", req: true }, { k: "date", type: "date", label: "Date", req: true },
        { k: "repeat", type: "select", label: "Repeats", opts: [["none", "Once"], ["monthly", "Every month"], ["yearly", "Every year"]] }] },
    { id: "note", sec: "today", type: "textarea", label: "Note", def: "", max: 600, ph: "Anything you want to see all day" },
    { id: "counters", sec: "today", type: "list", label: "Daily counters", def: [], maxItems: 4, add: "Add a counter",
      help: "Tap a counter on the Today page to add one, hold it to take one off. They start from zero every day. A goal of 0 means no goal.",
      fields: [{ k: "name", type: "text", max: 20, label: "Name", ph: "e.g. Water", req: true }, { k: "goal", type: "num", min: 0, max: 99, label: "Daily goal" }] },

    // ── focus ──
    { id: "focusWork", sec: "focus", type: "range", label: "Focus", def: 25, min: 5, max: 90, step: 5, unit: " min" },
    { id: "focusShort", sec: "focus", type: "range", label: "Short break", def: 5, min: 1, max: 30, step: 1, unit: " min" },
    { id: "focusLong", sec: "focus", type: "range", label: "Long break", def: 15, min: 5, max: 60, step: 5, unit: " min" },
    { id: "focusRounds", sec: "focus", type: "range", label: "Focus rounds before a long break", def: 4, min: 2, max: 8, step: 1, unit: "" },
    { id: "focusAuto", sec: "focus", type: "toggle", label: "Start the next one by itself", def: false },
    { id: "focusSound", sec: "focus", type: "toggle", label: "Sound when time's up", def: true },

    // ── screen ──
    { id: "dimNight", sec: "screen", type: "toggle", label: "Dim at night", def: false },
    { id: "nightFrom", sec: "screen", type: "select", label: "Night starts", def: "23", opts: HOURS },
    { id: "nightTo", sec: "screen", type: "select", label: "Night ends", def: "7", opts: HOURS },
    { id: "dimLevel", sec: "screen", type: "range", dep: "dimNight", label: "How much darker", def: 45, min: 10, max: 85, step: 5, unit: "%" },
    { id: "bedside", sec: "screen", type: "toggle", label: "At night, show the clock page", def: false,
      help: "Bedside mode: after a minute without touches at night it shows the Clock page, and goes back to usage in the morning. Needs a Clock page in the swipe map." },
    { id: "idleDim", sec: "screen", type: "select", label: "Dim when nobody touches it for", def: "off",
      opts: [["off", "Never"], ["5", "5 minutes"], ["15", "15 minutes"], ["30", "30 minutes"], ["60", "1 hour"]], help: "A touch wakes it up." },
    { id: "pixelShift", sec: "screen", type: "toggle", label: "Shift the picture a little every few minutes", def: false,
      help: "Helps avoid a ghost image on a screen that's always on." },
    { id: "pollSec", sec: "screen", type: "select", label: "Check usage every", def: "30",
      opts: [["30", "30 seconds"], ["60", "1 minute"], ["120", "2 minutes"], ["300", "5 minutes"]],
      help: "The server checks Claude at most every 2 minutes and Codex every minute anyway. Spotify still updates quickly while music plays." },

    // ── this device only (never saved to the link) ──
    { id: "followLink", sec: "sync", type: "toggle", label: "Keep this device in sync with my link", def: false, local: true }
  ];

  var BY = {};
  DEFS.forEach(function (d) { BY[d.id] = d; });

  // ── validation ──
  function optVals(d) { return d.opts.map(function (o) { return o[0]; }); }
  function num(v) { var n = typeof v === "string" && v.trim() !== "" ? Number(v) : v; return typeof n === "number" && isFinite(n) ? n : null; }
  function cleanStr(v, max, multiline) {
    if (typeof v !== "string") return undefined;
    v = v.replace(multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g : /[\u0000-\u001f\u007f]/g, "");
    return v.slice(0, max || 100);
  }
  function validDate(s) {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split("-"), d = new Date(+p[0], +p[1] - 1, +p[2]);
    return d.getFullYear() === +p[0] && d.getMonth() === +p[1] - 1 && d.getDate() === +p[2];
  }
  function cleanField(f, v) {
    switch (f.type) {
      case "text": return cleanStr(v, f.max);
      case "select": return typeof v === "string" && optVals(f).indexOf(v) >= 0 ? v : undefined;
      case "date": return validDate(v) ? v : undefined;
      case "num": var n = num(v); return n === null ? undefined : Math.round(Math.min(f.max, Math.max(f.min, n)));
    }
    return undefined;
  }
  function clean(d, v) {
    var n, i, o;
    switch (d.type) {
      case "toggle": return typeof v === "boolean" ? v : undefined;
      case "select": case "layouts":
        if (typeof v === "number") v = String(v);
        return typeof v === "string" && optVals(d).indexOf(v) >= 0 ? v : undefined;
      case "range":
        n = num(v); if (n === null) return undefined;
        n = Math.min(d.max, Math.max(d.min, n));
        n = d.min + Math.round((n - d.min) / d.step) * d.step;
        return Math.round(Math.min(d.max, n) * 100) / 100;
      case "color": return typeof v === "string" && (v === "" || /^#[0-9a-f]{6}$/i.test(v)) ? v.toLowerCase() : undefined;
      case "text": return cleanStr(v, d.max);
      case "textarea": return cleanStr(v, d.max, true);
      case "multi":
        if (!Array.isArray(v)) return undefined;
        return optVals(d).filter(function (x) { return v.indexOf(x) >= 0; });
      case "list":
        if (!Array.isArray(v)) return undefined;
        o = [];
        v.slice(0, d.maxItems || 8).forEach(function (it) {
          if (!it || typeof it !== "object") return;
          var row = {}, ok = true;
          d.fields.forEach(function (f) {
            var c = cleanField(f, it[f.k]);
            if (c === undefined || (f.req && c === "")) { if (f.req) ok = false; else c = f.type === "select" ? f.opts[0][0] : f.type === "num" ? f.min : ""; }
            row[f.k] = c;
          });
          if (ok) o.push(row);
        });
        return o;
      case "pages":
        if (!v || typeof v !== "object") return undefined;
        o = {}; var seen = {};
        ["up", "down", "left", "right"].forEach(function (p) {
          var t = typeof v[p] === "string" && PAGE_OK[v[p]] ? v[p] : "";
          if (t && seen[t]) t = "";
          if (t) seen[t] = 1;
          o[p] = t;
        });
        return o;
      case "loc":
        if (v === null) return null;
        if (!v || typeof v !== "object") return undefined;
        var lat = num(v.lat), lon = num(v.lon);
        if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
        o = { name: cleanStr(v.name, 80) || "My location", lat: Math.round(lat * 1e4) / 1e4, lon: Math.round(lon * 1e4) / 1e4 };
        if (typeof v.tz === "string" && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v.tz)) o.tz = v.tz;
        if (typeof v.cc === "string" && /^[A-Za-z]{2}$/.test(v.cc)) o.cc = v.cc.toUpperCase();
        return o;
      case "offsets":
        if (!v || typeof v !== "object") return undefined;
        o = {};
        d.keys.forEach(function (k) { n = num(v[k[0]]); o[k[0]] = n === null ? 0 : Math.round(Math.min(60, Math.max(-60, n))); });
        return o;
    }
    return undefined;
  }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function copy(v) { return v === null || typeof v !== "object" ? v : JSON.parse(JSON.stringify(v)); }

  // ── storage ──
  var cache = null;
  function load() {
    var raw = UH.get("uh.prefs");
    cache = {};
    if (raw && typeof raw === "object") {
      for (var id in raw) {
        if (!Object.prototype.hasOwnProperty.call(raw, id) || !BY[id]) continue;
        var c = clean(BY[id], raw[id]);
        if (c !== undefined) cache[id] = c;
      }
    }
    return cache;
  }
  function save() { UH.set("uh.prefs", cache); }

  // Settings from versions before 3.0 lived in separate keys.
  function migrate() {
    var legacy = { "uh.layout": 1, "uh.dim": 1, "uh.pages": 1, "uh.autoReturn": 1, "uh.clockStyle": 1, "uh.clock24": 1, "uh.nightClock": 1 }, found = false, k;
    for (k in legacy) { try { if (localStorage.getItem(k) !== null) found = true; } catch (e) {} }
    if (!found) return;
    var raw = UH.get("uh.prefs") || {}, v;
    v = UH.get("uh.layout"); if (v && raw.layout === undefined) raw.layout = v === "swipe" ? "usage" : v;
    if (UH.get("uh.dim") === true && raw.dimNight === undefined) raw.dimNight = true;
    v = UH.get("uh.pages"); if (v && typeof v === "object" && raw.pages === undefined) raw.pages = v;
    v = UH.get("uh.autoReturn"); if (v && raw.autoReturn === undefined) raw.autoReturn = String(v);
    v = UH.get("uh.clockStyle"); if (v && raw.clockStyle === undefined) raw.clockStyle = v;
    v = UH.get("uh.clock24"); if ((v === true || v === false) && raw.clock24 === undefined) raw.clock24 = v ? "24" : "12";
    if (UH.get("uh.nightClock") === true && raw.nightClock === undefined) raw.nightClock = true;
    UH.set("uh.prefs", raw);
    for (k in legacy) UH.set(k, null);
  }

  UH.PREF_DEFS = DEFS;
  UH.PREF_SECTIONS = SECTIONS;
  UH.PAGE_TYPES = PAGE_TYPES;
  UH.PAGE_NAMES = PAGE_OK;
  UH.THEMES = THEMES;
  UH.FONTS = FONTS;
  UH.TZS = TZS;
  UH.prefDef = function (id) { return BY[id] || null; };
  UH.P = function (id) {
    if (!cache) load();
    var d = BY[id];
    if (!d) return undefined;
    return Object.prototype.hasOwnProperty.call(cache, id) ? copy(cache[id]) : copy(d.def);
  };
  UH.isDefault = function (id) { if (!cache) load(); return !Object.prototype.hasOwnProperty.call(cache, id); };
  // Returns the value actually stored (cleaned); undefined when it was rejected.
  UH.setP = function (id, v) {
    var d = BY[id];
    if (!d) return undefined;
    if (!cache) load();
    var c = clean(d, v);
    if (c === undefined) return undefined;
    if (same(c, d.def)) delete cache[id]; else cache[id] = c;
    save();
    return copy(c);
  };
  UH.resetP = function (id) { if (!cache) load(); delete cache[id]; save(); };
  UH.prefsReload = function () { cache = null; load(); };
  // Settings worth sharing between devices (not the "this device only" ones).
  UH.prefsShared = function () {
    if (!cache) load();
    var o = {};
    for (var id in cache) if (Object.prototype.hasOwnProperty.call(cache, id) && !BY[id].local) o[id] = copy(cache[id]);
    return o;
  };
  // Replace the shared settings with obj (cleaned); this device's own settings stay.
  UH.applyShared = function (obj) {
    if (!cache) load();
    var next = {}, id;
    for (id in cache) if (Object.prototype.hasOwnProperty.call(cache, id) && BY[id].local) next[id] = cache[id];
    if (obj && typeof obj === "object") {
      for (id in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, id) || !BY[id] || BY[id].local) continue;
        var c = clean(BY[id], obj[id]);
        if (c !== undefined && !same(c, BY[id].def)) next[id] = c;
      }
    }
    cache = next; save();
  };
  UH.resetAllPrefs = function () { UH.applyShared({}); };
  UH.exportPrefs = function () {
    var s = JSON.stringify(UH.prefsShared());
    return "UH1." + btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  UH.importPrefs = function (code) {
    var m = /UH1\.([A-Za-z0-9_-]+)/.exec(String(code || ""));
    if (!m) return null;
    try {
      var b = m[1].replace(/-/g, "+").replace(/_/g, "/");
      while (b.length % 4) b += "=";
      var o = JSON.parse(decodeURIComponent(escape(atob(b))));
      return o && typeof o === "object" && !Array.isArray(o) ? o : null;
    } catch (e) { return null; }
  };
  UH.isNight = function (d) {
    var h = (d || new Date()).getHours(), a = +UH.P("nightFrom"), b = +UH.P("nightTo");
    if (a === b) return false;
    return a < b ? h >= a && h < b : h >= a || h < b;
  };
  UH.use24 = function () {
    var v = UH.P("clock24");
    if (v === "24") return true;
    if (v === "12") return false;
    try { return !new Intl.DateTimeFormat([], { hour: "numeric" }).resolvedOptions().hour12; } catch (e) { return false; }
  };
  UH.validDate = validDate;

  migrate();
  load();
})();
