

const RUNNERS_DIR_NAME = "runners";

const TRASH_DIR_NAME = ".trash";

const REPORTS_DIR_NAME = "reports";

const TRASH_TTL_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;


/** Один сегмент пути: без разделителей, без "..", без NUL. */
const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;


/* ------------------------------------------------------------------ *
 * Ошибки и конверты результата
 * ------------------------------------------------------------------ */

class RunnerActionError extends Error {
  constructor(code, message, details = null) {
    super(message);
    this.name = "RunnerActionError";
    this.code = code;
    this.details = details || null;
  }
}


function fail(code, message, details) {
  throw new RunnerActionError(code, message, details);
}


function ok(data = null) {
  return { ok: true, data };
}


function toErrorPayload(error) {
  if (error instanceof RunnerActionError) {
    return { code: error.code, message: error.message, details: error.details || null };
  }
  // Непредвиденное исключение: текст показывается в UI, поэтому подпись по-русски,
  // а техническая причина остаётся строкой как есть.
  const cause = error && error.message ? String(error.message) : String(error || "неизвестная ошибка");
  return { code: "INTERNAL", message: `Внутренняя ошибка: ${cause}`, details: null };
}


function errorResult(error) {
  return { ok: false, error: toErrorPayload(error) };
}


async function guard(task) {
  try {
    return ok(await task());
  } catch (error) {
    return errorResult(error);
  }
}


/* ------------------------------------------------------------------ *
 * In-flight Set (7.5)
 * ------------------------------------------------------------------ */

/** key -> Promise (операция разделяется повторным вызовом) | true (долгая операция-шлюз). */
const inflight = new Map();


function inflightKeys() {
  return Array.from(inflight.keys());
}


function isInflight(key) {
  return inflight.has(key);
}


/**
 * Повторный вызов с тем же ключом не запускает вторую операцию:
 * возвращается тот же промис (и, следовательно, тот же результат).
 */
function withInflight(key, task) {
  if (inflight.has(key)) {
    const existing = inflight.get(key);
    if (existing === true) {
      fail("BUSY", "Операция уже выполняется", { key });
    }
    return existing;
  }
  const promise = Promise.resolve()
    .then(task)
    .finally(() => {
      if (inflight.get(key) === promise) inflight.delete(key);
    });
  inflight.set(key, promise);
  return promise;
}


/** Шлюз для долгой операции: второй вызов не ждёт завершения, а получает текущее состояние. */
function holdInflight(key) {
  if (inflight.has(key)) return false;
  inflight.set(key, true);
  return true;
}


function releaseInflight(key) {
  inflight.delete(key);
}
module.exports = { RUNNERS_DIR_NAME, TRASH_DIR_NAME, REPORTS_DIR_NAME, TRASH_TTL_DAYS, DAY_MS, SEGMENT_PATTERN, RunnerActionError, fail, ok, toErrorPayload, errorResult, guard, inflight, inflightKeys, isInflight, withInflight, holdInflight, releaseInflight };
