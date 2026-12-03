const { path, fs, ipcMain, webContents, clipboard, screenshot, session, workTimerStore } = require("./00-requires.cjs");
const { WEBENGINE_DEV_PORTS, probePort, probeHttp } = require("./skills-service.cjs");


/** Pull the project's own dev port from package.json scripts / vite config / .env,
 *  so "this project's localhost" wins over any other open port on the machine. */
function detectProjectPorts(rootPath) {
  const ports = new Set();
  if (typeof rootPath !== "string" || !rootPath) return [];
  try {
    const pkgPath = path.join(rootPath, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      const scripts = pkg && pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
      for (const cmd of Object.values(scripts)) {
        const m = String(cmd).match(/(?:--port|--port=|-p)\s+['"]?(\d{2,5})/);
        if (m) ports.add(Number(m[1]));
      }
    }
  } catch {
    /* ignore */
  }
  try {
    for (const name of ["vite.config.js", "vite.config.ts", "vite.config.mjs", "vite.config.cjs"]) {
      const cfg = path.join(rootPath, name);
      if (!fs.existsSync(cfg)) continue;
      const text = fs.readFileSync(cfg, "utf8");
      const m = text.match(/(?:port\s*:|port\s*=|port)\s*['"]?(\d{2,5})/);
      if (m) ports.add(Number(m[1]));
    }
  } catch {
    /* ignore */
  }
  try {
    const envPath = path.join(rootPath, ".env");
    if (fs.existsSync(envPath)) {
      const text = fs.readFileSync(envPath, "utf8");
      const m = text.match(/^PORT\s*=\s*['"]?(\d{2,5})/m);
      if (m) ports.add(Number(m[1]));
    }
  } catch {
    /* ignore */
  }
  return [...ports];
}


ipcMain.handle("webengine:probeLocalhost", async (_event, rootPath) => {
  try {
    const projectPorts = detectProjectPorts(rootPath);
    const candidates = [
      ...projectPorts,
      ...WEBENGINE_DEV_PORTS.filter((p) => !projectPorts.includes(p)),
    ];
    // TCP-open ports in priority order, then confirm they answer HTTP.
    const openResults = await Promise.all(
      candidates.map((port) => probePort("127.0.0.1", port, 250))
    );
    const openPorts = candidates.filter((_, i) => openResults[i]);
    const tried = openPorts.map((port) => ({ port, http: null }));
    const httpResults = await Promise.all(openPorts.map((port) => probeHttp(port, 700)));
    for (let i = 0; i < openPorts.length; i += 1) {
      tried[i].http = httpResults[i];
      if (httpResults[i]) return { ok: true, url: `http://localhost:${openPorts[i]}`, tried };
    }
    return { ok: true, url: null, tried };
  } catch (error) {
    return {
      ok: false,
      url: null,
      tried: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
});


// Capture the guest page and put it on the clipboard (image). The renderer hands
// over the webview's guest webContents id — never a path or arbitrary JS.
ipcMain.handle("webengine:captureScreenshot", async (_event, webContentsId) => {
  try {
    const id = Number(webContentsId);
    if (!Number.isInteger(id) || id <= 0) return { ok: false, error: "bad-webcontents-id" };
    const wc = webContents.fromId(id);
    if (!wc || wc.isDestroyed()) return { ok: false, error: "page-not-found" };
    const image = await wc.capturePage();
    if (!image || image.isEmpty()) return { ok: false, error: "empty-capture" };
    clipboard.writeImage(image);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// Full virtual desktop screenshot (all monitors) → clipboard, with watermark.
ipcMain.handle("screenshot:captureFull", async () => {
  try {
    return await screenshot.captureFullDesktop();
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// Clear the Web Engine guest partition's cache + storage, so the renderer can
// follow with a hard (cache-bypassing) reload.
ipcMain.handle("webengine:clearCache", async () => {
  try {
    const ses = session.fromPartition("persist:composevc-webengine");
    await ses.clearCache();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("worktimer:get", () => workTimerStore.get());


let backgroundTasksReady = false;
module.exports = { detectProjectPorts, backgroundTasksReady };
