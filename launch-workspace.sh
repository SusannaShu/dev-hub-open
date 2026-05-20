#!/bin/bash

# ============================================================
# Dev Hub Workspace Launcher
# Boot project presets or individual services via tmux.
#
# Usage:
#   ./launch-workspace.sh                  # Interactive menu
#   ./launch-workspace.sh demo-stack       # Demo full-stack application
#   ./launch-workspace.sh stop             # Stop all
#   ./launch-workspace.sh status           # Show running services
# ============================================================

set -e

GITHUB_BASE="$HOME/Documents/GitHub"

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'
BOLD='\033[1m'

# Load nvm
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && source "$NVM_DIR/nvm.sh"

ok()   { echo -e "  ${GREEN}*${NC} $1"; }
skip() { echo -e "  ${YELLOW}-${NC} $1"; }
fail() { echo -e "  ${RED}!${NC} $1"; }

# ── Service Starters ────────────────────────────────────

start_service() {
  local session=$1
  local dir=$2
  local cmd=$3
  local node_ver=$4

  if tmux has-session -t "$session" 2>/dev/null; then
    ok "$session (already running)"
    return
  fi

  local full_cmd=""
  if [ -n "$node_ver" ]; then
    full_cmd="export NVM_DIR=\"\$HOME/.nvm\" && source \"\$NVM_DIR/nvm.sh\" && nvm use $node_ver && cd $GITHUB_BASE/$dir && $cmd"
  else
    full_cmd="cd $GITHUB_BASE/$dir && $cmd"
  fi

  tmux new-session -d -s "$session" "$full_cmd"
  ok "$session started (:$session)"
}

start_dev_hub() {
  start_service "dev-hub" "dev-hub-open" "npm run dev" 20
}

# ── Presets ──────────────────────────────────────────────

boot_demo_stack() {
  echo -e "\n${BOLD}Booting: Demo Stack${NC}\n"
  start_dev_hub
  start_service "api" "example-api" "npm run dev" 20
  start_service "web" "example-web" "npm start" 20
  start_service "mobile" "example-mobile" "npx expo run:ios" 20
  echo ""
  ok "Demo Stack ready -- API :3000, Web :3001, Mobile :8081, Dev Hub :4000"
}

# ── Stop All ─────────────────────────────────────────────

stop_all() {
  echo -e "\n${BOLD}Stopping all services${NC}\n"
  local sessions=(dev-hub api web mobile browser tunnel)
  local stopped=0
  for session in "${sessions[@]}"; do
    if tmux has-session -t "$session" 2>/dev/null; then
      tmux kill-session -t "$session"
      ok "Stopped $session"
      ((stopped++))
    fi
  done
  if [ $stopped -eq 0 ]; then
    skip "No running services found"
  else
    echo ""
    ok "$stopped services stopped"
  fi
}

# ── Status ───────────────────────────────────────────────

show_status() {
  echo -e "\n${BOLD}Service Status${NC}\n"
  local sessions=(dev-hub api web mobile browser tunnel)
  local ports=(4000 3000 3001 8081 9222 0)
  local running=0
  local total=${#sessions[@]}

  for i in "${!sessions[@]}"; do
    local session="${sessions[$i]}"
    local port="${ports[$i]}"
    if tmux has-session -t "$session" 2>/dev/null; then
      ok "$session (:$port) running"
      ((running++))
    else
      skip "$session (:$port) stopped"
    fi
  done

  echo ""
  echo "  $running/$total services running"
}

# ── Interactive Menu ─────────────────────────────────────

show_menu() {
  echo -e "\n${BOLD}Dev Hub Workspace Launcher${NC}\n"
  echo "  1) Demo Stack    -- API + Web + Mobile"
  echo "  2) Status        -- show running services"
  echo "  3) Stop All      -- stop all services"
  echo "  q) Quit"
  echo ""
  echo -n "  Choice: "
  read -r choice

  case $choice in
    1) boot_demo_stack ;;
    2) show_status ;;
    3) stop_all ;;
    q|Q) exit 0 ;;
    *) fail "Invalid choice" ;;
  esac
}

# ── Main ─────────────────────────────────────────────────

case "${1:-}" in
  demo-stack) boot_demo_stack ;;
  stop)       stop_all ;;
  status)     show_status ;;
  "")         show_menu ;;
  *)
    fail "Unknown preset: $1"
    echo "  Valid presets: demo-stack, stop, status"
    exit 1
    ;;
esac
