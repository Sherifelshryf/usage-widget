# Usage Hub — project notes

Claude + Codex usage gauges on an always-on iPhone 6s (iOS 15.8.5, Safari 15). Nothing runs on the laptop.
The user wants the dashboard in landscape, simple and visual (ring gauges). Both Claude and Codex
show "% left" (ring starts full and shrinks as you use it); the user asked for this.

## Current architecture (web app on Vercel)
- `site/` is deployed to the Vercel project **usage-hub-phone** (team `sherifelshryfs-projects`,
  rootDirectory `site`, no build), public at https://usage-hub-phone.vercel.app
- `site/index.html` dashboard, `site/setup.html` sign-in/settings, `site/app.js` shared logic.
  The page polls while on screen (Claude 2 min, Codex 1 min, backoff on errors).
- `site/api/relay.js` is a stateless pass-through to 4 fixed endpoints (CORS workaround).
  It must never store or log tokens. Logins live only in the phone's browser storage.
- Why not iSH: iOS pauses location updates on a stationary phone, so iSH (ish/) got frozen often.
  `ish/` and `scriptable/` are earlier approaches, kept for reference.

## Releasing a change
1. Edit files in `site/`. Bump `UH.VERSION` in `site/app.js` (the open dashboard reloads itself when
   `/app-version.json` changes).
2. `node web-tests/e2e.cjs` (browser test with fake upstreams). `python3 ish/build_site.py` regenerates
   `site/app-version.json`, icon and legacy files.
3. Commit, push, deploy to Vercel as production (create_deployment with gitSource = this branch's commit).

## Rules
- Pages must work in Safari 15 (no newer JS/CSS). Keep dependencies at zero.
- Never log, show or return tokens.
- Unofficial endpoints: parse defensively, keep tests (`web-tests/`, `ish/tests/`).
- `scriptable/` is an earlier approach (Scriptable now needs iOS 17); kept for reference.
