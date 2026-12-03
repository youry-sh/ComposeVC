const { path } = require("./00-requires.cjs");
const { fail, TRASH_TTL_DAYS, DAY_MS, RUNNERS_DIR_NAME, TRASH_DIR_NAME } = require("./runners-dir-name.cjs");
const { isUsableSegment, trashRoot, countFilesRecursive, pathExists } = require("./runners-root.cjs");
const { callStore } = require("./require-store-fn.cjs");
const { trashCandidates } = require("./locate-trash-entry-for-hard-delete.cjs");
const p14 = require("./notify.cjs");


/**
 * Безвозвратное удаление записи корзины через store.hardDeleteTrashEntry.
 * Путь всегда собирается из канонического entryName, полученного из store.listTrash(),
 * а не из ввода вызывающего; результат проверяется дважды — по возврату store и по ФС.
 */
async function doHardDeleteTrashEntry({ entry, candidates = [] }) {
  const entryName = String((entry && entry.entryName) || "");
  if (!isUsableSegment(entryName)) {
    fail("CORRUPT", "Запись корзины не имеет корректного имени — удаление невозможно", {
      entryName: entryName || null,
    });
  }
  const id = entry.id ? String(entry.id) : null;
  const dir = path.join(trashRoot(), entryName);
  const files = await countFilesRecursive(dir);

  const removed = await callStore(
    "hardDeleteTrashEntry",
    [entryName],
    "Не удалось удалить запись корзины",
    { entryName, id }
  );

  // Проверка результата: store мог ответить false (записи уже нет) или не тронуть каталог.
  if (await pathExists(dir)) {
    fail("IO", `Не удалось удалить запись корзины «${entryName}»: каталог остался на диске`, {
      entryName,
      id,
      storeResult: removed === true,
    });
  }
  if (removed !== true) {
    fail("NOT_FOUND", `Запись корзины «${entryName}» уже удалена`, { entryName, id });
  }

  p14.notify("runner:changed", { trashEntryRemoved: true, entryName, id });
  return {
    deleted: true,
    hard: true,
    soft: false,
    fromTrash: true,
    entryName,
    id,
    name: entry.name || id || null,
    reportCount: entry.reportCount || 0,
    files,
    trash: null,
    // Неоднозначный адрес: удалена самая свежая запись, остальные перечислены.
    ambiguous: candidates.length > 1,
    details: { candidates: trashCandidates(candidates) },
    message: `Запись корзины «${entry.name || id || entryName}» удалена без возможности восстановления`,
  };
}


/* ------------------------------------------------------------------ *
 * Корзина: очистка старше N дней (store.purgeTrash, M7)
 * ------------------------------------------------------------------ */

/**
 * Очистка корзины старше срока хранения. Единица всегда явная:
 *  - `purgeTrash({maxAgeDays: 30})` | `purgeTrash({maxAgeMs: 30*DAY_MS})` — основной вид;
 *  - `purgeTrash(30)` — обёртка «число = дни» (прежняя сигнатура, ничего не меняет).
 * В store уходит объект `{maxAgeDays}`/`{maxAgeMs}`, поэтому «дни вместо мс» невозможны.
 */
async function purgeTrash(options = { maxAgeDays: TRASH_TTL_DAYS }) {
  const clampDays = (value) => {
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric > 0 ? Math.max(1, Math.min(3650, numeric)) : TRASH_TTL_DAYS;
  };
  const specFromDays = (days) => ({
    storeArg: { maxAgeDays: days },
    maxAgeDays: days,
    maxAgeMs: days * DAY_MS,
    unit: "days",
  });
  const specFromMs = (rawMs) => {
    const numeric = Number(rawMs);
    const ms = Number.isFinite(numeric) && numeric > 0 ? Math.max(DAY_MS, numeric) : TRASH_TTL_DAYS * DAY_MS;
    return { storeArg: { maxAgeMs: ms }, maxAgeDays: ms / DAY_MS, maxAgeMs: ms, unit: "ms" };
  };

  let spec;
  if (options && typeof options === "object" && !Array.isArray(options)) {
    if (options.maxAgeDays != null) spec = specFromDays(clampDays(options.maxAgeDays));
    else if (options.maxAgeMs != null) spec = specFromMs(options.maxAgeMs);
    else spec = specFromDays(TRASH_TTL_DAYS);
  } else {
    // Обёртка для чисел: значение трактуется как дни (0/мусор -> срок по умолчанию).
    spec = specFromDays(clampDays(options));
  }

  const result = await callStore("purgeTrash", [spec.storeArg], "Не удалось очистить корзину", {
    maxAgeDays: spec.maxAgeDays,
    maxAgeMs: spec.maxAgeMs,
    unit: spec.unit,
  });
  return {
    removed: Number(result && (result.removed ?? result.deleted) || 0) || 0,
    kept: Number(result && (result.kept ?? result.remaining) || 0) || 0,
    failed: Number(result && result.failed) || 0,
    maxAgeDays: spec.maxAgeDays,
    maxAgeMs: spec.maxAgeMs,
    maxAgeUnit: spec.unit,
    via: "store",
    root: `${RUNNERS_DIR_NAME}/${TRASH_DIR_NAME}`,
  };
}
exports.doHardDeleteTrashEntry = doHardDeleteTrashEntry;
exports.purgeTrash = purgeTrash;
