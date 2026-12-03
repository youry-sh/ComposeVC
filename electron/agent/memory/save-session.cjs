const { metaKey } = require("./derive-title.cjs");
const { listSessionsPage } = require("./list-sessions-page.cjs");
const p05 = require("./load-session.cjs");
const p06 = require("./write-session-payload.cjs");


async function saveSession(app, rootPath, sessionId, messages, metadata = {}) {
  const throttle = metadata.throttle === true;
  const force = metadata.force === true || !throttle;
  const cacheKey = metaKey(rootPath, sessionId);
  const meta = { ...metadata };
  delete meta.throttle;
  delete meta.force;

  if (!force) {
    const now = Date.now();
    const last = p05.lastSaveAt.get(cacheKey) || 0;
    const wait = p05.SAVE_THROTTLE_MS - (now - last);
    if (wait > 0) {
      return new Promise((resolve, reject) => {
        const existing = p05.pendingSaves.get(cacheKey);
        if (existing) {
          existing.messages = messages;
          existing.metadata = { ...existing.metadata, ...meta };
          existing.rootPath = rootPath;
          existing.app = app;
          existing.resolve = resolve;
          existing.reject = reject;
          return;
        }
        const entry = {
          messages,
          metadata: meta,
          rootPath,
          app,
          resolve,
          reject,
          timer: setTimeout(() => {
            void p06.flushPendingSave(app, rootPath, sessionId).catch(() => {});
          }, wait),
        };
        p05.pendingSaves.set(cacheKey, entry);
      });
    }
  }

  if (p05.pendingSaves.has(cacheKey)) {
    const existing = p05.pendingSaves.get(cacheKey);
    existing.messages = messages;
    existing.metadata = { ...existing.metadata, ...meta };
    existing.rootPath = rootPath;
    existing.app = app;
    return p06.flushPendingSave(app, rootPath, sessionId);
  }

  return p06.writeSessionPayload(app, rootPath, sessionId, messages, meta);
}


async function flushAllPendingSaves(app) {
  const entries = [...p05.pendingSaves.entries()];
  for (const [cacheKey, pending] of entries) {
    if (!pending) continue;
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    const parts = String(cacheKey).split("::");
    if (parts.length < 2) continue;
    const sessionId = parts.slice(1).join("::");
    const rootPathHint = pending.rootPath || null;
    try {
      await p06.writeSessionPayload(
        app,
        rootPathHint,
        sessionId,
        pending.messages,
        pending.metadata || {}
      );
      pending.resolve?.(true);
    } catch (err) {
      pending.reject?.(err);
    } finally {
      p05.pendingSaves.delete(cacheKey);
    }
  }
}


async function listSessions(app, rootPath) {
  // Compatibility path for callers that explicitly request the legacy full list.
  const result = await listSessionsPage(app, rootPath, {
    page: 1,
    pageSize: Number.MAX_SAFE_INTEGER,
    unbounded: true,
  });
  return result.sessions;
}
exports.saveSession = saveSession;
exports.flushAllPendingSaves = flushAllPendingSaves;
exports.listSessions = listSessions;
