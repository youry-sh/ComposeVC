const { usageStore, app, ipcMain, BrowserWindow, dialog, path, userDataBackup } = require("./00-requires.cjs");
const {
  currentTotalRuntimeSec,
  getRuntimeSessions,
  isRuntimeQuitSaved,
} = require("./quit-save-promise.cjs");


// ── Profile: локальный профиль и статистика (вкладка «Profile») ────────────
// Единственный источник legacy-полей для usage:getSnapshot (старая панель usage
// читает usage/runtime; новый обработчик отдаёт их надмножеством).
function legacyUsageSnapshot() {
  return {
    usage: usageStore.snapshot(),
    runtime: {
      totalRuntimeSec: currentTotalRuntimeSec(),
      uptimeSec: Math.floor(process.uptime()),
      sessions: getRuntimeSessions() + (isRuntimeQuitSaved() ? 0 : 1),
    },
  };
}


/** Id вкладок для валидации ui-state.json (совпадает с src/app/titlebar/tabs.ts). */
const PROFILE_TAB_IDS = [
  "multiide", "omniscout", "webengine", "proxy", "runner",
  "prompts", "history", "profile",
  "kernel", "p2p",
];


// ── Ядро: настройки модулей ─────────────────────────────────────────────────
// Renderer получает только пару get/set; файл, валидация и атомарная запись
// живут в main-процессе (userData/kernel-settings.json).
const kernelSettings = require("../storage/kernelSettings.cjs").createKernelSettingsStore(() =>
  app.getPath("userData")
);


ipcMain.handle("kernel:settings:get", async () => kernelSettings.read());


ipcMain.handle("kernel:settings:set", async (_event, patch) => kernelSettings.write(patch));


// ── UserData backup: one ZIP with everything the app stores ─────────────────
// The renderer only asks for a dialog and gets a summary back; walking,
// packing and unpacking happens here (zip-slip guarded in userDataBackup.cjs).
// A rotating safety copy of the current state is written into
// `<userData>/backups` before anything is overwritten.

function userDataBackupName(prefix) {
  const iso = new Date().toISOString().slice(0, 19);
  const stamp = iso.replace(/[:T]/g, "-");
  return `${prefix}-${stamp}.zip`;
}


ipcMain.handle("userData:export", async () => {
  try {
    let base = "";
    try {
      base = app.getPath("documents");
    } catch {
      base = app.getPath("userData");
    }
    const win = BrowserWindow.getFocusedWindow();
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Резервная копия данных приложения",
      defaultPath: path.join(base, userDataBackupName("composevc-userdata")),
      filters: [{ name: "ZIP", extensions: ["zip"] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    let outPath = String(picked.filePath);
    if (!/\.zip$/i.test(outPath)) outPath = `${outPath}.zip`;
    const result = await userDataBackup.exportUserData(app.getPath("userData"), {
      outPath,
      appVersion: app.getVersion(),
    });
    return { ok: true, canceled: false, ...result };
  } catch (error) {
    return { ok: false, error: error?.message ? String(error.message) : String(error) };
  }
});


ipcMain.handle("userData:import", async () => {
  try {
    const win = BrowserWindow.getFocusedWindow();
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Импорт данных приложения",
      properties: ["openFile"],
      filters: [
        { name: "ZIP", extensions: ["zip"] },
        { name: "Все файлы", extensions: ["*"] },
      ],
    });
    if (picked.canceled || !picked.filePaths?.length) return { ok: false, canceled: true };
    const result = await userDataBackup.importUserData(app.getPath("userData"), {
      zipPath: picked.filePaths[0],
    });
    return { ok: true, canceled: false, ...result };
  } catch (error) {
    return { ok: false, error: error?.message ? String(error.message) : String(error) };
  }
});


// Imported data is read at start-up, so the UI offers a real restart.
ipcMain.handle("app:relaunch", async () => {
  setTimeout(() => {
    app.relaunch();
    app.exit(0);
  }, 150);
  return { ok: true };
});


// ── Setup: runtime/toolchain installer (Setup tab) ─────────────────────────
// Everything is driven by electron/setup/*; the renderer never touches child_process
// or the filesystem. Errors are returned as { ok:false, error } so an invoke()
// rejection never reaches the UI as an unreadable string.

function setupUserData() {
  return app.getPath("userData");
}
module.exports = { legacyUsageSnapshot, PROFILE_TAB_IDS, kernelSettings, userDataBackupName, setupUserData };
