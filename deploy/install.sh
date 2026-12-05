#!/usr/bin/env bash
# Install or update rex-web for the current user. Run in the copied source directory (~/rex-web).
# It makes the venv, writes ~/.config/rex-web/env on the first run, and starts the user service.
# Publish it on the tailnet once, as root:
#   tailscale serve --bg --https=443 http://127.0.0.1:8765
#   for s in 8401 8402 8403 8404; do tailscale serve --bg --https=$s http://127.0.0.1:$((s + 10000)); done
# The second line publishes the port forward slots (REXWEB_FORWARD_SLOTS, default 8401-8404).
set -euo pipefail
cd "$(dirname "$0")/.."
uv venv -q --allow-existing
uv pip install -q -e .
cfg=~/.config/rex-web/env
if [ ! -f "$cfg" ]; then
  mkdir -p ~/.config/rex-web
  owner=$(tailscale status --json | python3 -c 'import json,sys;d=json.load(sys.stdin);u=d["Self"]["UserID"];print(d["User"][str(u)]["LoginName"])')
  cat > "$cfg" <<CFG
# Rex servers: name=url, comma separated. url is unix:/path/to/server.sock or https://<rex tailnet name>.
REXWEB_SERVERS=local=unix:/run/user/$(id -u)/rex/server.sock
# Tailscale logins that may use rex-web (from the Tailscale-User-Login header of tailscale serve).
REXWEB_ALLOWED_LOGINS=$owner
CFG
  chmod 600 "$cfg"
  echo "wrote $cfg"
fi
install -D -m 644 deploy/rex-web.service ~/.config/systemd/user/rex-web.service
systemctl --user daemon-reload
systemctl --user enable rex-web.service
systemctl --user restart rex-web.service
sleep 1
systemctl --user --no-pager status rex-web.service | head -5
