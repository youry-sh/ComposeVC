"use strict";

const { CliFastTerminalManager } = require("./terminalManager.cjs");
const installer = require("./installer.cjs");
const configManager = require("./configManager.cjs");

const manager = new CliFastTerminalManager();
let handlersRegistered = false;

function registerHandlers(ipcMain, app) {
  manager.init(app);
  if (handlersRegistered) return;
  handlersRegistered = true;

  ipcMain.handle("clifast:getState", () => manager.getState());
  ipcMain.handle("clifast:ensure", (_event, id, cols, rows) => manager.ensure(String(id || ""), cols, rows));
  ipcMain.on("clifast:input", (_event, payload) => {
    if (payload && payload.id) manager.write(String(payload.id), String(payload.data ?? ""));
  });
  ipcMain.on("clifast:resize", (_event, payload) => {
    if (payload && payload.id) manager.resize(String(payload.id), payload.cols, payload.rows);
  });
  ipcMain.handle("clifast:create", (_event, options) => manager.create(options || {}));
  ipcMain.handle("clifast:remove", (_event, id) => manager.remove(String(id || "")));
  ipcMain.handle("clifast:reorder", (_event, ids, workspaceId) => manager.reorder(ids, workspaceId));
  ipcMain.handle("clifast:rename", (_event, id, title) => manager.rename(String(id || ""), title));
  ipcMain.handle("clifast:setCwd", (_event, id, cwd) => manager.setCwd(String(id || ""), cwd));
  ipcMain.handle("clifast:clear", (_event, id) => manager.clear(String(id || "")));
  ipcMain.handle("clifast:restart", (_event, id) => manager.restart(String(id || "")));
  ipcMain.handle("clifast:resetGrid", (_event, count, workspaceId) => manager.resetGrid(count, workspaceId));
  ipcMain.handle("clifast:setActiveWorkspace", (_event, wsId) => manager.setActiveWorkspace(String(wsId || "")));
  ipcMain.handle("clifast:createWorkspace", (_event, name) => manager.createWorkspace(name));
  ipcMain.handle("clifast:removeWorkspace", (_event, wsId) => manager.removeWorkspace(String(wsId || "")));
  ipcMain.handle("clifast:renameWorkspace", (_event, wsId, name) => manager.renameWorkspace(String(wsId || ""), name));

  ipcMain.handle("clifast:agentsScan", () => installer.scanAgents());
  ipcMain.handle("clifast:agentsInstall", (_event, ids) => installer.installAgents(ids));
  ipcMain.handle("clifast:agentsInstallStatus", () => installer.getInstallStatus());
  ipcMain.handle("clifast:agentsCancelInstall", (_event, agentId) => installer.cancelInstall(agentId || null));
  ipcMain.handle("clifast:configsScanAll", () => configManager.scanAllConfigs());
  ipcMain.handle("clifast:configsFind", (_event, agentId) => configManager.collectAgentConfigFiles(String(agentId || "")));
  ipcMain.handle("clifast:configRead", (_event, filePath) => configManager.readConfigFile(String(filePath || "")));
  ipcMain.handle("clifast:configWrite", (_event, filePath, content) => configManager.writeConfigFile(String(filePath || ""), content));
}

function dispose() {
  manager.dispose();
}

function flushSync() {
  manager.flushSync();
}

module.exports = {
  registerHandlers,
  dispose,
  flushSync,
};
