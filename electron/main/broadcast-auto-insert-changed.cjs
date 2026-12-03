const { ipcMain, app, agentPrompts, BrowserWindow, autoInsert, workClock } = require("./00-requires.cjs");


ipcMain.handle("agentPrompts:read", async () => {
  const userDataPath = app.getPath("userData");
  const registry = require("../tools/registry.cjs");
  const tools = registry.TOOLS || [];

  // Collect default tool prompts
  const defaults = {};
  for (const tool of tools) {
    if (tool.name && tool.description) {
      defaults[tool.name] = tool.description;
    }
  }

  // Read overrides
  const overrides = await agentPrompts.readPromptOverrides(userDataPath);

  // Build system prompt default
  const { buildSystemPrompt } = require("../agent/context.cjs");
  const systemDefault = await buildSystemPrompt({
    rootPath: null,
    projectName: null,
    userDataPath,
  });

  return {
    system: {
      name: "System prompt",
      default: systemDefault,
      custom: overrides.system || "",
    },
    tools: Object.entries(defaults).map(([name, desc]) => ({
      name,
      default: desc,
      custom: overrides.tools[name] || "",
    })),
  };
});


ipcMain.handle("agentPrompts:saveTool", async (_event, toolName, content) => {
  await agentPrompts.saveToolPrompt(app.getPath("userData"), toolName, content);
  return true;
});


ipcMain.handle("agentPrompts:saveSystem", async (_event, content) => {
  await agentPrompts.saveSystemPrompt(app.getPath("userData"), content);
  return true;
});


ipcMain.handle("agentPrompts:resetTool", async (_event, toolName) => {
  await agentPrompts.resetToolPrompt(app.getPath("userData"), toolName);
  return true;
});


ipcMain.handle("agentPrompts:resetSystem", async () => {
  await agentPrompts.resetSystemPrompt(app.getPath("userData"));
  return true;
});


// Auto-insert is one app-wide store, but every chat panel kept the snapshot it
// read at mount — a message added in one chat never reached the others until a
// restart. Push the authoritative store to every window after each accepted write.
function broadcastAutoInsertChanged(store) {
  if (!store) return;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      win.webContents.send("autoInsert:changed", store);
    } catch {
      // window already closing — ignore
    }
  }
}


ipcMain.handle("autoInsert:read", async () => {
  return autoInsert.readAutoInsertStore(app.getPath("userData"));
});


ipcMain.handle("autoInsert:save", async (_event, data) => {
  const result = await autoInsert.saveAutoInsert(app.getPath("userData"), data);
  if (result?.store) broadcastAutoInsertChanged(result.store);
  return result;
});


// Personal work clock (right-hand panel). One store for the whole app, so every
// window is told about every change — the panel keeps counting while closed.
function broadcastWorkClockChanged(clock) {
  if (!clock) return;
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      win.webContents.send("workClock:changed", clock);
    } catch {
      // window already closing — ignore
    }
  }
}


ipcMain.handle("workClock:read", async () => {
  return workClock.readWorkClock(app.getPath("userData"));
});


ipcMain.handle("workClock:update", async (_event, input) => {
  const result = await workClock.updateWorkClock(app.getPath("userData"), input);
  if (result?.clock) broadcastWorkClockChanged(result.clock);
  return result;
});
module.exports = { broadcastAutoInsertChanged, broadcastWorkClockChanged };
