const { fs, path, crypto, stripInternalUserNudges } = require("./00-requires.cjs");
const { SESSION_ID_RE, getSessionPath } = require("./get-history-dir.cjs");
const { rememberSessionMeta } = require("./derive-title.cjs");
const { writeSessionFileAtomic } = require("./load-session.cjs");
const { flushPendingSaveForSession } = require("./write-session-payload.cjs");
const { findSessionById, saveChatBookmark } = require("./save-chat-bookmark.cjs");
const { CHAT_ARCHIVE_FORMAT, CHAT_ARCHIVE_VERSION, CHAT_ARCHIVE_MAX_BYTES, sessionFingerprint, duplicateSession } = require("./duplicate-session.cjs");


async function writeChatArchive(app, rootPath, items, outPath) {
  const chats = [];
  const missing = [];
  for (const item of Array.isArray(items) ? items : []) {
    const chatId = String(item?.chatId || "").trim().toLowerCase();
    if (!SESSION_ID_RE.test(chatId)) {
      missing.push(chatId || "(empty)");
      continue;
    }
    // A throttled save may still be queued — flush so the archive has the newest turns.
    await flushPendingSaveForSession(app, rootPath, chatId).catch(() => {});
    const session = await findSessionById(app, rootPath, chatId);
    if (!session) {
      missing.push(chatId);
      continue;
    }
    chats.push({
      name: String(item?.name || session.title || "Untitled chat").trim().slice(0, 120),
      chatId,
      session,
    });
  }
  if (!chats.length) {
    return { ok: false, code: "not_found", error: "Chat history not found", missing };
  }
  const payload = {
    format: CHAT_ARCHIVE_FORMAT,
    version: CHAT_ARCHIVE_VERSION,
    exportedAt: new Date().toISOString(),
    chats,
  };
  await writeSessionFileAtomic(outPath, payload);
  return {
    ok: true,
    path: outPath,
    count: chats.length,
    messages: chats.reduce((sum, chat) => sum + (Array.isArray(chat.session.messages) ? chat.session.messages.length : 0), 0),
    missing,
  };
}


async function readChatArchive(filePath) {
  const stat = await fs.promises.stat(filePath);
  if (stat.size > CHAT_ARCHIVE_MAX_BYTES) throw new Error("Archive is too large");
  const parsed = JSON.parse(await fs.promises.readFile(filePath, "utf8"));
  // Also accept a bare session file (<history>/<project>/sessions/<id>.json).
  if (parsed && !parsed.format && SESSION_ID_RE.test(String(parsed.sessionId || "")) && Array.isArray(parsed.messages)) {
    return [{ name: parsed.title || "Imported chat", chatId: parsed.sessionId, session: parsed }];
  }
  if (!parsed || parsed.format !== CHAT_ARCHIVE_FORMAT || !Array.isArray(parsed.chats)) {
    throw new Error("Not a ComposeVC chat archive");
  }
  if (Number(parsed.version) > CHAT_ARCHIVE_VERSION) throw new Error("Archive was made by a newer ComposeVC version");
  return parsed.chats;
}


async function importChatArchives(app, rootPath, filePaths) {
  const imported = [];
  const errors = [];
  for (const filePath of Array.isArray(filePaths) ? filePaths : []) {
    let chats;
    try {
      chats = await readChatArchive(filePath);
    } catch (error) {
      errors.push({ file: path.basename(String(filePath)), error: error?.message || String(error) });
      continue;
    }
    for (const chat of chats) {
      const session = chat?.session;
      if (!session || typeof session !== "object" || !Array.isArray(session.messages)) {
        errors.push({ file: path.basename(String(filePath)), error: `Chat "${chat?.name || "?"}" has no messages array` });
        continue;
      }
      const originalId = String(chat.chatId || session.sessionId || "").trim().toLowerCase();
      const existing = SESSION_ID_RE.test(originalId) ? await findSessionById(app, rootPath, originalId) : null;
      let chatId;
      let status;
      if (SESSION_ID_RE.test(originalId) && !existing) {
        chatId = originalId;
        status = "imported";
      } else if (existing && sessionFingerprint(existing) === sessionFingerprint(session)) {
        chatId = originalId;
        status = "already";
      } else {
        chatId = crypto.randomUUID();
        status = "imported-new-id";
      }
      if (status !== "already") {
        const now = Date.now();
        const payload = {
          ...session,
          sessionId: chatId,
          messages: stripInternalUserNudges(session.messages),
          createdAt: Number(session.createdAt) || now,
          updatedAt: now,
        };
        await writeSessionFileAtomic(getSessionPath(app, rootPath, chatId), payload);
        rememberSessionMeta(rootPath, chatId, payload);
      }
      const name = String(chat.name || session.title || "Imported chat").trim().slice(0, 120) || "Imported chat";
      const bookmark = await saveChatBookmark(app, { chatId, name });
      imported.push({ name, chatId, originalId, status, messages: session.messages.length, bookmarkId: bookmark.id });
    }
  }
  return { ok: imported.length > 0, imported, errors };
}


async function pasteSession(app, rootPath, sourceSessionId) {
  const result = await duplicateSession(app, rootPath, sourceSessionId, { setActive: true });
  return result.ok ? result.session : null;
}
module.exports = { writeChatArchive, readChatArchive, importChatArchives, pasteSession };
