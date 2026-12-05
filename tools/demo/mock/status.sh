# Program status (OSC 7501) for the demo scripts. Source this file.
#   st STATE [app=APP] [kind=KIND] [progress=N] [msg=TEXT]
st() {
  local state=$1; shift; local body="state=$state" kv
  for kv in "$@"; do
    case $kv in
      msg=*) body+=":msg=$(printf %s "${kv#msg=}" | base64 -w0)" ;;
      *) body+=":$kv" ;;
    esac
  done
  printf '\e]7501;%s\e\\' "$body"
}
title() { printf '\e]2;%s\a' "$1"; }
c() { printf '\e[%sm%s\e[0m' "$1" "$2"; }
# Run DRAW now, after each resize, and every SECONDS (the screen of a demo pane is always complete).
# A function TICK, if it exists, runs before each periodic draw.
# paint writes the whole screen in one write, so that a viewer never sees half a screen.
paint() { local o; o=$(draw); printf '%s' "$o"; }
run() {
  local every=${1:-3}
  trap 'paint' WINCH
  tput civis 2>/dev/null || true
  paint
  while true; do
    sleep "$every" & wait $!
    declare -F tick >/dev/null && tick
    paint
  done
}
