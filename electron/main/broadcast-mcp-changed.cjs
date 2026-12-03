const { ipcMain, path, fs, shell, mcpManager, app, BrowserWindow } = require("./00-requires.cjs");


ipcMain.handle("mcp:list", async () => mcpManager.listServers(app.getPath("userData")));

ipcMain.handle("mcp:add", async (_event, input = {}) => {
  const server = await mcpManager.addServer(app.getPath("userData"), input);
  broadcastMcpChanged({ type: "added", server });
  return server;
});

ipcMain.handle("mcp:update", async (_event, id, patch = {}) => {
  const server = await mcpManager.updateServer(app.getPath("userData"), id, patch);
  broadcastMcpChanged({ type: "updated", server });
  return server;
});

ipcMain.handle("mcp:remove", async (_event, id) => {
  const result = await mcpManager.removeServer(app.getPath("userData"), id);
  broadcastMcpChanged({ type: "removed", server: result.server });
  return result;
});

ipcMain.handle("mcp:connect", async (_event, id) => {
  const entry = await mcpManager.connect(app.getPath("userData"), id, { force: true });
  broadcastMcpChanged({ type: "status", name: entry.server.name });
  return { server: entry.server, tools: entry.tools };
});

ipcMain.handle("mcp:disconnect", async (_event, id) => {
  const result = await mcpManager.disconnect(app.getPath("userData"), id);
  broadcastMcpChanged({ type: "status", name: result.name });
  return result;
});

ipcMain.handle("mcp:refresh", async (_event, id) => {
  const result = await mcpManager.refresh(app.getPath("userData"), id);
  broadcastMcpChanged({ type: "status", name: result.server.name });
  return result;
});

ipcMain.handle("mcp:inspect", async (_event, id) => mcpManager.inspectServer(app.getPath("userData"), id));

ipcMain.handle("mcp:import", async (_event, config, options = {}) => {
  const result = await mcpManager.importConfig(app.getPath("userData"), config, options);
  broadcastMcpChanged({ type: "changed" });
  return result;
});

ipcMain.handle("mcp:registrySearch", async (_event, options = {}) => {
  const { searchRegistry } = require("../mcp/mcpRegistry.cjs");
  return searchRegistry(options || {});
});

ipcMain.handle("mcp:registryInstall", async (_event, raw, overrides = {}) => {
  const result = await mcpManager.installRegistryServer(app.getPath("userData"), raw, overrides || {});
  broadcastMcpChanged({ type: result.already ? "status" : "added", server: result.server });
  return result;
});

ipcMain.handle("mcp:workspaceRoot", async () => {
  const root = path.join(app.getPath("userData"), "workspace");
  await fs.promises.mkdir(root, { recursive: true });
  return { ok: true, path: root };
});

ipcMain.handle("mcp:projectList", async (_event, rootPath) => {
  return mcpManager.listProjectServers(app.getPath("userData"), rootPath || null);
});

ipcMain.handle("mcp:projectSet", async (_event, rootPath, serverId, enabled) => {
  const result = await mcpManager.setProjectServer(app.getPath("userData"), rootPath || null, serverId, enabled === true);
  broadcastMcpChanged({ type: "project", server: result.server, rootPath: result.rootPath });
  return result;
});


function broadcastMcpChanged(payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    try { win.webContents.send("mcp:changed", payload || { type: "changed" }); } catch {}
  }
}


module.exports = { broadcastMcpChanged };
