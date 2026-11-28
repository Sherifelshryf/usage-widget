# Usage Hub — iPhone test script (Scriptable)

Runs entirely on the iPhone 6s (iOS 15.8). Nothing runs on the laptop.

## Install
1. Install **Scriptable** from the App Store (free, needs iOS 15.5+).
2. Open Scriptable → tap **+** → paste the contents of `usage-hub-test.js` → name it `Usage Hub Test`.
3. Run it.

## Test steps
1. **Sign in to Claude** → Safari → sign in → Authorize → *Copy Code* → back to Scriptable → paste.
2. **Sign in to ChatGPT (Codex)** → Safari → sign in → Safari says it "can't connect" (expected) →
   tap the address bar, copy the whole address → back to Scriptable → paste.
3. **Run test now** → report with your numbers. Compare with `/usage` (Claude Code) and `/status` (Codex).
   Tap *Copy report* to share it (it never contains tokens or your email).
4. **Start live screen** → leave it on for a few hours. The footer shows uptime, checks, errors and
   whether the script is still alive. Tap the screen to check now.

Checks: Claude every 2 min, Codex every 1 min, slowing down automatically on errors.
Reading limits does not use them up. Logins are stored only in the phone's Keychain.

## Tests (developer)
`node scriptable/test/run-tests.mjs`
