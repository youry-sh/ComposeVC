const { ipcMain, setup, shell, spawn, app } = require("./00-requires.cjs");
const { appRootPath } = require("./app-root-path.cjs");
const { setupUserData } = require("./legacy-usage-snapshot.cjs");


function setupPlatform() {
  if (process.platform === "win32") return "win";
  if (process.platform === "darwin") return "mac";
  return "linux";
}


ipcMain.handle("setup:scan", async () => {
  try {
    return await setup.scan(setupUserData());
  } catch (error) {
    return {
      ok: false,
      platform: setupPlatform(),
      components: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
});


ipcMain.handle("setup:install", async (_event, id) => {
  try {
    return await setup.install(setupUserData(), String(id || ""));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("setup:installAll", async () => {
  try {
    return await setup.installAll(setupUserData());
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("setup:cancel", async (_event, id) => {
  try {
    return setup.cancel(String(id || ""));
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("setup:state", async () => {
  try {
    return setup.state(setupUserData());
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("setup:openManual", async (_event, id) => {
  try {
    const url = setup.manualUrl(String(id || ""));
    if (!url) return { ok: false, error: "Для этого компонента нет страницы загрузки" };
    await shell.openExternal(url);
    return { ok: true, url };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


ipcMain.handle("setup:openDownloads", async () => {
  try {
    const dir = setup.ensureDownloads(setupUserData());
    const failure = await shell.openPath(dir);
    if (failure) return { ok: false, error: failure, path: dir };
    return { ok: true, path: dir };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


function runCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || appRootPath,
      env: options.env || process.env,
      stdio: options.stdio || "inherit",
      shell: options.shell === true || process.platform === "win32",
      windowsHide: true,
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} exited with code ${code}`));
    });
  });
}


async function rebuildRendererForFreshInstance() {
  if (app.isPackaged) return { rebuilt: false, reason: "packaged" };

  // Same as `npm run app` frontend step — vite only (skip tsc so type errors don't block preview).
  const npxCmd = process.platform === "win32" ? "npx.cmd" : "npx";
  console.log("[new-window] rebuilding renderer (vite build) for a fresh app instance...");
  await runCommand(npxCmd, ["vite", "build"], {
    cwd: appRootPath,
    env: {
      ...process.env,
      // Force production-like dist so the new process loads fresh files, not Vite HMR.
      NODE_ENV: "production",
    },
  });
  console.log("[new-window] renderer rebuild complete");
  return { rebuilt: true };
}
module.exports = { setupPlatform, runCommand, rebuildRendererForFreshInstance };
