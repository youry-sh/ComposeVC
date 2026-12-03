const { app } = require("./00-requires.cjs");
const { resolveDistIndexHtml, DEFAULT_DEV_SERVER_URL, isDevServerReachable, forceWindowIcon } = require("./get-app-icon.cjs");


async function resolveRendererEntry() {
  if (app.isPackaged || process.env.LOPSTER_FORCE_DIST === "1") {
    return { type: "file", path: resolveDistIndexHtml() };
  }

  const envUrl = String(process.env.LOPSTER_DEV_SERVER || process.env.VITE_DEV_SERVER_URL || "").trim();
  // Only auto-detect default Vite when explicitly in a dev launch; otherwise prefer dist.
  const preferDev =
    process.env.LOPSTER_DEV_MODE === "1" ||
    Boolean(envUrl) ||
    process.env.npm_lifecycle_event === "dev:app";
  const candidates = preferDev
    ? [...new Set([envUrl, DEFAULT_DEV_SERVER_URL].filter(Boolean))]
    : envUrl
      ? [envUrl]
      : [];

  for (const url of candidates) {
    if (await isDevServerReachable(url)) {
      return { type: "url", url };
    }
  }

  return { type: "file", path: resolveDistIndexHtml() };
}


async function loadWindowContent(win, options = {}) {
  const entry = await resolveRendererEntry();
  const query = options.query || null;
  if (entry.type === "url") {
    let url = entry.url;
    if (query && typeof query === "object") {
      const qs = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) {
        if (value != null) qs.set(key, String(value));
      }
      const s = qs.toString();
      if (s) url += (url.includes("?") ? "&" : "?") + s;
    }
    console.log(`[dev] loading renderer from ${url}`);
    await win.loadURL(url);
    // Re-apply icon after content loads (taskbar reliability on Windows)
    forceWindowIcon(win);
    return;
  }

  await win.loadFile(entry.path, query && typeof query === "object" ? { query } : undefined);
  // Re-apply icon after page load
  forceWindowIcon(win);
}
module.exports = { resolveRendererEntry, loadWindowContent };
