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
