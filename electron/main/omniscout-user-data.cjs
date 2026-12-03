const { ipcMain, crypto, app, path, fs, spawn, shell, webEngineStore, clipboard } = require("./00-requires.cjs");
const { appUserDataBaseName, appCopyId, appName } = require("./app-root-path.cjs");
const { readProviderConfig } = require("./default-provider-config.cjs");
const { normalizeProviderConfig } = require("./normalize-provider-config.cjs");
const { rebuildRendererForFreshInstance } = require("./setup-platform.cjs");
const { copyProxyConfigToChild } = require("./copy-user-data-file.cjs");


// Runtime companion is a fully separate Electron app:
// electron/runtimeMain.cjs · npm run runtime · start-runtime.bat

ipcMain.handle("window:new", async () => {
  // Launch a real separate app process (own userData) with current provider + proxy configs.
  // In dev, rebuild dist first so the new instance shows the latest UI without relying on HMR.
  try {
    await rebuildRendererForFreshInstance();
  } catch (error) {
    console.error("[new-window] rebuild failed:", error?.message || error);
    return { ok: false, error: String(error?.message || error) };
  }

  const instanceId = crypto.randomUUID().slice(0, 8);
  const parentUserDataPath = app.getPath("userData");
  const childUserDataName = `${appUserDataBaseName}-${instanceId}`;
  const childUserDataPath = path.join(app.getPath("appData"), childUserDataName);
  const inheritedConfig = await readProviderConfig();
  const childConfig = normalizeProviderConfig({
    ...inheritedConfig,
  });
  await fs.promises.mkdir(childUserDataPath, { recursive: true });
  await fs.promises.writeFile(
    path.join(childUserDataPath, "providers_config.json"),
    JSON.stringify(childConfig, null, 2),
    "utf8"
  );

  let proxyCopy = { copied: false, accounts: 0 };
  try {
    proxyCopy = await copyProxyConfigToChild(parentUserDataPath, childUserDataPath);
  } catch (error) {
    console.error("[new-window] proxy copy failed:", error?.message || error);
    return { ok: false, error: `Proxy config copy failed: ${error?.message || error}` };
  }

  // Fresh app instance: load dist only (no shared Vite/HMR), same copy identity + configs.
  const childEnv = {
    ...process.env,
    LOPSTER_COPY_ID: appCopyId,
    LOPSTER_APP_NAME: process.env.LOPSTER_APP_NAME || appName,
    LOPSTER_INSTANCE_ID: instanceId,
    ELECTRON_FORCE_NEW_INSTANCE: "1",
    LOPSTER_FORCE_DIST: "1",
  };
  delete childEnv.LOPSTER_DEV_SERVER;
  delete childEnv.VITE_DEV_SERVER_URL;
  delete childEnv.LOPSTER_DEV_MODE;

  const child = spawn(process.execPath, app.isPackaged ? [] : [app.getAppPath()], {
    detached: true,
    stdio: "ignore",
    env: childEnv,
  });
  child.unref();
  return {
    ok: true,
    instanceId,
    proxyAccounts: proxyCopy.accounts ?? 0,
    proxyCopied: Boolean(proxyCopy.copied),
  };
});


const { openExternalUrl } = require("../cliFast/linuxBrowser.cjs");

ipcMain.handle("shell:openExternal", (_event, url) => {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return false;
  return openExternalUrl(url, app.getPath("userData"));
});


// ── Web Engine: per-chat URL binding + localhost probe + clipboard ──────────

ipcMain.handle("webengine:getBinding", async (_event, chatKey) => {
  try {
    return webEngineStore.get(app.getPath("userData"), chatKey);
  } catch (error) {
    return { url: null, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("webengine:setBinding", async (_event, chatKey, url) => {
  try {
    return await webEngineStore.set(app.getPath("userData"), chatKey, url);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("webengine:copyText", (_event, text) => {
  if (typeof text !== "string" || !text) return { ok: false, error: "empty" };
  try {
    clipboard.writeText(text);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// ── Omniscout: deep-research transcripts (own store, own tab) ───────────────
// The workspace keeps its threads in <userData>/omniscout and never touches the
// project's chat history: research transcripts are indexed separately and body
// files are loaded on demand.

function omniscoutUserData() {
  return app.getPath("userData");
}
module.exports = { omniscoutUserData };
