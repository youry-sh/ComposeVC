/**
 * ComposeVC auto-updater — GitHub Releases of the public repo youry-sh/ComposeVC.
 *
 * Releases are produced by .github/workflows/release.yml (manual run with a
 * version). Each release carries the Windows installer + latest.yml and the
 * Linux AppImage + latest-linux.yml; electron-updater reads those feeds.
 *
 * Flow (packaged build only):
 *   launch → check now, then every 5 min and on window focus (throttled)
 *   update found → status "available" → renderer shows a toast + the Hub badge
 *   user clicks "Обновить" → download with progress → install → app restarts
 * Nothing is downloaded or installed without that click.
 *
 * Robustness:
 *   - one check at a time; background polls never blank an announced update
 *     and never park the UI in an error state on a network hiccup
 *   - a broken download cache (checksum mismatch, half-written file) is wiped
 *     and the download retried once
 *   - Linux auto-install works for the AppImage only; other Linux installs get
 *     status "manual" with a link to the release page
 *   - no tokens: the repo is public, nothing secret ships in the app
 *
 * IPC (renderer): update:status | update:check | update:download |
 * update:install | update:set-config | update:open-release
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const OWNER = "youry-sh";
const REPO = "ComposeVC";
const CHECK_INTERVAL_MS = 5 * 60 * 1000;
const FOCUS_RECHECK_MS = 2 * 60 * 1000;
const CONFIG_FILE = "updater.json";
/** electron-builder names the cache `${package.json name}-updater`. */
const CACHE_DIR_NAME = "composevc-updater";

function releasesUrl() {
  return `https://github.com/${OWNER}/${REPO}/releases`;
}

function defaultConfig() {
  return { channel: "latest", autoCheck: true };
}

function readConfig(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    const src = raw && typeof raw === "object" ? raw : {};
    return {
      channel: src.channel === "beta" ? "beta" : "latest",
      autoCheck: src.autoCheck !== false,
    };
  } catch {
    return defaultConfig();
  }
}

function writeConfig(file, config) {
  if (!file) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(config, null, 2), "utf8");
    fs.renameSync(tmp, file);
  } catch (error) {
    console.error("[updater] config save failed:", error?.message || error);
  }
}

/** Short, actionable Russian text for the UI — never headers, URLs with secrets or stacks. */
function describeError(error) {
  const raw = String(error?.message || error || "update failed");
  if (/latest(-linux)?\.yml|Cannot find .*\.yml|404/i.test(raw)) {
    return "На GitHub пока нет опубликованного релиза для этой системы";
  }
  if (/\b(401|403)\b|rate limit/i.test(raw)) {
    return "GitHub временно ограничил запросы — повторим позже";
  }
  if (/ENOTFOUND|EAI_AGAIN|ETIMEDOUT|ECONNREFUSED|ECONNRESET|ENETUNREACH|socket hang up|net::ERR_|network/i.test(raw)) {
    return "Нет связи с GitHub — проверьте интернет";
  }
  if (/sha512|checksum|integrity/i.test(raw)) {
    return "Файл обновления повреждён — скачайте ещё раз";
  }
  if (/ENOSPC/i.test(raw)) return "Недостаточно места на диске для обновления";
  if (/EACCES|EPERM/i.test(raw)) return "Нет прав на запись для установки обновления";
  return raw.split("\n")[0].slice(0, 200);
}

/** Errors that a fresh download (after wiping the cache) can fix. */
function isCacheError(error) {
  return /sha512|checksum|integrity|Unexpected end|ERR_STREAM_PREMATURE_CLOSE|ENOENT|corrupt|invalid.*(zip|archive|signature)/i.test(
    String(error?.message || error || "")
  );
}

/** Release notes as plain text (GitHub sends HTML), capped. */
function safeNotes(notes) {
  if (!notes) return "";
  const text = Array.isArray(notes)
    ? notes.map((n) => (n && typeof n === "object" ? n.note || "" : String(n))).join("\n")
    : String(notes);
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, 1500);
}

/** Where electron-updater keeps downloads (`<cache>/composevc-updater`). */
function updaterCacheDir({ platform, env, homedir }) {
  if (platform === "win32") {
    return path.join(env.LOCALAPPDATA || path.join(homedir, "AppData", "Local"), CACHE_DIR_NAME);
  }
  if (platform === "darwin") return path.join(homedir, "Library", "Caches", CACHE_DIR_NAME);
  return path.join(env.XDG_CACHE_HOME || path.join(homedir, ".cache"), CACHE_DIR_NAME);
}

/** Can this install replace itself? */
function installSupport({ isPackaged, platform, env }) {
  if (!isPackaged) return { ok: false, mode: "dev" };
  if (platform === "linux" && !env.APPIMAGE) {
    return {
      ok: false,
      mode: "manual",
      reason: "Автоустановка работает в AppImage. Скачайте новую версию со страницы релизов.",
    };
  }
  return { ok: true, mode: "auto" };
}

/**
 * The updater as a unit with injected dependencies — the Electron wiring at the
 * bottom of this file passes the real ones, tests pass fakes.
 */
function createUpdater(deps) {
  const {
    autoUpdater,
    appVersion = "0.0.0",
    isPackaged = false,
    platform = process.platform,
    env = process.env,
    homedir = os.homedir(),
    userDataPath = null,
    openExternal = () => {},
    send = () => {},
    now = () => Date.now(),
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    defer = (fn) => setImmediate(fn),
    rmDir = (dir) => fs.rmSync(dir, { recursive: true, force: true }),
  } = deps;

  const configPath = userDataPath ? path.join(userDataPath, CONFIG_FILE) : null;
  let config = configPath ? readConfig(configPath) : defaultConfig();
  const support = installSupport({ isPackaged, platform, env });

  let state = {
    status: support.mode === "dev" ? "dev" : "idle",
    // idle | dev | checking | available | downloading | downloaded | up-to-date | error
    currentVersion: appVersion,
    version: null,
    percent: 0,
    transferred: 0,
    total: 0,
    bytesPerSecond: 0,
    releaseNotes: "",
    releaseDate: null,
    checkedAt: null,
    error: null,
  };
  let intervalTimer = null;
  let started = false;
  let checkInFlight = false;
  let backgroundCheck = false;
  let downloadInFlight = false;
  let installAfterDownload = false;
  let lastCheckAt = 0;

  function publicState() {
    return {
      ...state,
      repo: `${OWNER}/${REPO}`,
      channel: config.channel,
      autoCheck: config.autoCheck,
      canInstall: support.ok,
      installMode: support.mode,
      manualReason: support.reason || null,
      releasesUrl: releasesUrl(),
    };
  }

  function setState(patch) {
    state = { ...state, ...patch };
    const snapshot = publicState();
    try {
      send(snapshot);
    } catch {
      /* window closing */
    }
    return snapshot;
  }

  function applyFeed() {
    autoUpdater.setFeedURL({ provider: "github", owner: OWNER, repo: REPO });
    autoUpdater.allowPrerelease = config.channel === "beta";
  }

  if (autoUpdater) {
    autoUpdater.autoDownload = false;
    // Only the explicit "Обновить" path installs; quitting never applies an update silently.
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.allowDowngrade = false;
    autoUpdater.allowPrerelease = config.channel === "beta";
    autoUpdater.logger = {
      info: (msg) => console.log("[updater]", String(msg).slice(0, 200)),
      warn: (msg) => console.warn("[updater]", String(msg).slice(0, 200)),
      error: (msg) => console.warn("[updater]", String(msg).slice(0, 200)),
      debug: () => {},
    };

    autoUpdater.on("checking-for-update", () => {
      if (backgroundCheck) return;
      if (state.status === "available" || state.status === "downloaded") return;
      setState({ status: "checking", error: null });
    });
    autoUpdater.on("update-available", (info) => {
      // A newer release than the one already downloaded resets the flow.
      if (state.status === "downloaded" && info?.version === state.version) return;
      if (downloadInFlight) return;
      setState({
        status: "available",
        version: info?.version || null,
        releaseNotes: safeNotes(info?.releaseNotes),
        releaseDate: info?.releaseDate || null,
        percent: 0,
        error: null,
        checkedAt: now(),
      });
    });
    autoUpdater.on("update-not-available", () => {
      if (state.status === "downloaded" || downloadInFlight) return;
      setState({ status: "up-to-date", version: null, percent: 0, error: null, checkedAt: now() });
    });
    autoUpdater.on("download-progress", (progress) => {
      setState({
        status: "downloading",
        percent: Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0))),
        transferred: Number(progress?.transferred) || 0,
        total: Number(progress?.total) || 0,
        bytesPerSecond: Number(progress?.bytesPerSecond) || 0,
        error: null,
      });
    });
    autoUpdater.on("update-downloaded", (info) => {
      setState({
        status: "downloaded",
        version: info?.version || state.version,
        releaseNotes: safeNotes(info?.releaseNotes) || state.releaseNotes,
        percent: 100,
        error: null,
        checkedAt: now(),
      });
      if (installAfterDownload) {
        installAfterDownload = false;
        install();
      }
    });
    // Errors are reported by the awaited calls below; the event alone would
    // also fire for background polls, which must stay quiet.
    autoUpdater.on("error", () => {});
  }

  async function check(options) {
    const silent = options?.silent === true;
    if (!autoUpdater) return publicState();
    if (support.mode === "dev") return setState({ status: "dev", error: null });
    if (checkInFlight || downloadInFlight || state.status === "downloading") return publicState();

    const known =
      state.status === "available" || state.status === "downloaded"
        ? { status: state.status, version: state.version, releaseNotes: state.releaseNotes, releaseDate: state.releaseDate }
        : null;

    checkInFlight = true;
    backgroundCheck = silent;
    lastCheckAt = now();
    try {
      applyFeed();
      if (!silent && !known) setState({ status: "checking", error: null });
      await autoUpdater.checkForUpdates();
    } catch (error) {
      if (known) setState({ ...known, error: null, checkedAt: now() });
      else if (silent) setState({ status: state.status === "checking" ? "idle" : state.status, checkedAt: now() });
      else setState({ status: "error", error: describeError(error), checkedAt: now() });
    } finally {
      checkInFlight = false;
      backgroundCheck = false;
    }
    return publicState();
  }

  function clearCache() {
    try {
      rmDir(path.join(updaterCacheDir({ platform, env, homedir }), "pending"));
      return true;
    } catch {
      return false;
    }
  }

  async function download(options) {
    if (!autoUpdater) return publicState();
    if (support.mode === "dev") return setState({ status: "dev", error: null });
    if (!support.ok) return setState({ status: "error", error: support.reason });
    if (options?.install === true) installAfterDownload = true;
    if (state.status === "downloaded") {
      if (installAfterDownload) {
        installAfterDownload = false;
        install();
      }
      return publicState();
    }
    if (downloadInFlight) return publicState();
    downloadInFlight = true;
    setState({ status: "downloading", percent: 0, transferred: 0, total: 0, error: null });
    try {
      applyFeed();
      // downloadUpdate needs a fresh check result in this process.
      if (!state.version) await autoUpdater.checkForUpdates();
      try {
        await autoUpdater.downloadUpdate();
      } catch (error) {
        if (!isCacheError(error)) throw error;
        clearCache();
        setState({ status: "downloading", percent: 0, transferred: 0, total: 0, error: null });
        await autoUpdater.checkForUpdates();
        await autoUpdater.downloadUpdate();
      }
    } catch (error) {
      installAfterDownload = false;
      setState({ status: state.version ? "available" : "error", error: describeError(error), percent: 0 });
    } finally {
      downloadInFlight = false;
    }
    return publicState();
  }

  function install() {
    if (!autoUpdater) return { ok: false, error: "Обновление недоступно" };
    if (!support.ok) return { ok: false, error: support.reason || "Автоустановка недоступна" };
    if (state.status !== "downloaded") return { ok: false, error: "Обновление ещё не скачано" };
    setState({ status: "installing" });
    // isSilent → unattended NSIS; forceRunAfter → the app opens again by itself.
    defer(() => {
      try {
        autoUpdater.quitAndInstall(true, true);
      } catch (error) {
        setState({ status: "downloaded", error: describeError(error) });
      }
    });
    return { ok: true };
  }

  function setConfig(patch) {
    if (!patch || typeof patch !== "object") return publicState();
    const next = { ...config };
    if (patch.channel === "beta" || patch.channel === "latest") next.channel = patch.channel;
    if (typeof patch.autoCheck === "boolean") next.autoCheck = patch.autoCheck;
    config = next;
    writeConfig(configPath, config);
    if (autoUpdater) autoUpdater.allowPrerelease = config.channel === "beta";
    if (started) {
      if (config.autoCheck) schedule();
      else stopSchedule();
    }
    return setState({});
  }

  function openReleasePage() {
    const url = state.version ? `${releasesUrl()}/tag/v${state.version}` : releasesUrl();
    try {
      void openExternal(url);
    } catch {
      /* ignore */
    }
    return { ok: true, url };
  }

  function schedule() {
    stopSchedule();
    if (!config.autoCheck) return;
    void check({ silent: true });
    intervalTimer = setIntervalFn(() => void check({ silent: true }), CHECK_INTERVAL_MS);
    if (intervalTimer && typeof intervalTimer.unref === "function") intervalTimer.unref();
  }

  function stopSchedule() {
    if (intervalTimer) {
      clearIntervalFn(intervalTimer);
      intervalTimer = null;
    }
  }

  function start() {
    if (started) return publicState();
    started = true;
    if (support.mode === "dev") return setState({ status: "dev" });
    schedule();
    return publicState();
  }

  /** Window focus → quick re-check, at most every 2 minutes. */
  function onFocus() {
    if (!started || !config.autoCheck || support.mode === "dev") return;
    if (now() - lastCheckAt < FOCUS_RECHECK_MS) return;
    void check({ silent: true });
  }

  function stop() {
    stopSchedule();
    started = false;
  }

  return {
    status: publicState,
    check,
    download,
    install,
    setConfig,
    openReleasePage,
    start,
    stop,
    onFocus,
    clearCache,
  };
}

// ---- Electron wiring --------------------------------------------------------

let instance = null;

function init(userDataPath) {
  const electron = require("electron");
  let autoUpdater = null;
  try {
    autoUpdater = require("electron-updater").autoUpdater;
  } catch (error) {
    console.error("[updater] electron-updater missing:", error?.message || error);
  }
  instance = createUpdater({
    autoUpdater,
    appVersion: electron.app.getVersion(),
    isPackaged: electron.app.isPackaged,
    userDataPath,
    openExternal: (url) => electron.shell.openExternal(url),
    send: (snapshot) => {
      for (const win of electron.BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) win.webContents.send("update:status", snapshot);
      }
    },
  });
  electron.app.on("browser-window-focus", () => instance?.onFocus());
  return instance.status();
}

function startAutoCheck() {
  return instance ? instance.start() : null;
}

function register(ipcMain) {
  const idle = { status: "idle", currentVersion: "0.0.0", releasesUrl: releasesUrl() };
  ipcMain.handle("update:status", () => (instance ? instance.status() : idle));
  ipcMain.handle("update:check", () => (instance ? instance.check() : idle));
  ipcMain.handle("update:download", (_event, options) =>
    instance ? instance.download({ install: options?.install === true }) : idle
  );
  ipcMain.handle("update:install", () => (instance ? instance.install() : { ok: false }));
  ipcMain.handle("update:set-config", (_event, patch) => (instance ? instance.setConfig(patch) : idle));
  ipcMain.handle("update:open-release", () =>
    instance ? instance.openReleasePage() : { ok: true, url: releasesUrl() }
  );
}

module.exports = {
  init,
  register,
  startAutoCheck,
  createUpdater,
  helpers: { describeError, isCacheError, safeNotes, updaterCacheDir, installSupport, readConfig, releasesUrl },
};
