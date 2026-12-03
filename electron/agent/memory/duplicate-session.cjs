const { crypto, stripInternalUserNudges, fs } = require("./00-requires.cjs");
const { SESSION_ID_RE, getSessionsDir, getSessionPath } = require("./get-history-dir.cjs");
const { getActiveSessionId, setActiveSessionId, buildCopyTitle, rememberSessionMeta } = require("./derive-title.cjs");
const { flushPendingSaveForSession } = require("./write-session-payload.cjs");
const { findSessionById } = require("./save-chat-bookmark.cjs");


/**
 * Clone an existing chat session into a brand-new session in the current project.
 * Never throws for expected failures (bad id, unknown session, unwritable file):
 * the renderer gets a discriminated result instead.
 */
async function duplicateSession(app, rootPath, sourceSessionId, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const sourceId = typeof sourceSessionId === "string" ? sourceSessionId.trim() : "";
  if (!sourceId) return { ok: false, code: "missing_id", error: "sessionId required" };
  if (sourceId.length !== 36) return { ok: false, code: "invalid_id", error: "Invalid session id" };
  // Ids are generated lowercase, but bookmarks may hold an uppercased id (the pattern is
  // /i) while the file names and findSessionById compare case-sensitively.
  const normalizedId = sourceId.toLowerCase();
  if (!SESSION_ID_RE.test(normalizedId)) {
    return { ok: false, code: "invalid_id", error: "Invalid session id" };
  }

  // A throttled save may still be queued for the source chat — flush it first so the
  // copy contains the newest messages. Errors here are non-fatal.
  // The flush saves through writeSessionPayload, which marks the *source* as the active
  // session: remember the previous pointer so a background copy can put it back.
  const trackActivePointer = opts.setActive === false;
  const prevActive = trackActivePointer
    ? await getActiveSessionId(app, rootPath).catch(() => null)
    : null;
  const restoreActivePointer = async () => {
    if (!trackActivePointer) return;
    try {
      // Restore the exact previous state: the remembered id, or "no active pointer".
      await setActiveSessionId(app, rootPath, typeof prevActive === "string" ? prevActive : null);
    } catch {
      console.warn("duplicateSession: could not restore the active session pointer");
    }
  };

  await flushPendingSaveForSession(app, rootPath, normalizedId);

  const source = await findSessionById(app, rootPath, normalizedId);
  if (!source) {
    await restoreActivePointer();
    return { ok: false, code: "not_found", error: "Session not found" };
  }

  const now = Date.now();
  const payload = {
    ...source,
    sessionId: crypto.randomUUID(),
    title: buildCopyTitle(source.title),
    messages: stripInternalUserNudges(Array.isArray(source.messages) ? source.messages : []),
    createdAt: now,
    updatedAt: now,
    oneShot: source.oneShot === true,
  };

  try {
    const dir = getSessionsDir(app, rootPath);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(getSessionPath(app, rootPath, payload.sessionId), JSON.stringify(payload), "utf8");
  } catch (err) {
    await restoreActivePointer();
    return { ok: false, code: "write_failed", error: err && err.message ? err.message : "Failed to write session" };
  }

  if (trackActivePointer) {
    await restoreActivePointer();
  } else {
    // Best-effort: the copy is already on disk, so an unwritable active pointer
    // (EACCES/EROFS/ENOSPC, active.json turned into a directory) must not reject the
    // promise after a successful copy and leave the renderer without a result.
    try {
      await setActiveSessionId(app, rootPath, payload.sessionId);
    } catch {
      console.warn("duplicateSession: copy written but the active session pointer was not updated");
    }
  }
  rememberSessionMeta(rootPath, payload.sessionId, payload);
  return { ok: true, session: payload };
}


// ---------------------------------------------------------------------------
// Chat archives — portable export/import of whole chats from "Saved chat IDs".
// One JSON file holds one or more chats: the bookmark name + the full session.
// Import keeps the original chat id when it is free (so a saved id stays valid
// on another machine), re-uses it when the identical chat is already here, and
// mints a new id only on a real collision. Every write is atomic (tmp+rename).
// ---------------------------------------------------------------------------
const CHAT_ARCHIVE_FORMAT = "composevc-chat-archive";

const CHAT_ARCHIVE_VERSION = 1;

const CHAT_ARCHIVE_MAX_BYTES = 512 * 1024 * 1024;


function sessionFingerprint(session) {
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  return crypto.createHash("sha1").update(JSON.stringify(messages)).digest("hex");
}
module.exports = { duplicateSession, CHAT_ARCHIVE_FORMAT, CHAT_ARCHIVE_VERSION, CHAT_ARCHIVE_MAX_BYTES, sessionFingerprint };
