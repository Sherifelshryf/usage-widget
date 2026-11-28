# Usage Hub for iPhone (iSH + Safari)

Claude and Codex usage on an always-on iPhone 6s (iOS 15). Nothing runs on the laptop.

- `hub.py` runs inside the free **iSH** app on the phone. It signs in, checks Claude every 2 min and
  Codex every 1 min, and serves the dashboard at `http://localhost:1455/`.
- **Safari** shows the dashboard (round gauges, reset countdowns). Add it to the Home Screen.
- Logins are stored only in `~/.usage-hub/tokens.json` inside iSH. Reading limits never uses them up.

## Install
1. Copy all of `install.txt` on the phone.
2. Open iSH and type `sh /dev/clipboard`, then Enter.
3. If iSH asks for location, allow it (keeps the hub running behind Safari).
4. Safari → `localhost:1455/setup` → sign in to Claude and ChatGPT.
5. Open the dashboard → Share → Add to Home Screen. Turn on Auto-Lock: Never and Guided Access.

iSH starts the hub automatically whenever the iSH app is opened. In iSH: `hub` (start/restart), `hub stop`, `hub status`, `hub log`, `hub update`.

## Develop
- Tests: `python3 -m unittest discover -s ish/tests -v`
- After editing `hub.py`, rebuild the installer: `python3 ish/build_installer.py`
