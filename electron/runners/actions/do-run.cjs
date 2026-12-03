const { engine } = require("./00-requires.cjs");
const { fail } = require("./runners-dir-name.cjs");
const { findActiveRun } = require("./move-runner-to-trash.cjs");


async function doRun(runner, input) {
  const message = input && input.message != null ? String(input.message).trim() || null : null;
  const result = await engine.runRunner(runner.id, { manual: true, trigger: "manual", message });
  if (!result) fail("INTERNAL", "Движок не вернул результат запуска", { id: runner.id });
  if (result.ok === false && !result.status && !result.report) {
    const raw = String(result.error || "неизвестная ошибка");
    // Английские подстроки здесь — служебные тексты движка, а не сообщение пользователю.
    if (/not found/i.test(raw)) fail("NOT_FOUND", "Задача не найдена", { id: runner.id });
    if (/not started|starting|initializ/i.test(raw)) {
      fail("UNAVAILABLE", `Движок раннера не готов: ${raw}`, { id: runner.id });
    }
    if (/^stopped$/i.test(raw)) {
      return {
        ok: false,
        runnerId: runner.id,
        runId: null,
        reportId: null,
        status: "stopped",
        queued: false,
        alreadyRunning: false,
        deduped: false,
        report: null,
        runner: (await engine.getRunner(runner.id)) || runner,
        error: null,
        message: "Запуск отменён остановкой",
      };
    }
    fail("INTERNAL", `Не удалось запустить задачу: ${raw}`, { id: runner.id });
  }
  const report = result.report || null;
  const refreshed = await engine.getRunner(runner.id);
  return {
    ok: result.ok !== false,
    runnerId: runner.id,
    runId: (report && report.id) || result.reportId || null,
    reportId: (report && report.id) || result.reportId || null,
    status: result.status || (result.queued ? "queued" : null),
    queued: Boolean(result.queued),
    alreadyRunning: false,
    deduped: false,
    report,
    runner: refreshed || runner,
    error: result.error || null,
  };
}


async function doStop(runner) {
  const active = findActiveRun(runner.id);
  const wasRunning = Boolean(runner.running) || Boolean(active);
  const wasQueued = Boolean(runner.queued);
  const result = await engine.stopRunner(runner.id);
  if (result && result.ok === false) {
    fail("INTERNAL", `Не удалось остановить задачу: ${result.error || "неизвестная ошибка"}`, { id: runner.id });
  }
  return {
    id: runner.id,
    name: runner.name || null,
    stopped: true,
    wasRunning,
    wasQueued,
    runId: (active && active.reportId) || (wasRunning ? runner.lastReportId || null : null),
    message: wasRunning
      ? "Задача остановлена"
      : wasQueued
        ? "Очередь запусков очищена"
        : "Задача не выполнялась",
  };
}
module.exports = { doRun, doStop };
