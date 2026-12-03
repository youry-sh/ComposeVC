const { app, usageStore, memory, runnerEngine, sizeworkout, workerPool, mcpManager, cliFast } = require("./00-requires.cjs");
const { abortAllChatSessions } = require("./invoke-skill-scout.cjs");
const {
  saveRuntimeFile,
  stopRuntimeSaveTimer,
  isRuntimeQuitSaved,
  markRuntimeQuitSaved,
  getQuitSavePromise,
  setQuitSavePromise,
} = require("./quit-save-promise.cjs");



app.on("before-quit", (event) => {
  if (!getQuitSavePromise()) {
    // First pass — persist cumulative runtime before the final quit cycle.
    try {
      if (!isRuntimeQuitSaved()) {
        saveRuntimeFile({ incrementSession: true });
        markRuntimeQuitSaved();
      }
    } catch {
      /* ignore */
    }
    try {
      usageStore.flushSync();
    } catch {
      /* ignore */
    }
    try {
      memory.flushChatScrollStates();
    } catch {
      /* ignore */
    }
    stopRuntimeSaveTimer();
    try {
      cliFast.flushSync();
    } catch {
      /* ignore */
    }
    event.preventDefault();
    setQuitSavePromise(
      memory
        .flushAllPendingSaves(app)
        .catch(() => {})
        .finally(() => {
          app.quit();
        })
    );
    return;
  }
  try {
    runnerEngine.stop();
  } catch {
    /* ignore */
  }
  try {
    cliFast.dispose();
  } catch {
    /* ignore */
  }
  try {
    abortAllChatSessions();
  } catch {
    /* ignore */
  }
  try {
    sizeworkout.dispose();
  } catch {
    /* ignore */
  }
  try {
    workerPool.terminate();
  } catch {
    /* ignore */
  }
  try {
    void mcpManager.disposeAll();
  } catch {
    /* ignore */
  }
  try {
    // Proxy gateway child process — stop it on app quit (it also exits when
    // its stdin closes, this is the explicit fallback).
    require("../proxy/index.cjs").process.kill();
  } catch {
    /* ignore */
  }
});
