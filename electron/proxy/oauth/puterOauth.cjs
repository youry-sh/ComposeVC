/**
 * Puter sign-in in the user's own browser via Puter's AuthMe grant.
 *
 * `https://puter.com/?action=authme&redirectURL=http://127.0.0.1:<port>/callback`
 * makes Puter show its normal login (if needed), ask the user to approve, mint a
 * named full-API-access token and redirect back to the loopback URL with it.
 * That token — unlike a puter.js app token — is accepted by
 * /puterai/openai/v1, /whoami and /metering/usage. Each approval adds one
 * account, so the pool size is only limited by how many Puter accounts the user
 * signs into.
 */

const http = require("http");
const crypto = require("crypto");
const auth = require("./puterAuth.cjs");

const GUI_ORIGIN = "https://puter.com";
const CALLBACK_PATH = "/callback";
const TIMEOUT_MS = 10 * 60 * 1000;

/** @type {Map<string, any>} */
const sessions = new Map();

function startSession(options = {}) {
  const id = `puter_oauth_${Date.now().toString(16)}_${crypto.randomBytes(3).toString("hex")}`;
  sessions.set(id, {
    id,
    providerId: "puter",
    status: "starting",
    authorizeUrl: null,
    verificationUri: null,
    redirectUri: null,
    result: null,
    error: null,
    abort: false,
    startedAt: Date.now(),
    ...options,
  });
  return id;
}

function getSession(id) {
  return sessions.get(id) || null;
}

function cancelSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  session.abort = true;
  try {
    session.cancelWait?.();
  } catch {
    /* */
  }
  try {
    session.closeServer?.();
  } catch {
    /* */
  }
  sessions.delete(id);
}

function page(title, message) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>${title}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
    background: #f6f6f7; color: #1c1d21; }
  main { width: min(24rem, calc(100vw - 3rem)); background: #fff; border: 1px solid #e3e3e6;
    border-radius: 6px; padding: 1.5rem; }
  h1 { font-size: 15px; margin: 0 0 .5rem; }
  p { margin: 0; color: #5c5d63; font-size: 12px; }
  @media (prefers-color-scheme: dark) {
    body { background: #17181b; color: #ececee; }
    main { background: #1e1f23; border-color: #2e2f34; }
    p { color: #a3a4ab; }
  }
</style></head>
<body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

function sendHtml(res, status, body) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function waitForToken(session, host, port) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const close = () => {
      try {
        server.close();
      } catch {
        /* */
      }
    };

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      close();
      fn(value);
    };

    const server = http.createServer((req, res) => {
      const url = new URL(req.url || "/", `http://${host}`);
      if (url.pathname === CALLBACK_PATH) {
        const token = String(url.searchParams.get("token") || "").trim();
        if (!token) {
          sendHtml(res, 400, page("Puter sign-in failed", "Puter did not return a token. Close this tab and try again from ComposeVC."));
          return;
        }
        sendHtml(res, 200, page("Puter account added", "You can close this tab and return to ComposeVC."));
        finish(resolve, token);
        return;
      }
      sendHtml(res, 200, page("Waiting for Puter", "Finish the Puter sign-in and approve the request; you will be redirected back here."));
    });

    session.closeServer = close;
    session.cancelWait = () => finish(reject, new Error("cancelled"));
    server.on("error", (error) => finish(reject, error));
    server.listen(port, host, () => {
      const address = server.address();
      const base = `http://${host}:${address.port}`;
      session.redirectUri = `${base}${CALLBACK_PATH}`;
      session.authorizeUrl =
        `${GUI_ORIGIN}/?action=authme&redirectURL=${encodeURIComponent(session.redirectUri)}`;
      session.verificationUri = session.authorizeUrl;
      session.status = "waiting_callback";
      try {
        session.openExternal?.(session.authorizeUrl);
      } catch {
        /* */
      }
    });
    timer = setTimeout(() => finish(reject, new Error("Puter sign-in timeout (10 min)")), TIMEOUT_MS);
  });
}

/**
 * Opens the AuthMe grant in the system browser and returns an account payload.
 * @param {string} sessionId
 * @param {{ openExternal?: (url: string) => void, host?: string, port?: number }} opts
 */
async function runBrowserOauth(sessionId, { openExternal, host = "127.0.0.1", port = 0 } = {}) {
  const session = sessions.get(sessionId);
  if (!session) throw new Error("Puter OAuth session not found");
  session.openExternal = openExternal;
  try {
    const token = await waitForToken(session, host, port);
    if (session.abort) throw new Error("cancelled");
    session.status = "exchanging";
    const payload = await auth.buildAccountPayload(token, { source: "puter_authme" });
    session.status = "done";
    session.result = { email: payload.email, name: payload.name };
    return payload;
  } catch (error) {
    session.status = session.abort ? "cancelled" : "error";
    session.error = error?.message || String(error);
    throw error;
  } finally {
    session.closeServer = null;
    session.cancelWait = null;
  }
}

module.exports = {
  GUI_ORIGIN,
  CALLBACK_PATH,
  startSession,
  getSession,
  cancelSession,
  runBrowserOauth,
  runDeviceOauth: runBrowserOauth,
  buildAuthUrl: () => `${GUI_ORIGIN}/?action=authme`,
};
