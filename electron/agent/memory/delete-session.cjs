const { fs } = require("./00-requires.cjs");
const { getSessionPath, projectKey, getSessionsDir } = require("./get-history-dir.cjs");
const { clearChatScroll } = require("./read-scroll-state.cjs");
const { sessionMetaCache, metaKey, getActiveSessionId, activeSessionCache, setActiveSessionId, rememberSessionMeta } = require("./derive-title.cjs");
const { lastSaveAt, pendingSaves } = require("./load-session.cjs");
const { listSessions } = require("./save-session.cjs");


async function deleteSession(app, rootPath, sessionId) {
  try {
    await fs.promises.unlink(getSessionPath(app, rootPath, sessionId));
  } catch {
  }
  sessionMetaCache.delete(metaKey(rootPath, sessionId));
  clearChatScroll(app, rootPath, sessionId);
  const active = await getActiveSessionId(app, rootPath);
  if (active === sessionId) {
    activeSessionCache.delete(projectKey(rootPath));
    const remaining = await listSessions(app, rootPath);
    if (remaining[0]) {
      await setActiveSessionId(app, rootPath, remaining[0].sessionId);
    } else {
      await setActiveSessionId(app, rootPath, null);
    }
  }
  return { deleted: true };
}


/**
 * Patch session flags/meta without rewriting the full message transcript.
 * @param {{ oneShot?: boolean, title?: string }} patch
 */
async function updateSessionMeta(app, rootPath, sessionId, patch = {}) {
  if (!sessionId) throw new Error("sessionId required");
  const sessionPath = getSessionPath(app, rootPath, sessionId);
  let parsed = null;
  try {
    const raw = await fs.promises.readFile(sessionPath, "utf8");
    parsed = JSON.parse(raw);
  } catch {
    parsed = {
      sessionId,
      title: "New chat",
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
      oneShot: false,
    };
  }
  if (typeof patch.oneShot === "boolean") {
    parsed.oneShot = patch.oneShot === true;
  }
  if (typeof patch.title === "string" && patch.title.trim()) {
    parsed.title = patch.title.trim();
  }
  parsed.sessionId = sessionId;
  parsed.updatedAt = Date.now();
  if (!Array.isArray(parsed.messages)) parsed.messages = [];
  const dir = getSessionsDir(app, rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(sessionPath, JSON.stringify(parsed), "utf8");
  rememberSessionMeta(rootPath, sessionId, parsed);
  return parsed;
}


async function clearSessionTranscript(app, rootPath, sessionId, options = {}) {
  if (!sessionId) throw new Error("sessionId required");
  const sessionPath = getSessionPath(app, rootPath, sessionId);
  let existing = null;
  try {
    const raw = await fs.promises.readFile(sessionPath, "utf8");
    existing = JSON.parse(raw);
  } catch {
    existing = null;
  }
  const oneShot =
    typeof options.oneShot === "boolean"
      ? options.oneShot === true
      : existing?.oneShot === true;
  const title =
    typeof options.title === "string" && options.title.trim()
      ? options.title.trim()
      : existing?.title || "New chat";
  const payload = {
    sessionId,
    title,
    messages: [],
    createdAt: existing?.createdAt || Date.now(),
    updatedAt: Date.now(),
    oneShot,
  };
  const dir = getSessionsDir(app, rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(sessionPath, JSON.stringify(payload), "utf8");
  rememberSessionMeta(rootPath, sessionId, payload);
  const cacheKey = metaKey(rootPath, sessionId);
  lastSaveAt.delete(cacheKey);
  const pending = pendingSaves.get(cacheKey);
  if (pending) {
    if (pending.timer) clearTimeout(pending.timer);
    pendingSaves.delete(cacheKey);
  }
  return payload;
}
module.exports = { deleteSession, updateSessionMeta, clearSessionTranscript };
