#!/usr/bin/env bash
# A made-up coding agent: a transcript, and a "working" status with a message that changes.
. "$(dirname "$0")/status.sh"
msgs=("Wiring the payment intent" "Updating the checkout tests" "Checking the types" "Writing the summary")
i=0
draw() {
  local m=${msgs[$((i % 4))]}
  printf '\e[H\e[2J'
  title "agent: checkout flow"
  printf '%s %s\n\n' "$(c '1;35' '✻ agent')" "$(c 2 'demo · ~/code/storefront')"
  printf '%s %s\n\n' "$(c 2 '>')" "Move the card form into its own step, and keep the tests green."
  printf '%s %s\n  %s %s\n' "$(c 32 '●')" "$(c 1 'Read(src/checkout/PaymentStep.tsx)')" "$(c 2 '└')" "$(c 2 'Read 96 lines')"
  printf '%s %s\n  %s %s\n' "$(c 32 '●')" "$(c 1 'Grep("usePaymentIntent")')" "$(c 2 '└')" "$(c 2 'Found 3 files')"
  printf '%s %s\n' "$(c 32 '●')" "The card form and the address form share one component. I split them."
  printf '%s %s\n  %s %s\n' "$(c 32 '●')" "$(c 1 'Write(src/checkout/CardStep.tsx)')" "$(c 2 '└')" "$(c 2 'Wrote 58 lines')"
  printf '%s %s\n  %s\n' "$(c 32 '●')" "$(c 1 'Update(src/checkout/CheckoutSheet.tsx)')" "$(c 2 'Updated with 18 additions and 3 removals')"
  printf '    %s   %s\n' "$(c 2 42)" "<Sheet open={open}>"
  printf '    %s\n' "$(c 32 '43 +   <CardStep onDone={next} />')"
  printf '    %s\n' "$(c 32 '44 +   <AddressStep onDone={pay} />')"
  printf '    %s\n' "$(c 31 '45 -   <CardForm onSubmit={pay} />')"
  printf '%s %s\n  %s %s\n' "$(c 32 '●')" "$(c 1 'Bash(pnpm vitest run checkout)')" "$(c 2 '└')" "$(c 32 '✓ 12 passed (1.4s)')"
  printf '%s %s\n\n' "$(c 32 '●')" "The steps work on their own. Next I wire the payment intent into the card step."
  printf '%s %s %s\n' "$(c 33 '✶')" "$(c 33 "$m…")" "$(c 2 "($((i * 4 + 12))s · esc to interrupt)")"
  st working app=agent progress=$((70 + (i * 7) % 30)) msg="$m"
}
tick() { i=$((i + 1)); }
run 4
