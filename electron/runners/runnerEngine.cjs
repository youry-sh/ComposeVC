const p01 = require("./engine/poll-ms.cjs");
const p02 = require("./engine/duration-ms-of.cjs");
const p03 = require("./engine/summarize-text.cjs");
const p04 = require("./engine/reload-all.cjs");
const p05 = require("./engine/create-runner.cjs");
const p06 = require("./engine/execute-runner-run.cjs");
const p07 = require("./engine/drain-queue.cjs");
const p08 = require("./engine/recover-interrupted-reports.cjs");
const p09 = require("./engine/get-runner-report.cjs");
const p10 = require("./engine/stop.cjs");
module.exports = {
  start: p09.start,
  stop: p10.stop,
  // Перечитывание состояния с диска (аддитивно; `reloadAll` остаётся внутренним именем).
  reload: p04.reload,
  on: p10.on,
  listRunners: p04.listRunners,
  getRunner: p04.getRunner,
  createRunner: p05.createRunner,
  updateRunner: p05.updateRunner,
  deleteRunner: p05.deleteRunner,
  runRunner: p07.runRunner,
  stopRunner: p05.stopRunner,
  listRunnerReports: p08.listRunnerReports,
  getRunnerReport: p09.getRunnerReport,
  deleteRunnerReport: p09.deleteRunnerReport,
  getRunning: p10.getRunning,
  publicRunner: p02.publicRunner,
  publicReport: p02.publicReport,
  computeNextRun: p01.computeNextRun,
  MAX_CONCURRENT_RUNS: p01.MAX_CONCURRENT_RUNS,
};
