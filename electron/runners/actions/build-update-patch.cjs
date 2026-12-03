const { clampMaxRetries, engine } = require("./00-requires.cjs");
const { fail } = require("./runners-dir-name.cjs");
const { normalizeRootPath } = require("./runners-root.cjs");
const { storeErrorCode } = require("./require-store-fn.cjs");
const { parseTrigger } = require("./list-models.cjs");
const { buildCreatePayload, resolveRunner } = require("./report-key-part.cjs");


function buildUpdatePatch(input = {}) {
  const patch = {};
  if (input.name != null) patch.name = String(input.name).trim();
  if (input.prompt != null || input.task != null || input.instruction != null) {
    patch.prompt = String(input.prompt || input.task || input.instruction).trim();
    if (!patch.prompt) fail("VALIDATION", "Не задана задача: опишите, что должен делать раннер", { field: "prompt" });
  }
  if (input.modelId != null || input.model_id != null || input.model != null) {
    patch.modelId = String(input.modelId || input.model_id || input.model).trim();
    if (!patch.modelId) fail("VALIDATION", "Не выбрана модель.", { field: "modelId" });
  }
  if (input.enabled != null) patch.enabled = Boolean(input.enabled);
  if (input.maxRetries != null || input.max_retries != null) {
    patch.maxRetries = clampMaxRetries(input.maxRetries ?? input.max_retries);
  }
  if (input.rootPath !== undefined) patch.rootPath = normalizeRootPath(input.rootPath);
  if (input.projectName !== undefined) {
    patch.projectName = input.projectName ? String(input.projectName) : null;
  }
  const trigger = parseTrigger(input);
  if (trigger) patch.trigger = trigger;
  if (Object.keys(patch).length === 0) {
    fail(
      "VALIDATION",
      "Нечего сохранять: укажите хотя бы одно поле — name, prompt, modelId, trigger/interval, enabled, maxRetries, rootPath"
    );
  }
  return patch;
}


/* ------------------------------------------------------------------ *
 * Действия
 * ------------------------------------------------------------------ */

/** Исключение движка/стора -> типизированная ошибка действия. */
function mapStoreFailure(error, message, details) {
  const code = storeErrorCode(error, "INTERNAL");
  const cause = error && error.message ? String(error.message) : String(error);
  fail(code, `${message}: ${cause}`, { ...(details || {}), cause });
}


async function doCreate(input, context) {
  const payload = await buildCreatePayload(input, context);
  let runner;
  try {
    runner = await engine.createRunner(payload);
  } catch (error) {
    mapStoreFailure(error, "Не удалось создать задачу", { name: payload.name });
  }
  if (!runner) fail("INTERNAL", "Движок не вернул созданную задачу", { name: payload.name });
  return { created: true, runner };
}


async function doUpdate(input) {
  const runner = await resolveRunner(input);
  const patch = buildUpdatePatch(input);
  let updated;
  try {
    updated = await engine.updateRunner(runner.id, patch);
  } catch (error) {
    mapStoreFailure(error, "Не удалось обновить задачу", { id: runner.id });
  }
  if (!updated) fail("INTERNAL", "Движок не вернул обновлённую задачу", { id: runner.id });
  return { updated: true, runner: updated };
}


function activeRunPayload(runner, active, { deduped = false } = {}) {
  const runId = (active && active.reportId) || null;
  return {
    ok: true,
    runnerId: runner.id,
    runId: runId || (runner.lastStatus === "running" ? runner.lastReportId || null : null),
    reportId: runId,
    status: "running",
    queued: false,
    alreadyRunning: true,
    deduped,
    report: null,
    runner,
    error: null,
  };
}
module.exports = { buildUpdatePatch, mapStoreFailure, doCreate, doUpdate, activeRunPayload };
