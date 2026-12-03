const fs = require("fs");
const path = require("path");

/**
 * Per-chat URL binding for the Web Engine workspace.
 *
 * A chat's "web site" (usually the project's localhost dev server) is bound to
 * a stable key — the chat/session id, falling back to the project folder — so
 * two chats on the same machine never share one another's URL.
 *
 * Versioned JSON store (v1), atomic write (tmp + rename), safe read with
 * defaults for missing/corrupt fields. Small: one flat map, no per-item files.
 */

function target(userDataPath) {
  return path.join(userDataPath, "webengine", "bindings.json");
}

/** Read the bindings map, tolerant of a missing or corrupt file. */
function read(userDataPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(target(userDataPath), "utf8"));
    // An array passes `typeof === "object"` but cannot hold named keys, so it must
    // be treated as corrupt — otherwise every binding silently disappears on the
    // next write (JSON.stringify of a keyed array drops the extra properties).
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      raw.bindings &&
      typeof raw.bindings === "object" &&
      !Array.isArray(raw.bindings)
    ) {
      return raw.bindings;
    }
  } catch {
    /* missing / corrupt → start empty */
  }
  return {};
}

/** Serialized read-modify-write per store file: two chats saving at once must not drop one binding. */
const writeChains = new Map();

function withFileLock(file, task) {
  const previous = writeChains.get(file) || Promise.resolve();
  const run = previous.then(task, task);
  const guard = run.then(
    () => {},
    () => {}
  );
  writeChains.set(file, guard);
  guard.then(() => {
    if (writeChains.get(file) === guard) writeChains.delete(file);
  });
  return run;
}

/** Same rule as get(): only http(s) URLs are ever persisted. */
function parseWebUrl(value) {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

async function write(userDataPath, bindings) {
  const file = target(userDataPath);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  // tmp lives in the same directory so the final rename() stays atomic on one fs.
  await fs.promises.writeFile(tmp, JSON.stringify({ v: 1, bindings }, null, 2), "utf8");
  try {
    await fs.promises.rename(tmp, file);
  } catch (error) {
    try {
      await fs.promises.unlink(tmp);
    } catch {
      /* nothing left to clean up */
    }
    throw error;
  }
}

function get(userDataPath, key) {
  if (typeof key !== "string" || !key) return { url: null };
  const bindings = read(userDataPath);
  // Own property only: "__proto__"/"constructor" must not resolve to Object.prototype.
  const entry = Object.prototype.hasOwnProperty.call(bindings, key) ? bindings[key] : null;
  // Parse, don't trust: only keep a well-formed http(s) URL on read.
  if (entry && typeof entry === "object" && typeof entry.url === "string" && entry.url) {
    let parsed;
    try {
      parsed = new URL(entry.url);
    } catch {
      return { url: null };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return { url: null };
    return {
      url: entry.url,
      updatedAt: typeof entry.updatedAt === "number" ? entry.updatedAt : null,
    };
  }
  return { url: null };
}

async function set(userDataPath, key, url) {
  if (typeof key !== "string" || !key) return { ok: false, error: "no-chat-key" };
  // IPC-supplied key: "__proto__" would rewrite the prototype instead of adding a binding.
  if (key === "__proto__" || key === "constructor" || key === "prototype") {
    return { ok: false, error: "bad-chat-key" };
  }
  if (typeof url !== "string" || !url) return { ok: false, error: "no-url" };
  // get() already refuses non-http(s) values; write the same rule here so the UI
  // never "saves" something that will read back as empty.
  if (!parseWebUrl(url)) return { ok: false, error: "invalid-url" };
  const file = target(userDataPath);
  return withFileLock(file, async () => {
    const bindings = read(userDataPath);
    bindings[key] = { url, updatedAt: Date.now() };
    await write(userDataPath, bindings);
    return { ok: true, url };
  });
}

module.exports = { get, set };
