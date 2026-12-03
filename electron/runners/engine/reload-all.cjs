const { store } = require("./00-requires.cjs");
const { running, runners, defaultStats, computeNextRun, isReadOnlyRecord } = require("./poll-ms.cjs");
const { emitRunners, publicRunner } = require("./duration-ms-of.cjs");


async function reloadAll() {
  const files = await store.listRunnerFiles();
  /**
   * Живые раны этого процесса (M2/M4). Их объект в памяти — авторитет: на диск
   * `lastStatus:"running"` уходит только на старте рана, поэтому перечитывание
   * файла отдало бы устаревший снимок и потеряло бы in-memory статистику рана.
   * На инициализации `running` пуст → поведение прежнее.
   */
  const liveRunners = new Map();
  for (const [runnerId] of running) {
    const liveRunner = runners.get(runnerId);
    if (liveRunner) liveRunners.set(String(runnerId), liveRunner);
  }
  runners.clear();
  for (const file of files) {
    const id = file.replace(/\.json$/i, "");
    const runner = await store.readRunnerFile(id);
    if (runner && runner.id) {
      runner.stats = { ...defaultStats(), ...(runner.stats || {}) };
      runners.set(runner.id, runner);
    }
  }
  // Живой ран возвращаем в карту тем же экземпляром: финал executeRunnerRun берёт
  // `runners.get(runner.id)` и пишет на диск именно этот объект — подменив его
  // перечитанной копией, завершение рана записало бы чужое состояние.
  let dirty = false;
  for (const [runnerId, liveRunner] of liveRunners) {
    if (!runners.has(runnerId)) continue;
    runners.set(runnerId, liveRunner);
    // Ран мог завершиться прямо во время этого прохода: тогда его финал уже записал
    // в перечитанную (устаревшую) копию `lastStatus:"running"` — вернём на диск живое.
    if (liveRunner.lastStatus !== "running") dirty = true;
  }
  const now = Date.now();
  for (const runner of runners.values()) {
    // Живой ран не нормализуем: не помечаем interrupted, не трогаем nextRunAt
    // (его пересчитает штатный финал рана) и не перезаписываем файл.
    if (running.has(runner.id)) continue;
    if (runner.enabled === false) {
      if (runner.nextRunAt != null) {
        runner.nextRunAt = null;
        dirty = true;
      }
      continue;
    }
    if (runner.lastStatus === "running") {
      // M2: ран не переживает рестарт процесса. Не маскируем состояние под "idle" —
      // честно помечаем прерванным; сами отчёты обработает recoverInterruptedReports()
      // (строго после reloadAll и до приёма запусков).
      runner.lastStatus = "interrupted";
      if (!runner.lastError) runner.lastError = "app restart";
      dirty = true;
    }
    if (!runner.nextRunAt || runner.nextRunAt <= now) {
      runner.nextRunAt = computeNextRun(runner, now);
      dirty = true;
    }
  }
  if (dirty) {
    for (const runner of runners.values()) {
      // M15: файл, созданный более новой версией приложения, не перезаписываем.
      if (isReadOnlyRecord(runner)) continue;
      try {
        await store.writeRunnerFile(runner);
      } catch {
        /* */
      }
    }
  }
  emitRunners();
}


/**
 * Публичное перечитывание состояния движка с диска (имя для `runnerActions.reload`,
 * вызывается после восстановления задачи из корзины). Аддитивный экспорт:
 * поведение = `reloadAll()`, само внутреннее имя сохранено для обратной совместимости.
 *
 * Гарантии при вызове во время инициализации и во время активных ранов:
 *  - `running`, `queues`, `activeRunIds`, `progressSeq` не трогаются — живые раны и seq целы;
 *  - `recoverInterruptedReports()` не вызывается (recovery выполняется только в `start()`);
 *  - живой ран сохраняет свой объект, `lastStatus:"running"` и `nextRunAt`
 *    (см. защиту в `reloadAll`), поэтому его финал пишет на диск верное состояние;
 *  - вызовы сериализуются: два параллельных перечитывания не перемешают карту.
 */
let reloadChain = Promise.resolve();

function reload() {
  const run = reloadChain.then(
    () => reloadAll(),
    () => reloadAll()
  );
  // Сбой одного перечитывания не должен ломать очередь следующих.
  reloadChain = run.catch(() => {});
  return run.then(() => ({ ok: true, count: runners.size }));
}


async function saveRunner(runner) {
  runner.updatedAt = Date.now();
  await store.writeRunnerFile(runner);
  emitRunners();
  return runner;
}


async function listRunners() {
  return Array.from(runners.values())
    .map(publicRunner)
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}


async function getRunner(id) {
  const runner = runners.get(id);
  return publicRunner(runner || null);
}
module.exports = { reloadAll, reloadChain, reload, saveRunner, listRunners, getRunner };
