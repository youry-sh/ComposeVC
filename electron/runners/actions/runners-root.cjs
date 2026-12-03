const { store, path, fs } = require("./00-requires.cjs");
const { fail, TRASH_DIR_NAME, REPORTS_DIR_NAME, SEGMENT_PATTERN } = require("./runners-dir-name.cjs");


/* ------------------------------------------------------------------ *
 * Пути и ФС-примитивы
 * ------------------------------------------------------------------ */

function runnersRoot() {
  try {
    return store.runnersRoot();
  } catch (error) {
    fail("UNAVAILABLE", "Хранилище раннера не инициализировано", {
      cause: error && error.message ? String(error.message) : String(error),
    });
  }
}


function trashRoot() {
  if (typeof store.trashRoot === "function") {
    try {
      return store.trashRoot();
    } catch {
      /* store ещё не стартовал — путь ниже вычислит сам */
    }
  }
  return path.join(runnersRoot(), TRASH_DIR_NAME);
}


function reportsRoot() {
  return path.join(runnersRoot(), REPORTS_DIR_NAME);
}


function reportsDir(runnerId) {
  return path.join(reportsRoot(), assertSegment(runnerId, "runnerId"));
}


function assertSegment(value, label) {
  const raw = String(value == null ? "" : value).trim();
  if (!raw) fail("VALIDATION", `Не указан обязательный параметр: ${label}`, { field: label });
  if (!SEGMENT_PATTERN.test(raw) || raw.includes("..") || raw.includes("/") || raw.includes("\\")) {
    fail("VALIDATION", `Некорректное значение параметра ${label}`, { field: label, value: raw });
  }
  return raw;
}


/** Первое непустое строковое значение из набора алиасов входа. */
function firstNonEmptyString(...values) {
  for (const value of values) {
    if (value == null) continue;
    const text = String(value).trim();
    if (text) return text;
  }
  return null;
}


/** `{hard:true}` | `{hardDelete:true}` | `{hard_delete:true}` — безвозвратное удаление. */
function isHardDeleteRequest(input = {}) {
  const source = input && typeof input === "object" ? input : {};
  return source.hard === true || source.hardDelete === true || source.hard_delete === true;
}


function isUsableSegment(value) {
  const raw = String(value == null ? "" : value).trim();
  return Boolean(raw) && SEGMENT_PATTERN.test(raw) && !raw.includes("..");
}


function normalizeRootPath(value) {
  if (value == null) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  return path.resolve(raw);
}


async function pathExists(target) {
  try {
    await fs.promises.access(target);
    return true;
  } catch {
    return false;
  }
}


async function countFilesRecursive(dir) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    total += entry.isDirectory() ? await countFilesRecursive(path.join(dir, entry.name)) : 1;
  }
  return total;
}


/** Чтение JSON без исключений. Запись — только через store (M11: единственный писатель). */
async function readJsonFile(target) {
  try {
    return JSON.parse(await fs.promises.readFile(target, "utf8"));
  } catch {
    return null;
  }
}
module.exports = { runnersRoot, trashRoot, reportsRoot, reportsDir, assertSegment, firstNonEmptyString, isHardDeleteRequest, isUsableSegment, normalizeRootPath, pathExists, countFilesRecursive, readJsonFile };
