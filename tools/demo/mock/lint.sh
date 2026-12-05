#!/usr/bin/env bash
# A made-up lint run that fails: an "error" status.
. "$(dirname "$0")/status.sh"
draw() {
  printf '\e[H\e[2J'
  title "lint: api"
  printf '%s\n\n' "$(c 2 '$ eslint src')"
  printf '%s\n' "$(c 4 'src/routes/orders.ts')"
  printf '  %s  %s  %s\n' "$(c 2 '14:7 ')" "$(c 31 error)" "'req' is defined but never used"
  printf '  %s  %s  %s\n\n' "$(c 2 '58:3 ')" "$(c 31 error)" "Unexpected any. Specify a different type"
  printf '%s\n' "$(c 4 'src/routes/users.ts')"
  printf '  %s  %s  %s\n\n' "$(c 2 '22:11')" "$(c 31 error)" "Missing return type on function"
  printf '%s\n' "$(c '1;31' '✖ 3 problems (3 errors, 0 warnings)')"
  st error app=eslint msg="3 problems in src/routes"
}
run 5
