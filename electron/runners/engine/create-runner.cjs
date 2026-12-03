const { SCHEMA_VERSION, store, clampMaxRetries } = require("./00-requires.cjs");
const { state, normalizeTrigger, defaultStats, computeNextRun, runners, running, queues, progressSeq, bus } = require("./poll-ms.cjs");
const { publicRunner, emitRunners } = require("./duration-ms-of.cjs");
const { saveRunner } = require("./reload-all.cjs");


async function createRunner(input = {}) {
  if (!state.started) throw new Error("runner engine not started");
  const now = Date.now();
  const name = String(input.name || "").trim() || "Runner";
  const prompt = String(input.prompt || "").trim();
  const modelId = String(input.modelId || "").trim();
  if (!prompt) throw new Error("prompt is required");
  if (!modelId) throw new Error("modelId is required");
  const trigger = normalizeTrigger(input.trigger || {});
  const runner = {
    version: SCHEMA_VERSION,
    id: store.uid("runner"),
    name,
    prompt,
    modelId,
    rootPath: input.rootPath ? String(input.rootPath) : null,
    projectName: input.projectName ? String(input.projectName) : null,
    enabled: input.enabled !== false,
    trigger,
    maxRetries: clampMaxRetries(input.maxRetries),
    createdAt: now,
    updatedAt: now,
    lastRunAt: null,
    nextRunAt: null,
    lastStatus: "idle",
    lastError: null,
    lastReportId: null,
    stats: defaultStats(),
  };
  runner.nextRunAt = runner.enabled ? computeNextRun(runner, now) : null;
  runners.set(runner.id, runner);
  await saveRunner(runner);
  return publicRunner(runner);
}


async function updateRunner(id, patch = {}) {
  const runner = runners.get(id);
  if (!runner) throw new Error("runner not found");
  if (patch.name != null) runner.name = String(patch.name).trim() || runner.name;
  if (patch.prompt != null) runner.prompt = String(patch.prompt).trim();
  if (patch.modelId != null) {
    runner.modelId = String(patch.modelId).trim();
    if (!runner.modelId) throw new Error("modelId is required");
  }
  if (patch.rootPath !== undefined) runner.rootPath = patch.rootPath ? String(patch.rootPath) : null;
  if (patch.projectName !== undefined) {
    runner.projectName = patch.projectName ? String(patch.projectName) : null;
  }
  if (patch.enabled !== undefined) runner.enabled = Boolean(patch.enabled);
  if (patch.trigger != null) runner.trigger = normalizeTrigger(patch.trigger);
  if (patch.maxRetries !== undefined) {
    runner.maxRetries = clampMaxRetries(patch.maxRetries);
  }
  if (!runner.prompt) throw new Error("prompt is required");
  if (runner.enabled === false) {
    runner.nextRunAt = null;
  } else if (
    patch.trigger != null ||
    patch.enabled !== undefined ||
    runner.nextRunAt == null ||
    runner.nextRunAt <= Date.now()
  ) {
    runner.nextRunAt = computeNextRun(runner, Date.now());
  }
  await saveRunner(runner);
  return publicRunner(runner);
}


async function deleteRunner(id) {
  const runner = runners.get(id);
  if (!runner) return { ok: false, error: "not found" };
  const entry = running.get(id);
  if (entry) {
    try {
      entry.abortController.abort();
    } catch {
      /* */
    }
  }
  queues.delete(id);
  progressSeq.delete(String(id));
  runners.delete(id);
  await store.deleteRunnerFile(id);
  emitRunners();
  bus.emit("runner-deleted", { id });
  return { ok: true };
}


async function stopRunner(id) {
  const entry = running.get(id);
  if (entry) {
    try {
      entry.abortController.abort();
    } catch {
      /* */
    }
  }
  queues.delete(id);
  emitRunners();
  return { ok: true };
}
module.exports = { createRunner, updateRunner, deleteRunner, stopRunner };
