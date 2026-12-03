const { EventEmitter, crypto, parseSchemaVersion, SCHEMA_VERSION } = require("./00-requires.cjs");


const POLL_MS = 10_000;

const MAX_CONCURRENT_RUNS = 60;

const RETRY_BACKOFF_MS = 6000;

const MAX_INTERVAL_MINUTES = 60 * 24 * 30;

const RUNNER_CONTEXT_TOKENS = 500_000;

const RUNNER_AUTO_COMPACT_TOKENS = Math.floor(RUNNER_CONTEXT_TOKENS * 0.8);


const bus = new EventEmitter();

bus.setMaxListeners(300);


/**
 * Mutable engine state. It lives here as ONE object because the modular split
 * used to export `let` bindings by value: every `started = true` / `bootId = …`
 * in another part threw "Assignment to constant variable" and the engine could
 * not boot. Consumers mutate `state.<field>` — no copies, no stale reads.
 */
const state = {
  userDataPath: null,
  started: false,
  /** true, пока идёт инициализация (reloadAll + recovery); запуски в это время не принимаются. */
  initializing: false,
  pollTimer: null,
  executeChatRequest: null,
  getMainSender: null,
  readProviderConfig: null,
  /**
   * bootId текущего запуска процесса (M2/D7). Генерируется в `start()`, живёт только
   * в памяти: по нему отличают отчёт, оставшийся от другой сессии приложения.
   */
  bootId: null,
  activeRuns: 0,
};


const runners = new Map();

const running = new Map();

const queues = new Map();

/**
 * reportId ранов, которые реально выполняются в ЭТОМ процессе (6.2/M2/M4).
 * Авторитет для recovery и нормализации: всё, чего здесь нет, не может быть `running`.
 */
const activeRunIds = new Set();

/** Монотонный счётчик событий `runner:progress` на раннер (5.5). */
const progressSeq = new Map();

const slotWaiters = [];


/** "HH:MM" list → sorted unique, valid times. */
function normalizeTimes(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/[\s,;]+/) : [];
  const out = new Set();
  for (const item of list) {
    const m = String(item || "").trim().match(/^(\d{1,2})[:.](\d{2})$/);
    if (!m) continue;
    const h = Number(m[1]);
    const min = Number(m[2]);
    if (h > 23 || min > 59) continue;
    out.add(`${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`);
  }
  return [...out].sort();
}

/**
 * Trigger kinds:
 *   interval — every N minutes;
 *   daily    — at fixed times of day ("HH:MM", local), optionally only on some weekdays (0 = Sun);
 *   once     — a single run at a timestamp, then the runner switches itself off;
 *   off      — manual only.
 */
function normalizeTrigger(input = {}) {
  const type = String(input.type || "interval").toLowerCase();
  if (type === "off" || type === "none" || type === "manual") {
    return { type: "off" };
  }
  if (type === "daily" || type === "schedule" || type === "times") {
    const times = normalizeTimes(input.times ?? input.at);
    const days = [...new Set((Array.isArray(input.days) ? input.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (times.length) return { type: "daily", times, days: days.length && days.length < 7 ? days : [] };
  }
  if (type === "once" || type === "at") {
    const at = Number(input.at ?? input.runAt);
    if (Number.isFinite(at) && at > 0) return { type: "once", at };
  }
  const intervalMinutes = Math.max(
    1,
    Math.min(MAX_INTERVAL_MINUTES, Number(input.intervalMinutes) || 60)
  );
  return { type: "interval", intervalMinutes };
}


function nextIntervalAt(intervalMinutes, fromMs = Date.now()) {
  const mins = Math.max(1, Math.min(MAX_INTERVAL_MINUTES, Number(intervalMinutes) || 60));
  return fromMs + mins * 60_000;
}


/** Next local time-of-day slot strictly after fromMs (up to 8 days ahead). */
function nextDailyAt(times, days, fromMs = Date.now()) {
  const from = new Date(fromMs);
  for (let offset = 0; offset <= 7; offset += 1) {
    const day = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset);
    if (days.length && !days.includes(day.getDay())) continue;
    for (const time of times) {
      const [h, m] = time.split(":").map(Number);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m, 0, 0).getTime();
      if (at > fromMs) return at;
    }
  }
  return null;
}


function computeNextRun(runner, fromMs = Date.now()) {
  if (!runner || runner.enabled === false) return null;
  const trigger = normalizeTrigger(runner.trigger || {});
  if (trigger.type === "interval") return nextIntervalAt(trigger.intervalMinutes, fromMs);
  if (trigger.type === "daily") return nextDailyAt(trigger.times, trigger.days, fromMs);
  // A one-time run already done (lastRunAt past its slot) has nothing left to schedule.
  if (trigger.type === "once") return runner.lastRunAt && runner.lastRunAt >= trigger.at ? null : Math.max(trigger.at, fromMs);
  return null;
}


function defaultStats() {
  return { totalRuns: 0, totalErrors: 0, totalToolCalls: 0, lastMessage: null };
}


/** M2/D7: новый идентификатор запуска процесса. */
function makeBootId() {
  return `boot-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}


/**
 * M15: версия схемы записи. Нет версии → 1; ≠2 и <2 → 1; >2 → как есть (read-only).
 * Само правило живёт в runnerSchema.cjs (`parseSchemaVersion`).
 */
function schemaVersionOf(record) {
  const parsed = parseSchemaVersion(record);
  if (parsed === "unsupported") {
    const raw = Number(record?.version);
    return Number.isFinite(raw) ? raw : SCHEMA_VERSION + 1;
  }
  return parsed;
}


/** M15: файл создан более новой версией приложения — не перезаписываем. */
function isReadOnlyRecord(record) {
  return parseSchemaVersion(record) === "unsupported";
}
module.exports = { POLL_MS, MAX_CONCURRENT_RUNS, RETRY_BACKOFF_MS, MAX_INTERVAL_MINUTES, RUNNER_CONTEXT_TOKENS, RUNNER_AUTO_COMPACT_TOKENS, bus, state, runners, running, queues, activeRunIds, progressSeq, slotWaiters, normalizeTrigger, nextIntervalAt, computeNextRun, defaultStats, makeBootId, schemaVersionOf, isReadOnlyRecord };
