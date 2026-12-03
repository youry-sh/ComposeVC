const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { BrowserWindow, path, ipcMain, sizeworkout, workerPool, app } = require("./00-requires.cjs");
const { appName } = require("./app-root-path.cjs");
const { getAppIcon, forceWindowIcon } = require("./get-app-icon.cjs");
const { loadWindowContent } = require("./resolve-renderer-entry.cjs");
const { installPackagedWindowHardening } = require("./install-packaged-window-hardening.cjs");
const { proxyPopupWindows } = require("./proxy-popup-windows.cjs");
const { currentTotalRuntimeSec } = require("./quit-save-promise.cjs");
 // "usage" | "settings" -> BrowserWindow

function createProxySubviewWindow(view) {
  const existing = proxyPopupWindows.get(view);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return existing;
  }
  const appIconImage = getAppIcon();
  const win = new BrowserWindow({
    width: 1180,
    height: 800,
    minWidth: 720,
    minHeight: 480,
    backgroundColor: "#000000",
    title: `${appName} · Proxy ${view === "settings" ? "Settings" : "Usage"}`,
    frame: false,
    icon: !appIconImage.isEmpty() ? appIconImage : undefined,
    webPreferences: {
      preload: path.join(__cvcDir, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: true,
      devTools: false,
      spellcheck: false,
    },
  });
  forceWindowIcon(win);
  installPackagedWindowHardening(win);
  win.lopsterProxyPopupView = view;
  proxyPopupWindows.set(view, win);
  win.on("closed", () => {
    if (proxyPopupWindows.get(view) === win) proxyPopupWindows.delete(view);
  });
  void loadWindowContent(win, { query: { proxyPopup: view } });
  return win;
}


ipcMain.handle("proxy:openSubview", (event, view) => {
  const v = view === "settings" ? "settings" : view === "usage" ? "usage" : null;
  if (!v) return { ok: false, error: "invalid view" };
  try {
    createProxySubviewWindow(v);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("sizeworkout:snapshot", async (_event, workspaceId) => {
  return { ok: true, workspaces: sizeworkout.snapshot(workspaceId || null) };
});


ipcMain.handle("sizeworkout:update", async (_event, input = {}) => {
  const workspace = sizeworkout.update(input);
  return { ok: true, workspace };
});


ipcMain.handle("sizeworkout:reset", async (_event, workspaceId) => {
  return { ok: true, workspace: sizeworkout.reset(workspaceId || "default") };
});


ipcMain.handle("workerPool:stats", async () => {
  return { ok: true, stats: workerPool.stats() };
});


// TitleBar and StatusBar both poll this every 2 s; getAppMetrics() walks every
// Electron process, so one snapshot per second is shared between them.
let systemMetricsMemo = null;

ipcMain.handle("system:getMetrics", async () => {
  if (systemMetricsMemo && Date.now() - systemMetricsMemo.at < 1000) {
    return { ...systemMetricsMemo.value, uptimeSec: Math.floor(process.uptime()), totalRuntimeSec: currentTotalRuntimeSec() };
  }
  const value = readSystemMetrics();
  if (value.ok) systemMetricsMemo = { at: Date.now(), value };
  return value;
});


function readSystemMetrics() {
  try {
    const mem = process.memoryUsage();
    let appMetrics = [];
    try {
      appMetrics = typeof app.getAppMetrics === "function" ? app.getAppMetrics() : [];
    } catch {
      appMetrics = [];
    }
    const workingSet = Array.isArray(appMetrics)
      ? appMetrics.reduce((sum, m) => {
          const kb = Number(m?.memory?.workingSetSize) || 0;
          return sum + kb;
        }, 0)
      : 0;
    return {
      ok: true,
      rss: mem.rss || 0,
      heapUsed: mem.heapUsed || 0,
      heapTotal: mem.heapTotal || 0,
      external: mem.external || 0,
      workingSetBytes: workingSet > 0 ? workingSet * 1024 : mem.rss || 0,
      uptimeSec: Math.floor(process.uptime()),
      totalRuntimeSec: currentTotalRuntimeSec(),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
module.exports = { createProxySubviewWindow, systemMetricsMemo, readSystemMetrics };
