#!/bin/bash

# ============================================================
# Dev Hub Bootstrap Script
# Sets up the remote development environment.
#
# Usage:
#   ./bootstrap.sh
# ============================================================

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'
BOLD='\033[1m'

ok()   { echo -e "  ${GREEN}[OK]${NC} $1"; }
skip() { echo -e "  ${YELLOW}[--]${NC} $1"; }
fail() { echo -e "  ${RED}[!!]${NC} $1"; }
info() { echo -e "  ${CYAN}[..]${NC} $1"; }
header() { echo -e "\n${BOLD}$1${NC}\n"; }

header "DEV HUB BOOTSTRAP"

# ============================================================
# STEP 1: ESSENTIALS
# ============================================================
header "STEP 1: ESSENTIALS"

# Homebrew
if command -v brew &>/dev/null; then
  ok "Homebrew ($(brew --version | head -1))"
else
  info "Installing Homebrew..."
  /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
fi

# Node.js
if command -v node &>/dev/null; then
  ok "Node.js ($(node --version))"
else
  info "Installing Node.js via Homebrew..."
  brew install node
fi

# tmux
if command -v tmux &>/dev/null; then
  ok "tmux ($(tmux -V))"
else
  info "Installing tmux..."
  brew install tmux
fi

# ============================================================
# STEP 2: INSTALL DEPENDENCIES
# ============================================================
header "STEP 2: DEPENDENCIES"

info "Installing Dev Hub dependencies..."
npm install
ok "Dependencies installed"

# ============================================================
# STEP 3: ENVIRONMENT VARIABLES
# ============================================================
header "STEP 3: ENVIRONMENT VARIABLES"

if [ -f ".env" ]; then
  ok ".env (exists)"
elif [ -f ".env.example" ]; then
  cp .env.example .env
  ok ".env (copied from .env.example)"
else
  skip "No .env or .env.example found"
fi

# ============================================================
# SUMMARY
# ============================================================
header "SETUP COMPLETE"

echo "  ========================================"
echo ""
echo "  Next steps:"
echo "    npm run dev                          # Start Dev Hub on :4000"
echo "    ./launch-workspace.sh demo-stack     # Boot example preset"
echo ""
echo "  ========================================"
echo ""
