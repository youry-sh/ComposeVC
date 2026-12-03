const { path, engine } = require("./00-requires.cjs");
const { fail } = require("./runners-dir-name.cjs");
const { isUsableSegment, trashRoot, assertSegment, runnersRoot, pathExists, countFilesRecursive, reportsDir } = require("./runners-root.cjs");
const { callStore, findTrashEntry } = require("./require-store-fn.cjs");


/* ------------------------------------------------------------------ *
 * Корзина: перенос / восстановление (store.moveRunnerToTrash / restoreRunnerFromTrash)
 * ------------------------------------------------------------------ */

async function moveRunnerToTrash(id) {
  const runnerId = String(id == null ? "" : id).trim();
  if (!runnerId) fail("VALIDATION", "Не указан обязательный параметр: id", { field: "id" });
  // Защита от гонки: проверка в doRemove могла устареть, пока считались файлы. Ран,
  // стартовавший в этом окне, писал бы в основной каталог, а `reports/<id>/` уже уехал бы
  // в корзину — restore вернул бы неполный набор (M7/A7). Проверяем прямо перед переносом.
  assertRunnerIdleForRemoval(runnerId, null);
  const result = await callStore("moveRunnerToTrash", [runnerId], "Не удалось переместить задачу в корзину", { id: runnerId });
  const entryName = String((result && result.entryName) || "");
  if (!isUsableSegment(entryName)) {
    fail("IO", "Корзина не вернула запись после переноса", { id: runnerId, entryName: entryName || null });
  }
  return {
    entryName,
    dir: path.join(trashRoot(), entryName),
    deletedAt: Number(result && result.deletedAt) || Date.now(),
    reportCount: Number(result && result.reportCount) || 0,
  };
}


/**
 * Возврат записи корзины в живые каталоги через store.restoreRunnerFromTrash.
 * Конфликт по id проверяется ДО любых изменений — данные в корзине не теряются (D5).
 */
async function restoreEntry(entryName) {
  const key = assertSegment(entryName, "entryName");
  const entry = await findTrashEntry(key);
  if (!entry) fail("NOT_FOUND", `В корзине нет записи «${key}»`, { entryName: key });
  const id = entry.id ? assertSegment(entry.id, "id") : null;
  if (!id) fail("CORRUPT", `Файл задачи в корзине повреждён (${key}); данные не удалены`, { entryName: key });

  const target = path.join(runnersRoot(), `${id}.json`);
  if (await pathExists(target)) {
    fail(
      "CONFLICT",
      `Нельзя восстановить: id занят (${id}). Данные в корзине сохранены — удалите существующую задачу или повторите позже.`,
      { id, entryName: entry.entryName }
    );
  }

  const result = await callStore(
    "restoreRunnerFromTrash",
    [entry.entryName],
    "Не удалось восстановить задачу",
    { id, entryName: entry.entryName }
  );
  if (!(await pathExists(target))) {
    fail("IO", `Не удалось восстановить задачу «${entry.name || id}»; данные в корзине сохранены`, {
      id,
      entryName: entry.entryName,
    });
  }
  return {
    id,
    name: (result && result.record && result.record.name) || entry.name || null,
    entryName: entry.entryName,
    reportCount: Number(result && result.reportCount) || entry.reportCount || 0,
    reportFiles: await countFilesRecursive(reportsDir(id)),
  };
}


async function rollbackTrashEntry(id, move) {
  try {
    const entryName = move && move.entryName ? move.entryName : "";
    if (!entryName) return false;
    await restoreEntry(entryName);
    return true;
  } catch {
    return false;
  }
}


/* ------------------------------------------------------------------ *
 * Движок: наблюдение и служебные вызовы
 * ------------------------------------------------------------------ */

function findActiveRun(runnerId) {
  try {
    const list = typeof engine.getRunning === "function" ? engine.getRunning() : null;
    if (Array.isArray(list)) {
      return list.find((entry) => entry && entry.runnerId === runnerId) || null;
    }
  } catch {
    /* движок ещё не стартовал — активных ранов нет */
  }
  return null;
}


/**
 * BUSY до любых перемещений/удалений: удаление работающего раннера уносит `reports/<id>/`,
 * а завершающийся ран пишет в основной каталог — restore вернул бы неполный набор (M7/A7).
 * `findActiveRun` — авторитет «ран жив» в этом процессе, `runner.running` — снимок движка.
 * Данные при отказе не трогаются: функция вызывается до переноса/удаления.
 */
function assertRunnerIdleForRemoval(id, runner = null) {
  const runnerId = String(id || (runner && runner.id) || "").trim();
  const active = findActiveRun(runnerId);
  if (!active && !(runner && runner.running === true)) return null;
  fail("BUSY", "Раннер выполняется. Остановите его перед удалением.", {
    id: runnerId || null,
    name: (runner && runner.name) || null,
    reportId: (active && active.reportId) || (runner && runner.lastReportId) || null,
  });
}
module.exports = { moveRunnerToTrash, restoreEntry, rollbackTrashEntry, findActiveRun, assertRunnerIdleForRemoval };
