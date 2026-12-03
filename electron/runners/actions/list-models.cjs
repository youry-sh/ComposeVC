

/* ------------------------------------------------------------------ *
 * Модели и схема
 * ------------------------------------------------------------------ */

async function listModels() {
  const read = global.__lopsterReadProviderConfig;
  if (typeof read !== "function") return { models: [], selectedModelId: null };
  const config = await Promise.resolve()
    .then(() => read())
    .catch(() => null);
  const models = Array.isArray(config && config.models)
    ? config.models.map((model) => ({
        id: model.id,
        name: model.name || model.id,
        providerId: model.providerId || null,
      }))
    : [];
  return {
    models,
    selectedModelId: (config && config.selectedModelId) || (models[0] && models[0].id) || null,
  };
}


/* ------------------------------------------------------------------ *
 * Разбор входа (перенесено из runnerTool.cjs без изменения семантики)
 * ------------------------------------------------------------------ */

function parseIntervalMinutes(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.max(1, Math.round(value));
  }
  const raw = String(value).trim().toLowerCase().replace(/^every\s+/, "");
  const match = raw.match(
    /^(\d+(?:\.\d+)?)\s*(s|sec|secs|second|seconds|m|min|mins|minute|minutes|h|hr|hrs|hour|hours|d|day|days)?$/
  );
  if (!match) return null;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = match[2] || "m";
  if (unit.startsWith("s")) return Math.max(1, Math.round(n / 60) || 1);
  if (unit.startsWith("h")) return Math.max(1, Math.round(n * 60));
  if (unit.startsWith("d")) return Math.max(1, Math.round(n * 60 * 24));
  return Math.max(1, Math.round(n));
}


function parseTrigger(input = {}, { required = false } = {}) {
  const typeRaw = String(
    input.triggerType ||
      input.trigger_type ||
      (input.trigger && typeof input.trigger === "object" ? input.trigger.type : input.trigger) ||
      ""
  )
    .trim()
    .toLowerCase();
  if (typeRaw === "off" || typeRaw === "none" || typeRaw === "manual") {
    return { type: "off" };
  }
  const nested = input.trigger && typeof input.trigger === "object" ? input.trigger : {};
  if (typeRaw === "daily" || typeRaw === "schedule" || typeRaw === "times") {
    return { type: "daily", times: input.times ?? nested.times ?? input.at ?? nested.at, days: input.days ?? nested.days };
  }
  if (typeRaw === "once" || typeRaw === "at") {
    const raw = input.at ?? input.runAt ?? nested.at;
    const at = typeof raw === "number" ? raw : Date.parse(String(raw || ""));
    return Number.isFinite(at) ? { type: "once", at } : null;
  }
  const minutes = parseIntervalMinutes(
    input.intervalMinutes ??
      input.interval_minutes ??
      input.interval ??
      input.minutes ??
      input.timer ??
      (input.trigger && typeof input.trigger === "object" ? input.trigger.intervalMinutes : null)
  );
  if (minutes != null) return { type: "interval", intervalMinutes: minutes };
  if (typeRaw === "interval") return { type: "interval", intervalMinutes: 60 };
  if (required) return { type: "interval", intervalMinutes: 60 };
  return null;
}


function runnerRef(input = {}) {
  return String(input.id || input.runnerId || input.runner_id || input.name || input.runner || "").trim();
}


/**
 * Позиционные вызовы из preload/IPC (`action(id, opts)`) и объектные (`action({id, ...})`)
 * приводятся к одному входу: строка = id, второй аргумент-объект накладывается сверху.
 */
function argsToInput(input, extra) {
  let base;
  if (typeof input === "string") {
    base = { id: input.trim() };
  } else if (input && typeof input === "object" && !Array.isArray(input)) {
    base = { ...input };
  } else {
    base = {};
  }
  if (extra && typeof extra === "object" && !Array.isArray(extra)) {
    for (const [key, value] of Object.entries(extra)) {
      if (value !== undefined) base[key] = value;
    }
  }
  return base;
}


/** `hideReport(runnerId, reportId)` | `hideReport({runnerId, reportId})`. */
function reportArgs(input, reportIdArg) {
  if (typeof input === "string") {
    const base = { runnerId: input.trim() };
    if (typeof reportIdArg === "string") base.reportId = reportIdArg.trim();
    return base;
  }
  const base = input && typeof input === "object" && !Array.isArray(input) ? { ...input } : {};
  if (typeof reportIdArg === "string" && !base.reportId && !base.report_id) {
    base.reportId = reportIdArg.trim();
  }
  return base;
}
module.exports = { listModels, parseIntervalMinutes, parseTrigger, runnerRef, argsToInput, reportArgs };
