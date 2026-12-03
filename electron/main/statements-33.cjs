const { ipcMain, app, buildSystemPrompt, countTokens } = require("./00-requires.cjs");

// Real token count of the current system prompt (project tree, git status, etc.)
// for this rootPath — used by the renderer for context-usage estimate.
ipcMain.handle("context:estimateTokens", async (_event, rootPath, projectName, panelId) => {
  const prompt = await buildSystemPrompt({
    rootPath: rootPath || null,
    projectName,
    userDataPath: app.getPath("userData"),
    panelId: typeof panelId === "string" ? panelId : "",
  });
  return countTokens(prompt);
});
