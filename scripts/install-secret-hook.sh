#!/bin/sh
set -eu
cd "$(git rev-parse --show-toplevel)"
hook=$(git rev-parse --git-path hooks/pre-commit)
if [ -e "$hook" ] || [ -L "$hook" ]; then
  echo "A pre-commit hook already exists at $hook; integrate scripts/secret-scan.sh staged manually." >&2
  exit 1
fi
mkdir -p "$(dirname "$hook")"
cat > "$hook" <<'HOOK'
#!/bin/sh
set -eu
root=$(git rev-parse --show-toplevel)
exec "$root/scripts/secret-scan.sh" staged
HOOK
chmod +x "$hook"
echo 'Installed secret scanning pre-commit hook.'
