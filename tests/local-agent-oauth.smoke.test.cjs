// Smoke-тест localAgentOAuth.cjs без Electron: OAuth-танец + проксирование /mcp.
// Туннель не поднимается — сервер слушает локальный порт, база задаётся вручную.
const http = require("http");
const oauth = require("../electron/mcp/localAgentOAuth.cjs");

const TOKEN = "secret-token";

function request(port, method, path, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") })
      );
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

(async () => {
  // Фейковый MCP-сервер: /health и /mcp, во втором отдаёт заголовок авторизации.
  const upstream = http.createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"ok":true}');
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ tool: "ok", auth: req.headers.authorization || "" }));
  });
  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;

  oauth.configure({ mcpPort: upstreamPort, mcpToken: TOKEN });
  const server = oauth.buildServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  oauth.configure({ mcpPort: upstreamPort, mcpToken: TOKEN, base });

  const fail = (message) => {
    console.log("FAIL:", message);
    process.exit(1);
  };

  // 1) Без токена /mcp отдаёт 401 с метаданными ресурса.
  const unauth = await request(port, "GET", "/mcp");
  if (unauth.status !== 401) fail(`/mcp без токена вернул ${unauth.status}`);
  if (!String(unauth.headers["www-authenticate"] || "").includes("resource_metadata")) {
    fail("нет resource_metadata в WWW-Authenticate");
  }

  // 2) Метаданные авторизационного сервера.
  const meta = JSON.parse((await request(port, "GET", "/.well-known/oauth-authorization-server")).text);
  if (meta.authorization_endpoint !== `${base}/authorize`) fail("authorization_endpoint неверный");

  // 3) Страница согласия.
  const redirectUri = "http://localhost:3000/oauth/callback";
  const authUrl =
    `/authorize?response_type=code&client_id=demo&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=mcp&state=xyz`;
  const consent = await request(port, "GET", authUrl);
  if (consent.status !== 200 || !consent.text.includes("Разрешить")) fail("страница согласия не отдалась");

  // 4) Разрешение → code в redirect_uri.
  const approveBody = new URLSearchParams({
    decision: "allow",
    client_id: "demo",
    redirect_uri: redirectUri,
    scope: "mcp",
    state: "xyz",
  }).toString();
  const approve = await request(port, "POST", "/approve", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: approveBody,
  });
  if (approve.status !== 302) fail(`/approve вернул ${approve.status}`);
  const location = new URL(approve.headers.location);
  const code = location.searchParams.get("code");
  if (!code || location.searchParams.get("state") !== "xyz") fail("code/state не доехали");

  // 5) Обмен code на токен.
  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: "demo",
  }).toString();
  const tokenRes = await request(port, "POST", "/token", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: tokenBody,
  });
  const token = JSON.parse(tokenRes.text);
  if (tokenRes.status !== 200 || token.access_token !== TOKEN) fail(`/token вернул ${tokenRes.text}`);
  if (!token.refresh_token) fail("нет refresh_token");

  // 6) Тот же code повторно не принимается.
  const replay = await request(port, "POST", "/token", {
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: tokenBody,
  });
  if (replay.status !== 400) fail("code принимается повторно");

  // 7) /mcp с выданным токеном проксируется в Python-сервер вместе с заголовком.
  const call = await request(port, "POST", "/mcp", {
    headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
    body: '{"jsonrpc":"2.0","method":"tools/list","id":1}',
  });
  const payload = JSON.parse(call.text);
  if (call.status !== 200 || payload.auth !== `Bearer ${TOKEN}`) fail(`прокси /mcp сломан: ${call.text}`);

  // 8) Refresh-грант работает.
  const refreshed = JSON.parse(
    (
      await request(port, "POST", "/token", {
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: token.refresh_token }).toString(),
      })
    ).text
  );
  if (refreshed.access_token !== TOKEN) fail("refresh_token не выдал токен");

  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => upstream.close(resolve));
  console.log("OAUTH_SMOKE_OK");
})();
