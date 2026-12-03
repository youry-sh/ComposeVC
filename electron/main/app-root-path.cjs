const __cvcFile = require("node:path").resolve(__dirname, "../main.cjs");
const __cvcDir = require("node:path").dirname(__cvcFile);
const { app, protocol, sizeworkout, BrowserWindow, path, registerDevInspector, crypto, ipcMain } = require("./00-requires.cjs");

// Opt-in software fallback for broken GPU drivers (e.g. nouveau on Linux):
// set LOPSTER_DISABLE_GPU=1 to force CPU rendering. By default keep hardware
// GPU acceleration enabled so compositing/animations don't peg CPU at 90%+.
if (process.env.LOPSTER_DISABLE_GPU === "1") {
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch("disable-gpu");
}

// Chromium aborts the whole app ("GPU process isn't usable. Goodbye.") after a
// few consecutive GPU-process launch failures (seen on Wayland after long
// sessions). Keep relaunching the GPU process instead of taking the app down.
app.commandLine.appendSwitch("disable-gpu-process-crash-limit");

// Картинки профиля отдаются схемой приложения: в DOM только lopster-asset://<assetId>,
// никаких file:// и абсолютных путей.
protocol.registerSchemesAsPrivileged([
  {
    scheme: "lopster-asset",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
  {
    scheme: "studio-media",
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
  },
]);

sizeworkout.on("changed", (workspace) => {
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send("sizeworkout:changed", { ok: true, workspace });
    } catch {
      /* ignore */
    }
  }
});

	// When packaged (asar), app files live under resources/app.asar — project root is resources/.// Dev: electron/main.cjs → parent is repo root.
const appRootPath = app.isPackaged
  ? path.resolve(process.resourcesPath || path.dirname(app.getAppPath()))
  : path.resolve(__cvcDir, "..");

const sanitizeIdentityPart = (value) => String(value || "").replace(/[^a-zA-Z0-9_-]/g, "");

const appRootName = sanitizeIdentityPart(path.basename(appRootPath).toLowerCase());

const appRootHash = crypto.createHash("sha1").update(appRootPath).digest("hex").slice(0, 8);

const defaultCopyId = appRootName ? `${appRootName}-${appRootHash}` : appRootHash;

const appCopyId = sanitizeIdentityPart(process.env.LOPSTER_COPY_ID) || defaultCopyId;

const appName = process.env.LOPSTER_APP_NAME || "ComposeVC";

const appIconIcoPath = app.isPackaged
  ? path.join(process.resourcesPath, "public", "logo", "app-icon.ico")
  : path.join(__cvcDir, "..", "public", "logo", "app-icon.ico");

const appIconPngPath = app.isPackaged
  ? path.join(process.resourcesPath, "public", "logo", "app-icon.png")
  : path.join(__cvcDir, "..", "public", "logo", "app-icon.png");

const appInstanceId = sanitizeIdentityPart(process.env.LOPSTER_INSTANCE_ID);

const appIdentitySuffix = appInstanceId || appCopyId;

// Stable product id for installs (not path-hash of install folder).
const appUserDataBaseName = app.isPackaged
  ? "composevc"
  : `lopster-ide-copy-${appCopyId}`;

const appUserDataName = appInstanceId ? `${appUserDataBaseName}-${appInstanceId}` : appUserDataBaseName;

const appUserModelId = app.isPackaged
  ? "com.composevc.app"
  : appIdentitySuffix
    ? `com.lopster.ide.copy.${appIdentitySuffix}`
    : "com.lopster.ide.copy";


/**
 * ChatGPT "Trusted Access for Cyber" protection flag (surfaced by the proxy as
 * code cyber_flag / "cybersecurity risk" text). Content-based rejection — the
 * chat should show the flag as-is, without the misleading "after multiple
 * retries" prefix (the proxy failed fast on purpose).
 */
function isCyberFlagErrorText(message) {
  const m = String(message || "").toLowerCase();
  return (
    m.includes("cyber_flag") ||
    m.includes("trusted access for cyber") ||
    m.includes("cybersecurity risk") ||
    m.includes("🛡️ защита openai")
  );
}


const DEFAULT_MAX_CONTEXT_TOKENS = 500000;

const DEFAULT_AUTO_COMPACT_TOKENS = 400000;

const ABSOLUTE_MAX_CONTEXT_TOKENS = 2_000_000;

/** @deprecated use DEFAULT_MAX_CONTEXT_TOKENS — kept for older call sites */
const MAX_MODEL_CONTEXT_TOKENS = DEFAULT_MAX_CONTEXT_TOKENS;

app.setName(appName);

app.setPath("userData", path.join(app.getPath("appData"), appUserDataName));

if (process.platform === "win32") {
  app.setAppUserModelId(appUserModelId);
}
exports.appRootPath = appRootPath;
exports.sanitizeIdentityPart = sanitizeIdentityPart;
exports.appRootName = appRootName;
exports.appRootHash = appRootHash;
exports.defaultCopyId = defaultCopyId;
exports.appCopyId = appCopyId;
exports.appName = appName;
exports.appIconIcoPath = appIconIcoPath;
exports.appIconPngPath = appIconPngPath;
exports.appInstanceId = appInstanceId;
exports.appIdentitySuffix = appIdentitySuffix;
exports.appUserDataBaseName = appUserDataBaseName;
exports.appUserDataName = appUserDataName;
exports.appUserModelId = appUserModelId;
exports.isCyberFlagErrorText = isCyberFlagErrorText;
exports.DEFAULT_MAX_CONTEXT_TOKENS = DEFAULT_MAX_CONTEXT_TOKENS;
exports.DEFAULT_AUTO_COMPACT_TOKENS = DEFAULT_AUTO_COMPACT_TOKENS;
exports.ABSOLUTE_MAX_CONTEXT_TOKENS = ABSOLUTE_MAX_CONTEXT_TOKENS;
exports.MAX_MODEL_CONTEXT_TOKENS = MAX_MODEL_CONTEXT_TOKENS;

// Dev Inspector («мышка» в верхней панели): микро-агент, который правит
// выбранный элемент интерфейса. Собственный набор каналов devinspect:*.
// Required AFTER the exports above: part-03 reads DEFAULT_MAX_CONTEXT_TOKENS
// from this module at load time. Loading it earlier (top of the file) produced
// "non-existent property ... inside circular dependency" and undefined defaults.
const p03 = require("./default-provider-config.cjs");
registerDevInspector({ ipcMain, app, readProviderConfig: p03.readProviderConfig, appRootPath });
