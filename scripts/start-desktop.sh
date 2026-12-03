#!/usr/bin/env bash
# ComposeVC desktop launcher (Linux / Wayland & X11).
#
# Runs the proxy gateway in the BACKGROUND (no extra terminal window), waits
# until it answers /health, then starts the app with LOPSTER_PROXY_EXTERNAL=1
# so the app detects the running gateway instead of spawning a duplicate.
#
# Used by: ~/.local/bin/composevc (Win+C keybinding in driftwm).

set -u
cd "$(dirname "$0")/.." || exit 1

export LOPSTER_COPY_ID="${LOPSTER_COPY_ID:-lopster1-4-copy}"
export LOPSTER_APP_NAME="${LOPSTER_APP_NAME:-ComposeVC}"
export ELECTRON_FORCE_NEW_INSTANCE="${ELECTRON_FORCE_NEW_INSTANCE:-1}"
# Wayland by default, X11 fallback — Electron picks whatever the session offers.
export ELECTRON_OZONE_PLATFORM_HINT="${ELECTRON_OZONE_PLATFORM_HINT:-auto}"

# Node.js (local install) + pipx CLIs + gh CLI — same PATH setup as start.sh
if [ -d "$HOME/.local/nodejs/bin" ]; then
  export PATH="$HOME/.local/nodejs/bin:$PATH"
fi
if [ -d "$HOME/.local/bin" ]; then
  export PATH="$HOME/.local/bin:$PATH"
fi
if [ -d "$HOME/.local/gh/usr/bin" ]; then
  export PATH="$HOME/.local/gh/usr/bin:$PATH"
fi

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js not found. Install it first."
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[ERROR] node_modules is missing. Run 'npm install' in $PWD first."
  exit 1
fi

# userData dir the app resolves (dev mode): ~/.config/lopster-ide-copy-<COPY_ID>
export LOPSTER_USER_DATA="${LOPSTER_USER_DATA:-$HOME/.config/lopster-ide-copy-${LOPSTER_COPY_ID}}"

STATE_DIR="${XDG_STATE_HOME:-$HOME/.local/state}/composevc"
mkdir -p "$STATE_DIR"
PROXY_LOG="$STATE_DIR/proxy.log"
PROXY_PID="$STATE_DIR/proxy.pid"
APP_LOG="$STATE_DIR/app.log"

# ── 1) proxy gateway in the background (silent) ──────────────────────────────
resolve_port() {
  node -e '
    try {
      const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      process.stdout.write(String(Number(s.port) || 8787));
    } catch { process.stdout.write("8787"); }
  ' "$LOPSTER_USER_DATA/proxy/store.json" 2>/dev/null || printf 8787
}

proxy_healthy() {
  local port="$1"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS -m 2 "http://127.0.0.1:${port}/health" >/dev/null 2>&1
  else
    node -e '
      const http = require("http");
      const req = http.get({host:"127.0.0.1", port:Number(process.argv[1]), path:"/health", timeout:2000}, r => process.exit(r.statusCode === 200 ? 0 : 1));
      req.on("error", () => process.exit(1));
      req.on("timeout", () => { req.destroy(); process.exit(1); });
    ' "$port" >/dev/null 2>&1
  fi
}

PROXY_PORT="$(resolve_port)"

if ! proxy_healthy "$PROXY_PORT"; then
  # Kill a stale pid file entry if the process is gone.
  if [ -f "$PROXY_PID" ] && ! kill -0 "$(cat "$PROXY_PID" 2>/dev/null)" 2>/dev/null; then
    rm -f "$PROXY_PID"
  fi
  # Detach fully: new session, no controlling terminal, output to log.
  setsid nohup node electron/proxy/standalone.cjs \
    --userData "$LOPSTER_USER_DATA" >>"$PROXY_LOG" 2>&1 </dev/null &
  echo $! >"$PROXY_PID"

  for _ in $(seq 1 40); do
    proxy_healthy "$PROXY_PORT" && break
    sleep 0.25
  done
fi

if proxy_healthy "$PROXY_PORT"; then
  export LOPSTER_PROXY_EXTERNAL=1
  echo "[launch] proxy ready on 127.0.0.1:${PROXY_PORT} (background, log: $PROXY_LOG)"
else
  echo "[launch] WARN: proxy did not answer on 127.0.0.1:${PROXY_PORT}; the app will start its own."
  echo "[launch]       see $PROXY_LOG"
fi

# ── 2) web build, then the app (same as `npm run app`) ───────────────────────
echo "[launch] building renderer (vite build)..."
if ! npx vite build; then
  echo "[launch] ERROR: vite build failed — cannot start the app."
  exit 1
fi

# ── 3) the app ───────────────────────────────────────────────────────────────
echo "============================================"
echo "  Starting ComposeVC (Lopster)..."
echo "  userData id: $LOPSTER_COPY_ID"
echo "  proxy:       $([ "${LOPSTER_PROXY_EXTERNAL:-0}" = "1" ] && echo "background (127.0.0.1:${PROXY_PORT})" || echo "app-managed")"
echo "============================================"

exec node scripts/run-electron.cjs .
