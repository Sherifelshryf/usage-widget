# Usage Hub — project notes

Claude + Codex usage gauges on an always-on iPhone 6s (iOS 15.8.5, Safari 15). Nothing runs on the laptop.
The user wants the dashboard in landscape, simple and visual (ring gauges). Both Claude and Codex
show "% left" (ring starts full and shrinks as you use it); the user asked for this.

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
- `site/index.html` dashboard (polls every 30 s), `site/setup.html` link + sign-in, `site/app.js` shared.
  The previous version kept logins in the phone's browser; `UH.migrateLocal()` moves them into a link.
- **Storage budget (important):** Vercel Blob Hobby = ~10k reads + ~2k writes/month, then the store is
  suspended. `hub.js` keeps decrypted state in instance memory (re-read on cold start / hourly / `status`)
  and writes ONLY when a login changes. Usage + Spotify results live in memory only. Never add per-poll
  storage reads or writes; the e2e test asserts steady polling does zero storage operations.
- **Spotify:** the user's own Spotify developer app (Client ID saved with the link), PKCE, redirect
  `/spotify-callback.html`. `spotify_start` stores a 15-min encrypted pending record under `pending/`,
  `spotify_finish` (no link key needed) exchanges the code and deletes it. Controls need Premium.
- **Layouts** (per device, `uh.layout` in localStorage, picked in Settings): `usage` (default), `bar` (1),
  `swipe` (2), `backdrop` (6), `pill` (8), `vinyl` (9). Mockups: claude.ai artifact "Spotify Layout Options".
  Settings shows a preview picture of each: `site/previews/<layout>.jpg`, made by
  `node web-tests/make-previews.cjs` (sample data + made-up cover). Re-run it after changing a layout.
- **Pages around the main screen** (per device, `uh.pages`, Settings → Pages): swipe down = page above
  (default Clock), swipe up = page below (default Spotify), swipe right = page on the left (default Antigravity),
  swipe left = page on the right (default none). The main screen stays as the user's layout. Double-tap jumps
  to the last page; edge hint buttons; auto-return to main (`uh.autoReturn`, default 1 min); no swipes start
  on `[data-noswipe]` (seek bar, volume, panels). Old layout 2 ("swipe") was replaced by the Spotify page.
- **Clock page:** digital/analog/flip (`uh.clockStyle`, hold the clock to cycle), Hijri date, tap for
  timer/stopwatch, optional warm red at night (`uh.nightClock`), 24-hour toggle (`uh.clock24`).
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
2. `node web-tests/e2e.cjs` (multi-device browser test with fake upstreams and an in-memory store). `python3 ish/build_site.py` regenerates
   `site/app-version.json`, icon and legacy files.
3. Commit, push, deploy to Vercel as production (create_deployment with gitSource = this branch's commit).

## Rules
- Pages must work in Safari 15 (no newer JS/CSS). Keep dependencies at zero.
- Never log, show or return tokens.
- Unofficial endpoints: parse defensively, keep tests (`web-tests/`, `ish/tests/`).
- `scriptable/` is an earlier approach (Scriptable now needs iOS 17); kept for reference.
