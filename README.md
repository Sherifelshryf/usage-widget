# Usage Hub (usage-widget)

An always-on dashboard that shows how much of your Claude and Codex (ChatGPT) usage limits is left. It was made for an old iPhone kept on a stand in landscape (Safari 15), but the page works in any browser.

## Features

- Claude meters: 5-hour and weekly limits (plus any extra weekly limits the account reports), with reset countdowns.
- Codex meters: the limit windows reported for the ChatGPT account, with reset countdowns.
- Meters as rings, bars or big numbers, showing % left or % used. Optional pace marker and a "runs out in ..." forecast.
- Color warnings, low-limit and limit-reset alerts, and status dots from the public Claude and OpenAI status pages.
- One private link per user: open it on any device to see the dashboard with no sign-in. Logins stay on the server, encrypted (AES-256-GCM) with a key derived from the link. They are never sent back to the browser.
- Usage is cached on the server and shared by all devices on the same link. Polling does not read or write storage.
- Five main-screen layouts: usage only, now-playing bar, album art behind, mini-player pill, and rings around the album.
- Swipe pages around the main screen: clock (digital, analog or flip, Hijri date, world clocks, timer and stopwatch), Spotify, Antigravity, weather, prayer times, usage history, "today" (countdowns, a note, tap counters) and a focus (Pomodoro) timer.
- Spotify page: play/pause, seek, skip, shuffle, repeat, like, volume, device picker, up next and recently played. Uses your own Spotify developer app (you paste its Client ID).
- Antigravity page: quota numbers sent by an optional Windows helper script (`site/ag-helper.ps1`) that reads them from the Antigravity app running on your computer.
- Weather from Open-Meteo (no API key) and prayer times computed on the device.
- The open dashboard reloads itself when a new version is deployed.
- Settings page with a live preview, search, per-option reset, themes and colors, and night dimming. Settings can be saved to your link, kept in sync across devices, or copied as a settings code.

## Where the numbers come from

- Claude: you sign in with your Claude account (OAuth). The server reads usage from Anthropic's OAuth usage endpoint.
- Codex: you sign in with your ChatGPT account (OAuth). The server reads usage from ChatGPT's usage endpoint.
- Antigravity: the optional helper calls the Antigravity app's local language server on `127.0.0.1` and sends only the quota numbers.

These usage endpoints are not documented public APIs, so they can change or stop working. The code parses their answers defensively.

## Tech stack

- Front end: plain HTML, CSS and ES5 JavaScript (no framework, no build step), so it runs in Safari 15.
- Back end: one Vercel serverless function (`site/api/hub.js`, Node.js).
- Storage: a private Vercel Blob store (`@vercel/blob`), only written when a login or saved settings change.
- Tests: Node.js (`assert`), Playwright (Chromium) for the end-to-end test, Python `unittest` for the older iSH version.

## Screenshots

Images made from sample data by `web-tests/make-previews.cjs`.

| Usage only | Rings around the album |
|---|---|
| ![Usage only layout](site/previews/usage.jpg) | ![Rings around the album layout](site/previews/vinyl.jpg) |

| Now-playing bar | Album art behind | Mini-player pill |
|---|---|---|
| ![Now-playing bar layout](site/previews/bar.jpg) | ![Album art behind layout](site/previews/backdrop.jpg) | ![Mini-player pill layout](site/previews/pill.jpg) |

## Getting started

### Deploy

1. Create a Vercel project from this repo with **Root Directory** set to `site`. There is no build step; Vercel runs `npm install` for `@vercel/blob`.
2. Create a **private Vercel Blob** store and connect it to the project. This sets the `BLOB_READ_WRITE_TOKEN` environment variable.
3. Deploy, then open `/setup.html` on your deployment. It creates your private link and walks you through signing in to Claude and ChatGPT.
4. Open the link on the phone and add it to the Home Screen from Safari.

Anyone with your link can see your usage numbers (never your logins), so keep it to your own devices.

Optional:
- Spotify: create an app in the Spotify developer dashboard, then follow the steps on the setup page (it shows the redirect address to add and asks for the Client ID).
- Antigravity: in Settings, open the Antigravity section to get a one-line PowerShell install command for the Windows helper.

### Tests

```bash
node web-tests/extras.test.cjs                 # helper functions, no dependencies
node web-tests/e2e.cjs                          # needs Playwright with Chromium installed
python3 -m unittest discover -s ish/tests -v    # older iSH version
```

`e2e.cjs` runs the real site and API in a browser against fake Claude, ChatGPT, Spotify, status and weather servers and an in-memory store, with several simulated devices on one link.

To rebuild the layout preview images: `node web-tests/make-previews.cjs` (also needs Playwright).

## Project structure

```
site/            the deployed app
  index.html     dashboard markup and CSS
  dash.js        dashboard logic
  setup.html     link, sign-ins and settings page
  settings.js    builds the settings page from the schema in prefs.js
  prefs.js       settings schema, defaults and storage
  extras.js      helpers: prayer times, moon, weather codes, forecasts, status parsing
  app.js         shared code (link key, API calls)
  api/hub.js     the only server endpoint
  ag-helper.ps1  optional Windows helper for Antigravity
web-tests/       end-to-end and unit tests, preview generator
ish/             earlier version that ran a Python server inside the iSH app on the phone
scriptable/      earlier test script for the Scriptable app
```

`ish/` and `scriptable/` are earlier approaches kept for reference. Each has its own README.

## Status

- The web app (version 3.0.0) is the current version.
- The Antigravity helper is Windows only and has not been tested much yet.
- Spotify play, pause and skip need Spotify Premium.

## License

MIT, Sherif Mohamed Samir. See [LICENSE](LICENSE).
