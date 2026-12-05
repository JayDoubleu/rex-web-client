#!/usr/bin/env bash
# A made-up web dev server log.
. "$(dirname "$0")/status.sh"
files=(CheckoutSheet.tsx CardStep.tsx AddressStep.tsx usePaymentIntent.ts PaymentStep.tsx checkout.css)
log=()
tick() { log+=("$(date +%H:%M:%S) ${files[$(( ${#log[@]} % 6 ))]}"); ((${#log[@]} > 12)) && log=("${log[@]: -12}"); }
for _ in 1 2 3 4 5; do tick; done
draw() {
  printf '\e[H\e[2J'
  title "dev server: storefront"
  st idle app=node
  printf '%s\n%s\n\n' "$(c 2 '> storefront@2.3.0 dev')" "$(c 2 '> vite')"
  printf '  %s  %s\n\n' "$(c '1;32' 'VITE v7.1.4')" "$(c 2 'ready in 312 ms')"
  printf '  %s  Local:   %s\n  %s  %s\n\n' "$(c 32 '➜')" "$(c 36 'http://localhost:5173/')" "$(c 32 '➜')" "$(c 2 'press h + enter to show help')"
  local l
  for l in "${log[@]}"; do printf '%s %s %s %s\n' "$(c 2 "${l%% *}")" "$(c 36 '[vite]')" "$(c 32 'hmr update')" "$(c 2 "/src/checkout/${l#* }")"; done
}
run 4
