const { crypto, fs, path } = require("./00-requires.cjs");
const { getBookmarksPath, getSessionPath, SESSION_ID_RE, getHistoryDir, getLegacyHistoryDirs } = require("./get-history-dir.cjs");
const { writeSessionFileAtomic } = require("./load-session.cjs");
const { flushPendingSave } = require("./write-session-payload.cjs");
const { listChatBookmarks } = require("./list-sessions-page.cjs");


async function saveChatBookmark(app, input = {}) {
  const chatId = typeof input.chatId === "string" ? input.chatId.trim() : "";
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!chatId) throw new Error("Chat ID is required");
  if (!name) throw new Error("Chat name is required");

  const bookmarks = await listChatBookmarks(app);
  const now = Date.now();
  const existingIndex = bookmarks.findIndex((bookmark) => bookmark.chatId === chatId);
  const bookmark = {
    id: existingIndex >= 0 ? bookmarks[existingIndex].id : crypto.randomUUID(),
    chatId,
    name,
    createdAt: existingIndex >= 0 ? bookmarks[existingIndex].createdAt : now,
    updatedAt: now,
  };
  if (existingIndex >= 0) bookmarks.splice(existingIndex, 1, bookmark);
  else bookmarks.unshift(bookmark);
  await writeSessionFileAtomic(getBookmarksPath(app), bookmarks);
  return bookmark;
}


async function deleteChatBookmark(app, bookmarkId) {
  const bookmarks = await listChatBookmarks(app);
  const next = bookmarks.filter((bookmark) => bookmark.id !== bookmarkId);
  await writeSessionFileAtomic(getBookmarksPath(app), next);
  return { deleted: next.length !== bookmarks.length };
}


async function copySession(app, rootPath, sessionId) {
  if (!sessionId) return { copied: false, error: "sessionId required" };
  await flushPendingSave(app, rootPath, sessionId);
  try {
    const raw = await fs.promises.readFile(getSessionPath(app, rootPath, sessionId), "utf8");
    const parsed = JSON.parse(raw);
    return {
      copied: true,
      sessionId: parsed.sessionId || sessionId,
      messageCount: Array.isArray(parsed.messages) ? parsed.messages.length : 0,
    };
  } catch {
    return { copied: false, error: "session not found" };
  }
}


async function findSessionById(app, rootPath, sessionId) {
  if (typeof sessionId !== "string" || !SESSION_ID_RE.test(sessionId)) return null;
  const directPaths = [getSessionPath(app, rootPath, sessionId)];
  const historyDirs = [getHistoryDir(app), ...getLegacyHistoryDirs(app)];
  for (const historyDir of historyDirs) {
    try {
      const projects = await fs.promises.readdir(historyDir, { withFileTypes: true });
      for (const project of projects) {
        if (!project.isDirectory()) continue;
        directPaths.push(path.join(historyDir, project.name, "sessions", `${sessionId}.json`));
      }
    } catch {
      // history directory missing or unavailable
    }
  }
  for (const sessionPath of [...new Set(directPaths)]) {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(sessionPath, "utf8"));
      if (parsed?.sessionId === sessionId) return parsed;
    } catch {
      // try the next location
    }
  }
  return null;
}
module.exports = { saveChatBookmark, deleteChatBookmark, copySession, findSessionById };
