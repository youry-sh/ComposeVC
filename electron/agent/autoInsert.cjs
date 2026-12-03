const fs = require("fs");
const path = require("path");

const FILE_NAME = "auto-insert.json";

function getStorePath(userDataPath) {
  return path.join(userDataPath, FILE_NAME);
}

/** Per-message switches for auto-insert.
 *  Anything that is not an explicit `false` stays ON, so stores written before
 *  the checkboxes existed keep inserting every message they contain. */
function normalizeMessageEnabled(value, length) {
  const source = Array.isArray(value) ? value : [];
  const flags = [];
  for (let index = 0; index < length; index += 1) {
    flags.push(source[index] !== false);
  }
  return flags;
}

function normalizeStore(value) {
  const parsed = value && typeof value === "object" ? value : {};
  const messages = Array.isArray(parsed.messages)
    ? parsed.messages.filter((message) => typeof message === "string")
    : [];
  const sessions = {};
  if (parsed.sessions && typeof parsed.sessions === "object") {
    for (const [sessionId, entry] of Object.entries(parsed.sessions)) {
      if (typeof sessionId !== "string") continue;
      sessions[sessionId] = { enabled: !(entry && entry.enabled === false) };
    }
  }
  if (!Array.isArray(parsed.messages)) {
    for (const [sessionId, entry] of Object.entries(parsed)) {
      if (sessionId === "sessions" || sessionId === "messages" || !entry || typeof entry !== "object") continue;
      if (Array.isArray(entry.messages)) {
        for (const message of entry.messages) {
          if (typeof message === "string" && !messages.includes(message)) messages.push(message);
        }
      }
      sessions[sessionId] = { enabled: entry.enabled !== false };
    }
  }
  // Per-panel master switches: each chat panel turns auto-insert on/off for
  // itself, independent of the project it shows. The message list stays shared.
  const panels = {};
  if (parsed.panels && typeof parsed.panels === "object" && !Array.isArray(parsed.panels)) {
    for (const [panelId, entry] of Object.entries(parsed.panels)) {
      if (!panelId) continue;
      panels[panelId] = { enabled: !(entry && entry.enabled === false) };
    }
  }
  const legacyEnabled = Object.values(sessions).every((entry) => entry.enabled !== false);
  const rev = Number(parsed.rev);
  return {
    enabled: typeof parsed.enabled === "boolean" ? parsed.enabled : legacyEnabled,
    messages,
    messageEnabled: normalizeMessageEnabled(parsed.messageEnabled, messages.length),
    sessions,
    panels,
    /** Monotonic write counter — lets a stale caller detect that the store moved on. */
    rev: Number.isFinite(rev) && rev > 0 ? Math.floor(rev) : 0,
  };
}

async function readAutoInsertStore(userDataPath) {
  try {
    const raw = await fs.promises.readFile(getStorePath(userDataPath), "utf8");
    return normalizeStore(JSON.parse(raw));
  } catch {
    return { enabled: true, messages: [], messageEnabled: [], sessions: {}, panels: {}, rev: 0 };
  }
}

/**
 * Serialized read-modify-write per store file: the renderer saves on every
 * checkbox toggle, and two overlapping saves used to read the same old state and
 * then both write — the later write silently dropped the earlier change.
 */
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

/** tmp + rename so a crash mid-write can never leave a truncated JSON store. */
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

/**
 * Locate a message for an op. The index the caller saw is preferred, but only
 * when the text still matches — another panel may have shifted the list since.
 */
function findMessageIndex(messages, op) {
  const text = typeof op.text === "string" ? op.text : null;
  const index = Number(op.index);
  if (Number.isInteger(index) && index >= 0 && index < messages.length) {
    if (text === null || messages[index] === text) return index;
  }
  return text === null ? -1 : messages.indexOf(text);
}

/**
 * Apply one edit to the authoritative store. Ops carry intent (add / remove /
 * set flag) instead of whole arrays, so concurrent edits from several panels
 * merge cleanly: a removal can't be undone by a panel holding an older list.
 */
function applyOp(store, op) {
  const type = op && typeof op === "object" ? op.type : null;
  if (type === "setPanel") {
    const panelId = typeof op.panelId === "string" ? op.panelId : "";
    if (!panelId) return false;
    store.panels = { ...store.panels, [panelId]: { enabled: op.enabled !== false } };
    return true;
  }
  if (type === "add") {
    const text = typeof op.text === "string" ? op.text : "";
    if (!text.trim()) return false;
    store.messages = [...store.messages, text];
    store.messageEnabled = [...store.messageEnabled, true];
    return true;
  }
  if (type === "remove") {
    const index = findMessageIndex(store.messages, op);
    if (index < 0) return false; // already removed elsewhere — nothing to do
    store.messages = store.messages.filter((_, i) => i !== index);
    store.messageEnabled = store.messageEnabled.filter((_, i) => i !== index);
    return true;
  }
  if (type === "setMessage") {
    const index = findMessageIndex(store.messages, op);
    if (index < 0) return false;
    store.messageEnabled = store.messageEnabled.map((flag, i) => (i === index ? op.enabled !== false : flag));
    return true;
  }
  return false;
}

async function saveAutoInsert(userDataPath, data) {
  if (!userDataPath) throw new TypeError("saveAutoInsert: userDataPath is required");
  // IPC payloads are untrusted: a null/undefined body must not throw a TypeError
  // inside the handler and leave the renderer's optimistic state unsaved.
  const payload = data && typeof data === "object" ? data : {};
  const storePath = getStorePath(userDataPath);
  return withStoreLock(storePath, async () => {
    const store = await readAutoInsertStore(userDataPath);
    if (payload.op) {
      if (!applyOp(store, payload.op)) return { ok: true, conflict: false, store };
      store.rev = store.rev + 1;
      await writeStoreAtomic(storePath, store);
      return { ok: true, conflict: false, store };
    }
    // The renderer sends whole arrays, so a panel that still holds an older
    // snapshot would silently drop whatever another chat added meanwhile. When
    // the caller states which revision it edited, reject the stale write and hand
    // back the authoritative store so it can re-apply on top of the new revision.
    const expectedRev = Number(payload.rev);
    const hasExpectedRev = payload.rev !== null && payload.rev !== undefined && Number.isFinite(expectedRev);
    if (hasExpectedRev && Math.floor(expectedRev) !== store.rev) {
      return { ok: false, conflict: true, store };
    }
    store.enabled = payload.enabled !== false;
    if (Array.isArray(payload.messages)) {
      store.messages = payload.messages.filter((message) => typeof message === "string");
    }
    const flags = Array.isArray(payload.messageEnabled) ? payload.messageEnabled : store.messageEnabled;
    store.messageEnabled = normalizeMessageEnabled(flags, store.messages.length);
    // Per-session switches were read back but never written; keep what exists and
    // merge any session entries the caller sends.
    if (payload.sessions && typeof payload.sessions === "object" && !Array.isArray(payload.sessions)) {
      const sessions = { ...store.sessions };
      for (const [sessionId, entry] of Object.entries(payload.sessions)) {
        if (typeof sessionId !== "string" || !sessionId) continue;
        sessions[sessionId] = { enabled: !(entry && entry.enabled === false) };
      }
      store.sessions = sessions;
    }
    store.rev = store.rev + 1;
    await writeStoreAtomic(storePath, store);
    return { ok: true, conflict: false, store };
  });
}

module.exports = {
  readAutoInsertStore,
  saveAutoInsert,
};
