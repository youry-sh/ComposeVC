"use strict";

/**
 * Closing a terminal on Windows: node-pty's ConPTY kill() asks
 * `_getConsoleProcessList()`, which child_process.fork()s
 * `conpty_console_list_agent` through process.execPath. In Electron that is the
 * app's own exe, and the packaged build turns the RunAsNode fuse off, so the
 * fork starts a second ComposeVC window instead of a Node helper.
 *
 * Right after spawn the agent's lookup is replaced: the shell's process tree is
 * killed with taskkill (no window) and node-pty gets an empty list, so no fork
 * ever happens — in dev and in the packaged exe, ready or not.
 */

const childProcess = require("child_process");

function killTree(pid, spawn) {
  if (!pid) return;
  try {
    const child = spawn("taskkill", ["/pid", String(pid), "/T", "/F"], {
      windowsHide: true,
      stdio: "ignore",
    });
    child.on?.("error", () => {});
    child.unref?.();
  } catch {
    /* already gone */
  }
}

function guardConsoleListFork(proc, { platform = process.platform, spawn = childProcess.spawn } = {}) {
  const agent = proc?._agent;
  if (platform !== "win32" || !agent || typeof agent._getConsoleProcessList !== "function") return;
  agent._getConsoleProcessList = () => {
    killTree(agent._innerPid, spawn);
    return Promise.resolve([]);
  };
}

module.exports = { guardConsoleListFork };
