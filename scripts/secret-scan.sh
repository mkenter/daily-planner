#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
if ! command -v gitleaks >/dev/null 2>&1 || [ "$(gitleaks version)" != "8.30.1" ]; then
  echo 'Gitleaks 8.30.1 is required for secret scanning.' >&2
  exit 1
fi
mode=${1:-staged}
case "$mode" in
  staged|paths-staged)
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
    git log --format= --name-only -z --no-renames -m HEAD >> "$paths"
    node scripts/secret-paths.cjs < "$paths"
    rm -f "$paths"
    trap - EXIT HUP INT TERM ;;
  *) echo 'Usage: secret-scan.sh [staged|paths-staged|history]' >&2; exit 2 ;;
esac
[ "$mode" = paths-staged ] && exit 0
# Override repository and environment configuration and inline allow comments.
if [ "$mode" = staged ]; then
  gitleaks git --staged --config .gitleaks.toml --gitleaks-ignore-path /dev/null --ignore-gitleaks-allow --redact=100 --no-banner
else
  gitleaks git --config .gitleaks.toml --gitleaks-ignore-path /dev/null --ignore-gitleaks-allow --redact=100 --no-banner
fi
