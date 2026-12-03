const fs = require("fs");
const path = require("path");

/**
 * Personal work clock for the right-hand panel — a plain alarm the user sets for
 * themselves (minutes or hours). It is NOT the agent's `work_timer` tool: that
 * one guards a single agent run, this one only measures wall-clock time for the
 * human and survives app restarts.
 *
 * Source of truth is the absolute `endsAt` timestamp, never a decremented
 * counter, so the remaining time stays correct while the app is closed, the tab
 * is switched or the panel is unmounted and remounted.
 */

const FILE_NAME = "work-clock.json";
const MIN_MINUTES = 1;
const MAX_MINUTES = 24 * 60;
const DEFAULT_MINUTES = 25;
const MIN_MS = MIN_MINUTES * 60_000;
const MAX_MS = MAX_MINUTES * 60_000;

function getStorePath(userDataPath) {
  return path.join(userDataPath, FILE_NAME);
}

function positive(value) {
  const num = Number(value);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function clampMs(value, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.min(MAX_MS, Math.max(MIN_MS, Math.round(num)));
}

/** Grow a duration without ever leaving the 1 min … 24 h window. */
function bumpMs(current, addMs) {
  return clampMs(current + addMs, current);
}

function normalizeStore(value) {
  const parsed = value && typeof value === "object" ? value : {};
  const durationMs = clampMs(parsed.durationMs, DEFAULT_MINUTES * 60_000);
  const running = parsed.running === true;
  const endsAt = running ? positive(parsed.endsAt) : 0;
  const pausedRemainingMs = running ? 0 : Math.min(MAX_MS, positive(parsed.pausedRemainingMs));
  return {
    version: 1,
    durationMs,
    running: running && endsAt > 0,
    endsAt,
    pausedRemainingMs,
  };
}

/** Public shape: everything the panel needs, already resolved against `now`. */
function snapshot(store, now = Date.now()) {
  const durationMs = store.durationMs;
  if (store.running && store.endsAt > 0) {
    const remainingMs = Math.max(0, store.endsAt - now);
    return {
      running: remainingMs > 0,
      paused: false,
      finished: remainingMs <= 0,
      remainingMs,
      durationMs,
      endsAt: store.endsAt,
      now,
    };
  }
  if (store.pausedRemainingMs > 0) {
    return {
      running: false,
      paused: true,
      finished: false,
      remainingMs: store.pausedRemainingMs,
      durationMs,
      endsAt: null,
      now,
    };
  }
  return {
    running: false,
    paused: false,
    finished: false,
    remainingMs: durationMs,
    durationMs,
    endsAt: null,
    now,
  };
}

async function readStoreFile(userDataPath) {
  try {
    const raw = await fs.promises.readFile(getStorePath(userDataPath), "utf8");
    return normalizeStore(JSON.parse(raw));
  } catch {
    return normalizeStore(null);
  }
}

/** Serialized read-modify-write so two rapid clicks cannot clobber each other. */
const storeChains = new Map();

function withStoreLock(key, task) {
  const previous = storeChains.get(key) || Promise.resolve();
  const run = previous.then(task, task);
  const guard = run.then(
    () => {},
    () => {}
  );
  storeChains.set(key, guard);
  guard.then(() => {
    if (storeChains.get(key) === guard) storeChains.delete(key);
  });
  return run;
}

/** tmp + rename: a crash mid-write can never leave a truncated store. */
async function writeStoreAtomic(storePath, store) {
  const tmpPath = `${storePath}.tmp`;
  await fs.promises.mkdir(path.dirname(storePath), { recursive: true });
  await fs.promises.writeFile(tmpPath, JSON.stringify(store, null, 2), "utf8");
  try {
    await fs.promises.rename(tmpPath, storePath);
  } catch (error) {
    try {
      await fs.promises.unlink(tmpPath);
    } catch {
      /* the temp file is already gone */
    }
    throw error;
  }
}

async function readWorkClock(userDataPath) {
  const store = await readStoreFile(userDataPath);
  return { ok: true, clock: snapshot(store) };
}

const ACTIONS = ["start", "pause", "resume", "extend", "reset", "duration"];

async function updateWorkClock(userDataPath, payload) {
  if (!userDataPath) throw new TypeError("updateWorkClock: userDataPath is required");
  const input = payload && typeof payload === "object" ? payload : {};
  const action = String(input.action || "").toLowerCase();
  if (!ACTIONS.includes(action)) {
    throw new Error(`updateWorkClock: action must be one of ${ACTIONS.join(", ")}`);
  }
  const storePath = getStorePath(userDataPath);
  return withStoreLock(storePath, async () => {
    const store = await readStoreFile(userDataPath);
    const now = Date.now();
    if (action === "start") {
      const durationMs = clampMs(input.durationMs, store.durationMs);
      store.durationMs = durationMs;
      store.running = true;
      store.endsAt = now + durationMs;
      store.pausedRemainingMs = 0;
    } else if (action === "pause") {
      const remaining = store.running ? Math.max(0, store.endsAt - now) : 0;
      store.pausedRemainingMs = Math.min(MAX_MS, remaining);
      store.running = false;
      store.endsAt = 0;
    } else if (action === "resume") {
      const remaining = store.pausedRemainingMs;
      store.running = remaining > 0;
      store.endsAt = remaining > 0 ? now + remaining : 0;
      store.pausedRemainingMs = 0;
    } else if (action === "extend") {
      const addMs = clampMs(input.addMs, 5 * 60_000);
      if (store.running && store.endsAt > now) {
        store.endsAt += addMs;
        store.durationMs = bumpMs(store.durationMs, addMs);
      } else if (store.pausedRemainingMs > 0) {
        store.pausedRemainingMs = Math.min(MAX_MS, store.pausedRemainingMs + addMs);
        store.durationMs = bumpMs(store.durationMs, addMs);
      } else {
        // Nothing running: "+5" simply starts a short countdown.
        store.durationMs = addMs;
        store.running = true;
        store.endsAt = now + addMs;
        store.pausedRemainingMs = 0;
      }
    } else if (action === "reset") {
      store.running = false;
      store.endsAt = 0;
      store.pausedRemainingMs = 0;
    } else {
      // "duration": remember the chosen length without starting the countdown.
      if (!store.running && store.pausedRemainingMs <= 0) {
        store.durationMs = clampMs(input.durationMs, store.durationMs);
      }
    }
    await writeStoreAtomic(storePath, store);
    return { ok: true, action, clock: snapshot(store, now) };
  });
}

module.exports = {
  readWorkClock,
  updateWorkClock,
  MIN_MINUTES,
  MAX_MINUTES,
};
