const { store } = require("./00-requires.cjs");
const { state, queues, runners, running } = require("./poll-ms.cjs");
const { emitRunners, releaseRunState } = require("./duration-ms-of.cjs");
const { acquireSlot, releaseSlot } = require("./summarize-text.cjs");
const { executeRunnerRun } = require("./execute-runner-run.cjs");


function drainQueue(runnerId) {
  const queue = queues.get(runnerId) || [];
  if (!queue.length) return;
  const runner = runners.get(runnerId);
  if (!runner) {
    queues.delete(runnerId);
    return;
  }
  if (runner.enabled === false) {
    queues.delete(runnerId);
    return;
  }
  const next = queue.shift();
  if (queue.length) {
    queues.set(runnerId, queue);
  } else {
    queues.delete(runnerId);
  }
  emitRunners();
  void runRunner(runnerId, {
    manual: true,
    message: next.message || null,
    trigger: "queued",
  }).catch((error) => {
    console.error("[runnerEngine] queued run failed", runnerId, error?.message || error);
  });
}


async function runRunner(runnerId, opts = {}) {
  if (!state.started) return { ok: false, error: "runner engine not started" };
  // M2: recovery идёт при инициализации — до её конца запуски не принимаются.
  if (state.initializing) return { ok: false, error: "runner engine starting" };
  const runner = runners.get(runnerId);
  if (!runner) return { ok: false, error: "runner not found" };
  if (running.has(runnerId)) {
    const queue = queues.get(runnerId) || [];
    queue.push({
      message: opts.message ? String(opts.message).trim() : null,
      at: Date.now(),
    });
    queues.set(runnerId, queue);
    emitRunners();
    return { ok: true, queued: true, reason: "already_running" };
  }
  if (runner.enabled === false && opts.manual !== true) {
    return { ok: false, error: "disabled" };
  }
  const trigger = String(opts.trigger || (opts.manual ? "manual" : "interval"));
  const message = opts.message ? String(opts.message).trim() : null;
  const abortController = new AbortController();
  running.set(runnerId, {
    reportId: null,
    abortController,
    startedAt: Date.now(),
    trigger,
    message,
    pending: true,
  });
  await acquireSlot();
  try {
    if (abortController.signal.aborted) {
      running.delete(runnerId);
      return { ok: false, error: "stopped" };
    }
    const result = await executeRunnerRun(runnerId, {
      manual: opts.manual !== false,
      message,
      trigger,
    });
    return result;
  } finally {
    // Страховка: если executeRunnerRun упал между стартом и финалом, состояние
    // рана всё равно снимается, иначе отчёт навсегда останется «running» в этом процессе.
    if (running.has(runnerId)) releaseRunState(runnerId);
    releaseSlot();
    drainQueue(runnerId);
  }
}


/* ------------------------------------------------------------------ *
 * Отчёты: список по индексу `_index.json` (M9/M11), скрытие (M8),
 * восстановление зависших ранов после рестарта (M2).
 *
 * `_index.json` — производные данные: его единственный писатель — runnerStore.cjs
 * (`writeReportFile` обновляет запись сам, `pruneReports` чистит индекс синхронно).
 * Движок читает индекс через `store.readReportIndex` и никогда не пишет файлы
 * отчётов напрямую — только через store (атомарно, с .bak и READ_ONLY-защитой).
 * ------------------------------------------------------------------ */

/** M9/7.3: каталоги `reports/<runnerId>/` — включая отчёты без задачи. */
async function listReportOwnerIds() {
  return store.listReportDirs();
}
module.exports = { drainQueue, runRunner, listReportOwnerIds };
