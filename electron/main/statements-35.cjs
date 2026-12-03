const { ipcMain, app, BrowserWindow, dialog, path, memory, clipboard, promptsStore } = require("./00-requires.cjs");


// Chat archive: export one or more saved chats into a portable .json file.
ipcMain.handle("memory:exportChatArchive", async (_event, rootPath, items) => {
  try {
    const list = Array.isArray(items) ? items : [];
    if (!list.length) return { ok: false, code: "missing_id", error: "Nothing to export" };
    let base = "";
    try {
      base = app.getPath("documents");
    } catch {
      base = app.getPath("userData");
    }
    const first = String(list[0]?.name || "chat").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "chat";
    const stamp = new Date().toISOString().slice(0, 10);
    const win = BrowserWindow.getFocusedWindow();
    const picked = await dialog.showSaveDialog(win || undefined, {
      title: "Выгрузить чат в архив",
      defaultPath: path.join(base, `${list.length > 1 ? "chats" : first}-${stamp}.cvcchat.json`),
      filters: [{ name: "ComposeVC chat archive", extensions: ["json"] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };
    let outPath = String(picked.filePath);
    if (!/\.json$/i.test(outPath)) outPath = `${outPath}.json`;
    return await memory.writeChatArchive(app, rootPath || null, list, outPath);
  } catch (error) {
    return { ok: false, code: "write_failed", error: error?.message ? String(error.message) : String(error) };
  }
});


// Chat archive: import one or more archives (or bare session files) into this
// project's history and add every chat to "Saved chat IDs".
ipcMain.handle("memory:importChatArchive", async (_event, rootPath) => {
  try {
    const win = BrowserWindow.getFocusedWindow();
    const picked = await dialog.showOpenDialog(win || undefined, {
      title: "Импорт чатов из архива",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "ComposeVC chat archive", extensions: ["json"] },
        { name: "Все файлы", extensions: ["*"] },
      ],
    });
    if (picked.canceled || !picked.filePaths?.length) return { ok: false, canceled: true, imported: [], errors: [] };
    return await memory.importChatArchives(app, rootPath || null, picked.filePaths);
  } catch (error) {
    return { ok: false, imported: [], errors: [{ file: "", error: error?.message ? String(error.message) : String(error) }] };
  }
});


ipcMain.handle("memory:deleteChatBookmark", async (_event, bookmarkId) => {
  return memory.deleteChatBookmark(app, bookmarkId);
});


ipcMain.handle("memory:copySession", async (_event, rootPath, sessionId) => {
  const result = await memory.copySession(app, rootPath || null, sessionId);
  if (result.copied && result.sessionId) clipboard.writeText(result.sessionId);
  return result;
});


ipcMain.handle("memory:pasteSession", async (_event, rootPath) => {
  const sourceSessionId = clipboard.readText().trim();
  return memory.pasteSession(app, rootPath || null, sourceSessionId);
});


ipcMain.handle("memory:duplicateSession", async (_event, rootPath, sourceSessionId, options) => {
  return memory.duplicateSession(app, rootPath || null, sourceSessionId, options || {});
});


ipcMain.handle("memory:deleteSession", async (_event, rootPath, sessionId) => {
  return memory.deleteSession(app, rootPath || null, sessionId);
});


ipcMain.handle("memory:updateSessionMeta", async (_event, rootPath, sessionId, patch) => {
  return memory.updateSessionMeta(app, rootPath || null, sessionId, patch || {});
});


ipcMain.handle("memory:getChatScroll", async (_event, rootPath, sessionId) => {
  return memory.getChatScroll(app, rootPath || null, sessionId || null);
});


ipcMain.handle("memory:saveChatScroll", async (_event, rootPath, sessionId, position) => {
  return memory.saveChatScroll(app, rootPath || null, sessionId || null, position || {});
});


ipcMain.handle("memory:clearSessionTranscript", async (_event, rootPath, sessionId, options) => {
  return memory.clearSessionTranscript(app, rootPath || null, sessionId, options || {});
});




// ── Prompts: user prompt snippets for the Шторы "Prompts" tab ─────────────

ipcMain.handle("prompts:list", async () => {
  try {
    return await promptsStore.readAll(app.getPath("userData"));
  } catch (error) {
    return {
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      prompts: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
});
