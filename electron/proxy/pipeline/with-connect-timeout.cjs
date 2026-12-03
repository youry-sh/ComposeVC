const { storeApi, accountRouter } = require("./00-requires.cjs");
const { FAILOVER_CONNECT_TIMEOUT_MS } = require("./context-overflow-margin-tokens.cjs");


/**
 * Merge client abort + a connect timeout so a dead/slow account fails fast
 * and the router can try the next key without waiting forever.
 * Does NOT abort mid-stream after headers arrive (caller only uses this for fetch).
 */
function withConnectTimeout(signal, ms = FAILOVER_CONNECT_TIMEOUT_MS) {
  const ctrl = new AbortController();
  let timedOut = false;
  const onAbort = () => {
    try {
      ctrl.abort(signal?.reason || new Error("aborted"));
    } catch {
      /* */
    }
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    try {
      ctrl.abort(new Error(`connect_timeout_${ms}ms`));
    } catch {
      /* */
    }
  }, Math.max(1000, ms));
  if (typeof timer.unref === "function") timer.unref();

  return {
    signal: ctrl.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener("abort", onAbort);
    },
  };
}


/** Debounced disk persist — batch multiple routing updates into one store load+save. */
const _pendingPersist = new Set();

let _persistTimer = null;


function persistRouting(userDataPath, accountId) {
  if (!userDataPath || !accountId) return;
  _pendingPersist.add(accountId);
  if (_persistTimer) return; // already scheduled
  _persistTimer = setTimeout(() => {
    _persistTimer = null;
    const ids = [..._pendingPersist];
    _pendingPersist.clear();
    if (!ids.length) return;
    setImmediate(() => {
      storeApi
        .load(userDataPath)
        .then((store) => {
          let changed = false;
          for (const id of ids) {
            const idx = store.accounts.findIndex((a) => a.id === id);
            if (idx < 0) continue;
            accountRouter.applyToAccount(store.accounts[idx]);
            changed = true;
          }
          if (changed) return storeApi.save(userDataPath, store);
          return null;
        })
        .catch(() => {});
    });
  }, 500);
  if (typeof _persistTimer.unref === "function") _persistTimer.unref();
}


/**
 * Feed real token spend into the Grok free-tier rolling 24h counter.
 * Free accounts have no quota endpoint — this is the only pre-429 signal.
 */
function recordGrokFreeTokens(account, totalTokens) {
  if (!account || account.providerId !== "grok") return;
  try {
    const n =
      typeof totalTokens === "bigint" ? Number(totalTokens) : Number(totalTokens || 0);
    if (!Number.isFinite(n) || n <= 0) return;
    const grokFreeTracker = require("../oauth/grokFreeTracker.cjs");
    grokFreeTracker.recordTokens(account, n);
  } catch {
    /* */
  }
}
module.exports = { withConnectTimeout, _pendingPersist, _persistTimer, persistRouting, recordGrokFreeTokens };
