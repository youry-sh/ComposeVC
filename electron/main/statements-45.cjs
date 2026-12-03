const { ipcMain, app, instructions, invalidateContextCache } = require("./00-requires.cjs");


ipcMain.handle("instructions:read", async (_event, rootPath, panelId) => {
  return instructions.readAllInstructions(
    app.getPath("userData"),
    rootPath || null,
    typeof panelId === "string" ? panelId : null
  );
});


ipcMain.handle("instructions:saveGlobal", async (_event, content) => {
  await instructions.saveGlobalInstructions(app.getPath("userData"), content);
  invalidateContextCache(null);
  return true;
});


ipcMain.handle("instructions:saveProject", async (_event, rootPath, content) => {
  await instructions.saveProjectInstructions(rootPath, content);
  invalidateContextCache(rootPath || null);
  return true;
});


ipcMain.handle("instructions:savePanel", async (_event, rootPath, panelId, content, isolated) => {
  const result = await instructions.savePanelInstructions(rootPath, panelId, content, isolated !== false);
  invalidateContextCache(rootPath || null);
  return result;
});
