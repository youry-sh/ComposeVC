const { path, store, fs } = require("./00-requires.cjs");
const { fail, TRASH_TTL_DAYS } = require("./runners-dir-name.cjs");
const { isHardDeleteRequest, countFilesRecursive, reportsDir, runnersRoot, pathExists } = require("./runners-root.cjs");
const { assertRunnerIdleForRemoval, moveRunnerToTrash, findActiveRun, rollbackTrashEntry } = require("./move-runner-to-trash.cjs");
const { evictRunnerFromEngine } = require("./evict-runner-from-engine.cjs");
const { resolveRunnerForRemoval } = require("./report-key-part.cjs");


/**
 * Удаление установленной задачи: soft в корзину или hard безвозвратно.
 * Записи корзины сюда не попадают — их адресацию разбирает remove() до вызова.
 */
async function doRemove(input) {
  const hard = isHardDeleteRequest(input);
  const runner = await resolveRunnerForRemoval(input);
  const id = runner.id;
  // До любых перемещений/удалений: работающий раннер не удаляем — его `reports/<id>/`
  // уехал бы в корзину, а завершающийся ран писал бы в основной каталог (M7/A7).
  assertRunnerIdleForRemoval(id, runner);

  const reportFiles = await countFilesRecursive(reportsDir(id));

  if (hard) {
    // Повторная проверка прямо перед evict: engine.deleteRunner прерывает ран, поэтому
    // стартовавший в окне подсчёта ран должен отменить удаление, а не быть оборванным.
    assertRunnerIdleForRemoval(id, null);
    const deleted = await evictRunnerFromEngine(id);
    if (!deleted.ok) fail("IO", `Не удалось удалить задачу: ${deleted.error}`, { id });
    // Движок мог не знать задачу и не тронуть файл — физическое удаление доводим сами.
    const runnerFile = path.join(runnersRoot(), `${id}.json`);
    if (await pathExists(runnerFile)) {
      const removedFile = await store.deleteRunnerFile(id);
      if (!removedFile && (await pathExists(runnerFile))) {
        fail("IO", "Не удалось удалить файл задачи", { id });
      }
    }
    try {
      await fs.promises.rm(reportsDir(id), { recursive: true, force: true });
    } catch (error) {
      fail("IO", `Не удалось удалить отчёты задачи: ${error && error.message ? error.message : String(error)}`, {
        id,
      });
    }
    return {
      deleted: true,
      hard: true,
      soft: false,
      fromTrash: false,
      entryName: null,
      id,
      name: runner.name || null,
      reportFiles,
      trash: null,
      message: "Удалён без возможности восстановления",
    };
  }

  const expected = reportFiles + 1;
  const move = await moveRunnerToTrash(id);
  // Окно между проверкой и переносом: если ран всё-таки стартовал, возвращаем запись из
  // корзины и отказываем — иначе завершающийся ран остался бы без своих отчётов.
  if (findActiveRun(id)) {
    const rolledBack = await rollbackTrashEntry(id, move);
    fail("BUSY", "Раннер выполняется. Остановите его перед удалением.", {
      id,
      name: runner.name || null,
      entryName: move.entryName,
      rolledBack,
    });
  }
  const actual = await countFilesRecursive(move.dir);
  if (actual !== expected) {
    const rolledBack = await rollbackTrashEntry(id, move);
    fail(
      "IO",
      `Не удалось удалить «${runner.name || id}»: число файлов в корзине (${actual}) не совпало с ожидаемым (${expected}). ${
        rolledBack ? "Изменения отменены." : "Откат не удался — данные остались в корзине."
      }`,
      { id, expected, actual, rolledBack, entryName: move.entryName }
    );
  }

  const evicted = await evictRunnerFromEngine(id);
  if (!evicted.ok) {
    const rolledBack = await rollbackTrashEntry(id, move);
    fail(
      "IO",
      `Не удалось убрать задачу из движка: ${evicted.error}. ${
        rolledBack ? "Изменения отменены." : "Данные остались в корзине."
      }`,
      { id, rolledBack, entryName: move.entryName }
    );
  }

  return {
    deleted: true,
    hard: false,
    soft: true,
    fromTrash: false,
    entryName: move.entryName,
    id,
    name: runner.name || null,
    reportFiles,
    trash: { entryName: move.entryName, files: actual, ttlDays: TRASH_TTL_DAYS },
    message: "Удалён. Отчёты сохранятся 30 дней",
  };
}
module.exports = { doRemove };
