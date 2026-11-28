#!/usr/bin/env python3
"""Builds ish/install.txt: one block to paste into iSH that installs and starts Usage Hub.

Run: python3 ish/build_installer.py
"""
import base64
import gzip
import hashlib
import os
import textwrap

HERE = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(HERE, "hub.py"), "rb").read()
sha = hashlib.sha256(src).hexdigest()
payload = "\n".join(textwrap.wrap(base64.b64encode(gzip.compress(src, 9, mtime=0)).decode(), 76))

script = """# Usage Hub installer for iSH.  In iSH:  wget -qO- https://usage-hub-phone.vercel.app/i | sh
echo "Installing Usage Hub... (first time takes a minute or two)"
apk add -q python3 || {{ echo "Could not install Python. Check Wi-Fi and run the command again."; exit 1; }}
mkdir -p ~/usage-hub && cd ~/usage-hub || exit 1
base64 -d > hub.py.gz <<'UHEOF'
{payload}
UHEOF
gunzip -f hub.py.gz
if ! echo "{sha}  hub.py" | sha256sum -c - >/dev/null 2>&1; then
  echo "The copied text was incomplete. Copy the whole installer again and rerun:  sh /dev/clipboard"
  exit 1
fi
grep -q usage-hub/hub.py ~/.profile 2>/dev/null || \
  echo 'pgrep -f usage-hub/hub.py >/dev/null || (nohup python3 ~/usage-hub/hub.py >> ~/usage-hub/hub.log 2>&1 &)' >> ~/.profile
pkill -f usage-hub/hub.py 2>/dev/null; sleep 1
(nohup python3 ~/usage-hub/hub.py >> ~/usage-hub/hub.log 2>&1 &)
sleep 4
echo ""
echo "Done. Usage Hub is running."
echo "If iSH asks for your location, tap Allow (it keeps the hub running in the background)."
echo "Now open Safari and go to:  localhost:1455/setup"
""".format(payload=payload, sha=sha)
open(os.path.join(HERE, "install.txt"), "w").write(script)
print("install.txt: %d chars, hub.py sha256 %s" % (len(script), sha[:12]))
