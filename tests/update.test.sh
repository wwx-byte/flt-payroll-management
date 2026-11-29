#!/usr/bin/env bash
set -euo pipefail
dir=$(mktemp -d)
cp update.sh release/payroll "$dir/"
cd "$dir"
cleanup() {
  local pid
  if read -r pid < payroll.pid && [[ /proc/$pid/exe -ef payroll ]]; then kill "$pid"; fi
}
trap cleanup EXIT
cp payroll payroll.new
HOST=127.0.0.1 ./update.sh
curl -fsS --retry 10 --retry-all-errors --retry-delay 1 http://127.0.0.1:8766/ -o /dev/null
before=$(cat payroll.pid)
cp payroll payroll.new
./update.sh
[[ "$(cat payroll.pid)" != "$before" && ! -e payroll.new ]]
printf '#!/bin/sh\nexit 1\n' > payroll.new
if ./update.sh; then exit 1; fi
[[ -f payroll.new && /proc/$(cat payroll.pid)/exe -ef payroll ]]
curl -fsS http://127.0.0.1:8766/login -o /dev/null
