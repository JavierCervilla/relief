#!/usr/bin/env bash
# install.sh: builds relief and installs the relevo-desk skill for Claude Code (RELE-19).
#
#   bash skills/relevo-desk/install.sh [--no-mcp]
#
# 1. `npm ci` and `npm run build` in this relief checkout (`relevo-mcp` and `relevo-client` live in dist/).
# 2. Copies SKILL.md to ~/.claude/skills/relevo-desk/ and writes a `relevo-client` wrapper next to it that runs
#    this checkout's dist/client/main.js.
# 3. Unless --no-mcp, registers `relevo-mcp` as the user-scope MCP server `relevo` when it is not registered yet.
#    No -e: the server reads RELEVO_DESK_URL, RELEVO_TOKEN, RELEVO_MODEL and RELEVO_HARNESS from the session's
#    environment, so no token is ever written to a settings file. A new session picks the server up.
# It never prints an environment value. Idempotent: run it again after pulling relief.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DEST="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}/relevo-desk"
MCP=1
for arg in "$@"; do
  case "$arg" in
    --no-mcp) MCP=0 ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "install.sh: unknown argument '$arg'" >&2; exit 2 ;;
  esac
done

(cd "$ROOT" && npm ci --no-audit --no-fund --silent && npm run build --silent)

mkdir -p "$DEST"
cp "$ROOT/skills/relevo-desk/SKILL.md" "$DEST/SKILL.md"
printf '#!/usr/bin/env bash\nexec node %q "$@"\n' "$ROOT/dist/client/main.js" > "$DEST/relevo-client"
chmod +x "$DEST/relevo-client"
echo "relevo-desk: skill in $DEST"

if [ "$MCP" = 1 ]; then
  if ! command -v claude >/dev/null 2>&1; then
    echo "relevo-desk: no claude CLI; register the MCP server by hand: claude mcp add --scope user relevo -- node $ROOT/dist/index.js" >&2
  elif claude mcp get relevo >/dev/null 2>&1; then
    echo "relevo-desk: MCP server 'relevo' already registered"
  else
    claude mcp add --scope user relevo -- node "$ROOT/dist/index.js" >/dev/null
    echo "relevo-desk: MCP server 'relevo' registered (user scope); it starts in the next session"
  fi
fi

for var in RELEVO_DESK_URL RELEVO_TOKEN RELEVO_MODEL RELEVO_HARNESS; do
  [ -n "${!var:+set}" ] || echo "relevo-desk: $var is not set; the owner adds it to the environment" >&2
done
