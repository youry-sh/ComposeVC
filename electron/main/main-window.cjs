const { ipcMain, runnerActions, runnerEngine } = require("./00-requires.cjs");
const { runnerActionReply } = require("./runner-action-reply.cjs");


ipcMain.handle("runner:run", async (_event, id, opts = {}) => {
  try {
    // Повторный запуск активной задачи не создаёт второй ран (7.5) — это решает сервис.
    return runnerActionReply(await runnerActions.run(id, opts || {}), "Не удалось запустить задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:stop", async (_event, id) => {
  try {
    return runnerActionReply(await runnerActions.stop(id), "Не удалось остановить задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:reports:list", async (_event, opts = {}) => {
  try {
    const reports = await runnerEngine.listRunnerReports(opts || {});
    return { ok: true, reports };
  } catch (error) {
    return { ok: false, error: error?.message || String(error), reports: [] };
  }
});


ipcMain.handle("runner:reports:get", async (_event, runnerId, reportId) => {
  try {
    const report = await runnerEngine.getRunnerReport(runnerId, reportId);
    if (!report) return { ok: false, error: "not found" };
    return { ok: true, report };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:reports:delete", async (_event, runnerId, reportId) => {
  try {
    // M8: удаление отчёта = скрытие (`hidden:true`), файл на диске остаётся.
    return runnerActionReply(await runnerActions.hideReport(runnerId, reportId), "Не удалось скрыть отчёт");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


// ── Runner v1: корзина / восстановление / видимость отчётов / логи (аддитивные каналы) ──

ipcMain.handle("runner:trash:list", async () => {
  try {
    return runnerActionReply(await runnerActions.listTrash(), "Не удалось прочитать корзину");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:restore", async (_event, id) => {
  try {
    // Принимает id задачи или имя записи корзины (`<id>-<ts>`); занятый id → отказ (D5).
    return runnerActionReply(await runnerActions.restore(id), "Не удалось восстановить задачу");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:reports:hide", async (_event, runnerId, reportId) => {
  try {
    return runnerActionReply(await runnerActions.hideReport(runnerId, reportId), "Не удалось скрыть отчёт");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:reports:unhide", async (_event, runnerId, reportId) => {
  try {
    return runnerActionReply(await runnerActions.unhideReport(runnerId, reportId), "Не удалось показать отчёт");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


ipcMain.handle("runner:openLogs", async () => {
  try {
    // D8: открывает `userData/runners` системным менеджером; абсолютный путь наружу не отдаётся.
    return runnerActionReply(await runnerActions.openLogs(), "Не удалось открыть папку логов");
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
});


let mainWindow = null;


function getMainSender() {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
}


// The window reference is mutable state owned here. createWindow() used to
// assign an imported copy, which threw and left getMainSender() permanently
// null; callers must go through these accessors.
function getMainWindow() {
  return mainWindow;
}


function setMainWindow(win) {
  mainWindow = win || null;
  return mainWindow;
}


const PROGRESS_FLUSH_MS = 50;
module.exports = { mainWindow, getMainWindow, setMainWindow, getMainSender, PROGRESS_FLUSH_MS };
