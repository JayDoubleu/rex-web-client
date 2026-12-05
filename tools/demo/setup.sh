#!/usr/bin/env bash
# Start a masked demo for screenshots: two Rex servers ("studio" and "build-box") with made-up projects,
# and a rex-web bridge on 127.0.0.1:8790 in --dev mode.
#
# Nothing real shows: the servers have a fake home folder (/tmp/rexdemo/home/demo), the shells have a demo
# prompt (demo@studio), the programs are the mock scripts in tools/demo/mock, and the servers listen only
# on Unix sockets. Stop everything with tools/demo/setup.sh stop.
set -euo pipefail
REPO=$(cd "$(dirname "$0")/../.." && pwd)
MOCK=$REPO/tools/demo/mock
GFX=$REPO/integrations/graphics/rex-graphics-live
D=/tmp/rexdemo
SOCK=/run/user/$(id -u)/rexdemo
H=$D/home/demo
PORT=8790

stop() {
  [ -f "$D/pids" ] && while read -r pid; do kill "$pid" 2>/dev/null || true; done < "$D/pids"
  for s in studio build-box; do [ -S "$SOCK/$s.sock" ] && rex -S "$SOCK/$s.sock" server stop >/dev/null 2>&1 || true; done
  rm -f "$D/pids"
}
if [ "${1:-}" = stop ]; then stop; echo "demo stopped"; exit 0; fi
stop
rm -rf "$D"
mkdir -p "$H/code"/{storefront/src/checkout,docs,infra,api/src/routes} "$SOCK"
chmod 700 "$SOCK"

# A small git history with a demo author and fixed dates.
(
  cd "$H/code/storefront"
  export GIT_AUTHOR_NAME=Demo GIT_AUTHOR_EMAIL=demo@example.com GIT_COMMITTER_NAME=Demo GIT_COMMITTER_EMAIL=demo@example.com
  git init -q -b main
  n=0
  for msg in "Add the product grid" "Add the cart drawer" "Add the checkout sheet" "Pay with a saved card" \
             "Show the order summary" "Split the checkout into steps" "Add the address step"; do
    n=$((n + 1)); echo "$msg" > "src/checkout/step$n.txt"; git add -A
    GIT_AUTHOR_DATE="2026-11-2${n}T10:00:00Z" GIT_COMMITTER_DATE="2026-11-2${n}T10:00:00Z" git commit -q -m "$msg"
  done
  git checkout -q -b feat/checkout-steps
)

# The demo shell: a fixed prompt, and a title that the sidebar reads as the folder (demo@host:~/path).
cat > "$D/bashrc" <<'RC'
HOME=/tmp/rexdemo/home/demo
cd "${PWD}"
short() { local p=${PWD/#$HOME/\~}; printf %s "$p"; }
PROMPT_COMMAND='printf "\e]2;demo@%s:%s\a" "$DEMO_HOST" "$(short)"'
PS1='\[\e[1;32m\]demo@${DEMO_HOST}\[\e[0m\] \[\e[1;34m\]$(short)\[\e[0m\] \$ '
alias ls='ls --color=auto'
RC
SHELL_CMD=(bash --rcfile "$D/bashrc" -i)
# A new session from the page starts the login shell of the user (often zsh) in the demo home: give it the demo
# prompt too, so that no real user or host name shows, and skip the zsh first-run menu.
cat > "$H/.zshrc" <<'ZRC'
precmd() { print -Pn "\e]2;demo@${DEMO_HOST}:%~\a"; }
PROMPT="%B%F{green}demo@${DEMO_HOST}%f%b %B%F{blue}%~%f%b \$ "
ZRC
cp "$D/bashrc" "$H/.bashrc"

pids=()
# The demo home hides the user's Python packages, so pass their folder (for numpy in the graphics demo).
PYPATH=$(python3 -c 'import site; print(site.getusersitepackages())')
for s in studio build-box; do
  env -i HOME="$H" PYTHONPATH="$PYPATH" USER=demo LOGNAME=demo SHELL=/bin/bash PATH="$PATH" TERM=xterm-256color LANG=C.UTF-8 DEMO_HOST="$s" \
    rex server run --listen "$SOCK/$s.sock" --state-dir "$D/state-$s" --restore=false --config /dev/null \
    > "$D/$s.log" 2>&1 &
  pids+=($!)
done
for s in studio build-box; do for _ in $(seq 50); do [ -S "$SOCK/$s.sock" ] && break; sleep 0.1; done; done

new() { local srv=$1; shift; rex -S "$SOCK/$srv.sock" new "$@"; }
split() { local srv=$1; shift; rex -S "$SOCK/$srv.sock" split "$@"; }
first() { rex -S "$SOCK/$1.sock" block list -s "$2" --json | python3 -c 'import json,sys; print(json.load(sys.stdin)["blocks"][0]["block_id"])'; }
C=$H/code

# studio: storefront (an agent, a dev server, the git log), infra (a plan that waits), docs (tests that passed)
new studio storefront --window web --shell none --cwd "$C/storefront" -- "$MOCK/agent.sh" >/dev/null
A=$(first studio storefront)
B=$(split studio -s storefront -b "$A" --ratio 42 --shell none --cwd "$C/storefront" -- "$MOCK/devserver.sh")
split studio -s storefront -b "$B" --split below --shell none --cwd "$C/storefront" -- \
  bash -c 'git log --graph --oneline --decorate --color=always -7; exec "$@"' _ "${SHELL_CMD[@]}" >/dev/null
rex -S "$SOCK/studio.sock" window new -s storefront shell --focus=false --shell none --cwd "$C/storefront" -- "${SHELL_CMD[@]}" >/dev/null
rex -S "$SOCK/studio.sock" focus -s storefront "$A" >/dev/null  # the agent pane is the selected one
new studio infra --window staging --shell none --cwd "$C/infra" -- "$MOCK/deploy.sh" >/dev/null
new studio docs --window tests --shell none --cwd "$C/docs" -- "$MOCK/tests.sh" >/dev/null

# build-box: graphics (four live panes) and api (a lint run that failed, and a shell)
new build-box graphics --window live --shell none --cwd "$C/api" -- python3 "$GFX" mandel >/dev/null
G1=$(first build-box graphics)
G2=$(split build-box -s graphics -b "$G1" --label "cpu chart" --shell none --cwd "$C/api" -- python3 "$GFX" cpu)
split build-box -s graphics -b "$G1" --split below --label plasma --shell none --cwd "$C/api" -- python3 "$GFX" plasma >/dev/null
split build-box -s graphics -b "$G2" --split below --label "sixel wheel" --shell none --cwd "$C/api" -- python3 "$GFX" sixel >/dev/null
new build-box api --window lint --shell none --cwd "$C/api" -- "$MOCK/lint.sh" >/dev/null
L=$(first build-box api)
split build-box -s api -b "$L" --split below --shell none --cwd "$C/api" -- "${SHELL_CMD[@]}" >/dev/null

# The bridge, with only the two demo servers.
mkdir -p "$D/web"
REXWEB_SERVERS="studio=unix:$SOCK/studio.sock,build-box=unix:$SOCK/build-box.sock" REXWEB_AUTH=tailscale \
  REXWEB_DATA="$D/web" REXWEB_SERVERS_FILE="$D/web/servers.json" REXWEB_FORWARD_SLOTS= \
  uv run --quiet --no-project --with-editable "$REPO" rex-web serve --dev --port "$PORT" > "$D/web.log" 2>&1 &
pids+=($!)
printf '%s\n' "${pids[@]}" > "$D/pids"
for _ in $(seq 100); do curl -s "127.0.0.1:$PORT/" >/dev/null && break; sleep 0.2; done
echo "demo ready: http://127.0.0.1:$PORT/ (stop: $0 stop)"
