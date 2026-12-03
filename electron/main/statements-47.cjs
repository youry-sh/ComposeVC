const { ipcMain, BrowserWindow, dialog, app, fs, invalidateContextCache, path, usageStore } = require("./00-requires.cjs");
const { getMediaMimeType } = require("./append-crash-log.cjs");
const { buildTree } = require("./build-tree.cjs");
const { searchProject } = require("./search-project.cjs");
const { getMainWindow } = require("./main-window.cjs");


ipcMain.handle("folder:open", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender) || getMainWindow() || undefined;
  const result = await dialog.showOpenDialog(win, {
    title: "Выбрать папку проекта",
    defaultPath: app.getPath("home"),
    properties: ["openDirectory", "createDirectory"],
  });

  if (result.canceled || result.filePaths.length === 0) {
    return null;
  }

  const rootPath = result.filePaths[0];
  const stat = await fs.promises.stat(rootPath);
  if (!stat.isDirectory()) {
    throw new Error("Selected path is not a directory");
  }

  // The chat slot only needs its workspace identity. Building a recursive file
  // tree here makes folder switching fail on an unreadable nested entry or a
  // broken symlink, even though the selected root itself is valid.
  invalidateContextCache(rootPath);
  return {
    id: rootPath,
    name: path.basename(rootPath) || rootPath,
    path: rootPath,
    type: "folder",
    children: [],
  };
});


ipcMain.handle("folder:read", async (_event, rootPath) => {
  invalidateContextCache(rootPath);
  return await buildTree(rootPath);
});


ipcMain.handle("project:search", async (_event, rootPath, query) => {
  return searchProject(rootPath, query || "");
});


ipcMain.handle("file:read", async (_event, filePath) => {
  const stat = await fs.promises.stat(filePath);
  if (!stat.isFile() || stat.size > 1024 * 1024) {
    return "";
  }
  return fs.promises.readFile(filePath, "utf8");
});


ipcMain.handle("file:readMedia", async (_event, filePath) => {
  const stat = await fs.promises.stat(filePath);
  const mimeType = getMediaMimeType(filePath);
  if (!stat.isFile() || !mimeType) {
    throw new Error("Unsupported media file");
  }
  // Keep previews bounded so accidentally opening a huge recording/image does not
  // freeze the renderer with a massive data URL.
  if (stat.size > 50 * 1024 * 1024) {
    throw new Error("Media file is too large to preview (max 50 MB)");
  }
  const buffer = await fs.promises.readFile(filePath);
  return {
    dataUrl: `data:${mimeType};base64,${buffer.toString("base64")}`,
    mimeType,
    size: stat.size,
  };
});


ipcMain.handle("file:write", async (_event, filePath, content) => {
  await fs.promises.writeFile(filePath, content, "utf8");
  return true;
});


ipcMain.handle("file:create", async (_event, parentPath, name) => {
  const targetPath = path.join(parentPath, name);
  await fs.promises.writeFile(targetPath, "", { flag: "wx" });
  try {
    usageStore.recordFileCreate(0);
  } catch {
    /* usage tracking must never break file creation */
  }
  return targetPath;
});


ipcMain.handle("folder:create", async (_event, parentPath, name) => {
  const targetPath = path.join(parentPath, name);
  await fs.promises.mkdir(targetPath);
  return targetPath;
});


ipcMain.handle("path:delete", async (_event, targetPath) => {
  await fs.promises.rm(targetPath, { recursive: true, force: true });
  return true;
});
