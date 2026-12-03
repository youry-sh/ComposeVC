const { engine, store } = require("./00-requires.cjs");


async function evictRunnerFromEngine(id) {
  try {
    const result = await engine.deleteRunner(id);
    if (result && result.ok === false && String(result.error || "") !== "not found") {
      return { ok: false, error: String(result.error || "неизвестная ошибка") };
    }
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error && error.message ? String(error.message) : String(error) };
  }
}


/**
 * Движок держит задачи в памяти; после восстановления из корзины нужен его перечитывающий
 * вызов. Имя экспорта — зона движка, поэтому ищем известные варианты динамически.
 */
async function reloadEngine() {
  const candidates = ["reload", "reloadAll", "reloadRunners", "loadAll"];
  for (const name of candidates) {
    if (typeof engine[name] !== "function") continue;
    try {
      await engine[name]();
      return { reloaded: true, via: name };
    } catch (error) {
      return { reloaded: false, via: name, error: error && error.message ? String(error.message) : String(error) };
    }
  }
  return { reloaded: false, via: null };
}


/**
 * D3: запись пролежала в корзине, поэтому `nextRunAt` мог остаться в прошлом — тик берёт
 * задачи с `due <= now` и стартовал бы её сразу после «Восстановить».
 * Расписание приводится в безопасное состояние существующей логикой движка:
 *  1) пересчёт от текущего времени через `engine.updateRunner(id, {})` (внутри —
 *     `computeNextRun`; тот же путь, которым пересчитывает расписание `reload()`);
 *  2) если пересчитать нельзя (движок не держит задачу, файл read-only) — `nextRunAt: null`
 *     на диске: тик пропускает задачи без срока, срок пересчитается при следующем reload.
 * Новая логика расписания здесь не вводится; отчёт уходит в `details.scheduleReset`.
 */
async function normalizeRestoredSchedule(id, reload = null) {
  const readState = async () => {
    const record = await Promise.resolve()
      .then(() => store.readRunnerFile(id))
      .catch(() => null);
    const value = record ? Number(record.nextRunAt) : NaN;
    return { record, nextRunAt: Number.isFinite(value) && value > 0 ? value : null };
  };
  const isOverdue = (state) =>
    Boolean(state.record) &&
    state.record.enabled !== false &&
    state.nextRunAt != null &&
    state.nextRunAt <= Date.now();

  const before = await readState();
  if (!isOverdue(before)) {
    return {
      scheduleReset: false,
      changed: false,
      previousNextRunAt: before.nextRunAt,
      nextRunAt: before.nextRunAt,
      via: reload && reload.reloaded ? "engine.reload" : null,
      warning: null,
    };
  }

  // 1) Штатный пересчёт расписания (computeNextRun от текущего момента) + запись файла.
  try {
    await engine.updateRunner(id, {});
  } catch {
    /* движок не держит задачу или файл защищён от записи — переходим к обнулению */
  }
  const recomputed = await readState();
  if (!isOverdue(recomputed)) {
    return {
      scheduleReset: false,
      changed: true,
      previousNextRunAt: before.nextRunAt,
      nextRunAt: recomputed.nextRunAt,
      via: "engine.updateRunner",
      warning: null,
    };
  }

  // 2) Пересчитать нельзя — обнуляем срок, чтобы тик не стартовал задачу сразу.
  let zeroed = false;
  try {
    await store.writeRunnerFile({ ...recomputed.record, nextRunAt: null });
    zeroed = true;
  } catch {
    zeroed = false;
  }
  return {
    scheduleReset: zeroed,
    changed: true,
    previousNextRunAt: before.nextRunAt,
    nextRunAt: zeroed ? null : recomputed.nextRunAt,
    via: "nextRunAt:null",
    warning: zeroed
      ? null
      : "Не удалось пересчитать расписание восстановленной задачи: срок остался в прошлом. Остановите задачу, если она стартует сразу.",
  };
}
module.exports = { evictRunnerFromEngine, reloadEngine, normalizeRestoredSchedule };
