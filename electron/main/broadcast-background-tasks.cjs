const { BrowserWindow, backgroundTasks, app, ipcMain, inlineHint, path, registerProxyHandlers, registerLocalAgentHandlers, webSearchConfig, globalMemory } = require("./00-requires.cjs");
const { readProviderConfig, writeProviderConfig } = require("./default-provider-config.cjs");

// Owned here: assigning an imported `let` is a runtime TypeError.
let backgroundTasksReady = false;

function broadcastBackgroundTasks(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.webContents.send("bgterm:changed", payload); } catch { /* ignore */ }
  }
}

function ensureBackgroundTasks() {
  if (!backgroundTasksReady) {
    backgroundTasks.init({
      userDataPath: app.getPath("userData"),
      broadcast: broadcastBackgroundTasks,
    });
    backgroundTasksReady = true;
  }
  return backgroundTasks;
}


ipcMain.handle("bgterm:list", async (_event, sessionId) => {
  ensureBackgroundTasks();
  return { ok: true, tasks: backgroundTasks.list(sessionId || null) };
});


ipcMain.handle("bgterm:kill", async (_event, id) => {
  ensureBackgroundTasks();
  return backgroundTasks.kill(id);
});


ipcMain.handle("config:read", async () => {
  const config = await readProviderConfig();
  return config;
});


/**
 * Composer ghost-text autocomplete.
 * Renderer sends the whole draft + caret; this never writes config or sessions.
 */
ipcMain.handle("inline-hint:suggest", async (_event, request = {}) => {
  try {
    const config = await readProviderConfig();
    return await inlineHint.requestInlineHint({ config, request });
  } catch (error) {
    return { ok: false, error: error?.message || "Autocomplete failed" };
  }
});


ipcMain.handle("ide:runtimeContext", (event, context) => {
  const rootPath = context?.rootPath || null;
  const projectName = context?.projectName || (rootPath ? path.basename(rootPath) : "No folder");
  event.sender.lopsterRootPath = rootPath;
  event.sender.lopsterProjectName = projectName;
  return true;
});



registerProxyHandlers(ipcMain, () => app.getPath("userData"));

registerLocalAgentHandlers(ipcMain, () => app.getPath("userData"));

try {
  require("../system/updater.cjs").register(ipcMain);
} catch (error) {
  console.error("[updater] register failed:", error?.message || error);
}


ipcMain.handle("config:write", async (_event, config) => {
  return writeProviderConfig(config);
});


// Web search backends (Jina / Parallel keys + Parallel lever) — <userData>/web-search/config.json.
function webSearchConfigView(cfg) {
  return { ...cfg, config_path: webSearchConfig.configPath() };
}


globalMemory.register(ipcMain, app);

ipcMain.handle("websearch:read", async () => webSearchConfigView(await webSearchConfig.readConfig()));


ipcMain.handle("websearch:write", async (_event, patch) =>
  webSearchConfigView(await webSearchConfig.writeConfig(patch && typeof patch === "object" ? patch : {}))
);
module.exports = { broadcastBackgroundTasks, ensureBackgroundTasks, webSearchConfigView };
