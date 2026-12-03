const { ipcMain, multiIdeStore, app, createSkillsService, fs, path, BrowserWindow, net, http } = require("./00-requires.cjs");


/** Used on pagehide so a rename is on disk before the window disappears. */
ipcMain.on("multiide:saveStateSync", (event, patch) => {
  try {
    event.returnValue = { ok: true, state: multiIdeStore.savePatch(app.getPath("userData"), patch) };
  } catch (error) {
    event.returnValue = { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
});


// ── Skills: disk-backed SKILL.md library ────────────────────────────────────
// <userData>/skills/<slug>/SKILL.md + skills.json meta index, installed from git.
// The renderer only ever sees skills:* channels (see electron/skills/index.cjs).
const skillsService = createSkillsService({ app });

skillsService.register();


// Startup hygiene for the same library (M8/S6): drop `skills-quarantine/*` and
// `skills-trash/*` folders older than 24 h, once per launch — an abandoned
// import or a half-finished delete must not pile up on disk forever.
// Late-bound on purpose (the installer is resolved here, not at module top) and
// `typeof`-guarded, so a build without `sweep` simply skips the pass. The whole
// thing is fire-and-forget inside try/catch: a cleanup failure is logged and can
// never delay or break the start. In dev userData usually has neither folder, so
// the call is skipped entirely instead of creating anything.
void (async () => {
  try {
    const skillsInstaller = require("../skills/skillsInstall.cjs");
    if (!skillsInstaller || typeof skillsInstaller.sweep !== "function") return;
    const userDataPath = app.getPath("userData");
    if (!app.isPackaged) {
      const hasRoots = ["skills-quarantine", "skills-trash"].some((name) => {
        try {
          return fs.existsSync(path.join(userDataPath, name));
        } catch {
          return false;
        }
      });
      if (!hasRoots) return;
    }
    const swept = await skillsInstaller.sweep({ userDataPath });
    if (swept && swept.ok === false) {
      console.error(
        "[skills] startup sweep:",
        swept.error?.message || swept.error || "неизвестная ошибка"
      );
    }
  } catch (error) {
    console.error("[skills] startup sweep:", error?.message || error);
  }
})();


// Probe common dev-server ports on localhost and return the first one that is
// actually listening. Bounded parallel connect attempts — never blocks the UI.
const WEBENGINE_DEV_PORTS = [
  3000, 5173, 4173, 8080, 8000, 4200, 5000, 5001, 9000, 3001, 3002, 3003,
  4000, 1234, 7777, 8787, 8888, 8008, 5500, 4321, 3333, 6060, 7000, 10000,
];


function probePort(host, port, timeoutMs) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}


/** Confirm the port actually serves HTTP — a TCP listener is not enough. */
function probeHttp(port, timeoutMs) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/", method: "HEAD", timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve(true);
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
    req.end();
  });
}
module.exports = { skillsService, WEBENGINE_DEV_PORTS, probePort, probeHttp };
