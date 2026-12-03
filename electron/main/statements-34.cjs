const { ipcMain, app, compactMessages, trackExternalUsage, memory, BrowserWindow, chatSessions } = require("./00-requires.cjs");
const { readProviderConfig } = require("./default-provider-config.cjs");


ipcMain.handle("chat:compact", async (_event, request) => {
  const config = await readProviderConfig();
  const model = config.models.find((item) => item.id === request.modelId);
  if (!model) {
    throw new Error("Selected model not found");
  }

  const provider = config.providers.find((item) => item.id === model.providerId);
  if (!provider) {
    throw new Error("Provider for selected model not found");
  }

  if (!provider.apiKey) {
    throw new Error(`API key is empty for ${provider.name}`);
  }

  const sessionId = request.sessionId || null;
  const rootPath = request.rootPath || null;
  const userDataPath = app.getPath("userData");
  const messages = Array.isArray(request.messages) ? request.messages : [];

  const result = await compactMessages({
    provider,
    model,
    messages,
    keepRecent: request.keepRecent,
    tokenCountingMode: config.tokenCountingMode || "provider",
  });
  trackExternalUsage({
    userDataPath,
    provider,
    model,
    usage: result.usage,
  });

  if (sessionId) {
    await memory.saveSession(app, rootPath, sessionId, result.compactedMessages, {
      contextTokens:
        typeof result.tokensAfter === "number" && result.tokensAfter > 0
          ? result.tokensAfter
          : undefined,
      force: true,
    });
  }

  return result;
});




ipcMain.handle("memory:loadSession", async (_event, rootPath, sessionId) => {
  return memory.loadSession(app, rootPath || null, sessionId || null);
});


ipcMain.handle("memory:listSessions", async (_event, rootPath) => {
  return memory.listSessions(app, rootPath || null);
});


ipcMain.handle("memory:listSessionsPage", async (_event, rootPath, options) => {
  return memory.listSessionsPage(app, rootPath || null, options || {});
});


ipcMain.handle("memory:createSession", async (_event, rootPath, options) => {
  return memory.createSession(app, rootPath || null, options || {});
});


ipcMain.handle("memory:listChatBookmarks", async () => {
  return memory.listChatBookmarks(app);
});


ipcMain.handle("memory:saveChatBookmark", async (_event, input) => {
  return memory.saveChatBookmark(app, input || {});
});
