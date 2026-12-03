const { fs, stripInternalUserNudges } = require("./00-requires.cjs");
const { getSessionsDir, getSessionPath } = require("./get-history-dir.cjs");
const { metaKey, sessionMetaCache, deriveTitle, setActiveSessionId, rememberSessionMeta } = require("./derive-title.cjs");
const p05 = require("./load-session.cjs");


async function writeSessionPayload(app, rootPath, sessionId, messages, metadata = {}) {
  const dir = getSessionsDir(app, rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const sessionPath = getSessionPath(app, rootPath, sessionId);

  const cacheKey = metaKey(rootPath, sessionId);
  let cached = sessionMetaCache.get(cacheKey);
  let existingTitle = cached?.title || null;
  let createdAt = cached?.createdAt || Date.now();
  let existingContextTokens = cached?.contextTokens ?? null;
  let existingUsage = cached?.usage || null;
  let existingOneShot = cached?.oneShot === true;

  if (!cached) {
    try {
      const raw = await fs.promises.readFile(sessionPath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed.title && parsed.title !== "New chat") existingTitle = parsed.title;
      if (parsed.createdAt) createdAt = parsed.createdAt;
      if (typeof parsed.contextTokens === "number") existingContextTokens = parsed.contextTokens;
      if (parsed.usage && typeof parsed.usage === "object") existingUsage = parsed.usage;
      if (parsed.oneShot === true) existingOneShot = true;
    } catch {
    }
  }

  let contextTokens = existingContextTokens;
  if (typeof metadata.contextTokens === "number" && Number.isFinite(metadata.contextTokens)) {
    if (metadata.contextTokens > 0 || metadata.contextTokens === 0) {
      contextTokens = metadata.contextTokens;
    }
  }
  const usage = metadata.usage && typeof metadata.usage === "object" ? metadata.usage : existingUsage;
  const oneShot =
    typeof metadata.oneShot === "boolean" ? metadata.oneShot === true : existingOneShot;
  const cleanMessages = stripInternalUserNudges(messages);
  let title = existingTitle;
  if (!title || title === "New chat") {
    title = deriveTitle(cleanMessages);
  }
  const payload = {
    sessionId,
    title,
    messages: cleanMessages,
    createdAt,
    updatedAt: Date.now(),
    oneShot,
  };
  if (typeof contextTokens === "number") payload.contextTokens = contextTokens;
  if (usage) payload.usage = usage;

  await p05.writeSessionFileAtomic(sessionPath, payload);
  await setActiveSessionId(app, rootPath, sessionId);
  rememberSessionMeta(rootPath, sessionId, payload);
  p05.lastSaveAt.set(cacheKey, Date.now());
  return payload;
}


async function flushPendingSave(app, rootPath, sessionId) {
  const cacheKey = metaKey(rootPath, sessionId);
  if (p05.saveInFlight.get(cacheKey)) return p05.saveInFlight.get(cacheKey);
  const pending = p05.pendingSaves.get(cacheKey);
  if (!pending) return null;
  p05.pendingSaves.delete(cacheKey);
  if (pending.timer) {
    clearTimeout(pending.timer);
    pending.timer = null;
  }
  const job = writeSessionPayload(app, rootPath, sessionId, pending.messages, pending.metadata)
    .then((payload) => {
      pending.resolve?.(payload);
      return payload;
    })
    .catch((err) => {
      pending.reject?.(err);
      throw err;
    })
    .finally(() => {
      p05.saveInFlight.delete(cacheKey);
      if (p05.pendingSaves.has(cacheKey)) {
        void flushPendingSave(app, rootPath, sessionId);
      }
    });
  p05.saveInFlight.set(cacheKey, job);
  return job;
}


// Make sure a duplicated session is written with the freshest transcript, even when
// the renderer save was throttled. Best-effort: a failed flush must not block the copy.
async function flushPendingSaveForSession(app, rootPath, sessionId) {
  try {
    await flushPendingSave(app, rootPath, sessionId);
  } catch {
    /* best-effort */
  }
  for (const [key, entry] of [...p05.pendingSaves.entries()]) {
    const sep = String(key).indexOf("::");
    if (sep < 0 || key.slice(sep + 2) !== sessionId) continue;
    const entryRootPath = entry && typeof entry.rootPath !== "undefined" ? entry.rootPath : rootPath;
    try {
      await flushPendingSave(app, entryRootPath, sessionId);
    } catch {
      /* best-effort */
    }
  }
}
exports.writeSessionPayload = writeSessionPayload;
exports.flushPendingSave = flushPendingSave;
exports.flushPendingSaveForSession = flushPendingSaveForSession;
