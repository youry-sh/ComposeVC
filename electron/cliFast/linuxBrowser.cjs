"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { shell } = require("electron");

const HELPER_SCRIPT = `#!/usr/bin/env bash
# ComposeVC Cli-fast browser opener — opens http(s) URLs in any running Linux browser

URL="\${1:-}"
if [ -z "$URL" ]; then
  exit 0
fi

# Clean Electron-inherited env vars that can break GTK/Qt/browser launchers
unset LD_LIBRARY_PATH LD_PRELOAD ELECTRON_RUN_AS_NODE NODE_OPTIONS GDK_PIXBUF_MODULE_FILE GTK_PATH

CURRENT_UID="$(id -u 2>/dev/null || echo 1000)"
CURRENT_USER="\${USER:-\$(id -un 2>/dev/null || whoami 2>/dev/null || echo '')}"
export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$CURRENT_UID}"
export DBUS_SESSION_BUS_ADDRESS="\${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"

# Non-HTTP(S) targets (files, mailto, etc.) -> delegate to system xdg-open
case "$URL" in
  http://*|https://*) ;;
  *)
    if [ -x /usr/bin/xdg-open ]; then
      exec /usr/bin/xdg-open "$@"
    elif command -v gio >/dev/null 2>&1; then
      exec gio open "$@"
    fi
    exit 1
    ;;
esac

launch_bg() {
  if command -v setsid >/dev/null 2>&1; then
    setsid -f "$@" >/dev/null 2>&1 </dev/null
    exit 0
  fi
  nohup "$@" >/dev/null 2>&1 </dev/null &
  disown 2>/dev/null || true
  exit 0
}

# 1. Check already-running browsers (prefer the browser the user is actively using)
BROWSER_PROCS=(
  "zen-bin:zen-browser:zen"
  "firefox-bin:firefox"
  "firefox:firefox"
  "librewolf:librewolf"
  "floorp:floorp"
  "waterfox:waterfox"
  "chrome:google-chrome:google-chrome-stable:chromium"
  "google-chrome:google-chrome:google-chrome-stable"
  "chromium:chromium:chromium-browser"
  "brave:brave:brave-browser"
  "vivaldi-bin:vivaldi:vivaldi-stable"
  "msedge:microsoft-edge:microsoft-edge-stable"
  "opera:opera"
  "thorium-browser:thorium-browser"
  "yandex_browser:yandex-browser"
)

for entry in "\${BROWSER_PROCS[@]}"; do
  IFS=':' read -r proc_name bin1 bin2 bin3 <<< "$entry"
  if [ -n "$CURRENT_USER" ]; then
    pid="$(pgrep -u "$CURRENT_USER" -x "$proc_name" 2>/dev/null | head -n 1 || true)"
  else
    pid="$(pgrep -x "$proc_name" 2>/dev/null | head -n 1 || true)"
  fi
  if [ -n "$pid" ]; then
    for cand in "$bin1" "\${bin2:-}" "\${bin3:-}"; do
      if [ -n "$cand" ] && command -v "$cand" >/dev/null 2>&1; then
        launch_bg "$(command -v "$cand")" "$URL"
      fi
    done
    # Fallback: resolve executable directly from /proc/<pid>/exe
    if [ -r "/proc/$pid/exe" ]; then
      exe_path="$(readlink -f "/proc/$pid/exe" 2>/dev/null || true)"
      if [ -n "$exe_path" ] && [ -x "$exe_path" ]; then
        case "$exe_path" in
          /tmp/.mount_*) ;;
          *) launch_bg "$exe_path" "$URL" ;;
        esac
      fi
    fi
  fi
done

# 2. Check running Flatpak browsers
if command -v flatpak >/dev/null 2>&1; then
  running_fp="$(flatpak ps --columns=application 2>/dev/null || true)"
  for app_id in \
    io.github.zen_browser.zen \
    app.zen_browser.zen \
    org.mozilla.firefox \
    com.google.Chrome \
    org.chromium.Chromium \
    com.brave.Browser \
    com.microsoft.Edge; do
    if printf '%s\\n' "$running_fp" | grep -qx "$app_id"; then
      launch_bg flatpak run "$app_id" "$URL"
    fi
  done
fi

# 3. Fallback to system xdg-open / gio / first installed browser
if [ -x /usr/bin/xdg-open ]; then
  launch_bg /usr/bin/xdg-open "$URL"
fi
if command -v gio >/dev/null 2>&1; then
  launch_bg gio open "$URL"
fi
for fallback in google-chrome-stable google-chrome firefox chromium chromium-browser brave-browser zen-browser vivaldi; do
  if command -v "$fallback" >/dev/null 2>&1; then
    launch_bg "$(command -v "$fallback")" "$URL"
  fi
done

exit 1
`;

function ensureLinuxBrowserHelper(userDataPath) {
  if (process.platform !== "linux" || !userDataPath) return null;
  try {
    const binDir = path.join(userDataPath, "cli-fast-bin");
    fs.mkdirSync(binDir, { recursive: true });
    const xdgPath = path.join(binDir, "xdg-open");
    const openUrlPath = path.join(binDir, "composevc-open-url");
    fs.writeFileSync(xdgPath, HELPER_SCRIPT, { encoding: "utf8", mode: 0o755 });
    fs.writeFileSync(openUrlPath, HELPER_SCRIPT, { encoding: "utf8", mode: 0o755 });
    try {
      fs.chmodSync(xdgPath, 0o755);
      fs.chmodSync(openUrlPath, 0o755);
    } catch {
      /* ignore */
    }
    return { binDir, helperPath: openUrlPath };
  } catch (err) {
    console.warn("[cli-fast] failed to create linux browser helper:", err?.message || err);
    return null;
  }
}

function openExternalUrl(url, userDataPath) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
  if (process.platform === "linux" && userDataPath) {
    const helper = ensureLinuxBrowserHelper(userDataPath);
    if (helper?.helperPath && fs.existsSync(helper.helperPath)) {
      try {
        const child = spawn(helper.helperPath, [url], {
          detached: true,
          stdio: "ignore",
        });
        child.unref();
        return true;
      } catch {
        /* fallback to electron shell */
      }
    }
  }
  void shell.openExternal(url);
  return true;
}

module.exports = {
  ensureLinuxBrowserHelper,
  openExternalUrl,
};
