#!/usr/bin/env bash
# A made-up test run with progress, which ends "done".
. "$(dirname "$0")/status.sh"
names=(links headings code-blocks images front-matter search-index sitemap redirects)
n=0
draw() {
  printf '\e[H\e[2J'
  title "tests: docs"
  printf '%s\n\n' "$(c 2 '$ pytest -q tests/')"
  local i
  for ((i = 0; i < n; i++)); do printf '%s %-26s %s\n' "$(c 32 PASS)" "tests/test_${names[$i]}.py" "$(c 2 "$((6 + i * 3)) tests")"; done
  if ((n < ${#names[@]})); then
    st working app=pytest progress=$((100 * n / ${#names[@]})) msg="Testing ${names[$n]}"
  else
    printf '\n%s\n' "$(c '1;32' '======== 92 passed in 5.84s ========')"
    st done app=pytest msg="92 passed in 5.84s"
  fi
}
tick() { ((n < ${#names[@]})) && n=$((n + 1)); }
for _ in "${names[@]}"; do paint; sleep 0.5; tick; done
run 5
