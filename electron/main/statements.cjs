const { ipcMain, omniscoutStore, torClient, app, multiIdeStore } = require("./00-requires.cjs");
const { omniscoutUserData } = require("./omniscout-user-data.cjs");


ipcMain.handle("omniscout:list", async () => {
  try {
    return await omniscoutStore.list(omniscoutUserData());
  } catch (error) {
    return {
      ok: false,
      threads: [],
      activeThreadId: null,
      scopePath: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
});


ipcMain.handle("omniscout:load", async (_event, id) => {
  try {
    return await omniscoutStore.load(omniscoutUserData(), id);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("omniscout:save", async (_event, thread) => {
  try {
    return await omniscoutStore.save(omniscoutUserData(), thread);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("omniscout:delete", async (_event, id) => {
  try {
    return await omniscoutStore.remove(omniscoutUserData(), id);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("omniscout:active", async (_event, id) => {
  try {
    return await omniscoutStore.setActive(omniscoutUserData(), id);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// Tor transport shared with the `tor` tool: the Omniscout controls probe the
// same SOCKS port the scout will use, and can start a local daemon when `tor`
// is installed. Nothing is ever installed from here.
ipcMain.handle("omniscout:torStatus", async (_event, options) => {
  try {
    return await torClient.detectTor({ probeExit: options?.probeExit === true });
  } catch (error) {
    return {
      ok: false,
      available: false,
      error: error instanceof Error ? error.message : String(error),
      hint: null,
    };
  }
});


ipcMain.handle("omniscout:torStart", async () => {
  try {
    return await torClient.startTorDaemon({
      userDataPath: app.getPath("userData"),
      port: Number(process.env.TOR_SOCKS_PORT) || torClient.DEFAULT_PORTS[0],
    });
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// ── MultiIDE layout: workspaces (with names) + their chat panels ────────────
// The renderer keeps its synchronous initializers by reading the JSON file once
// through a sync bridge; every change then writes a patch (slots OR workspaces)
// so the two independent save effects can never overwrite each other.
ipcMain.handle("multiide:loadState", () => {
  try {
    return multiIdeStore.readState(app.getPath("userData"));
  } catch {
    return multiIdeStore.emptyState();
  }
});


ipcMain.on("multiide:loadStateSync", (event) => {
  try {
    event.returnValue = multiIdeStore.readState(app.getPath("userData"));
  } catch {
    event.returnValue = multiIdeStore.emptyState();
  }
});


ipcMain.handle("multiide:saveState", (_event, patch) => {
  try {
    return { ok: true, state: multiIdeStore.savePatch(app.getPath("userData"), patch) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});
