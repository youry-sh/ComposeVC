const { spawn } = require("./00-requires.cjs");


/** Kill the child together with everything it spawned (git → ssh / git-remote). */
function killTree(child) {
  if (!child || typeof child.pid !== "number") return;
  if (process.platform === "win32") {
    try {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.on("error", () => {
        try {
          child.kill("SIGKILL");
        } catch {
          /* nothing else to try */
        }
      });
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
    return;
  }
  // POSIX: the clone is spawned detached, so -pid addresses its process group.
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
  const timer = setTimeout(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      try {
        child.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
  }, 2_000);
  if (typeof timer.unref === "function") timer.unref();
}
module.exports = { killTree };
