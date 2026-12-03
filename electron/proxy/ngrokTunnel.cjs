/**
 * ngrok public tunnel for the local ComposeVC proxy.
 * Starts/stops with the proxy lifecycle when enabled in store.
 */

let listener = null;
let lastError = null;
let lastUrl = null;
let starting = null;

function emit(serverApi, entry) {
  try {
    if (serverApi && typeof serverApi.emitLog === "function") {
      serverApi.emitLog(entry);
    }
  } catch {
    /* */
  }
}

function publicBaseFromUrl(url) {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const base = trimmed.replace(/\/+$/, "");
  return `${base}/v1`;
}

function status() {
  return {
    running: Boolean(listener && lastUrl),
    url: lastUrl || null,
    publicBaseUrl: publicBaseFromUrl(lastUrl),
    error: lastError,
  };
}

/**
 * Stop the tunnel. Waits for an in-flight start first — but `start()` itself must
 * call `stopTunnel()` instead: awaiting `starting` from inside that same start
 * makes the promise wait on itself and hangs the proxy lifecycle forever.
 */
async function stop(serverApi) {
  if (starting) {
    try {
      await starting;
    } catch {
      /* */
    }
  }
  return stopTunnel(serverApi);
}

async function stopTunnel(serverApi) {
  const prev = listener;
  listener = null;
  const url = lastUrl;
  lastUrl = null;
  lastError = null;

  if (!prev && !url) return status();

  try {
    if (prev && typeof prev.close === "function") {
      await prev.close();
    }
  } catch {
    /* */
  }

  try {
    const ngrok = require("@ngrok/ngrok");
    if (url) {
      try {
        await ngrok.disconnect(url);
      } catch {
        /* */
      }
    }
    try {
      await ngrok.disconnect();
    } catch {
      /* */
    }
  } catch {
    /* module missing or already closed */
  }

  emit(serverApi, { level: "info", msg: "ngrok tunnel stopped" });
  return status();
}

/**
 * @param {{ host: string, port: number, authtoken: string, domain?: string, region?: string }} opts
 * @param {*} serverApi
 */
async function start(opts, serverApi) {
  if (starting) return starting;

  starting = (async () => {
    const options = opts && typeof opts === "object" ? opts : {};
    const host = String(options.host || "127.0.0.1").trim() || "127.0.0.1";
    const port = Number(options.port) || 8787;
    const authtoken = String(options.authtoken || "").trim();
    const domain = String(options.domain || "").trim();
    const region = String(options.region || "").trim();

    if (!authtoken) {
      lastError = "ngrok authtoken is empty";
      emit(serverApi, { level: "error", msg: lastError });
      throw new Error(lastError);
    }

    // Restart cleanly if already open. `stopTunnel` (not `stop`) — awaiting the
    // public `stop` here would wait on this very promise and deadlock.
    if (listener || lastUrl) {
      await stopTunnel(serverApi);
    }

    let ngrok;
    try {
      ngrok = require("@ngrok/ngrok");
    } catch (e) {
      lastError = `@ngrok/ngrok not installed: ${e.message || e}`;
      emit(serverApi, { level: "error", msg: lastError });
      throw new Error(lastError);
    }

    const addr =
      host === "0.0.0.0" || host === "::" || host === "[::]"
        ? port
        : `${host}:${port}`;

    const forwardOpts = {
      addr,
      authtoken,
      // API clients hit /v1/* — no browser interstitial helpers needed here
    };
    if (domain) forwardOpts.domain = domain;
    if (region) forwardOpts.region = region;

    emit(serverApi, {
      level: "info",
      msg: `ngrok starting → ${typeof addr === "number" ? `localhost:${addr}` : addr}${domain ? ` (${domain})` : ""}`,
    });

    try {
      listener = await ngrok.forward(forwardOpts);
      lastUrl = typeof listener.url === "function" ? listener.url() : listener.url || null;
      lastError = null;
      if (!lastUrl) {
        throw new Error("ngrok returned no public URL");
      }
      emit(serverApi, {
        level: "info",
        msg: `ngrok tunnel online: ${publicBaseFromUrl(lastUrl)}`,
      });
      return status();
    } catch (e) {
      const orphan = listener;
      listener = null;
      lastUrl = null;
      // A forward that failed after the tunnel existed would otherwise leave a public
      // endpoint open that nothing can close.
      if (orphan && typeof orphan.close === "function") {
        try {
          await orphan.close();
        } catch {
          /* */
        }
      }
      lastError = e?.message || String(e);
      emit(serverApi, { level: "error", msg: `ngrok failed: ${lastError}` });
      throw new Error(lastError);
    }
  })();

  try {
    return await starting;
  } finally {
    starting = null;
  }
}

/**
 * Start tunnel from proxy store if enabled + token present.
 * Non-throwing for lifecycle hooks — errors land in status/logs.
 */
async function startFromStore(store, serverApi) {
  const cfg = store?.ngrok || {};
  if (!cfg.enabled) {
    await stop(serverApi);
    return { ...status(), skipped: true };
  }
  if (!String(cfg.authtoken || "").trim()) {
    lastError = "ngrok enabled but authtoken is empty";
    emit(serverApi, { level: "error", msg: lastError });
    return { ...status(), skipped: true };
  }
  try {
    return await start(
      {
        host: store.host,
        port: store.port,
        authtoken: cfg.authtoken,
        domain: cfg.domain,
        region: cfg.region,
      },
      serverApi
    );
  } catch (e) {
    return { ...status(), error: e.message || String(e) };
  }
}

module.exports = {
  start,
  stop,
  status,
  startFromStore,
  publicBaseFromUrl,
};
