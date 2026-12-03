const { fs } = require("./00-requires.cjs");
const { guard, fail, withInflight, TRASH_TTL_DAYS, DAY_MS, RUNNERS_DIR_NAME } = require("./runners-dir-name.cjs");
const { runnersRoot } = require("./runners-root.cjs");
const { listTrashEntries } = require("./require-store-fn.cjs");
const { argsToInput, reportArgs } = require("./list-models.cjs");
const { reportKeyPart } = require("./report-key-part.cjs");
const { doRestore, doReportVisibility } = require("./do-restore.cjs");


async function restore(input = {}, entryOrId) {
  return guard(async () => {
    const payload = argsToInput(input, typeof entryOrId === "string" ? { entryName: entryOrId } : entryOrId);
    const entryNameRaw = payload.entryName || payload.entry || payload.entry_name || null;
    const idRaw = payload.id || payload.runnerId || payload.runner_id || null;
    const key = `restore:${String(idRaw || entryNameRaw || "").trim()}`;
    if (!String(idRaw || entryNameRaw || "").trim()) {
      fail("VALIDATION", "Укажите запись корзины (entryName) или id задачи", { field: "entryName" });
    }
    return withInflight(key, () => doRestore(payload));
  });
}


/** hideReport(runnerId, reportId) | hideReport({runnerId, reportId}) */
async function hideReport(input = {}, reportIdArg) {
  return guard(async () => {
    const payload = reportArgs(input, reportIdArg);
    const reportId = reportKeyPart(payload);
    return withInflight(`hide-report:${reportId || "unknown"}`, () => doReportVisibility(payload, true));
  });
}


async function unhideReport(input = {}, reportIdArg) {
  return guard(async () => {
    const payload = reportArgs(input, reportIdArg);
    const reportId = reportKeyPart(payload);
    return withInflight(`hide-report:${reportId || "unknown"}`, () => doReportVisibility(payload, false));
  });
}


async function listTrash() {
  return guard(async () => {
    const entries = await listTrashEntries();
    const ttlMs = TRASH_TTL_DAYS * DAY_MS;
    return {
      count: entries.length,
      ttlDays: TRASH_TTL_DAYS,
      // entryName есть в каждом элементе: он — единственный адрес для restore/hard-delete.
      entries: entries.map((entry) => ({
        entryName: entry.entryName,
        id: entry.id || null,
        name: entry.name || entry.id || entry.entryName,
        deletedAt: entry.deletedAt,
        expiresAt: entry.deletedAt ? entry.deletedAt + ttlMs : null,
        reportCount: entry.reportCount,
        restorable: Boolean(entry.id),
      })),
    };
  });
}


let openPathDelegate = null;


function setOpenPathDelegate(fn) {
  openPathDelegate = typeof fn === "function" ? fn : null;
}


async function resolveOpenPath() {
  if (typeof openPathDelegate === "function") return openPathDelegate;
  try {
    const electron = require("electron");
    if (
      electron &&
      typeof electron === "object" &&
      electron.shell &&
      typeof electron.shell.openPath === "function"
    ) {
      return (target) => electron.shell.openPath(target);
    }
  } catch {
    /* не внутри Electron — полагаемся на делегат из init() */
  }
  return null;
}


/** D8: открыть папку данных раннера системным менеджером; абсолютный путь наружу не отдаётся. */
async function openLogs() {
  return guard(async () => {
    const dir = runnersRoot();
    await fs.promises.mkdir(dir, { recursive: true });
    const opener = await resolveOpenPath();
    if (!opener) {
      fail("UNAVAILABLE", "Не удалось открыть папку логов: файловый менеджер недоступен", null);
    }
    let outcome;
    try {
      outcome = await opener(dir);
    } catch (error) {
      fail("IO", `Не удалось открыть папку логов: ${error && error.message ? error.message : String(error)}`, null);
    }
    if (typeof outcome === "string" && outcome.trim()) {
      fail("IO", `Не удалось открыть папку логов: ${outcome.trim()}`, null);
    }
    if (outcome && outcome.ok === false) {
      fail("IO", `Не удалось открыть папку логов: ${outcome.error || "неизвестная ошибка"}`, null);
    }
    return { opened: true, dirName: RUNNERS_DIR_NAME };
  });
}


/* ------------------------------------------------------------------ *
 * Инициализация: автоочистка корзины старше 30 дней (M7)
 * ------------------------------------------------------------------ */

module.exports = { restore, hideReport, unhideReport, listTrash, setOpenPathDelegate, resolveOpenPath, openLogs };
