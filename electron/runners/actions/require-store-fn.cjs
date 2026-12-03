const { store, path } = require("./00-requires.cjs");
const { fail } = require("./runners-dir-name.cjs");
const { isUsableSegment, trashRoot, readJsonFile } = require("./runners-root.cjs");


/* ------------------------------------------------------------------ *
 * Делегирование в store: корзина и индекс — единственная реализация в
 * runnerStore.cjs (M7/M11). Здесь только типизация ошибок и конверты.
 * ------------------------------------------------------------------ */

function requireStoreFn(name) {
  const fn = store ? store[name] : null;
  if (typeof fn !== "function") {
    fail("UNAVAILABLE", `Хранилище раннера не поддерживает ${name}() — действие недоступно`, { fn: name });
  }
  return fn.bind(store);
}


/** Код ошибки store -> код ошибки действия. */
function storeErrorCode(error, fallback = "IO") {
  const raw = String((error && error.code) || "").toUpperCase();
  if (raw === "NOT_FOUND") return "NOT_FOUND";
  if (raw === "CONFLICT") return "CONFLICT";
  if (raw === "INVALID_ID") return "VALIDATION";
  // store.validateEntryName() отвергает непригодный адрес записи корзины.
  if (raw === "INVALID_NAME") return "VALIDATION";
  if (raw === "READ_ONLY") return "READ_ONLY";
  if (raw === "CORRUPT") return "CORRUPT";
  return fallback;
}


/** Вызов store-функции с нормализацией исключений в типизированную ошибку действия. */
async function callStore(name, args, message, details) {
  const fn = requireStoreFn(name);
  try {
    return await fn(...args);
  } catch (error) {
    const code = storeErrorCode(error);
    const cause = error && error.message ? String(error.message) : String(error);
    fail(code, `${message}: ${cause}`, { ...(details || {}), fn: name, cause });
  }
}


/* ------------------------------------------------------------------ *
 * Корзина: чтение записей (единственный источник — store.listTrash)
 * ------------------------------------------------------------------ */

/** Метаданные записи корзины + имя задачи из её файла (только для отображения). */
async function describeTrashEntry(entry) {
  // entryName — обязательное поле адресации в UI: без него запись бесполезна, поэтому
  // берём его из store, а как страховку — из имени каталога записи.
  const candidates = [entry && entry.entryName, entry && entry.dir ? path.basename(String(entry.dir)) : null];
  const entryName = candidates
    .map((value) => String(value == null ? "" : value).trim())
    .find((value) => isUsableSegment(value));
  if (!entryName) return null;
  const id = entry && isUsableSegment(entry.id) ? String(entry.id) : null;
  const dir = path.join(trashRoot(), entryName);
  const raw = id ? await readJsonFile(path.join(dir, `${id}.json`)) : null;
  const deletedAt = Number(entry && entry.deletedAt) || null;
  return {
    entryName,
    dir,
    id,
    name: (raw && raw.name) || null,
    deletedAt,
    reportCount: Number(entry && entry.reportCount) || 0,
    restorable: Boolean(id),
  };
}


async function listTrashEntries() {
  const raw = await callStore("listTrash", [], "Не удалось прочитать корзину");
  const list = Array.isArray(raw) ? raw : [];
  const entries = [];
  for (const item of list) {
    const entry = await describeTrashEntry(item);
    // Запись без пригодного entryName отбрасывается: UI не смог бы её адресовать.
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  return entries;
}


/** Запись корзины по имени или по id задачи (самая свежая). */
async function findTrashEntry(ref) {
  const key = String(ref == null ? "" : ref).trim();
  if (!key) return null;
  const entries = await listTrashEntries();
  const exact = entries.find((entry) => entry.entryName === key);
  if (exact) return exact;
  const matches = entries.filter((entry) => (entry.id && entry.id === key) || entry.entryName.startsWith(`${key}-`));
  return matches.length ? matches[0] : null;
}


/* ------------------------------------------------------------------ *
 * Корзина: адресация записи для безвозвратного удаления
 * ------------------------------------------------------------------ */

/** Хвост имени записи после `<id>-`: метка удаления `Date.now()` и номер попытки store. */
const TRASH_ENTRY_SUFFIX_PATTERN = /^\d{6,}(?:-\d{1,3})?$/;
module.exports = { requireStoreFn, storeErrorCode, callStore, describeTrashEntry, listTrashEntries, findTrashEntry, TRASH_ENTRY_SUFFIX_PATTERN };
