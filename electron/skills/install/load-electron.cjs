const { path } = require("./00-requires.cjs");
const { skillError } = require("./fsp.cjs");
const { lstatOrNull } = require("./require-user-data.cjs");


/* ---------------------------------------------------------- import folder */

/** Electron is required lazily: the module must load outside of Electron too. */
function loadElectron() {
  try {
    const electron = require("electron");
    if (electron && electron.dialog && typeof electron.dialog.showOpenDialog === "function") {
      return electron;
    }
  } catch {
    /* not running inside Electron */
  }
  return null;
}


/**
 * The folder picker lives in main (M10 / skills:importFolder). `folderPath` is
 * the programmatic twin of the dialog, used by tests and diagnostics.
 */
async function pickFolder(options) {
  const preset = typeof options.folderPath === "string" ? options.folderPath.trim() : "";
  if (preset) {
    const abs = path.resolve(preset);
    const stats = await lstatOrNull(abs);
    if (!stats || !stats.isDirectory()) {
      throw skillError("NOT_FOUND", `Папка не найдена: ${abs}`, {
        field: "folderPath",
        value: abs,
        expected: "существующая папка",
      });
    }
    return abs;
  }

  const electron = loadElectron();
  if (!electron) {
    throw skillError("IO_ERROR", "Диалог выбора папки доступен только в Electron", {
      reason: "dialog-unavailable",
    });
  }
  const dialogOptions = {
    title: "Select a skill folder",
    buttonLabel: "Add folder",
    properties: ["openDirectory"],
  };
  let parent = null;
  try {
    const { BrowserWindow } = electron;
    if (BrowserWindow && typeof BrowserWindow.getFocusedWindow === "function") {
      parent = BrowserWindow.getFocusedWindow();
    }
  } catch {
    parent = null;
  }
  const picked = parent
    ? await electron.dialog.showOpenDialog(parent, dialogOptions)
    : await electron.dialog.showOpenDialog(dialogOptions);
  if (!picked || picked.canceled || !Array.isArray(picked.filePaths) || !picked.filePaths.length) {
    throw skillError("CANCELLED", "Выбор папки отменён", { reason: "dialog-canceled" });
  }
  return path.resolve(picked.filePaths[0]);
}
module.exports = { loadElectron, pickFolder };
