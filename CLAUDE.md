# Usage Hub — project notes

Claude + Codex usage gauges on an always-on iPhone 6s (iOS 15.8.5, Safari 15). Nothing runs on the laptop.
The user wants the dashboard in landscape, simple and visual (ring gauges). Both Claude and Codex
show "% left" by default (ring starts full and shrinks as you use it); the user asked for this.
Since 3.0 the user wants nearly everything customizable in Settings (with a live preview).

## Current architecture (web app on Vercel, logins saved with the link)
- `site/` is deployed to the Vercel project **usage-hub-phone** (team `sherifelshryfs-projects`,
  rootDirectory `site`, install `npm install`, no build), public at https://usage-hub-phone.vercel.app
- The user's link is `https://usage-hub-phone.vercel.app/?k=KEY`. KEY is random and only lives in the link.
  Any device that opens the link shows the dashboard with no sign-in (the user asked for this).
- `site/api/hub.js` (only endpoint) keeps the Claude/ChatGPT logins in a **private Vercel Blob** store
  (`usage-hub-logins`, env `BLOB_READ_WRITE_TOKEN`), one blob per link at `hubs/sha256(...KEY).txt`,
  AES-256-GCM encrypted with a key derived from KEY. Writes use ETag `ifMatch`, so concurrent login
  renewals from several devices can't overwrite each other. Usage is cached server-side (Claude 110 s,
  Codex 55 s) and shared by all devices; 429s back off server-side. Logins are never returned or logged.
- Files: `site/index.html` (dashboard markup + CSS) + `site/dash.js` (dashboard logic, polls every 30 s by default);
  `site/setup.html` + `site/settings.js` (link, sign-ins, all settings); `site/app.js` (shared: key, api, storage);
  `site/prefs.js` (settings schema, defaults, storage, migration, codes); `site/extras.js` (pure helpers: prayer
  times, moon, weather codes, pace/forecast, status-page parsing, countdowns; also loaded by Node tests).
  Very old versions kept logins in the phone's browser; `UH.migrateLocal()` moves them into a link.
- **Storage budget (important):** Vercel Blob Hobby = ~10k reads + ~2k writes/month, then the store is
  suspended. `hub.js` keeps decrypted state in instance memory (re-read on cold start / hourly / `status`)
  and writes ONLY when a login changes or the user taps "Save to my link" in Settings (`prefs_save`, one write,
  refused if the same link saved < 10 s ago). `prefsAt` is returned with `usage` from memory. Usage + Spotify results
  live in memory only. Never add per-poll storage reads or writes; the e2e test asserts steady polling does zero
  storage operations (also with saved settings).
- **Spotify:** the user's own Spotify developer app (Client ID saved with the link), PKCE, redirect
  `/spotify-callback.html`. `spotify_start` stores a 15-min encrypted pending record under `pending/`,
  `spotify_finish` (no link key needed) exchanges the code and deletes it. Controls need Premium.
- **Settings (3.0):** every option is one entry in the `PREFS` schema in `prefs.js` (id, section, type, default,
  `dep` = greyed out while another option is off). Values live per device in localStorage `uh.prefs` (only
  non-default values); read with `UH.P(id)`, write with `UH.setP(id, v)`. `settings.js` builds the Settings page
  from the schema (toggle/select/range/color/text/list/location/pages/layouts fields, search box, reset per
  option). Live preview = iframe `/?preview=1` (no history, alerts or saving; re-renders on `storage` events;
  `postMessage({uhShow: type})` opens a page). Settings are shared only on purpose: "Save to my link"
  (`prefs_save`/`prefs_load`, encrypted next to the logins, kept after sign-out), "Keep this device in sync"
  (`followLink`: loads newer `prefsAt` automatically), or a settings code (`UH1.…`) to copy/paste. 2.x keys
  (`uh.layout`, `uh.dim`, `uh.pages`, `uh.autoReturn`, `uh.clockStyle`, `uh.clock24`, `uh.nightClock`) are moved
  into `uh.prefs` once. To add an option: add it to `PREFS`, read it with `P(id)` in `dash.js`; the UI appears by itself.
- **Layouts** (pref `layout`, Settings → Main screen): `usage` (default), `bar` (1), `backdrop` (6), `pill` (8),
  `vinyl` (9). Mockups: claude.ai artifact "Spotify Layout Options". Settings shows a preview picture of each:
  `site/previews/<layout>.jpg`, made by `node web-tests/make-previews.cjs` (sample data + made-up cover).
  Re-run it after changing a layout. Meters (any layout with cards): rings / bars / big numbers, % left or used,
  pace marker (where an even pace would be), "runs out in …" forecast (needs 5% of the window first).
- **Pages around the main screen** (pref `pages`, Settings → Pages): swipe down = page above (default Clock),
  swipe up = page below (default Spotify), swipe right = page on the left (default Antigravity), swipe left = page
  on the right (default none). Page types: clock, spotify, antigravity, weather, prayer, stats (usage history),
  today, focus. The main screen stays as the user's layout. Double-tap jumps to the last page; edge hint buttons;
  auto-return to main (default 1 min); no swipes start on `[data-noswipe]` (seek bar, volume, panels).
- **Clock page:** digital/analog/flip (hold the clock to cycle), Hijri date (+/- days), world clocks, weather and
  next prayer lines, tap for timer/stopwatch, warm red at night, 24-hour option.
- **Weather / prayer / history / today / focus (3.0):** weather = Open-Meteo, fetched by the phone itself (no key,
  cached in `uh.wx`, place picked with Open-Meteo geocoding or the phone's location); prayer times are computed on
  the phone (`extras.js`, method picked from the country, adjustable per prayer); usage history is collected on
  each phone (`uh.hist`, never on the server); today = countdowns, a note, tap counters (`uh.counters`); focus =
  Pomodoro timer (`uh.focus`). Status dots come from status.claude.com / status.openai.com (fetched by the phone,
  Codex/ChatGPT incidents only). Alerts: low limit + limit reset (`uh.alerts`). "What's new" shows once (`uh.seen`).
- **Spotify page:** drag-to-seek, back 15 s, shuffle, repeat, like (`PUT/DELETE /me/library?uris=`), volume,
  device picker (transfer), up next + recently played (tap to play). Feb 2026 Dev Mode rules: library endpoints
  moved to `/me/library`; player endpoints still available. Likes/recent need the newer scopes; older logins
  get a "Reconnect Spotify once" hint.
- **Antigravity (laptop helper, user-approved exception to "nothing on the laptop"):** Settings → Antigravity →
  `ag_setup` makes a helper key (stored encrypted under `agkeys/`, written once). `site/ag-helper.ps1` (Windows
  PowerShell 5.1/7, ASCII only, installed with `$env:USAGEHUB_TOKEN='KEY'; irm …/ag-helper.ps1 | iex`) saves itself to
  `%LOCALAPPDATA%\UsageHub`, adds a Startup shortcut, finds Antigravity's local `language_server*` process
  (`--csrf_token`, listening ports) and calls `GetUserStatus` on 127.0.0.1 once a minute, then sends only quota numbers
  with `ag_push` (no link key; that key can only push). Pushes live in server memory only (never storage), are
  rate-limited to one per 15 s, and keep the last numbers when Antigravity is closed. Another server instance may not
  have them yet, so the page keeps its last copy (`uh.ag`). Never send messages to Antigravity, never use the user's
  Google login. The helper could not be run here (no PowerShell), so it is untested on Windows: ask for its output.
- The user said **do not use Supabase**. (An unused Supabase project "usage-hub" was created by mistake.)
- Why not iSH: iOS pauses location updates on a stationary phone, so iSH (ish/) got frozen often.
  `ish/` and `scriptable/` are earlier approaches, kept for reference.

## Releasing a change
1. Edit files in `site/`. Bump `UH.VERSION` in `site/app.js` (the open dashboard reloads itself when
   `/app-version.json` changes).
2. `node web-tests/e2e.cjs` (multi-device browser test with fake upstreams, fake status/weather hosts and an
   in-memory store), `node web-tests/extras.test.cjs` (helpers), `python3 -m pytest -q ish/tests`.
   `python3 ish/build_site.py` regenerates `site/app-version.json`, `vercel.json`, icon and legacy files.
3. Commit, push, deploy to Vercel as production (create_deployment with gitSource = this branch's commit).

## Rules
- Pages must work in Safari 15 (no newer JS/CSS). Keep dependencies at zero. Site scripts are written as ES5
  (`var`, no arrow functions, `.then(null, fn)` instead of `.catch`); check by parsing them with acorn `ecmaVersion: 5`.
- Never log, show or return tokens.
- Unofficial endpoints: parse defensively, keep tests (`web-tests/`, `ish/tests/`).
- `scriptable/` is an earlier approach (Scriptable now needs iOS 17); kept for reference.
