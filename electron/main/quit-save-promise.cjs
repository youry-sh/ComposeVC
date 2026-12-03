const { ipcMain, path, fs, app } = require("./00-requires.cjs");


ipcMain.handle("path:move", async (_event, sourcePath, targetFolderPath) => {
  const targetPath = path.join(targetFolderPath, path.basename(sourcePath));
  await fs.promises.rename(sourcePath, targetPath);
  return targetPath;
});


let quitSavePromise = null;


// ── Cumulative app runtime ─────────────────────────────────────────────
// Total time the app has been running across ALL sessions, persisted to
// runtime.json in userData on quit and on a periodic checkpoint. Never
// capped — the counter just keeps accumulating ("до бесконечности").
const RUNTIME_PERSIST_MS = 60 * 1000;

let runtimeBaseSec = 0;

let runtimeSessions = 0;

let runtimeSessionStartMs = Date.now();

let runtimeSaveTimer = null;

let runtimeQuitSaved = false;


function runtimeFilePath() {
  return path.join(app.getPath("userData"), "runtime.json");
}


function loadRuntimeFile() {
  try {
    const raw = fs.readFileSync(runtimeFilePath(), "utf8");
    const data = JSON.parse(raw);
    runtimeBaseSec = Math.max(0, Math.floor(Number(data?.totalSec) || 0));
    runtimeSessions = Math.max(0, Math.floor(Number(data?.sessions) || 0));
  } catch {
    runtimeBaseSec = 0;
    runtimeSessions = 0;
  }
}


function currentTotalRuntimeSec() {
  return runtimeBaseSec + Math.max(0, Math.floor((Date.now() - runtimeSessionStartMs) / 1000));
}


function saveRuntimeFile({ incrementSession = false } = {}) {
  try {
    if (incrementSession) runtimeSessions += 1;
    const payload = {
      totalSec: currentTotalRuntimeSec(),
      sessions: runtimeSessions,
      lastSavedAt: new Date().toISOString(),
    };
    fs.mkdirSync(path.dirname(runtimeFilePath()), { recursive: true });
    fs.writeFileSync(runtimeFilePath(), JSON.stringify(payload, null, 2), "utf8");
  } catch (error) {
    console.error("[runtime] save failed:", error?.message || error);
  }
}


// Mutable state lives in this module. The parts that only CONSUMER it must use
// these functions: exporting the `let` bindings copied them by value, so the
// old `runtimeSaveTimer = setInterval(...)` / `runtimeQuitSaved = true`
// assignments in other parts threw "Assignment to constant variable" at boot
// and on quit.
function startRuntimeSaveTimer() {
  if (runtimeSaveTimer) return runtimeSaveTimer;
  runtimeSaveTimer = setInterval(() => {
    try {
      saveRuntimeFile();
    } catch {
      /* ignore */
    }
  }, RUNTIME_PERSIST_MS);
  return runtimeSaveTimer;
}


function stopRuntimeSaveTimer() {
  if (!runtimeSaveTimer) return;
  clearInterval(runtimeSaveTimer);
  runtimeSaveTimer = null;
}


function isRuntimeQuitSaved() {
  return runtimeQuitSaved;
}


function markRuntimeQuitSaved() {
  runtimeQuitSaved = true;
}


function getRuntimeSessions() {
  return runtimeSessions;
}


function getQuitSavePromise() {
  return quitSavePromise;
}


function setQuitSavePromise(promise) {
  quitSavePromise = promise;
  return quitSavePromise;
}


module.exports = {
  RUNTIME_PERSIST_MS,
  runtimeFilePath,
  loadRuntimeFile,
  currentTotalRuntimeSec,
  saveRuntimeFile,
  startRuntimeSaveTimer,
  stopRuntimeSaveTimer,
  isRuntimeQuitSaved,
  markRuntimeQuitSaved,
  getRuntimeSessions,
  getQuitSavePromise,
  setQuitSavePromise,
};
