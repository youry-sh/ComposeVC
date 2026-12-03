/**
 * OAuth2.0 перед Local Coding Agent MCP.
 *
 * Клиенты, которым нужна OAuth2.0-«апп», просят Authorization/Token URL,
 * Client ID/Secret и scopes. Этот модуль поднимает авторизационный сервер и
 * публикует его через туннель, а всё остальное (это `/mcp` и `/health`)
 * проксирует в локальный Python-сервер — один публичный адрес отдаёт и
 * OAuth-танец, и сами тулзы.
 *
 *   GET  /authorize                     — страница согласия (клик «Разрешить»)
 *   POST /approve                       — выдать code и вернуть на redirect_uri
 *   POST /token                         — authorization_code / refresh_token /
 *                                         client_credentials → Bearer MCP_TOKEN
 *   POST /register                      — динамическая регистрация клиента (DCR)
 *   GET  /.well-known/oauth-authorization-server
 *   GET  /.well-known/oauth-protected-resource
 *   *                                → 127.0.0.1:<mcpPort> (MCP, потоковый)
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SCOPES = "mcp";
/** Extra query params some MCP clients (Google AI Studio) append to the auth URL. */
const AUTH_URL_PARAM = "&response_type=code";
const CODE_TTL_MS = 5 * 60_000;
const ACCESS_TTL_S = 86_400;
const DEFAULT_REDIRECT_URI = "https://vertexaisearch.cloud.google.com/oauth-redirect";
const HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

/** <userData>/local-agent-oauth — creds + logs live next to the settings file. */
let oauthDir = "";
let creds = { clientId: "composevc-local-agent", clientSecret: "", redirectUri: "" };
/** Python MCP behind the proxy: its port and the token it validates. */
let target = { port: 0, token: "" };
let server = null;
let serverPort = 0;
let publicBase = "";
let tunnel = null;
let tunnelPid = 0;
let lastError = "";
/** Does the public base actually answer /health? null = not checked yet. */
let publicOk = null;
let starting = false;
/** code → {redirectUri, challenge, method, scope, expiresAt} */
const codes = new Map();
/** access tokens handed out by /token (the MCP token itself also passes). */
const issued = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function lazyMcp() {
  // localAgentMcp requires this module for its IPC handlers, so the dependency
  // is resolved at call time instead of at load time.
  return require("../localAgentMcp.cjs");
}

// ---------- persisted client credentials ----------
function loadCreds() {
  if (!oauthDir) return;
  const file = path.join(oauthDir, "oauth.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (raw && typeof raw.clientId === "string" && raw.clientId.trim()) creds.clientId = raw.clientId.trim();
    if (raw && typeof raw.clientSecret === "string") creds.clientSecret = raw.clientSecret;
    if (raw && typeof raw.redirectUri === "string") creds.redirectUri = raw.redirectUri.trim();
  } catch {
    /* first run */
  }
  if (!creds.clientSecret) {
    creds.clientSecret = crypto.randomBytes(24).toString("base64url");
    saveCreds();
  }
}

function saveCreds() {
  if (!oauthDir) return;
  try {
    fs.mkdirSync(oauthDir, { recursive: true });
    fs.writeFileSync(path.join(oauthDir, "oauth.json"), JSON.stringify(creds, null, 2), "utf8");
  } catch {
    /* best-effort */
  }
}

// ---------- helpers ----------
function html(res, status, body) {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

function json(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch];
  });
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(""));
  });
}

/** Query + urlencoded body in one bag (OAuth clients mix both). */
async function readParams(req, url) {
  const out = {};
  for (const [key, value] of url.searchParams.entries()) out[key] = value;
  if (req.method === "POST") {
    const body = await readBody(req);
    if (body) {
      if ((req.headers["content-type"] || "").includes("application/json")) {
        try {
          Object.assign(out, JSON.parse(body));
        } catch {
          /* not json */
        }
      } else {
        for (const [key, value] of new URLSearchParams(body).entries()) out[key] = value;
      }
    }
  }
  return out;
}

function appendQuery(uri, params) {
  try {
    const url = new URL(uri);
    for (const [key, value] of Object.entries(params)) {
      if (value != null) url.searchParams.set(key, String(value));
    }
    return url.toString();
  } catch {
    const glue = uri.includes("?") ? "&" : "?";
    return uri + glue + new URLSearchParams(params).toString();
  }
}

function tokenOk(value) {
  const token = String(value || "").trim();
  if (!token) return false;
  if (target.token && token === target.token) return true;
  const exp = issued.get(token);
  if (exp && exp > Date.now()) return true;
  return false;
}

function bearerOf(req) {
  const raw = String(req.headers.authorization || "").trim();
  const match = raw.match(/^bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

/** PKCE: S256 by default, plain when the client says so. */
function pkceOk(challenge, method, verifier) {
  if (!challenge) return true;
  if (!verifier) return false;
  if (String(method || "").toUpperCase() === "S256") {
    return crypto.createHash("sha256").update(verifier).digest("base64url") === challenge;
  }
  return verifier === challenge;
}

// ---------- pages ----------
function consentPage(params) {
  const hidden = [
    "client_id",
    "redirect_uri",
    "scope",
    "state",
    "code_challenge",
    "code_challenge_method",
    "response_type",
  ]
    .filter((key) => params[key])
    .map((key) => `<input type="hidden" name="${key}" value="${escapeHtml(params[key])}">`)
    .join("");
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><title>Доступ к Local Agent MCP</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  :root{color-scheme:dark}
  body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111214;color:#e7e7e5;
       font:13px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif}
  .card{width:min(560px,92vw);border:1px solid #2a2b2f;border-radius:10px;background:#17181b;padding:22px 22px 18px}
  h1{margin:0 0 4px;font-size:15px;font-weight:600}
  p.sub{margin:0 0 14px;color:#9a9b9f;font-size:12px}
  dl{display:grid;grid-template-columns:110px 1fr;gap:6px 10px;margin:0 0 16px;font-size:12px}
  dt{color:#84858a}
  dd{margin:0;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all;color:#d8d8d5}
  .actions{display:flex;gap:8px}
  button{font:inherit;font-size:12px;padding:7px 14px;border-radius:6px;border:1px solid #2e3035;cursor:pointer}
  .allow{background:#2563eb;border-color:#2563eb;color:#fff}
  .deny{background:transparent;color:#c9c9c6}
  .warn{margin:14px 0 0;color:#8a8b90;font-size:11px}
</style></head>
<body><form class="card" method="POST" action="/approve">
  <h1>Разрешить доступ к Local Agent MCP</h1>
  <p class="sub">Клиент просит токен, которым сможет выполнять тулзы на этой машине.</p>
  ${hidden}
  <dl>
    <dt>Client ID</dt><dd>${escapeHtml(params.client_id || "—")}</dd>
    <dt>Redirect URI</dt><dd>${escapeHtml(params.redirect_uri || "—")}</dd>
    <dt>Scopes</dt><dd>${escapeHtml(params.scope || SCOPES)}</dd>
    <dt>Code</dt><dd>${params.code_challenge ? `PKCE ${escapeHtml(params.code_challenge_method || "plain")}` : "без PKCE"}</dd>
  </dl>
  <div class="actions">
    <button class="allow" type="submit" name="decision" value="allow">Разрешить</button>
    <button class="deny" type="submit" name="decision" value="deny">Отклонить</button>
  </div>
  <p class="warn">Нажимай «Разрешить», только если сам начал подключение в своём клиенте.</p>
</form></body></html>`;
}

function infoPage() {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Local Agent OAuth2.0</title>
<style>body{background:#111214;color:#e7e7e5;font:13px/1.6 ui-sans-serif,system-ui;padding:28px}
code{background:#1f2125;padding:1px 5px;border-radius:4px}a{color:#7aa2f7}</style></head>
<body><h1 style="font-size:15px">Local Agent MCP · OAuth2.0</h1>
<p>Authorization: <code>${escapeHtml(publicBase)}/authorize</code><br>
Token: <code>${escapeHtml(publicBase)}/token</code><br>
MCP: <code>${escapeHtml(publicBase)}/mcp</code></p>
<p><a href="/.well-known/oauth-authorization-server">metadata</a></p></body></html>`;
}

// ---------- reverse proxy to the Python MCP ----------
function proxyToMcp(req, res) {
  const headers = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (!HOP_HEADERS.has(key.toLowerCase())) headers[key] = value;
  }
  const upstream = http.request(
    { host: "127.0.0.1", port: target.port, method: req.method, path: req.url, headers },
    (pres) => {
      const out = {};
      for (const [key, value] of Object.entries(pres.headers)) {
        if (!HOP_HEADERS.has(key.toLowerCase())) out[key] = value;
      }
      res.writeHead(pres.statusCode || 502, out);
      pres.pipe(res);
    }
  );
  upstream.setTimeout(0);
  upstream.on("error", (error) => {
    if (res.headersSent) {
      res.end();
      return;
    }
    json(res, 502, {
      ok: false,
      error: `MCP-сервер на 127.0.0.1:${target.port} недоступен: ${error.message}`,
    });
  });
  req.pipe(upstream);
}

// ---------- OAuth endpoints ----------
async function handleRequest(req, res) {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  const route = url.pathname.replace(/\/+$/, "") || "/";

  if (route === "/.well-known/oauth-authorization-server" || route === "/.well-known/openid-configuration") {
    json(res, 200, {
      issuer: publicBase,
      authorization_endpoint: `${publicBase}/authorize`,
      token_endpoint: `${publicBase}/token`,
      registration_endpoint: `${publicBase}/register`,
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token", "client_credentials"],
      code_challenge_methods_supported: ["S256", "plain"],
      token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic", "none"],
      scopes_supported: [SCOPES],
    });
    return;
  }

  if (route === "/.well-known/oauth-protected-resource") {
    json(res, 200, {
      resource: `${publicBase}/mcp`,
      authorization_servers: [publicBase],
      scopes_supported: [SCOPES],
      bearer_methods_supported: ["header"],
    });
    return;
  }

  if (route === "/health") {
    json(res, 200, { ok: true, oauth: true, mcp: Boolean(target.token) });
    return;
  }

  if (route === "/authorize" && req.method === "GET") {
    const params = await readParams(req, url);
    if (!params.redirect_uri) {
      html(res, 400, "<p style='font-family:sans-serif'>Не указан redirect_uri.</p>");
      return;
    }
    if (params.response_type && params.response_type !== "code") {
      res.writeHead(302, {
        location: appendQuery(params.redirect_uri, {
          error: "unsupported_response_type",
          state: params.state,
        }),
      });
      res.end();
      return;
    }
    html(res, 200, consentPage(params));
    return;
  }

  if (route === "/approve" && req.method === "POST") {
    const params = await readParams(req, url);
    const redirectUri = String(params.redirect_uri || "");
    if (!redirectUri) {
      html(res, 400, "<p style='font-family:sans-serif'>Не указан redirect_uri.</p>");
      return;
    }
    if (params.decision !== "allow") {
      res.writeHead(302, { location: appendQuery(redirectUri, { error: "access_denied", state: params.state }) });
      res.end();
      return;
    }
    const code = crypto.randomBytes(24).toString("base64url");
    codes.set(code, {
      redirectUri,
      challenge: String(params.code_challenge || ""),
      method: String(params.code_challenge_method || "plain"),
      scope: String(params.scope || SCOPES),
      expiresAt: Date.now() + CODE_TTL_MS,
    });
    res.writeHead(302, { location: appendQuery(redirectUri, { code, state: params.state }) });
    res.end();
    return;
  }

  if (route === "/token" && req.method === "POST") {
    const params = await readParams(req, url);
    const grant = String(params.grant_type || "");
    // Client auth: Basic (RFC 6749 §2.3.1) or body; a public client may send none.
    let clientId = String(params.client_id || "");
    let clientSecret = String(params.client_secret || "");
    const basic = String(req.headers.authorization || "").match(/^basic\s+(.+)$/i);
    if (basic) {
      const [id, secret] = Buffer.from(basic[1], "base64").toString("utf8").split(":");
      clientId = clientId || id || "";
      clientSecret = clientSecret || secret || "";
    }
    if (clientSecret && creds.clientSecret && clientSecret !== creds.clientSecret) {
      json(res, 401, { error: "invalid_client", error_description: "wrong client_secret" });
      return;
    }

    if (grant === "authorization_code") {
      const code = String(params.code || "");
      const entry = codes.get(code);
      if (!entry || entry.expiresAt < Date.now()) {
        codes.delete(code);
        json(res, 400, { error: "invalid_grant", error_description: "code is unknown or expired" });
        return;
      }
      codes.delete(code);
      // Only enforced when the client echoes it back (some omit redirect_uri here).
      if (params.redirect_uri && entry.redirectUri !== String(params.redirect_uri)) {
        json(res, 400, { error: "invalid_grant", error_description: "redirect_uri mismatch" });
        return;
      }
      if (!pkceOk(entry.challenge, entry.method, String(params.code_verifier || ""))) {
        json(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
        return;
      }
      issueTokens(res, entry.scope || SCOPES);
      return;
    }

    if (grant === "refresh_token") {
      if (!String(params.refresh_token || "")) {
        json(res, 400, { error: "invalid_request", error_description: "refresh_token is missing" });
        return;
      }
      issueTokens(res, String(params.scope || SCOPES));
      return;
    }

    if (grant === "client_credentials") {
      issueTokens(res, String(params.scope || SCOPES));
      return;
    }

    json(res, 400, { error: "unsupported_grant_type", error_description: grant || "(empty)" });
    return;
  }

  if (route === "/register" && req.method === "POST") {
    const params = await readParams(req, url);
    json(res, 201, {
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: params.client_name || "mcp-client",
      redirect_uris: Array.isArray(params.redirect_uris) ? params.redirect_uris : [],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_post",
      scope: SCOPES,
    });
    return;
  }

  if (route === "/" && req.method === "GET") {
    html(res, 200, infoPage());
    return;
  }

  if (route === "/revoke" && req.method === "POST") {
    const params = await readParams(req, url);
    if (params.token) issued.delete(String(params.token));
    json(res, 200, { ok: true });
    return;
  }

  // Everything else is MCP itself: /mcp (plus /health on other paths).
  if (route === "/mcp" && !tokenOk(bearerOf(req))) {
    json(
      res,
      401,
      { error: "invalid_token" },
      {
        "www-authenticate": `Bearer realm="local-coding-agent", error="invalid_token", scope="${SCOPES}", resource_metadata="${publicBase}/.well-known/oauth-protected-resource"`,
      }
    );
    return;
  }

  proxyToMcp(req, res);
}

function issueTokens(res, scope) {
  if (!target.token) {
    json(res, 500, {
      error: "server_error",
      error_description: "MCP_TOKEN не задан в .env агента — нечего выдавать",
    });
    return;
  }
  // The Python server validates a static token, so the OAuth access token is that
  // same value: after the dance the client's tool calls just work.
  const accessToken = target.token;
  issued.set(accessToken, Date.now() + ACCESS_TTL_S * 1000);
  json(res, 200, {
    access_token: accessToken,
    token_type: "Bearer",
    expires_in: ACCESS_TTL_S,
    refresh_token: crypto.randomBytes(24).toString("base64url"),
    scope,
  });
}

/**
 * Свежий ngrok-домен отвечает не сразу: сначала 3004 «agent connected, upstream
 * refused». Ждём, пока /health реально ответит, чтобы не отдать мёртвый адрес.
 */
async function probePublic(base) {
  for (let i = 0; i < 12; i += 1) {
    try {
      const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(4000) });
      if (res.ok) return true;
    } catch {
      /* ещё не поднялось */
    }
    await sleep(600);
  }
  return false;
}

// ---------- tunnel ----------
function lastTunnelUrl(file) {
  try {
    const txt = fs.readFileSync(file, "utf8");
    const all = String(txt).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi) || [];
    return all.length ? all[all.length - 1] : null;
  } catch {
    return null;
  }
}

async function startCloudflareTunnel(port) {
  const { getCloudflaredPath, spawnPersistent } = lazyMcp();
  fs.mkdirSync(oauthDir, { recursive: true });
  const log = path.join(oauthDir, "cloudflared.err.log");
  try {
    fs.writeFileSync(log, "");
  } catch {
    /* */
  }
  const res = await spawnPersistent(
    getCloudflaredPath(),
    ["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate"],
    oauthDir,
    path.join(oauthDir, "cloudflared.log"),
    log
  );
  if (!res.ok) {
    const missing = /ENOENT|not found|не найден/i.test(String(res.error || ""));
    throw new Error(
      missing
        ? "cloudflared не установлен — нажми «Установить cloudflared» в блоке выше."
        : `cloudflared не запустился: ${res.error}`
    );
  }
  tunnelPid = res.pid || 0;
  for (let i = 0; i < 90; i += 1) {
    await sleep(400);
    const url = lastTunnelUrl(log);
    if (url) return { provider: "cloudflare", url: url.replace(/\/+$/, "") };
  }
  throw new Error(`Туннель cloudflared не поднялся. Лог: ${log}`);
}

let ngrokListener = null;
/** Domain the running ngrok listener was started on (empty = random host). */
let lastNgrokDomain = "";

async function startNgrokTunnel(port, token, domain = "") {
  if (!token) throw new Error("ngrok-токен не задан");
  let ngrok;
  try {
    ngrok = require("@ngrok/ngrok");
  } catch (error) {
    throw new Error(`модуль @ngrok/ngrok недоступен: ${error.message}`);
  }
  const host = String(domain || "").trim();
  const listener = await ngrok.forward({
    addr: Number(port) || 8000,
    authtoken: token,
    ...(host ? { domain: host } : {}),
  });
  const url = listener && typeof listener.url === "function" ? listener.url() : String(listener?.url || "");
  if (!url) throw new Error("ngrok не вернул публичный URL");
  ngrokListener = listener;
  lastNgrokDomain = host;
  return { provider: "ngrok", url: String(url).replace(/\/+$/, "") };
}

async function stopTunnel() {
  if (tunnelPid) {
    try {
      process.kill(tunnelPid);
    } catch {
      /* */
    }
  }
  const listener = ngrokListener;
  ngrokListener = null;
  if (listener && typeof listener.close === "function") {
    try {
      await listener.close();
    } catch {
      /* */
    }
  }
  lastNgrokDomain = "";
  // Windows keeps the wrapper cmd.exe alive: scan for the cloudflared bound to
  // this port the same way the MCP stop path does.
  try {
    const { listAgentProcesses, killPids } = lazyMcp();
    const procs = await listAgentProcesses(oauthDir, serverPort);
    killPids(procs.tunnel.map((proc) => proc.pid));
  } catch {
    /* */
  }
  tunnelPid = 0;
  tunnel = null;
}

// ---------- public API ----------
function state() {
  const base = publicBase;
  return {
    running: Boolean(server && base),
    starting,
    base,
    provider: tunnel?.provider || "",
    error: lastError,
    publicOk,
    /** Static ngrok domain in use (empty = random URL each start). */
    ngrokDomain: tunnel?.provider === "ngrok" ? lastNgrokDomain : "",
    mcpPort: target.port,
    fields: {
      mcpUrl: base ? `${base}/mcp` : "",
      authorizationUrl: base ? `${base}/authorize` : "",
      tokenUrl: base ? `${base}/token` : "",
      authUrlParameter: AUTH_URL_PARAM,
      redirectUri: creds.redirectUri || DEFAULT_REDIRECT_URI,
      clientId: creds.clientId,
      clientSecret: creds.clientSecret,
      scopes: SCOPES,
    },
  };
}

/** Point the (future) server at the MCP upstream; tests also pass the public base. */
function configure({ mcpPort, mcpToken, base }) {
  target = { port: Number(mcpPort) || 0, token: String(mcpToken || "") };
  if (typeof base === "string" && base) publicBase = base;
}

function buildServer() {
  return http.createServer((req, res) => {
    handleRequest(req, res).catch((error) => {
      if (!res.headersSent) json(res, 500, { error: "server_error", error_description: error.message });
      else res.end();
    });
  });
}

async function start({ userDataPath, mcpPort, mcpToken, ngrokToken, ngrokDomain = "", preferNgrok }) {  if (starting) return { ok: false, error: "OAuth2.0 уже запускается", state: state() };
  starting = true;
  lastError = "";
  try {
    oauthDir = path.join(userDataPath, "local-agent-oauth");
    fs.mkdirSync(oauthDir, { recursive: true });
    loadCreds();
    configure({ mcpPort, mcpToken });
    if (!target.port) throw new Error("MCP-сервер не запущен — сначала Start MCP");
    if (!target.token) throw new Error("MCP_TOKEN не задан в .env агента");

    await stopTunnel();
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
      server = null;
    }
    publicBase = "";
    serverPort = 0;
    issued.clear();
    codes.clear();

    server = buildServer();
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    serverPort = server.address().port;

    let started;
    if (ngrokDomain && ngrokToken) {
      // Со статическим доменом URL один и тот же после любого перезапуска.
      try {
        started = await startNgrokTunnel(serverPort, ngrokToken, ngrokDomain);
      } catch (domainError) {
        started = await startCloudflareTunnel(serverPort);
      }
    } else if (preferNgrok && ngrokToken) {
      try {
        started = await startNgrokTunnel(serverPort, ngrokToken);
      } catch {
        started = await startCloudflareTunnel(serverPort);
      }
    } else {
      try {
        started = await startCloudflareTunnel(serverPort);
      } catch (cloudflareError) {
        if (!ngrokToken) throw cloudflareError;
        started = await startNgrokTunnel(serverPort, ngrokToken);
      }
    }
    tunnel = started;
    publicBase = started.url;
    publicOk = await probePublic(publicBase);
    return { ok: true, state: state() };
  } catch (error) {
    lastError = error?.message || String(error);
    await stopTunnel();
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
      server = null;
    }
    publicBase = "";
    return { ok: false, error: lastError, state: state() };
  } finally {
    starting = false;
  }
}

async function stop() {
  await stopTunnel();
  if (server) {
    await new Promise((resolve) => server.close(() => resolve()));
    server = null;
  }
  publicBase = "";
  serverPort = 0;
  issued.clear();
  codes.clear();
  lastError = "";
  publicOk = null;
  return { ok: true, state: state() };
}

/** Redirect URI shown to the user — any callback works, this is what gets copied. */
function setRedirectUri(uri) {
  creds.redirectUri = typeof uri === "string" ? uri.trim() : "";
  saveCreds();
  return state();
}

module.exports = { start, stop, state, configure, buildServer, loadCreds, setRedirectUri };
