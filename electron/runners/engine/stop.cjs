const { state, running, queues, activeRunIds, slotWaiters, bus } = require("./poll-ms.cjs");


function stop() {
  state.started = false;
  state.initializing = false;
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  for (const [, entry] of running) {
    try {
      entry.abortController?.abort?.();
    } catch {
      /* */
    }
  }
  running.clear();
  queues.clear();
  // Процесс останавливает движок: живых ранов этого процесса больше нет (M2/M4).
  activeRunIds.clear();
  state.bootId = null;
  while (slotWaiters.length) {
    slotWaiters.shift()();
  }
  state.activeRuns = 0;
}


function on(event, listener) {
  bus.on(event, listener);
  return () => bus.off(event, listener);
}


function getRunning() {
  return Array.from(running.entries()).map(([runnerId, entry]) => ({
    runnerId,
    reportId: entry.reportId,
    startedAt: entry.startedAt,
    trigger: entry.trigger,
    message: entry.message || null,
  }));
}
module.exports = { stop, on, getRunning };
