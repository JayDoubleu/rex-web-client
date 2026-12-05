#!/usr/bin/env bash
# A made-up infrastructure plan that waits for approval: a "blocked" status of kind permission.
. "$(dirname "$0")/status.sh"
draw() {
  printf '\e[H\e[2J'
  title "deploy: staging"
  printf '%s\n\n' "$(c 2 'Refreshing state... [id=staging]')"
  printf 'Terraform will perform the following actions:\n\n'
  printf '  %s resource "fly_machine" "web" {\n      + region = "lhr"\n      + size   = "shared-cpu-1x"\n  }\n\n' "$(c 32 '+')"
  printf '  %s resource "fly_volume" "data" {\n      %s\n  }\n\n' "$(c 33 '~')" "$(c 33 '~') size_gb = 1 -> 3"
  printf '  %s resource "dns_record" "api"\n  %s resource "dns_record" "www"\n\n' "$(c 32 '+')" "$(c 32 '+')"
  printf '%s 3 to add, 1 to change, 0 to destroy.\n\n' "$(c 1 'Plan:')"
  printf '%s\n  Terraform will perform the actions described above.\n  Only %s will be accepted to approve.\n\n  Enter a value: ' \
    "$(c 1 'Do you want to perform these actions?')" "$(c 1 yes)"
  st blocked app=terraform kind=permission msg="Apply 3 to add, 1 to change, 0 to destroy?"
}
run 5
