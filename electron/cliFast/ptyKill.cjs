"use strict";

/**
 * Closing a terminal on Windows: node-pty's ConPTY kill() forks
 * `conpty_console_list_agent` with child_process.fork, which runs
 * process.execPath. In Electron that is the app's own exe, so without
 * ELECTRON_RUN_AS_NODE the fork starts a second ComposeVC window instead of a
 * Node helper. The fork happens synchronously inside kill(), so the variable
 * is set only for that call and restored right after.
 *
 * A terminal that is not ready yet queues kill() inside node-pty and would fork
 * later, outside this guard, so it is killed once it becomes ready.
 */

const READY_POLL_MS = 50;
const READY_WAIT_MS = 10_000;

function killWithNodeEnv(proc) {
  const had = Object.prototype.hasOwnProperty.call(process.env, "ELECTRON_RUN_AS_NODE");
  const previous = process.env.ELECTRON_RUN_AS_NODE;
  process.env.ELECTRON_RUN_AS_NODE = "1";
  try {
    proc.kill();
  } finally {
    if (had) process.env.ELECTRON_RUN_AS_NODE = previous;
    else delete process.env.ELECTRON_RUN_AS_NODE;
  }
}

function killPty(proc, { platform = process.platform } = {}) {
  if (!proc) return;
  if (platform !== "win32") {
    proc.kill();
    return;
  }
  if (proc._isReady !== false) {
    killWithNodeEnv(proc);
    return;
  }
  const started = Date.now();
  const timer = setInterval(() => {
    if (proc._isReady === false && Date.now() - started < READY_WAIT_MS) return;
    clearInterval(timer);
    try {
      killWithNodeEnv(proc);
    } catch {
      /* already gone */
    }
  }, READY_POLL_MS);
  timer.unref?.();
}

module.exports = { killPty };
