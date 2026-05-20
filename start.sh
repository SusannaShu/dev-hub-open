#!/bin/bash
# Antigravity Dev Hub -- Startup Script
echo ""
echo "  Antigravity Dev Hub"
echo "  -------------------"
echo ""

# Check Node.js
if ! command -v node &> /dev/null; then
  echo "[!!] Node.js is required. Install from https://nodejs.org"
  exit 1
fi

# Check if node_modules exist
if [ ! -d "node_modules" ]; then
  echo "[..] Installing dependencies..."
  npm install
fi

# Load .env for TUNNEL_ENABLED
if [ -f ".env" ]; then
  set -a
  source .env
  set +a
fi

PORT=${PORT:-4000}
NODE_PID=""
TUNNEL_PID=""

# Check cloudflared
if [ "$TUNNEL_ENABLED" = "true" ]; then
  if ! command -v cloudflared &> /dev/null; then
    echo "[!!] Tunnel enabled but cloudflared not found."
    echo "     Install with: brew install cloudflare/cloudflare/cloudflared"
    echo "     Or disable by setting TUNNEL_ENABLED=false in .env"
    echo ""
    echo "     Continuing without tunnel (LAN access only)..."
    export TUNNEL_ENABLED=false
  fi
fi

# Cleanup on exit
cleanup() {
  echo ""
  echo "[..] Shutting down..."
  if [ -n "$NODE_PID" ] && kill -0 "$NODE_PID" 2>/dev/null; then
    kill "$NODE_PID" 2>/dev/null
  fi
  if [ -n "$TUNNEL_PID" ] && kill -0 "$TUNNEL_PID" 2>/dev/null; then
    kill "$TUNNEL_PID" 2>/dev/null
  fi
  wait 2>/dev/null
  echo "[OK] Stopped."
  exit 0
}
trap cleanup SIGINT SIGTERM

# Start server
echo "[..] Starting server..."
node server.js &
NODE_PID=$!

# Wait for server to be ready
for i in $(seq 1 20); do
  if curl -s "http://localhost:$PORT/health" > /dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

# Wait for Node process
wait $NODE_PID
