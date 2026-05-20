#!/bin/bash
# Antigravity Agent Testing -- Channel Smoke Test
# Quick diagnostic: are all MCP channels functional?
#
# Run: bash test-agent-channels.sh

export PATH="$HOME/.local/bin:$PATH"

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

PASS=0
FAIL=0

check() {
  local label=$1
  local result=$2
  if [ "$result" -eq 0 ]; then
    echo -e "  ${GREEN}PASS${NC}  $label"
    PASS=$((PASS + 1))
  else
    echo -e "  ${RED}FAIL${NC}  $label"
    FAIL=$((FAIL + 1))
  fi
}

echo ""
echo -e "  ${CYAN}Antigravity Agent -- Channel Smoke Test${NC}"
echo "  ======================================="
echo ""

# ── Chrome CDP (:9222) ───────────────────────────────────
echo -e "${CYAN}Chrome DevTools Protocol${NC}"
curl -sf http://127.0.0.1:9222/json/version > /dev/null 2>&1
check "CDP endpoint responding on :9222" $?

TABS=$(curl -sf http://127.0.0.1:9222/json/list 2>/dev/null | grep -c '"type":"page"' 2>/dev/null | tr -d '[:space:]' || echo 0)
[ "${TABS:-0}" -gt 0 ] && R=0 || R=1
check "Browser has ${TABS:-0} open page(s)" $R

echo ""

# ── iOS Simulator ────────────────────────────────────────
echo -e "${CYAN}iOS Simulator${NC}"
xcrun simctl list devices booted 2>&1 | grep -q '(Booted)'
check "Simulator is booted" $?

idb list-targets 2>/dev/null | grep -qi 'booted'
check "idb can see booted device" $?

# Quick screenshot test
SCREENSHOT_OK=1
TMP_SHOT="/tmp/agent-test-sim-shot.png"
if xcrun simctl io booted screenshot "$TMP_SHOT" 2>/dev/null; then
  if [ -s "$TMP_SHOT" ]; then
    SCREENSHOT_OK=0
  fi
  rm -f "$TMP_SHOT"
fi
check "Simulator screenshot capture works" $SCREENSHOT_OK

echo ""

# ── macOS Accessibility ──────────────────────────────────
echo -e "${CYAN}macOS Accessibility${NC}"
ACCESSIBILITY_OK=1
if osascript -e 'tell application "System Events" to return name of first process' &>/dev/null; then
  ACCESSIBILITY_OK=0
fi
check "AppleScript System Events access" $ACCESSIBILITY_OK

echo ""

# ── MCP Config ───────────────────────────────────────────
echo -e "${CYAN}Antigravity MCP Config${NC}"
MCP_CONFIG="$HOME/.gemini/antigravity/mcp_config.json"
[ -s "$MCP_CONFIG" ] && R=0 || R=1
check "mcp_config.json exists and not empty" $R

if [ -s "$MCP_CONFIG" ]; then
  grep -q '"chrome"' "$MCP_CONFIG" && R=0 || R=1
  check "Chrome MCP server configured" $R

  grep -q '"ios-sim"' "$MCP_CONFIG" && R=0 || R=1
  check "iOS Simulator MCP server configured" $R
fi

echo ""

# ── NPM Package Cache ───────────────────────────────────
# Note: these MCP servers are long-running processes, not CLI tools.
# We check whether npm can resolve them (cached) without launching.
echo -e "${CYAN}NPM Package Cache${NC}"
npm cache ls chrome-devtools-mcp 2>/dev/null | grep -q 'chrome-devtools-mcp' && R=0 || R=1
if [ "$R" -ne 0 ]; then
  # Fallback: check if the package exists in npx cache
  ls ~/.npm/_npx/*/node_modules/chrome-devtools-mcp &>/dev/null && R=0 || R=1
fi
check "chrome-devtools-mcp available" $R

npm cache ls ios-simulator-mcp 2>/dev/null | grep -q 'ios-simulator-mcp' && R=0 || R=1
if [ "$R" -ne 0 ]; then
  ls ~/.npm/_npx/*/node_modules/ios-simulator-mcp &>/dev/null && R=0 || R=1
fi
check "ios-simulator-mcp available" $R

echo ""

# ── Summary ──────────────────────────────────────────────
TOTAL=$((PASS + FAIL))
echo "  ======================================="
if [ "$FAIL" -eq 0 ]; then
  echo -e "  ${GREEN}All $TOTAL checks passed. Agent E2E testing is fully operational.${NC}"
else
  echo -e "  ${YELLOW}$PASS/$TOTAL passed, $FAIL failed.${NC}"
  echo "  Run setup-agent-testing.sh to fix missing prerequisites."
fi
echo "  ======================================="
echo ""
