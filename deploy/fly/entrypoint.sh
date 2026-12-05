#!/bin/sh
# Start Tailscale, publish rex-web on the tailnet with `tailscale serve`, then run rex-web.
# The Tailscale state and the rex-web data are on the Fly volume at /data.
# First start: log in once with  fly ssh console -C "tailscale up --hostname=<TS_HOSTNAME>"  (the login stays on the volume).
set -eu
mkdir -p /data/tailscale /data/rex-web /var/run/tailscale
chmod 700 /data/tailscale /data/rex-web

tailscaled --statedir=/data/tailscale --socket=/var/run/tailscale/tailscaled.sock &
i=0; while [ ! -S /var/run/tailscale/tailscaled.sock ] && [ $i -lt 100 ]; do sleep 0.1; i=$((i + 1)); done

# Reconnect with the saved login. Without one, print how to log in, and go on (rex-web waits on the tailnet).
tailscale up --hostname="${TS_HOSTNAME:-rex}" --timeout=20s >/dev/null 2>&1 \
  || echo "rex-web: Tailscale is not logged in. Run: fly ssh console -C \"tailscale up --hostname=${TS_HOSTNAME:-rex}\""

# Publish the page and the forward slots once Tailscale runs (also after a first login later).
(
  until tailscale status --peers=false >/dev/null 2>&1; do sleep 5; done
  tailscale serve --bg --https=443 http://127.0.0.1:8765 >/dev/null
  for s in $(echo "${REXWEB_FORWARD_SLOTS:-8401-8404}" | tr ',' ' '); do
    case "$s" in *-*) a=${s%-*}; b=${s#*-}; ;; *) a=$s; b=$s ;; esac
    p=$a; while [ "$p" -le "$b" ]; do tailscale serve --bg --https="$p" "http://127.0.0.1:$((p + 10000))" >/dev/null; p=$((p + 1)); done
  done
  echo "rex-web: published on the tailnet"
) &

chown -R rexweb /data/rex-web
exec su -s /bin/sh rexweb -c "exec rex-web"
