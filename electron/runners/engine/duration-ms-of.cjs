const { clampMaxRetries } = require("./00-requires.cjs");
const { progressSeq, running, activeRunIds, queues, normalizeTrigger, defaultStats, state, schemaVersionOf, isReadOnlyRecord, runners, bus } = require("./poll-ms.cjs");


/** Длительность рана в мс; для незавершённого — до текущего момента. */
function durationMsOf(report) {
  const startedAt = Number(report?.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) return null;
  const finishedAt = Number(report?.finishedAt);
  const end = Number.isFinite(finishedAt) && finishedAt > 0 ? finishedAt : Date.now();
  return Math.max(0, end - startedAt);
}


function toolCountOf(report) {
  if (Array.isArray(report?.toolSteps)) return report.toolSteps.length;
  const count = Number(report?.toolCount);
  return Number.isFinite(count) && count > 0 ? count : 0;
}


/** 5.5: seq монотонно растёт на раннер (в памяти процесса). */
function nextProgressSeq(runnerId) {
  const key = String(runnerId || "");
  const next = (progressSeq.get(key) || 0) + 1;
  progressSeq.set(key, next);
  return next;
}


/** Снимает состояние рана: activeRunIds — авторитет «ран жив» (M2/M4). */
function releaseRunState(runnerId) {
  const entry = running.get(runnerId);
  if (entry?.reportId) activeRunIds.delete(String(entry.reportId));
  running.delete(runnerId);
}


function publicRunner(runner) {
  if (!runner) return null;
  const entry = running.get(runner.id);
  const queue = queues.get(runner.id) || [];
  return {
    id: runner.id,
    name: runner.name,
    prompt: runner.prompt,
    modelId: runner.modelId,
    rootPath: runner.rootPath || null,
    projectName: runner.projectName || null,
    enabled: runner.enabled !== false,
    trigger: normalizeTrigger(runner.trigger || {}),
    maxRetries: clampMaxRetries(runner.maxRetries),
    createdAt: runner.createdAt,
    updatedAt: runner.updatedAt,
    lastRunAt: runner.lastRunAt || null,
    nextRunAt: runner.nextRunAt || null,
    lastStatus: runner.lastStatus || "idle",
    lastError: runner.lastError || null,
    lastReportId: runner.lastReportId || null,
    stats: runner.stats || defaultStats(),
    running: Boolean(entry),
    queued: queue.length > 0,
    // Аддитивные поля контракта v1 (M15/M16/D7). Имена существующих полей не меняются.
    // bootId здесь — идентификатор ТЕКУЩЕГО запуска приложения: по нему UI отличает
    // отчёт, оставшийся от другой сессии (`report.bootId`), и показывает «другое окно».
    bootId: state.bootId,
    // attempt/durationMs относятся к отчёту о ране, у задачи их нет.
    attempt: null,
    hidden: runner.hidden === true,
    durationMs: null,
    schemaVersion: schemaVersionOf(runner),
    readOnly: isReadOnlyRecord(runner),
  };
}


function publicReport(report, { full = false } = {}) {
  if (!report) return null;
  const base = {
    id: report.id,
    runnerId: report.runnerId,
    runnerName: report.runnerName ?? null,
    trigger: report.trigger || "manual",
    message: report.message || null,
    startedAt: report.startedAt,
    finishedAt: report.finishedAt || null,
    status: report.status,
    modelId: report.modelId || null,
    modelName: report.modelName || null,
    error: report.error || null,
    usage: report.usage || null,
    toolCount: toolCountOf(report),
    // Аддитивно (M3/M11/M15/D7). prompt/summary/text в список не попадают (M14).
    bootId: report.bootId || null,
    heartbeatAt: report.heartbeatAt || null,
    attempt: Number.isFinite(Number(report.attempt)) ? Number(report.attempt) : null,
    hidden: report.hidden === true,
    durationMs: durationMsOf(report),
    schemaVersion: schemaVersionOf(report),
    readOnly: isReadOnlyRecord(report),
  };
  if (!full) return base;
  return {
    ...base,
    prompt: report.prompt || "",
    summary: report.summary || "",
    text: report.text || "",
    toolSteps: Array.isArray(report.toolSteps) ? report.toolSteps : [],
  };
}


function emitRunners() {
  const list = Array.from(runners.values())
    .map(publicRunner)
    .filter(Boolean)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  bus.emit("runners", list);
}
module.exports = { durationMsOf, toolCountOf, nextProgressSeq, releaseRunState, publicRunner, publicReport, emitRunners };
