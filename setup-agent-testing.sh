#!/bin/bash
# Antigravity Agent Testing -- One-Shot Bootstrap
# Installs all prerequisites and configures MCP servers for
# end-to-end testing via Antigravity agents.
#
# Run once: bash setup-agent-testing.sh
# Re-run anytime to verify everything is still working.

set -e

GITHUB_DIR="$HOME/Documents/GitHub"
MCP_CONFIG="$HOME/.gemini/antigravity/mcp_config.json"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

ok()   { echo -e "  ${GREEN}[OK]${NC} $1"; }
warn() { echo -e "  ${YELLOW}[!!]${NC} $1"; }
fail() { echo -e "  ${RED}[FAIL]${NC} $1"; }

echo ""
echo "  Antigravity Agent Testing -- Bootstrap"
echo "  ======================================="
echo ""

ERRORS=0

# ── 1. idb-companion ──────────────────────────────────────
echo "Checking idb-companion..."
if command -v idb_companion &>/dev/null; then
  ok "idb-companion installed ($(idb_companion --version 2>/dev/null || echo 'version unknown'))"
else
  warn "idb-companion not found. Installing via brew..."
  if brew tap facebook/fb 2>/dev/null && brew install facebook/fb/idb-companion 2>/dev/null; then
    ok "idb-companion installed"
  else
    fail "idb-companion installation failed"
    ERRORS=$((ERRORS + 1))
  fi
fi

# ── 2. fb-idb (Python client) ────────────────────────────
echo "Checking fb-idb..."
IDB_PATH="$HOME/.local/bin/idb"
if [ -x "$IDB_PATH" ]; then
  # Verify it actually runs
  if $IDB_PATH list-targets &>/dev/null; then
    ok "fb-idb installed and functional"
  else
    warn "fb-idb installed but not working. Reinstalling with Python 3.12..."
    pipx uninstall fb-idb 2>/dev/null || true
    if pipx install fb-idb --python /opt/homebrew/bin/python3.12 2>/dev/null; then
      ok "fb-idb reinstalled with Python 3.12"
    else
      fail "fb-idb reinstall failed"
      ERRORS=$((ERRORS + 1))
    fi
  fi
else
  warn "fb-idb not found. Installing via pipx..."
  if command -v pipx &>/dev/null; then
    PYTHON_BIN="python3"
    if [ -x /opt/homebrew/bin/python3.12 ]; then
      PYTHON_BIN="/opt/homebrew/bin/python3.12"
    fi
    if pipx install fb-idb --python "$PYTHON_BIN" 2>/dev/null; then
      ok "fb-idb installed"
    else
      fail "fb-idb installation failed"
      ERRORS=$((ERRORS + 1))
    fi
  else
    fail "pipx not found. Install with: brew install pipx"
    ERRORS=$((ERRORS + 1))
  fi
fi

# ── 3. PATH check ────────────────────────────────────────
echo "Checking PATH..."
if echo "$PATH" | grep -q '.local/bin'; then
  ok "\$HOME/.local/bin is on PATH"
else
  warn "Adding \$HOME/.local/bin to PATH..."
  export PATH="$HOME/.local/bin:$PATH"
  if ! grep -q '.local/bin' ~/.zshrc 2>/dev/null; then
    echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.zshrc
  fi
  ok "PATH updated (restart your shell or source ~/.zshrc)"
fi

# ── 4. Chrome CDP on :9222 ───────────────────────────────
echo "Checking Chrome CDP..."
if curl -s http://127.0.0.1:9222/json/version &>/dev/null; then
  CHROME_VER=$(curl -s http://127.0.0.1:9222/json/version | grep -o '"Browser":"[^"]*"' | cut -d'"' -f4)
  ok "Chrome CDP active on :9222 ($CHROME_VER)"
else
  warn "Chrome CDP not detected on :9222"
  warn "Start it with: launch-workspace.sh or manually:"
  warn "  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' --remote-debugging-port=9222 --user-data-dir=$GITHUB_DIR/dev-hub/.chrome-cdp-profile --no-first-run"
  ERRORS=$((ERRORS + 1))
fi

# ── 5. iOS Simulator ────────────────────────────────────
echo "Checking iOS Simulator..."
BOOTED=$(xcrun simctl list devices booted 2>&1 | grep -o '(Booted)' | wc -l | tr -d ' ')
if [ "$BOOTED" -gt 0 ]; then
  DEVICE_NAME=$(xcrun simctl list devices booted 2>&1 | grep '(Booted)' | head -1 | sed 's/^[[:space:]]*//' | cut -d'(' -f1 | xargs)
  ok "Simulator booted: $DEVICE_NAME"
else
  warn "No simulator booted. Start one with:"
  warn "  xcrun simctl boot 'iPhone 17'"
  ERRORS=$((ERRORS + 1))
fi

# ── 6. MCP Config ────────────────────────────────────────
echo "Checking MCP config..."
if [ -s "$MCP_CONFIG" ]; then
  SERVER_COUNT=$(grep -c '"command"' "$MCP_CONFIG" 2>/dev/null || echo 0)
  ok "MCP config exists with $SERVER_COUNT server(s)"
else
  warn "MCP config is empty or missing at $MCP_CONFIG"
  ERRORS=$((ERRORS + 1))
fi

# ── 7. Pre-warm MCP npm packages ────────────────────────
echo "Pre-warming MCP npm packages..."
npx -y chrome-devtools-mcp@latest --help &>/dev/null &
npx -y ios-simulator-mcp@latest --help &>/dev/null &
wait
ok "MCP packages cached (subsequent starts will be instant)"

# ── Summary ──────────────────────────────────────────────
echo ""
echo "  ======================================="
if [ "$ERRORS" -eq 0 ]; then
  echo -e "  ${GREEN}All checks passed. Agent testing is ready.${NC}"
  echo ""
  echo "  Next steps:"
  echo "    1. Restart Antigravity IDE"
  echo "    2. Open MCP panel -- both servers should show green dots"
  echo "    3. Ask the agent to take a screenshot of Chrome or the simulator"
else
  echo -e "  ${YELLOW}$ERRORS issue(s) found. See warnings above.${NC}"
fi
echo "  ======================================="
echo ""
