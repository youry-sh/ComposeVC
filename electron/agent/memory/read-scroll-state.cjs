const { fs, path } = require("./00-requires.cjs");
const { getScrollStatePath, scrollStateCache, SESSION_ID_RE, normalizeScrollEntry, SCROLL_STATE_VERSION, scrollStateTimers, SCROLL_STATE_MAX_ENTRIES } = require("./get-history-dir.cjs");


function readScrollState(app, rootPath) {
  const file = getScrollStatePath(app, rootPath);
  const cached = scrollStateCache.get(file);
  if (cached) return cached;
  const entries = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const raw = parsed && typeof parsed === "object" && parsed.entries && typeof parsed.entries === "object"
      ? parsed.entries
      : {};
    for (const [sessionId, entry] of Object.entries(raw)) {
      if (!SESSION_ID_RE.test(sessionId)) continue; // never trust foreign keys
      const normalized = normalizeScrollEntry(entry);
      if (normalized) entries[sessionId] = normalized;
    }
  } catch {
    /* missing or corrupt → start clean; scroll memory must never break a chat */
  }
  const state = { version: SCROLL_STATE_VERSION, entries };
  scrollStateCache.set(file, state);
  return state;
}


function writeScrollStateNow(app, rootPath) {
  const file = getScrollStatePath(app, rootPath);
  const timer = scrollStateTimers.get(file);
  if (timer) {
    clearTimeout(timer);
    scrollStateTimers.delete(file);
  }
  const state = scrollStateCache.get(file);
  if (!state) return;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
    fs.renameSync(tmp, file);
  } catch {
    /* best-effort */
  }
}


function scheduleScrollStateWrite(app, rootPath) {
  const file = getScrollStatePath(app, rootPath);
  if (scrollStateTimers.has(file)) return;
  const timer = setTimeout(() => {
    scrollStateTimers.delete(file);
    writeScrollStateNow(app, rootPath);
  }, 250);
  if (typeof timer.unref === "function") timer.unref();
  scrollStateTimers.set(file, timer);
}


/** @returns {{top:number, atBottom:boolean, updatedAt:number}|null} */
function getChatScroll(app, rootPath, sessionId) {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return null;
  const entry = readScrollState(app, rootPath).entries[sessionId];
  return entry ? { ...entry } : null;
}


/**
 * @param {{top?:number, atBottom?:boolean}} position
 */
function saveChatScroll(app, rootPath, sessionId, position = {}) {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) {
    return { ok: false, error: "Неизвестный чат" };
  }
  const state = readScrollState(app, rootPath);
  const topRaw = Number(position.top);
  state.entries[sessionId] = {
    top: Number.isFinite(topRaw) && topRaw > 0 ? Math.round(topRaw) : 0,
    atBottom: position.atBottom === true,
    updatedAt: Date.now(),
  };
  const ids = Object.keys(state.entries);
  if (ids.length > SCROLL_STATE_MAX_ENTRIES) {
    ids.sort((a, b) => state.entries[a].updatedAt - state.entries[b].updatedAt);
    for (const id of ids.slice(0, ids.length - SCROLL_STATE_MAX_ENTRIES)) delete state.entries[id];
  }
  scheduleScrollStateWrite(app, rootPath);
  return { ok: true };
}


function clearChatScroll(app, rootPath, sessionId) {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return { ok: false };
  const state = readScrollState(app, rootPath);
  if (!state.entries[sessionId]) return { ok: true };
  delete state.entries[sessionId];
  scheduleScrollStateWrite(app, rootPath);
  return { ok: true };
}


/** Sync flush for app quit — pending 250ms timers would otherwise be lost. */
function flushChatScrollStates() {
  for (const file of [...scrollStateCache.keys()]) {
    const state = scrollStateCache.get(file);
    if (!state) continue;
    const timer = scrollStateTimers.get(file);
    if (timer) {
      clearTimeout(timer);
      scrollStateTimers.delete(file);
    }
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
      fs.renameSync(tmp, file);
    } catch {
      /* best-effort */
    }
  }
}
module.exports = { readScrollState, writeScrollStateNow, scheduleScrollStateWrite, getChatScroll, saveChatScroll, clearChatScroll, flushChatScrollStates };
