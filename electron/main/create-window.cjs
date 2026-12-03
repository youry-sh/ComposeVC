const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { BrowserWindow, path, crypto, ipcMain, gitService } = require("./00-requires.cjs");
const { appName } = require("./app-root-path.cjs");
const { getAppIcon, forceWindowIcon } = require("./get-app-icon.cjs");
const { loadWindowContent } = require("./resolve-renderer-entry.cjs");
const { installPackagedWindowHardening } = require("./install-packaged-window-hardening.cjs");
const { getMainWindow, setMainWindow } = require("./main-window.cjs");


function createWindow(options = {}) {
  const appIconImage = getAppIcon();
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#000000",
    title: appName,
    frame: false,
    show: false,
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

  // Always force-set via nativeImage (most reliable on Windows)
  forceWindowIcon(win);

  installPackagedWindowHardening(win);

  win.lopsterWindowId = options.windowId || crypto.randomUUID();
  setMainWindow(win);
  win.on("focus", () => {
    setMainWindow(win);
  });
  win.on("closed", () => {
    if (getMainWindow() === win) {
      setMainWindow(BrowserWindow.getAllWindows().find((item) => !item.isDestroyed()) || null);
    }
  });
  let revealed = false;
  const reveal = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    if (!win.isMaximized()) win.maximize();
    win.show();
  };
  if (!win.isDestroyed() && !win.isMaximized()) win.maximize();
  win.once("ready-to-show", reveal);
  void loadWindowContent(win, options);
  return win;
}


ipcMain.on("intro:ready", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || !win.__introPending) return;
  if (!win.isMaximized()) win.maximize();
  if (!win.isVisible()) win.show();
});


ipcMain.on("intro:finished", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win || win.isDestroyed() || !win.__introPending) return;
  win.__introPending = false;
  void loadWindowContent(win);
});


ipcMain.handle("window:minimize", (event) => {
  BrowserWindow.fromWebContents(event.sender)?.minimize();
});


ipcMain.handle("window:toggleMaximize", (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return;
  if (win.isMaximized()) {
    win.unmaximize();
  } else {
    win.maximize();
  }
});


ipcMain.handle("window:close", (event) => {
  BrowserWindow.fromWebContents(event.sender)?.close();
});


// ── Detached standalone mode windows (opened from Multitool Hub) ──────────
const modeWindows = new Map(); // modeId -> BrowserWindow

function getOpenModeWindowIds() {
  const active = [];
  for (const [id, win] of modeWindows.entries()) {
    if (win && !win.isDestroyed()) active.push(id);
    else modeWindows.delete(id);
  }
  return active;
}

function broadcastOpenModeWindows() {
  const modes = getOpenModeWindowIds();
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send("window:openModesChanged", modes);
    } catch {
      /* ignore */
    }
  }
}

function openModeWindow(rawModeId, rawTitle) {
  const modeId = String(rawModeId || "").trim().toLowerCase();
  if (!modeId || modeId === "hub" || !/^[a-z0-9-]+$/.test(modeId)) {
    return { ok: false, error: "invalid mode" };
  }

  const existing = modeWindows.get(modeId);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return { ok: true, reused: true, mode: modeId };
  }

  const appIconImage = getAppIcon();
  const label = String(rawTitle || modeId).trim() || modeId;
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#000000",
    title: `${appName} · ${label}`,
    frame: false,
    show: false,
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

  win.lopsterWindowId = crypto.randomUUID();
  win.lopsterModeId = modeId;
  modeWindows.set(modeId, win);
  broadcastOpenModeWindows();

  win.on("focus", () => {
    setMainWindow(win);
  });
  win.on("closed", () => {
    if (modeWindows.get(modeId) === win) modeWindows.delete(modeId);
    if (getMainWindow() === win) {
      setMainWindow(BrowserWindow.getAllWindows().find((item) => !item.isDestroyed()) || null);
    }
    broadcastOpenModeWindows();
  });

  let revealed = false;
  const reveal = () => {
    if (revealed || win.isDestroyed()) return;
    revealed = true;
    if (!win.isMaximized()) win.maximize();
    win.show();
    win.focus();
  };
  win.once("ready-to-show", reveal);
  win.webContents.once("did-finish-load", reveal);

  void loadWindowContent(win, { query: { mode: modeId, standalone: "1" } });
  return { ok: true, reused: false, mode: modeId };
}

ipcMain.handle("window:openMode", (_event, modeId, title) => {
  try {
    return openModeWindow(modeId, title);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});

ipcMain.handle("window:listOpenModes", () => {
  return getOpenModeWindowIds();
});

ipcMain.handle("window:focusHub", (event) => {
  const senderWin = BrowserWindow.fromWebContents(event.sender);
  const hubWin = BrowserWindow.getAllWindows().find(
    (w) => !w.isDestroyed() && w !== senderWin && !w.lopsterModeId && !w.lopsterProxyPopupView
  );
  if (hubWin) {
    if (hubWin.isMinimized()) hubWin.restore();
    hubWin.show();
    hubWin.focus();
    return { ok: true, focused: true };
  }
  return { ok: true, focused: false };
});


// ── Git for the chat shell ────────────────────────────────────────────────
// Read-only snapshots for the rail badge plus the four safe actions the
// popover offers. Anything history-rewriting stays out of here on purpose;
// the agent's `git` tool refuses those too.
const GIT_UI_ACTIONS = new Set(["fetch", "pull", "push", "checkout"]);


ipcMain.handle("git:status", async (_event, rootPath) => {
  try {
    return await gitService.getStatus(rootPath || null);
  } catch (error) {
    return { isRepo: false, reason: "error", error: String(error?.message || error) };
  }
});
module.exports = { createWindow, GIT_UI_ACTIONS };
