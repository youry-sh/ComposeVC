const { guard, withInflight, holdInflight, releaseInflight, fail, RunnerActionError } = require("./runners-dir-name.cjs");
const { isHardDeleteRequest, firstNonEmptyString } = require("./runners-root.cjs");
const { locateTrashEntryForHardDelete, trashCandidates } = require("./locate-trash-entry-for-hard-delete.cjs");
const { findActiveRun, assertRunnerIdleForRemoval } = require("./move-runner-to-trash.cjs");
const { argsToInput } = require("./list-models.cjs");
const { resolveRunner, resolveRunnerForRemoval } = require("./report-key-part.cjs");
const { doCreate, doUpdate, activeRunPayload } = require("./build-update-patch.cjs");
const { doRun, doStop } = require("./do-run.cjs");
const { doRemove } = require("./do-remove.cjs");
const p05 = require("./do-hard-delete-trash-entry.cjs");
const p13 = require("./do-restore.cjs");


function notify(channel, payload) {
  const delegate = p13.getNotifyDelegate?.();
  if (typeof delegate !== "function") return;
  try {
    delegate(channel, payload);
  } catch {
    /* оповещение не должно ломать само действие */
  }
}


/* ------------------------------------------------------------------ *
 * Публичный API
 * ------------------------------------------------------------------ */

/** create — payload нормализуется один раз на границе (алиасы, триггер, maxRetries, пути). */
async function create(input = {}, context = {}) {
  const createContext = context && typeof context === "object" && !Array.isArray(context) ? context : {};
  return guard(() => withInflight("create", () => doCreate(argsToInput(input), createContext)));
}


async function update(input = {}, extra) {
  return guard(() => doUpdate(argsToInput(input, extra)));
}


/** run — второй вызов для активного id не создаёт второй ран, а отдаёт текущий runId. */
async function run(input = {}, extra = {}) {
  return guard(async () => {
    const payload = argsToInput(input, extra);
    const runner = await resolveRunner(payload);
    const active = findActiveRun(runner.id);
    if (active || runner.running) return activeRunPayload(runner, active, { deduped: false });
    const key = `run:${runner.id}`;
    if (!holdInflight(key)) {
      const current = findActiveRun(runner.id);
      return activeRunPayload(runner, current, { deduped: true });
    }
    try {
      const again = findActiveRun(runner.id);
      if (again) return activeRunPayload(runner, again, { deduped: true });
      return await doRun(runner, payload);
    } finally {
      releaseInflight(key);
    }
  });
}


async function stop(input = {}) {
  return guard(async () => {
    const runner = await resolveRunner(argsToInput(input));
    return withInflight(`stop:${runner.id}`, () => doStop(runner));
  });
}


/**
 * delete/remove — два адресных пространства:
 *  - `{hard:true, entryName}` | `{hard:true, id}` — сначала запись корзины (самая свежая
 *    при совпадении нескольких), удаляется через store.hardDeleteTrashEntry;
 *  - иначе (и всегда для soft) — установленная задача: id/имя, soft в корзину или hard с диска.
 * Ключ in-flight считается по адресу, поэтому повторный клик не запускает второе удаление.
 */
async function remove(input = {}, options) {
  return guard(async () => {
    const payload = argsToInput(input, options);
    if (isHardDeleteRequest(payload)) {
      const located = await locateTrashEntryForHardDelete(payload);
      if (located.entry) {
        return withInflight(`delete-trash:${located.entry.entryName}`, () => p05.doHardDeleteTrashEntry(located));
      }
      if (located.requestedEntryName) {
        // entryName — адрес именно записи корзины; искать его среди установленных задач нельзя.
        fail("NOT_FOUND", `В корзине нет записи «${located.requestedEntryName}»`, {
          entryName: located.requestedEntryName,
          candidates: [],
        });
      }
    }
    let runner;
    try {
      runner = await resolveRunnerForRemoval(payload);
    } catch (error) {
      // Подсказка для устаревшей строки UI: задача уже в корзине — soft-удалять нечего.
      // Для hard-запроса корзину уже проверили выше, второй поиск не нужен.
      if (!isHardDeleteRequest(payload) && error instanceof RunnerActionError && error.code === "NOT_FOUND") {
        const trashed = await locateTrashEntryForHardDelete({
          id: firstNonEmptyString(payload.id, payload.runnerId, payload.runner_id, payload.runner),
        }).catch(() => null);
        if (trashed && trashed.entry) {
          fail(
            "CONFLICT",
            `Задача уже удалена и лежит в корзине (запись «${trashed.entry.entryName}»). Восстановите её или удалите запись безвозвратно.`,
            {
              id: trashed.entry.id || null,
              entryName: trashed.entry.entryName,
              candidates: trashCandidates(trashed.candidates),
            }
          );
        }
      }
      throw error;
    }
    // Быстрый отказ на входе в remove: работающий раннер не удаляем ни soft, ни hard —
    // его `reports/<id>/` уехал бы в корзину. doRemove() и moveRunnerToTrash() повторяют
    // проверку: между вызовами состояние могло измениться (тик/ручной запуск).
    assertRunnerIdleForRemoval(runner.id, runner);
    return withInflight(`delete:${runner.id}`, () => doRemove(payload));
  });
}
exports.notify = notify;
exports.create = create;
exports.update = update;
exports.run = run;
exports.stop = stop;
exports.remove = remove;
