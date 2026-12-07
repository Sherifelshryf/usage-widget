#!/usr/bin/env python3
"""Builds the public install site in site/ (deployed to Vercel as static files).

  site/index.html  - install page (works in Safari 15)
  site/i           - the installer script, so iSH can run:  wget -qO- https://<site>/i | sh
  site/preview.jpg - screenshot of the dashboard

Run: python3 ish/build_installer.py && python3 ish/build_site.py
"""
import html
import json
import os
import shutil

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.join(HERE, "..", "site")
install = open(os.path.join(HERE, "install.txt")).read()
version = [l for l in open(os.path.join(HERE, "hub.py")) if l.startswith("VERSION")][0].split('"')[1]
os.makedirs(SITE, exist_ok=True)
with open(os.path.join(SITE, "i"), "w") as f:
    f.write(install)
# auto-update: running hubs poll version.json and download hub.py when the version changes
import hashlib
hub_bytes = open(os.path.join(HERE, "hub.py"), "rb").read()
with open(os.path.join(SITE, "hub.py"), "wb") as f:
    f.write(hub_bytes)
with open(os.path.join(SITE, "version.json"), "w") as f:
    json.dump({"version": version, "sha256": hashlib.sha256(hub_bytes).hexdigest()}, f)

PAGE = """<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Usage Hub for iPhone</title>
<meta name="description" content="Claude and Codex usage gauges on an always-on iPhone. Runs entirely on the phone with iSH and Safari.">
<meta name="robots" content="noindex">
<style>
:root{--bg:#f4f5f8;--surface:#fff;--fg:#141821;--muted:#5b6475;--line:#dde1ea;--accent:#2f5bea;--ok:#1f8a4c;--code:#eef1f6}
@media (prefers-color-scheme:dark){:root{--bg:#0b0c10;--surface:#15171e;--fg:#eceef3;--muted:#99a0b0;--line:#272a34;--accent:#5b82ff;--ok:#4fd08a;--code:#0f1116;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,system-ui,"Segoe UI",Roboto,sans-serif;-webkit-text-size-adjust:100%}
.wrap{max-width:660px;margin:0 auto;padding:calc(env(safe-area-inset-top) + 20px) max(16px,env(safe-area-inset-right)) 48px max(16px,env(safe-area-inset-left));display:flex;flex-direction:column}
.wrap>*+*{margin-top:16px}
h1{font-size:26px;margin:0}
h2{font-size:17px;margin:0 0 8px}
p{margin:0;color:var(--muted)}
img{width:100%;max-width:100%;border-radius:14px;border:1px solid var(--line);display:block}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px}
ol{margin:0;padding-left:22px}
li+li{margin-top:6px}
.cmd{display:block;width:100%;font:600 15px ui-monospace,Menlo,Consolas,monospace;background:var(--code);border:1px solid var(--line);border-radius:10px;padding:12px;margin:10px 0 0;color:var(--fg);word-break:break-all;-webkit-user-select:all;user-select:all}
.btn{-webkit-appearance:none;appearance:none;border:0;border-radius:12px;background:var(--accent);color:#fff;font:600 17px -apple-system,system-ui,sans-serif;padding:14px;width:100%;margin-top:10px;cursor:pointer}
.btn.done{background:var(--ok)}
code{font:600 14px ui-monospace,Menlo,monospace;background:var(--code);border:1px solid var(--line);border-radius:6px;padding:1px 6px}
.small{font-size:13px}
</style></head><body><div class="wrap">
<h1>Usage Hub for iPhone</h1>
<p>Round gauges for your Claude and Codex limits, updating on their own. Runs only on the iPhone: the free iSH app works in the background and Safari shows the screen. Nothing runs on a computer.</p>
<img src="preview.jpg" alt="The dashboard with the phone on its side: two cards, Claude and Codex, each with a 5-hour and a weekly gauge and a reset countdown" width="667" height="375">

<div class="card"><h2>1. Install or update</h2>
<ol>
<li>Install <b>iSH Shell</b> from the App Store (free).</li>
<li>Open iSH, type this and press <b>return</b>:</li>
</ol>
<span class="cmd" id="cmd">wget -qO- https://SITE/i | sh</span>
<button class="btn" id="copy" type="button">Copy command</button>
<p class="small" style="margin-top:10px">Wait until it says <b>Done</b> (first time: a minute or two). If iSH asks for your location, tap <b>Allow</b>: that keeps it running behind Safari. After this it updates itself automatically, and your sign-ins stay.</p>
</div>

<div class="card"><h2>2. Sign in</h2>
<ol>
<li>Open <b>Safari</b> and go to <code>localhost:1455/setup</code></li>
<li><b>Sign in to Claude</b> &rarr; Authorize &rarr; <b>Copy Code</b> &rarr; back to the setup tab &rarr; paste &rarr; <b>Save</b>.</li>
<li><b>Sign in to ChatGPT</b> &rarr; you come back to the setup page by yourself.</li>
</ol></div>

<div class="card"><h2>3. Make it a screen</h2>
<ol>
<li>Tap <b>Open dashboard</b>, then Share &rarr; <b>Add to Home Screen</b>. Open it from the new icon.</li>
<li>Settings &rarr; Display &amp; Brightness &rarr; <b>Auto-Lock: Never</b>.</li>
<li>Control Center &rarr; turn <b>off</b> Portrait Orientation Lock, and stand the phone on its side.</li>
<li>Optional: Settings &rarr; Accessibility &rarr; <b>Guided Access</b> to keep the phone on the dashboard.</li>
</ol>
<p class="small" style="margin-top:10px">If the screen says it can't reach the hub, open iSH once and go back.</p></div>

<p class="small">Your sign-ins stay on your phone and are only sent to Anthropic and OpenAI. Checking your limits never uses them up. Version VERSION.</p>
</div>
<script>
(function(){
 var host=location.host||"SITE",cmd="wget -qO- https://"+host+"/i | sh",el=document.getElementById("cmd"),b=document.getElementById("copy");
 el.textContent=cmd;
 function ok(){b.textContent="Copied \\u2713";b.className="btn done";setTimeout(function(){b.textContent="Copy command";b.className="btn";},3000);}
 function fb(){var t=document.createElement("textarea");t.value=cmd;t.setAttribute("readonly","");t.style.position="fixed";t.style.opacity="0";document.body.appendChild(t);
  t.select();t.setSelectionRange(0,cmd.length);var done=false;try{done=document.execCommand("copy");}catch(e){}document.body.removeChild(t);
  if(done)ok();else b.textContent="Select the command above and copy it";}
 b.addEventListener("click",function(){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(cmd).then(ok,fb);}else fb();});
})();
</script>
</body></html>
"""
with open(os.path.join(SITE, "install.html"), "w") as f:  # legacy iSH install page
    f.write(PAGE.replace("VERSION", version))
# web app: icon + version file (the open dashboard reloads itself when this changes)
import importlib.util
spec = importlib.util.spec_from_file_location("hub_for_icon", os.path.join(HERE, "hub.py"))
hub_mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(hub_mod)
with open(os.path.join(SITE, "icon.png"), "wb") as f:
    f.write(hub_mod.icon_png())
app_js = open(os.path.join(SITE, "app.js")).read()
app_version = app_js.split('UH.VERSION = "')[1].split('"')[0]
with open(os.path.join(SITE, "app-version.json"), "w") as f:
    json.dump({"version": app_version}, f)
with open(os.path.join(SITE, "vercel.json"), "w") as f:
    json.dump({"cleanUrls": False, "functions": {"api/hub.js": {"maxDuration": 60}}, "headers": [
        {"source": "/i", "headers": [{"key": "Content-Type", "value": "text/plain; charset=utf-8"},
                                     {"key": "Cache-Control", "value": "no-store"}]},
    ] + [{"source": src, "headers": [{"key": "Cache-Control", "value": "no-store"}]}
         for src in ("/version.json", "/hub.py", "/app-version.json", "/api/:path*")] + [
        {"source": src, "headers": [{"key": "Cache-Control", "value": "no-cache"}]}
        for src in ("/", "/index.html", "/setup.html", "/app.js", "/prefs.js", "/extras.js", "/dash.js", "/settings.js")] + [
        {"source": "/hub.py", "headers": [{"key": "Content-Type", "value": "text/plain; charset=utf-8"}]},
        {"source": "/ag-helper.ps1", "headers": [{"key": "Content-Type", "value": "text/plain; charset=utf-8"},
                                                 {"key": "Cache-Control", "value": "no-cache"}]},
        {"source": "/(.*)", "headers": [{"key": "X-Robots-Tag", "value": "noindex"}]}]}, f, indent=2)
print("site built:", sorted(os.listdir(SITE)))
