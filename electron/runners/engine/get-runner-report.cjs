const { store } = require("./00-requires.cjs");
const { bus, state, runners, running, queues, makeBootId, POLL_MS } = require("./poll-ms.cjs");
const { publicReport } = require("./duration-ms-of.cjs");
const { reloadAll } = require("./reload-all.cjs");
const { drainQueue, runRunner } = require("./drain-queue.cjs");
const { recoverInterruptedReports } = require("./recover-interrupted-reports.cjs");


/** D4: получение по id отдаёт и скрытые отчёты (полное тело, один запрос). */
async function getRunnerReport(runnerId, reportId) {
  const ownerId = String(runnerId || "").trim();
  const id = String(reportId || "").trim();
  if (!ownerId || !id) return null;
  const record = await store.readReportRecord(ownerId, id);
  const report = record?.data;
  if (!report || typeof report !== "object") return null;
  return publicReport(
    {
      ...report,
      id, // имя файла авторитетно (M9)
      runnerId: report.runnerId || ownerId, // явный runnerId, иначе — из каталога (M9)
    },
    { full: true }
  );
}


/** M8: удаление отчёта = скрытие (`hidden:true`), файл остаётся на диске. */
async function deleteRunnerReport(runnerId, reportId) {
  const ownerId = String(runnerId || "").trim();
  const id = String(reportId || "").trim();
  if (!ownerId || !id) return { ok: false, error: "not found" };
  const record = await store.readReportRecord(ownerId, id);
  const report = record?.data;
  if (!report || typeof report !== "object") return { ok: false, error: "not found" };
  if (record.readOnly) {
    // M15: файл более новой версии не перезаписываем и индекс для него не трогаем.
    return { ok: false, error: "read-only", readOnly: true };
  }
  if (report.hidden === true) return { ok: true, hidden: true, already: true };
  const next = {
    ...report,
    id: report.id || id,
    runnerId: report.runnerId || ownerId,
    hidden: true,
  };
  try {
    await store.writeReportFile(next); // тело + запись в `_index.json` (M11)
  } catch (error) {
    return {
      ok: false,
      error: error?.message || String(error),
      readOnly: error?.code === "READ_ONLY",
    };
  }
  bus.emit("report-deleted", { id, runnerId: ownerId });
  return { ok: true, hidden: true };
}


async function tick() {
  if (!state.started || state.initializing) return;
  try {
    for (const runner of runners.values()) {
      if (!runner || runner.enabled === false) continue;
      if (running.has(runner.id)) continue;
      const queue = queues.get(runner.id) || [];
      if (queue.length) {
        drainQueue(runner.id);
        continue;
      }
      const due = Number(runner.nextRunAt || 0);
      if (!due || due > Date.now()) continue;
      void runRunner(runner.id, { manual: false, trigger: "interval" }).catch((error) => {
        console.error("[runnerEngine] interval run failed", runner.id, error?.message || error);
      });
    }
  } catch (error) {
    console.error("[runnerEngine] tick failed", error?.message || error);
  }
}


async function start(opts = {}) {
  state.userDataPath = opts.userDataPath || state.userDataPath;
  state.executeChatRequest = opts.executeChatRequest || state.executeChatRequest;
  state.getMainSender = opts.getMainSender || state.getMainSender;
  state.readProviderConfig = opts.readProviderConfig || state.readProviderConfig;
  if (!state.userDataPath) throw new Error("userDataPath required");
  if (state.started) return { ok: true, already: true };
  state.started = true;
  state.initializing = true;
  // M2/D7: bootId этого запуска процесса — им помечаются отчёты и его сравнивает UI.
  state.bootId = makeBootId();
  store.start({ userDataPath: state.userDataPath });
  try {
    await store.ensureDirs().catch(() => {});
    await reloadAll().catch((error) => {
      console.error("[runnerEngine] reload failed", error?.message || error);
    });
    // M2: строго после reloadAll и до первого тика/приёма запусков. Повторных проходок нет.
    await recoverInterruptedReports().catch((error) => {
      console.error("[runnerEngine] recovery failed", error?.message || error);
    });
  } finally {
    state.initializing = false;
  }
  state.pollTimer = setInterval(() => {
    void tick();
  }, POLL_MS);
  if (typeof state.pollTimer.unref === "function") state.pollTimer.unref();
  setTimeout(() => {
    void tick();
  }, 1500);
  return { ok: true, bootId: state.bootId };
}
module.exports = { getRunnerReport, deleteRunnerReport, tick, start };
