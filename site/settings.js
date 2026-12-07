/* Usage Hub Settings page (Safari 15 compatible, no libraries). Loaded after app.js and prefs.js.
   Top: the link and the accounts (Claude, ChatGPT, Spotify, Antigravity), saved with the link on the server.
   Below: every dashboard option, drawn from UH.PREF_DEFS, with a live preview of the dashboard
   (/?preview=1 in a frame: it follows each change through localStorage "storage" events). */
(function () {
  "use strict";
  var POS = ["up", "down", "left", "right"];
  function $(id) { return document.getElementById(id); }
  function esc(t) { return UH.esc(t); }
  function each(sel, fn, root) { var a = (root || document).querySelectorAll(sel); for (var i = 0; i < a.length; i++) fn(a[i], i); }
  function flash(id, msg, ok) { var el = $(id); el.className = "flash " + (ok ? "ok" : "err"); el.textContent = msg; }
  function copyText(text, btn, label) {
    function ok() { btn.textContent = "Copied ✓"; setTimeout(function () { btn.textContent = label; }, 2500); }
    function fb() {
      var t = document.createElement("textarea");
      t.value = text; t.setAttribute("readonly", ""); document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
      var done = false;
      try { done = document.execCommand("copy"); } catch (e) {}
      document.body.removeChild(t);
      if (done) ok(); else btn.textContent = "Select the text and copy it";
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(ok, fb); else fb();
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function deviceTz() { try { return new Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { return ""; } }
  function getJson(url) {
    var ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var tm = setTimeout(function () { if (ctrl) ctrl.abort(); }, 15000);
    return fetch(url, { cache: "no-store", credentials: "omit", signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { clearTimeout(tm); return r.ok ? r.json() : null; })
      .then(null, function () { clearTimeout(tm); return null; });
  }
  function when(t) {
    var d = new Date(t);
    try {
      return d.toLocaleDateString("en", { day: "numeric", month: "short", numberingSystem: "latn" }) + ", " +
        d.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit", hourCycle: UH.use24() ? "h23" : "h12", numberingSystem: "latn" });
    } catch (e) { return d.toString().slice(4, 21); }
  }

  // ═════════════ link and accounts ═════════════
  var opened = {};
  function chip(id, text, cls) { var c = $(id); if (c) { c.textContent = text; c.className = "chip" + (cls ? " " + cls : ""); } }
  function status() {
    UH.api("status").then(function (r) {
      ["claude", "codex", "spotify"].forEach(function (s) {
        var el = $("st-" + s);
        if (r.error || r.net) { el.className = "st bad"; el.textContent = r.error || "Can't reach the server"; chip("chip-" + s, "Offline", "bad"); return; }
        el.className = "st " + (r[s] ? "ok" : "bad");
        el.textContent = r[s] ? (s === "spotify" ? "Connected ✓ (saved in your link)" : "Signed in ✓ (saved in your link)") : (s === "spotify" ? "Not connected" : "Not signed in");
        chip("chip-" + s, r[s] ? (s === "spotify" ? "Connected" : "Signed in") : (s === "spotify" ? "Not connected" : "Not signed in"), r[s] ? "ok" : s === "spotify" ? "" : "bad");
        if (!r[s] && s !== "spotify" && !opened[s]) { opened[s] = true; $("acc-" + s).open = true; }
      });
      if (!r.error && !r.net) {
        $("sp-setup").hidden = !!r.spotify;
        $("sp-connect").textContent = r.spotify ? "Reconnect Spotify" : "Connect Spotify";
        $("sp-disconnect").hidden = !r.spotify;
        if (r.spotifyClientId && !$("sp-client").value) $("sp-client").value = r.spotifyClientId;
        if (r.spotifyReconnect) {
          flash("fl-spotify", "New: likes and recently played need one more Spotify permission. Tap Reconnect Spotify once.", true);
          chip("chip-spotify", "Reconnect once", "warn");
        }
        agShow(r);
        pfStatus(r.prefsAt || 0);
      }
    });
  }
  function agCmd(t) {
    var base = location.protocol + "//" + location.host;
    return "[Net.ServicePointManager]::SecurityProtocol=3072; $env:" + t + "; irm " + base + "/ag-helper.ps1 | iex";
  }
  function agShow(r) {
    var a = r.ag || {}, el = $("st-ag"), on = !!(a.connected && r.agHelperKey);
    $("ag-off").hidden = on; $("ag-on").hidden = !on;
    if (on) { $("ag-cmd").textContent = agCmd("USAGEHUB_TOKEN='" + r.agHelperKey + "'"); $("ag-un").textContent = agCmd("USAGEHUB_UNINSTALL='1'"); }
    if (!on) { el.className = "st bad"; el.textContent = "Not connected"; chip("chip-ag", "Not connected", ""); }
    else if (!a.at) { el.className = "st"; el.textContent = "Waiting for the laptop helper…"; chip("chip-ag", "Waiting for laptop", "warn"); }
    else {
      var ago = UH.fmt(Date.now() - a.at);
      el.className = "st " + (a.running ? "ok" : "");
      el.textContent = a.running ? "Connected ✓ (last numbers " + ago + " ago)" : "Helper connected, Antigravity closed (last numbers " + ago + " ago)";
      chip("chip-ag", a.running ? "Connected" : "Antigravity closed", a.running ? "ok" : "");
    }
  }
  function prep(svc) { UH.pending(svc).then(function (p) { var a = $("go-" + svc); a.href = p.url; a.setAttribute("aria-disabled", "false"); }); }
  function show() {
    var k = UH.key();
    $("has-link").hidden = !k; $("no-link").hidden = !!k; $("signins").hidden = !k;
    if (k) {
      $("link").textContent = UH.link(k);
      $("open-dash").href = UH.withKey("/");
      try { history.replaceState(null, "", "/setup.html?k=" + k + location.hash); } catch (e) {}
      status(); prep("claude"); prep("codex");
      if (!$("prefs").firstChild) buildPrefs();
      openFromHash();
    }
  }
  $("create").addEventListener("click", function () { UH.newKey(); show(); flash("fl-link", "Link created. Now sign in to Claude and ChatGPT below, then copy the link to your other devices.", true); });
  $("use-link").addEventListener("click", function () {
    if (UH.useLink($("in-link").value)) { show(); flash("fl-link", "Using that link on this device.", true); }
    else flash("fl-link", "That doesn't look like a Usage Hub link (it contains ?k=).", false);
  });
  $("copy-link").addEventListener("click", function () { copyText(UH.link(), this, "Copy link"); });
  ["claude", "codex"].forEach(function (svc) {
    $("save-" + svc).addEventListener("click", function () {
      var b = this, v = $("in-" + svc).value;
      b.textContent = "Saving…";
      UH.finishSignIn(svc, v).then(function () {
        flash("fl-" + svc, (svc === "claude" ? "Claude" : "ChatGPT") + " signed in ✓ It now works on every device with your link.", true);
        $("in-" + svc).value = ""; status(); prep(svc);
      }, function (e) { flash("fl-" + svc, e.message || String(e), false); prep(svc); }).then(function () { b.textContent = "Save"; });
    });
  });
  var report = "";
  $("report").addEventListener("click", function () {
    var b = this;
    b.textContent = "Checking…";
    UH.api("report").then(function (r) {
      var lines = ["Usage Hub app " + UH.VERSION + " report - " + new Date().toISOString(), navigator.userAgent, ""];
      if (r.error || r.net) lines.push("Server: " + (r.error || "no connection"));
      [["Claude", r.claude], ["Codex (ChatGPT)", r.codex]].forEach(function (x) {
        var s = x[1];
        if (!s) return;
        lines.push("== " + x[0] + " ==");
        lines.push("Result: " + String(s.status).toUpperCase() + (s.message ? " - " + s.message : ""));
        if (s.httpStatus !== undefined && s.httpStatus !== null) lines.push("HTTP " + s.httpStatus);
        if (s.tokenExpiresIn) lines.push("Login valid for " + Math.round(s.tokenExpiresIn / 60000) + " min (renews automatically)");
        (s.meters || []).forEach(function (m) { lines.push("  " + m.label + ": " + Math.round(100 - m.usedPercent) + "% left" + (m.resetsAt ? ", resets in " + UH.fmt(Date.parse(m.resetsAt) - Date.now()) : "")); });
        if (s.extra && Object.keys(s.extra).length) lines.push("Extra: " + JSON.stringify(s.extra));
        if (s.shape) lines.push("Response shape (personal values hidden):\n" + JSON.stringify(s.shape, null, 1));
        lines.push("");
      });
      report = lines.join("\n");
      $("out").textContent = report; $("out").style.display = "block"; $("copy").hidden = false;
      b.textContent = "Test report (to send to Claude)";
    });
  });
  $("copy").addEventListener("click", function () { copyText(report, this, "Copy report"); });
  $("signout").addEventListener("click", function () {
    UH.api("signout").then(function (r) { flash("fl-out", r.ok ? "All logins removed from this link. Your saved settings stay." : (r.error || "Couldn't reach the server"), !!r.ok); status(); });
  });
  $("forget").addEventListener("click", function () { UH.forgetKey(); show(); flash("fl-link", "This device forgot the link. Your logins are still saved in the link itself.", true); });
  $("ag-setup").addEventListener("click", function () {
    var b = this;
    b.textContent = "Setting up…";
    UH.api("ag_setup").then(function (r) {
      b.textContent = "Set up the laptop helper";
      if (!r.ok) { flash("fl-ag", r.error || "Couldn't reach the server", false); return; }
      flash("fl-ag", "Ready. Now run the command below on your laptop.", true); status();
    });
  });
  $("ag-copy").addEventListener("click", function () { copyText($("ag-cmd").textContent, this, "Copy install command"); });
  $("ag-copy-un").addEventListener("click", function () { copyText($("ag-un").textContent, this, "Copy remove command"); });
  $("ag-disconnect").addEventListener("click", function () {
    UH.api("ag_disconnect").then(function (r) { flash("fl-ag", r.ok ? "Antigravity disconnected. The helper on the laptop stops by itself." : (r.error || "Couldn't reach the server"), !!r.ok); status(); });
  });
  $("sp-redirect").textContent = location.protocol + "//" + location.host + "/spotify-callback.html";
  $("copy-redirect").addEventListener("click", function () { copyText($("sp-redirect").textContent, this, "Copy redirect URI"); });
  $("sp-connect").addEventListener("click", function () {
    var b = this, id = $("sp-client").value.trim();
    if ($("sp-setup").hidden && !id) { $("sp-setup").hidden = false; flash("fl-spotify", "Check the Client ID below, then tap Reconnect.", false); return; }
    b.textContent = "Opening Spotify…";
    UH.api("spotify_start", { clientId: id }).then(function (r) {
      if (r.ok && r.url) { location.href = r.url; return; }
      flash("fl-spotify", r.error || "Couldn't start the Spotify sign-in.", false); b.textContent = "Connect Spotify";
    });
  });
  $("sp-disconnect").addEventListener("click", function () {
    UH.api("spotify_disconnect").then(function (r) { flash("fl-spotify", r.ok ? "Spotify disconnected." : (r.error || "Couldn't reach the server"), !!r.ok); status(); });
  });

  // ═════════════ dashboard options ═════════════
  var DEFS = UH.PREF_DEFS, SECS = UH.PREF_SECTIONS, SECT = {};
  SECS.forEach(function (s) { SECT[s.id] = s; });
  var SW = {
    accent: ["#e8875b", "#f2c84b", "#3ccf6e", "#2ec4b6", "#5b9dff", "#9b8cff", "#ff6fae", "#ffffff"],
    surface: ["#000000", "#0a0b0f", "#17181b", "#0a1020", "#0a120d", "#1a1024", "#eceef3", "#ffffff"],
    card: ["#101114", "#181b23", "#232529", "#131b32", "#132019", "#24182e", "#ffffff", "#f3f0ea"],
    text: ["#ffffff", "#f4f5f8", "#d8dce6", "#ffe9c7", "#14161b", "#000000"]
  };
  function swatchSet(d) { return d.themeKey === "bg" ? SW.surface : d.themeKey === "card" ? SW.card : d.id === "textColor" ? SW.text : SW.accent; }
  function themeColor(key) {
    var t = UH.P("theme");
    if (t === "auto") t = UH.isNight() ? "midnight" : "light";
    var T = UH.THEMES[t] || UH.THEMES.midnight;
    return T[key] || "#ffffff";
  }
  function cid(id) { return "p-" + id; }
  function q(sel, root) { return (root || document).querySelector(sel); }
  function fieldEl(id) { return q('[data-f="' + id + '"]'); }
  function searchText(d) {
    var parts = [d.label, d.help || "", SECT[d.sec] ? SECT[d.sec].title : ""];
    if (d.opts) d.opts.forEach(function (o) { parts.push(o[1]); });
    if (d.fields) d.fields.forEach(function (f) { parts.push(f.label); });
    return parts.join(" ").toLowerCase();
  }
  function resetBtn(d, text) { return '<button type="button" class="f-reset" data-reset="' + d.id + '" hidden>' + (text || "Reset") + "</button>"; }
  function top(d, forId, rtext) {
    return '<div class="f-top">' + (forId ? '<label class="f-l" for="' + forId + '">' : '<span class="f-l">') + esc(d.label) + (forId ? "</label>" : "</span>") + resetBtn(d, rtext) + "</div>";
  }
  function wrap(d, inner, full) {
    return '<div class="f f-' + d.type + (full ? " full" : "") + '" data-f="' + d.id + '" data-q="' + esc(searchText(d)) + '">' + inner +
      (d.help ? '<div class="f-help">' + esc(d.help) + "</div>" : "") + "</div>";
  }
  function optionsHtml(list) { return list.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + "</option>"; }).join(""); }
  var LAY_ALT = { usage: "usage only", bar: "now-playing bar", backdrop: "album art behind", pill: "mini-player pill", vinyl: "rings around the album" };
  var PAGE_LABEL = { up: "Swipe down", down: "Swipe up", left: "Swipe right", right: "Swipe left" };
  var PAGE_ARROW = { up: "↓", down: "↑", left: "→", right: "←" };

  function fieldHtml(d) {
    var id = cid(d.id);
    switch (d.type) {
      case "toggle":
        return wrap(d, '<label class="sw"><span class="f-l">' + esc(d.label) + '</span><input type="checkbox" id="' + id + '"><i aria-hidden="true"></i></label>');
      case "select":
        return wrap(d, top(d, id) + '<select id="' + id + '">' + optionsHtml(d.opts) + "</select>");
      case "range":
        return wrap(d, top(d, id) + '<div class="rg"><input type="range" id="' + id + '" min="' + d.min + '" max="' + d.max + '" step="' + d.step + '"><output id="o-' + d.id + '"></output></div>');
      case "color":
        return wrap(d, top(d, id, "Use theme color") + '<div class="clr"><input type="color" id="' + id + '"><div class="sws">' +
          swatchSet(d).map(function (c) { return '<button type="button" class="swb" data-swatch="' + c + '" style="background:' + c + '" aria-label="Color ' + c + '"></button>'; }).join("") + "</div></div>");
      case "text":
        return wrap(d, top(d, id) + '<input type="text" id="' + id + '" maxlength="' + (d.max || 100) + '" placeholder="' + esc(d.ph || "") + '" autocomplete="off" autocorrect="off" spellcheck="false">');
      case "textarea":
        return wrap(d, top(d, id) + '<textarea id="' + id + '" maxlength="' + (d.max || 600) + '" rows="3" placeholder="' + esc(d.ph || "") + '"></textarea>', true);
      case "multi":
        return wrap(d, top(d) + '<div class="chips" id="' + id + '">' + d.opts.map(function (o) {
          return '<label class="chipc"><input type="checkbox" value="' + esc(o[0]) + '"><span>' + esc(o[1]) + "</span></label>";
        }).join("") + "</div>", true);
      case "layouts":
        return wrap(d, top(d) + '<div class="layouts" id="layouts">' + d.opts.map(function (o) {
          return '<label class="lay"><input type="radio" name="layout" value="' + o[0] + '"><img src="/previews/' + o[0] + '.jpg" alt="Preview of the ' + (LAY_ALT[o[0]] || o[0]) + ' layout" width="667" height="375" loading="lazy"><span>' + esc(o[1]) + "</span></label>";
        }).join("") + "</div>", true);
      case "pages":
        return wrap(d, top(d) + '<div class="pmap">' + POS.map(function (p) {
          return '<label class="pm pm-' + p + '"><span>' + PAGE_LABEL[p] + " " + PAGE_ARROW[p] + '</span><select id="pos-' + p + '" data-pos="' + p + '">' + optionsHtml(UH.PAGE_TYPES) + "</select></label>";
        }).join("") + '<div class="pm pm-c">Main screen</div></div>', true);
      case "list":
        return wrap(d, top(d) + '<div class="lst" id="' + id + '"></div><button type="button" class="btn2" data-add="' + d.id + '">+ ' + esc(d.add || "Add") + "</button>", true);
      case "loc":
        return wrap(d, top(d) + '<div class="loc-cur" id="loc-cur"></div><div class="loc-row"><input type="search" id="loc-q" placeholder="Search for your city" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search">' +
          '<button type="button" class="btn2" id="loc-go">Search</button></div><button type="button" class="btn2" id="loc-me">Use this device\'s location</button><div class="loc-res" id="loc-res"></div>' +
          '<div class="f-help">Weather comes from Open-Meteo (free, no account). Only the place you pick is sent to it, to get the forecast.</div>', true);
      case "offsets":
        return wrap(d, top(d) + '<div class="offs">' + d.keys.map(function (k) {
          return '<div class="off" data-okey="' + k[0] + '"><span>' + esc(k[1]) + '</span><div class="stp"><button type="button" data-ostep="-1" aria-label="' + esc(k[1]) + ' one minute earlier">−</button>' +
            '<b data-offv="' + k[0] + '">0</b><button type="button" data-ostep="1" aria-label="' + esc(k[1]) + ' one minute later">+</button></div></div>';
        }).join("") + "</div>", true);
    }
    return "";
  }

  // ── lists (countdowns, counters, world clocks): edited as a working copy so a half-filled row isn't lost ──
  var LW = {};
  function newItem(d) {
    var o = {};
    d.fields.forEach(function (f) {
      if (f.type === "select") o[f.k] = f.k === "tz" ? tzGuess() : f.opts[0][0];
      else if (f.type === "date") { var t = new Date(); t.setDate(t.getDate() + 7); o[f.k] = ymd(t); }
      else if (f.type === "num") o[f.k] = f.min;
      else o[f.k] = "";
    });
    return o;
  }
  function tzGuess() {
    var tz = deviceTz(), ok = UH.TZS.filter(function (z) { return z[0] === tz; }).length;
    return ok ? tz : "Europe/London";
  }
  function rowHtml(d, it, i) {
    return '<div class="lrow" data-i="' + i + '">' + d.fields.map(function (f) {
      var v = it[f.k] === undefined || it[f.k] === null ? "" : String(it[f.k]), c;
      if (f.type === "select") c = '<select data-k="' + f.k + '">' + f.opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (o[0] === v ? " selected" : "") + ">" + esc(o[1]) + "</option>"; }).join("") + "</select>";
      else if (f.type === "date") c = '<input type="date" data-k="' + f.k + '" value="' + esc(v) + '">';
      else if (f.type === "num") c = '<input type="number" inputmode="numeric" data-k="' + f.k + '" min="' + f.min + '" max="' + f.max + '" value="' + esc(v) + '">';
      else c = '<input type="text" data-k="' + f.k + '" maxlength="' + (f.max || 40) + '" placeholder="' + esc(f.ph || "") + '" value="' + esc(v) + '" autocomplete="off">';
      return '<label class="lf lf-' + f.type + '"><span>' + esc(f.label) + "</span>" + c + "</label>";
    }).join("") + '<button type="button" class="ldel" data-del="' + i + '" aria-label="Remove">✕</button></div>';
  }
  function renderRows(d) {
    var box = $(cid(d.id)), items = LW[d.id];
    box.innerHTML = items.length ? items.map(function (it, i) { return rowHtml(d, it, i); }).join("") : '<div class="none">None yet.</div>';
    var add = q('[data-add="' + d.id + '"]');
    if (add) add.hidden = items.length >= (d.maxItems || 8);
  }
  function renderList(d) { LW[d.id] = UH.P(d.id); renderRows(d); }
  function listSave(d) { UH.setP(d.id, LW[d.id]); marks(d); after(d.id); }

  // ── location ──
  var found = [];
  function renderLoc() {
    var l = UH.P("loc");
    $("loc-cur").innerHTML = l ? "<b>" + esc(l.name) + '</b> <span class="muted">' + Number(l.lat).toFixed(2) + ", " + Number(l.lon).toFixed(2) + (l.tz ? " · " + esc(l.tz) : "") +
      '</span> <button type="button" class="lnk" id="loc-rm">Remove</button>' : '<span class="muted">No place picked yet. Weather and prayer times need one.</span>';
  }
  function locSearch() {
    var s = $("loc-q").value.trim();
    if (s.length < 2) { $("loc-res").innerHTML = '<div class="none">Type at least 2 letters.</div>'; return; }
    $("loc-res").innerHTML = '<div class="none">Searching…</div>';
    getJson("https://geocoding-api.open-meteo.com/v1/search?name=" + encodeURIComponent(s) + "&count=6&language=en&format=json").then(function (j) {
      found = j && Array.isArray(j.results) ? j.results.filter(function (r) { return r && typeof r.latitude === "number" && typeof r.longitude === "number"; }) : [];
      if (!j) { $("loc-res").innerHTML = '<div class="none">Couldn\'t search right now. Check the internet connection.</div>'; return; }
      $("loc-res").innerHTML = found.length ? found.map(function (r, i) {
        return '<button type="button" class="lres" data-pick="' + i + '"><b>' + esc(r.name || "") + "</b><span>" + esc([r.admin1, r.country].filter(function (x) { return x && x !== r.name; }).join(", ")) + "</span></button>";
      }).join("") : '<div class="none">No places found. Try another spelling, in English.</div>';
    });
  }
  function locPick(i) {
    var r = found[i];
    if (!r) return;
    save("loc", { name: r.name, lat: r.latitude, lon: r.longitude, tz: r.timezone, cc: r.country_code });
    $("loc-res").innerHTML = ""; $("loc-q").value = "";
  }
  function locMe() {
    if (!navigator.geolocation) { $("loc-res").innerHTML = '<div class="none">This browser can\'t share its location. Search for your city instead.</div>'; return; }
    $("loc-res").innerHTML = '<div class="none">Asking for this device\'s location…</div>';
    navigator.geolocation.getCurrentPosition(function (p) {
      save("loc", { name: "My location", lat: p.coords.latitude, lon: p.coords.longitude, tz: deviceTz() });
      $("loc-res").innerHTML = "";
    }, function () {
      $("loc-res").innerHTML = '<div class="none">Location isn\'t allowed or not available. Search for your city instead.</div>';
    }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 3600000 });
  }
  function fmtOff(n) { return n === 0 ? "0" : (n > 0 ? "+" : "−") + Math.abs(n); }

  // ── values in and out ──
  function marks(d) { var rb = q('[data-reset="' + d.id + '"]'); if (rb) rb.hidden = UH.isDefault(d.id); }
  function fill(d) {
    var v = UH.P(d.id), el = $(cid(d.id));
    switch (d.type) {
      case "toggle": el.checked = !!v; break;
      case "select": el.value = String(v); break;
      case "range": el.value = v; $("o-" + d.id).textContent = v + (d.unit || ""); break;
      case "color": el.value = v || themeColor(d.themeKey); break;
      case "text": case "textarea": if (document.activeElement !== el) el.value = v; break;
      case "multi": each("input", function (c) { c.checked = v.indexOf(c.value) >= 0; }, el); break;
      case "layouts": each('input[name="layout"]', function (r) { r.checked = r.value === v; }); break;
      case "pages": POS.forEach(function (p) { $("pos-" + p).value = v[p] || ""; }); break;
      case "list": renderList(d); break;
      case "loc": renderLoc(); break;
      case "offsets": d.keys.forEach(function (k) { q('[data-offv="' + k[0] + '"]').textContent = fmtOff(v[k[0]] || 0); }); break;
    }
    marks(d);
  }
  function fillAll() { UH.prefsReload(); DEFS.forEach(function (d) { if (fieldEl(d.id)) fill(d); }); deps(); }
  function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function save(id, v) {
    var d = UH.prefDef(id);
    if (!d || same(UH.P(id), v)) return;
    var r = UH.setP(id, v);
    if (r === undefined) { fill(d); return; } // not allowed: show the stored value again
    if (d.type === "text" || d.type === "textarea") marks(d); else fill(d);
    after(id);
  }
  function after(id) {
    deps();
    if (id === "theme") DEFS.forEach(function (d) { if (d.type === "color" && fieldEl(d.id)) fill(d); });
    if (id === "followLink") syncNote();
    if (codeShown) $("pf-code").value = UH.exportPrefs();
  }
  // Options that only matter when another one is on are dimmed while it's off.
  function deps() {
    DEFS.forEach(function (d) {
      if (!d.dep) return;
      var el = fieldEl(d.id);
      if (!el) return;
      var on = !!UH.P(d.dep);
      el.classList.toggle("off", !on);
      each("input,select,textarea,button", function (c) { c.disabled = !on; }, el);
    });
  }

  function sectionHtml(s) {
    var defs = DEFS.filter(function (d) { return d.sec === s.id; });
    return '<details class="sec" id="sec-' + s.id + '" data-page="' + (s.page || "home") + '" data-q="' + esc((s.title + " " + s.note).toLowerCase()) + '"><summary><span class="sum"><span class="t">' + esc(s.title) +
      '</span><span class="n">' + esc(s.note) + '</span></span></summary><div class="sec-b"><div class="fields">' + defs.map(fieldHtml).join("") + "</div></div></details>";
  }
  function buildPrefs() {
    $("prefs").innerHTML = SECS.map(sectionHtml).join("");
    $("sync-fields").innerHTML = fieldHtml(UH.prefDef("followLink"));
    fillAll();
    syncNote();
  }

  // ── events ──
  var tms = {};
  function later(key, ms, fn) { clearTimeout(tms[key]); tms[key] = setTimeout(fn, ms); }
  function fieldOf(t) { var f = t.closest ? t.closest(".f") : null; return f ? UH.prefDef(f.getAttribute("data-f")) : null; }
  document.addEventListener("change", function (e) {
    var t = e.target, d = fieldOf(t);
    if (!d) return;
    if (d.type === "list") {
      var row = t.closest(".lrow"), k = t.getAttribute("data-k");
      if (!row || !k) return;
      LW[d.id][+row.getAttribute("data-i")][k] = t.type === "number" ? (t.value === "" ? "" : +t.value) : t.value;
      listSave(d);
      return;
    }
    switch (d.type) {
      case "toggle": save(d.id, t.checked); break;
      case "select": save(d.id, t.value); break;
      case "range": clearTimeout(tms[d.id]); save(d.id, +t.value); break;
      case "color": clearTimeout(tms[d.id]); save(d.id, t.value); break;
      case "text": case "textarea": clearTimeout(tms[d.id]); save(d.id, t.value); break;
      case "multi": var vals = []; each("input", function (c) { if (c.checked) vals.push(c.value); }, $(cid(d.id))); save(d.id, vals); break;
      case "layouts": if (t.name === "layout") save(d.id, t.value); break;
      case "pages":
        var cur = UH.P("pages"), p = t.getAttribute("data-pos"), v = t.value;
        if (!p) return;
        if (v) POS.forEach(function (o) { if (o !== p && cur[o] === v) cur[o] = ""; }); // one place per page
        cur[p] = v;
        save(d.id, cur);
        if (v === "prayer" && !UH.P("prayerOn")) save("prayerOn", true); // a prayer page means prayer times are wanted
        break;
    }
  });
  document.addEventListener("input", function (e) {
    var t = e.target, d = fieldOf(t);
    if (!d) return;
    if (d.type === "range") { $("o-" + d.id).textContent = t.value + (d.unit || ""); later(d.id, 180, function () { save(d.id, +t.value); }); }
    else if (d.type === "text" || d.type === "textarea") later(d.id, 450, function () { save(d.id, t.value); });
    else if (d.type === "color") later(d.id, 150, function () { save(d.id, t.value); });
    else if (d.type === "list" && t.type === "text") {
      var row = t.closest(".lrow"), k = t.getAttribute("data-k");
      if (!row || !k) return;
      LW[d.id][+row.getAttribute("data-i")][k] = t.value;
      later(d.id, 450, function () { listSave(d); });
    }
  });
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target : null;
    if (!t) return;
    var b = t.closest("[data-reset]");
    if (b) {
      var d = UH.prefDef(b.getAttribute("data-reset"));
      UH.resetP(d.id); fill(d); after(d.id);
      return;
    }
    var sw = t.closest("[data-swatch]");
    if (sw) { var dc = fieldOf(sw); if (dc && !sw.disabled) save(dc.id, sw.getAttribute("data-swatch")); return; }
    var ad = t.closest("[data-add]");
    if (ad) {
      var dl = UH.prefDef(ad.getAttribute("data-add"));
      if (LW[dl.id].length >= (dl.maxItems || 8)) return;
      LW[dl.id].push(newItem(dl)); renderRows(dl); listSave(dl);
      var ins = $(cid(dl.id)).querySelectorAll(".lrow"), lastRow = ins[ins.length - 1], first = lastRow && lastRow.querySelector("input[type=text]");
      if (first) first.focus();
      return;
    }
    var del = t.closest("[data-del]");
    if (del) { var dd = fieldOf(del); LW[dd.id].splice(+del.getAttribute("data-del"), 1); renderRows(dd); listSave(dd); return; }
    var st = t.closest("[data-ostep]");
    if (st) {
      var key = st.closest(".off").getAttribute("data-okey"), o = UH.P("prayerAdjust");
      o[key] = Math.max(-60, Math.min(60, (o[key] || 0) + +st.getAttribute("data-ostep")));
      save("prayerAdjust", o);
      return;
    }
    if (t.closest("#loc-go")) { locSearch(); return; }
    if (t.closest("#loc-me")) { locMe(); return; }
    if (t.closest("#loc-rm")) { save("loc", null); return; }
    var pk = t.closest("[data-pick]");
    if (pk) { locPick(+pk.getAttribute("data-pick")); return; }
  });
  document.addEventListener("keydown", function (e) {
    if (e.target && e.target.id === "loc-q" && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); locSearch(); }
  });
  // The preview (or another tab) changed a setting, e.g. holding the clock to switch its style.
  window.addEventListener("storage", function (e) { if ((e.key === "uh.prefs" || e.key === null) && $("prefs").firstChild) fillAll(); });

  // ── search ──
  $("q").addEventListener("input", function () {
    var s = this.value.trim().toLowerCase(), hits = 0;
    each("details.sec", function (sec) {
      var fields = sec.querySelectorAll(".f");
      if (!s) { sec.hidden = false; for (var i = 0; i < fields.length; i++) fields[i].hidden = false; return; }
      var secHit = (sec.getAttribute("data-q") || "").indexOf(s) >= 0, any = false, j, hit = [];
      for (j = 0; j < fields.length; j++) { hit[j] = fields[j].getAttribute("data-q").indexOf(s) >= 0; if (hit[j]) any = true; }
      for (j = 0; j < fields.length; j++) fields[j].hidden = any ? !hit[j] : !secHit;
      sec.hidden = !any && !secHit;
      if (any || secHit) { hits++; if (!sec.open) { searching = true; sec.open = true; } }
    });
    $("q-none").hidden = !s || hits > 0;
    setTimeout(function () { searching = false; }, 0);
  });

  // ═════════════ live preview ═════════════
  var pv = { frame: null, page: "home" }, searching = false;
  function pvHidden() { return UH.get("uh.pvHidden") === true; }
  function pvFit() {
    if (!pv.frame) return;
    var wide = window.innerWidth >= 1160, avail = $("pv").clientWidth || 300;
    var w = wide ? 460 : Math.max(200, Math.min(avail, Math.floor(window.innerHeight * 0.36 * 667 / 375)));
    var s = w / 667;
    pv.frame.style.transform = "scale(" + s + ")";
    $("pv-box").style.width = w + "px";
    $("pv-box").style.height = Math.round(375 * s) + "px";
  }
  function pvOpen() {
    $("pv").hidden = false; $("pv-show").hidden = true;
    if (!pv.frame) {
      var f = document.createElement("iframe");
      f.id = "pv-frame"; f.title = "Live preview of the dashboard"; f.setAttribute("scrolling", "no"); f.setAttribute("tabindex", "-1");
      f.addEventListener("load", function () { pvShow(pv.page); });
      f.src = "/?preview=1";
      $("pv-box").appendChild(f);
      pv.frame = f;
    }
    pvFit();
  }
  function pvClose() {
    $("pv").hidden = true; $("pv-show").hidden = false;
    if (pv.frame) { pv.frame.parentNode.removeChild(pv.frame); pv.frame = null; }
  }
  function pvShow(t) {
    pv.page = t || "home";
    $("pv-page").value = pv.page;
    try { if (pv.frame && pv.frame.contentWindow) pv.frame.contentWindow.postMessage({ uhShow: pv.page }, location.origin); } catch (e) {}
  }
  $("pv-page").innerHTML = '<option value="home">Main screen</option>' + UH.PAGE_TYPES.filter(function (p) { return p[0]; }).map(function (p) { return '<option value="' + p[0] + '">' + esc(p[1]) + "</option>"; }).join("");
  $("pv-page").addEventListener("change", function () { pvShow(this.value); });
  $("pv-hide").addEventListener("click", function () { UH.set("uh.pvHidden", true); pvClose(); });
  $("pv-show").addEventListener("click", function () { UH.set("uh.pvHidden", null); pvOpen(); });
  window.addEventListener("resize", function () { later("fit", 120, pvFit); });
  document.addEventListener("toggle", function (e) {
    var d = e.target;
    if (!d || !d.classList) return;
    if (d.id === "sec-sync" && d.open) { codeShown = true; $("pf-code").value = UH.exportPrefs(); }
    if (!d.classList.contains("sec") || !d.open || searching || d.id === "sec-sync") return;
    if (!pvHidden()) pvOpen();
    pvShow(d.getAttribute("data-page"));
  }, true);

  // ═════════════ backup & sync ═════════════
  var codeShown = false;
  function pfStatus(at) {
    $("pf-st").textContent = at ? "Your link has settings saved on " + when(at) + "." : "No settings saved in your link yet.";
  }
  function syncNote() {
    $("pf-follow").hidden = !UH.P("followLink");
  }
  $("pf-save").addEventListener("click", function () {
    var b = this;
    b.textContent = "Saving…";
    UH.api("prefs_save", { data: UH.prefsShared() }).then(function (r) {
      b.textContent = "Save these settings to my link";
      if (!r.ok) { flash("fl-pf", r.error || "Couldn't reach the server", false); return; }
      UH.set("uh.prefsAt", r.at);
      pfStatus(r.at);
      flash("fl-pf", "Saved to your link ✓ On another device, open Settings → Backup & sync → Load, or turn on “Keep this device in sync”.", true);
    });
  });
  $("pf-load").addEventListener("click", function () {
    var b = this;
    b.textContent = "Loading…";
    UH.api("prefs_load").then(function (r) {
      b.textContent = "Load settings from my link";
      if (!r.ok) { flash("fl-pf", r.error || "Couldn't reach the server", false); return; }
      if (!r.data) { flash("fl-pf", "Your link has no saved settings yet. Save them from the device you set up first.", false); return; }
      UH.applyShared(r.data);
      UH.set("uh.prefsAt", r.at);
      fillAll(); after("");
      flash("fl-pf", "Loaded the settings saved on " + when(r.at) + " ✓", true);
    });
  });
  $("pf-copy").addEventListener("click", function () { copyText($("pf-code").value, this, "Copy"); });
  $("pf-import").addEventListener("click", function () {
    var o = UH.importPrefs($("pf-in").value);
    if (!o) { flash("fl-pf", "That isn't a settings code. It starts with UH1.", false); return; }
    UH.applyShared(o);
    fillAll(); after(""); $("pf-in").value = "";
    flash("fl-pf", "Settings applied on this device ✓", true);
  });
  $("pf-reset").addEventListener("click", function () {
    if (!window.confirm("Reset every dashboard setting on this device to the default? Your logins and your link stay.")) return;
    UH.resetAllPrefs();
    fillAll(); after("");
    flash("fl-pf", "All settings are back to the default on this device.", true);
  });

  // setup.html#sec-weather opens that section (links from the dashboard)
  function openFromHash() {
    var id = location.hash.replace(/^#/, "");
    if (!/^(sec|acc)-[a-z]+$/.test(id)) return;
    var el = $(id);
    if (!el || el.tagName !== "DETAILS") return;
    el.open = true;
    setTimeout(function () { el.scrollIntoView(); }, 60);
  }
  window.addEventListener("hashchange", openFromHash);

  $("ver").textContent = "Usage Hub " + UH.VERSION;
  UH.migrateLocal().then(show, show);
})();
