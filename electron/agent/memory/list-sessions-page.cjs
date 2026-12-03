const { path, fs } = require("./00-requires.cjs");
const { getSessionsDir, getLegacyHistoryDirs, projectKey, getBookmarksPath } = require("./get-history-dir.cjs");


/**
 * Read only the metadata required for the requested history window.
 * Current session files are already written with compact JSON, so extracting their
 * small header avoids parsing every transcript when opening the history dialog.
 */
async function listSessionsPage(app, rootPath, options = {}) {
  const requestedPageSize = Math.max(1, Number.parseInt(options.pageSize, 10) || 20);
  const pageSize = options.unbounded === true ? requestedPageSize : Math.min(100, requestedPageSize);
  const requestedPage = Math.max(1, Number.parseInt(options.page, 10) || 1);
  const query = typeof options.query === "string" ? options.query.trim().toLowerCase() : "";
  const dirs = [
    getSessionsDir(app, rootPath),
    ...getLegacyHistoryDirs(app).map((historyDir) => path.join(historyDir, projectKey(rootPath), "sessions")),
  ];
  const seen = new Set();
  const allSessions = [];

  for (const dir of dirs) {
    try {
      const files = await fs.promises.readdir(dir);
      const jsonFiles = files.filter((file) => file.endsWith(".json"));
      const sessions = await Promise.all(
        jsonFiles.map(async (file) => {
          const sessionPath = path.join(dir, file);
          let handle;
          try {
            // Session payloads can contain long tool transcripts. Read only the
            // JSON header; mtime is the persisted update order, so no full file
            // parse is needed just to paint a history page.
            const [stat, opened] = await Promise.all([fs.promises.stat(sessionPath), fs.promises.open(sessionPath, "r")]);
            handle = opened;
            const buffer = Buffer.alloc(8192);
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
            const header = buffer.subarray(0, bytesRead).toString("utf8");
            const sessionId = (header.match(/"sessionId":"([^"]+)"/) || [])[1] || file.replace(/\.json$/, "");
            const titleEncoded = (header.match(/"title":"((?:\\.|[^"\\])*)"/) || [])[1];
            let title = "New chat";
            if (titleEncoded) {
              try { title = JSON.parse(`"${titleEncoded}"`) || title; } catch { /* keep fallback */ }
            }
            return {
              sessionId,
              title,
              updatedAt: Number((header.match(/"updatedAt":(\d+)/) || [])[1]) || Math.floor(stat.mtimeMs),
              createdAt: Number((header.match(/"createdAt":(\d+)/) || [])[1]) || Math.floor(stat.birthtimeMs || stat.ctimeMs),
              // Counting messages requires parsing the entire transcript; 0 signals
              // that the compact page endpoint intentionally did not load it.
              messageCount: 0,
              oneShot: /"oneShot":true/.test(header),
            };
          } catch {
            return null;
          } finally {
            await handle?.close().catch(() => {});
          }
        })
      );
      for (const session of sessions) {
        if (!session || seen.has(session.sessionId)) continue;
        seen.add(session.sessionId);
        if (session.title === "Wallpaper") continue;
        if (query && !session.title.toLowerCase().includes(query)) continue;
        allSessions.push(session);
      }
    } catch {
      // directory missing or unreadable
    }
  }

  allSessions.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  const total = allSessions.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, totalPages);
  const start = (page - 1) * pageSize;
  return {
    sessions: allSessions.slice(start, start + pageSize),
    page,
    pageSize,
    total,
    totalPages,
    query,
  };
}


async function listChatBookmarks(app) {
  try {
    const raw = await fs.promises.readFile(getBookmarksPath(app), "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item.id === "string" && typeof item.chatId === "string")
      .map((item) => ({
        id: item.id,
        chatId: item.chatId,
        name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : "Untitled chat",
        createdAt: Number(item.createdAt) || Date.now(),
        updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}
module.exports = { listSessionsPage, listChatBookmarks };
