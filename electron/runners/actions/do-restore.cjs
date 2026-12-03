const { engine, path, store } = require("./00-requires.cjs");
const { fail } = require("./runners-dir-name.cjs");
const { assertSegment, reportsDir, readJsonFile, pathExists } = require("./runners-root.cjs");
const { findTrashEntry, callStore } = require("./require-store-fn.cjs");
const { restoreEntry } = require("./move-runner-to-trash.cjs");
const { reloadEngine, normalizeRestoredSchedule } = require("./evict-runner-from-engine.cjs");
const p14 = require("./notify.cjs");


async function doRestore(input) {
  const entryNameRaw = input.entryName || input.entry || input.entry_name || null;
  const idRaw = input.id || input.runnerId || input.runner_id || null;
  const entryName = entryNameRaw ? assertSegment(entryNameRaw, "entryName") : null;
  const id = idRaw ? assertSegment(idRaw, "id") : null;
  if (!entryName && !id) fail("VALIDATION", "Укажите запись корзины (entryName) или id задачи", { field: "entryName" });

  const entry = await findTrashEntry(entryName || id);
  if (!entry) {
    fail("NOT_FOUND", `В корзине нет задачи «${entryName || id}»`, { entryName, id });
  }
  const restored = await restoreEntry(entry.entryName);
  const reload = await reloadEngine();
  // D3: запись могла пролежать в корзине — расписание приводим в безопасное состояние
  // до того, как UI покажет «Восстановлено» и тик получит шанс стартовать задачу.
  const schedule = await normalizeRestoredSchedule(restored.id, reload);
  const runner = await engine.getRunner(restored.id).catch(() => null);
  p14.notify("runner:changed", { restored: true, id: restored.id });

  const reloadWarning = reload.reloaded
    ? null
    : "Задача восстановлена на диске. Движок перечитает её при следующем запуске приложения.";

  return {
    restored: true,
    id: restored.id,
    name: restored.name,
    entryName: restored.entryName,
    viaStore: true,
    reportCount: restored.reportCount,
    reportFiles: restored.reportFiles,
    engineReloaded: reload.reloaded,
    runner,
    nextRunAt: schedule.nextRunAt,
    scheduleReset: schedule.scheduleReset,
    details: {
      scheduleReset: schedule.scheduleReset,
      scheduleChanged: schedule.changed,
      previousNextRunAt: schedule.previousNextRunAt,
      scheduleVia: schedule.via,
    },
    message: "Задача восстановлена",
    warning: [reloadWarning, schedule.warning].filter(Boolean).join(" ") || null,
  };
}


async function doReportVisibility(input, hidden) {
  const runnerId = assertSegment(input.runnerId || input.runner_id || input.id, "runnerId");
  const rawReportId = input.reportId || input.report_id || input.id_report || "";
  const reportId = assertSegment(String(rawReportId).trim().replace(/\.json$/i, ""), "reportId");
  const target = path.join(reportsDir(runnerId), `${reportId}.json`);

  const record =
    typeof store.readReportRecord === "function"
      ? await store.readReportRecord(runnerId, reportId)
      : { data: await readJsonFile(target), version: null, readOnly: false };

  if (!record || !record.data) {
    const exists = await pathExists(target);
    if (exists) fail("CORRUPT", "Файл отчёта повреждён и не может быть изменён", { runnerId, reportId });
    fail("NOT_FOUND", "Отчёт не найден", { runnerId, reportId });
  }
  if (record.readOnly || Number(record.version) > 2 || Number(record.data.version) > 2) {
    fail("READ_ONLY", "Файл создан более новой версией приложения. Изменения заблокированы.", {
      runnerId,
      reportId,
      version: record.version || record.data.version,
    });
  }

  const report = record.data;
  const current = report.hidden === true;
  if (current === hidden) {
    return {
      id: reportId,
      runnerId,
      hidden: current,
      changed: false,
      alreadyHidden: hidden,
      alreadyVisible: !hidden,
      message: hidden ? "Отчёт уже скрыт" : "Отчёт уже виден",
    };
  }

  // M8/M11: единственный путь записи тела отчёта — store.writeReportFile. Он сам ставит
  // version:2, делает `.bak` для legacy/повреждённого файла, проверяет READ_ONLY и обновляет
  // `_index.json` (upsert под локом store). Собственных чтений/перезаписей индекса здесь нет.
  //
  // Адрес файла = каталог, из которого отчёт прочитан: store выводит путь из полей тела,
  // поэтому `runnerId` и `id` приводятся к адресу чтения. Иначе отчёт с чужим runnerId
  // уехал бы в каталог владельца (M9: файл не переносим), а id, не совпадающий с именем
  // файла, создал бы вторую копию отчёта.
  const next = { ...report, id: reportId, runnerId, hidden };
  await callStore("writeReportFile", [next], "Не удалось изменить видимость отчёта", { runnerId, reportId });
  p14.notify("runner:report-changed", { hidden, runnerId, reportId, changed: true });

  return {
    id: reportId,
    runnerId,
    hidden,
    changed: true,
    alreadyHidden: hidden,
    alreadyVisible: !hidden,
    message: hidden ? "Отчёт скрыт" : "Отчёт снова виден",
  };
}


/* ------------------------------------------------------------------ *
 * Необязательный канал оповещения (main передаёт его в init; движок сам
 * эмитит события только для ранов и удаления — restore/hide нужен хинт).
 * ------------------------------------------------------------------ */

let notifyDelegate = null;
function setNotifyDelegate(fn) {
  notifyDelegate = typeof fn === "function" ? fn : null;
}
function getNotifyDelegate() {
  return notifyDelegate;
}
exports.doRestore = doRestore;
exports.doReportVisibility = doReportVisibility;
exports.setNotifyDelegate = setNotifyDelegate;
exports.getNotifyDelegate = getNotifyDelegate;
