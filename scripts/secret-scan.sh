#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
if ! command -v gitleaks >/dev/null 2>&1 || [ "$(gitleaks version)" != "8.30.1" ]; then
  echo 'Gitleaks 8.30.1 is required for secret scanning.' >&2
  exit 1
fi
mode=${1:-staged}
case "$mode" in
  staged)
    paths=$(mktemp)
    trap 'rm -f "$paths"' EXIT HUP INT TERM
    git diff --cached --name-only --diff-filter=ACMRT -z > "$paths"
    node scripts/secret-paths.cjs < "$paths"
    rm -f "$paths"
    trap - EXIT HUP INT TERM ;;
  history)
    paths=$(mktemp)
    trap 'rm -f "$paths"' EXIT HUP INT TERM
    git ls-files -z > "$paths"
    git log --format= --name-only -z --no-renames HEAD >> "$paths"
    node scripts/secret-paths.cjs < "$paths"
    rm -f "$paths"
    trap - EXIT HUP INT TERM ;;
  *) echo 'Usage: secret-scan.sh [staged|history]' >&2; exit 2 ;;
esac
# Override repository and environment configuration and inline allow comments.
config=$(mktemp)
trap 'rm -f "$config"' EXIT HUP INT TERM
cat > "$config" <<'CONFIG'
[extend]
useDefault = true

[[allowlists]]
description = 'Static SecureStore preference name, not a credential'
condition = 'AND'
paths = ['''(^|/)ChatGPTProof\.tsx$''']
regexTarget = 'match'
regexes = ["""attemptKey = 'daily-planner[.]synthetic-proof-attempted[.]v1'"""]
CONFIG
if [ "$mode" = staged ]; then
  gitleaks git --staged --config "$config" --gitleaks-ignore-path /dev/null --ignore-gitleaks-allow --redact=100 --no-banner
else
  gitleaks git --config "$config" --gitleaks-ignore-path /dev/null --ignore-gitleaks-allow --redact=100 --no-banner
fi
