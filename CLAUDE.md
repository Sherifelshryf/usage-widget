# Usage Hub — project notes

Claude + Codex usage gauges on an always-on iPhone 6s (iOS 15.8.5). Runs entirely on the phone:
`ish/hub.py` runs inside the iSH app; Safari shows the dashboard at `http://localhost:1455/`.
Nothing runs on the laptop. The user wants the dashboard in landscape, simple and visual (ring gauges).

## Releasing a change (phones update themselves)
1. Edit `ish/hub.py` and **bump `VERSION`** (phones update when the published version differs).
2. `python3 -m unittest discover -s ish/tests -v` and `python3 ish/hub.py --selftest`
3. `python3 ish/build_installer.py && python3 ish/build_site.py`
4. Commit, push, then deploy `site/` to the Vercel project **usage-hub-phone**
   (team `sherifelshryfs-projects`, rootDirectory `site`, no build) as production.
   Public URL: https://usage-hub-phone.vercel.app
Running hubs check `/version.json` every 10 min, verify the sha256, run `--selftest` on the new file,
swap it in (keeping `hub.py.bak`) and restart; the dashboard reloads when the version changes.

## Rules
- Python stdlib only, must run on Python 3.7+ (iSH Alpine). Dashboard must work in Safari 15.
- Never log, show or return tokens. Tokens live only in `~/.usage-hub/tokens.json` on the phone.
- Unofficial endpoints: parse defensively, keep tests in `ish/tests/`.
- `scriptable/` is an earlier approach (Scriptable now needs iOS 17); kept for reference.
