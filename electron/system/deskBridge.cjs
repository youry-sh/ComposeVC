const http = require("http");

const state = { pending: false, text: "", context: "" };

/** Ответы моста идут из renderer'а через fetch, поэтому тело не должно быть безразмерным. */
const MAX_BODY_BYTES = 1024 * 1024;
const PORT = 47741;

let server = null;

function corsHeaders(extra) {
  return { "Access-Control-Allow-Origin": "*", ...(extra || {}) };
}

function send(res, code, body, extraHeaders) {
  if (!res || res.writableEnded || res.destroyed) return;
  const raw = JSON.stringify(body);
  try {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", ...corsHeaders(extraHeaders) });
    res.end(raw);
  } catch {
    /* клиент отключился между проверкой и записью */
  }
}

/** "/state?t=1" → "/state": маршрут не должен ломаться от query-строки. */
function pathOf(req) {
  const rawUrl = String((req && req.url) || "");
  const cut = rawUrl.search(/[?#]/);
  const path = cut === -1 ? rawUrl : rawUrl.slice(0, cut);
  return path || "/";
}

function start(getWindow) {
  if (server) return server;
  server = http.createServer((req, res) => {
    const path = pathOf(req);
    // fetch с "Content-Type: application/json" всегда шлёт preflight: без ответа на
    // OPTIONS браузер отменяет POST, и ответ из desk-приложения не доходит до IDE.
    if (req.method === "OPTIONS") {
      if (!res.writableEnded) {
        try {
          res.writeHead(
            204,
            corsHeaders({
              "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
              "Access-Control-Allow-Headers": "content-type",
              "Access-Control-Max-Age": "86400",
            })
          );
          res.end();
        } catch {
          /* клиент отключился */
        }
      }
      return;
    }
    if (req.method === "GET" && path === "/state") {
      send(res, 200, state);
      return;
    }
    let raw = "";
    let aborted = false;
    req.on("data", (chunk) => {
      if (aborted) return;
      raw += chunk;
      if (raw.length > MAX_BODY_BYTES) {
        aborted = true;
        send(res, 413, { ok: false, error: "payload too large" });
        req.destroy();
      }
    });
    req.on("end", () => {
      if (aborted) return;
      let data = {};
      try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }
      const win = getWindow();
      if (req.method === "POST" && path === "/prompt") {
        if (!win) {
          send(res, 503, { ok: false, error: "IDE is closed" });
          return;
        }
        state.pending = true;
        state.text = "";
        win.webContents.send("desk:prompt", { text: String(data.text || "") });
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && path === "/clear") {
        if (win) win.webContents.send("desk:clear", {});
        state.pending = false;
        state.text = "";
        state.context = "";
        send(res, 200, { ok: true });
        return;
      }
      if (req.method === "POST" && path === "/reply") {
        state.pending = false;
        state.text = String(data.text || "");
        state.context = String(data.context || "");
        send(res, 200, { ok: true });
        return;
      }
      send(res, 404, { ok: false });
    });
  });
  server.on("error", (err) => {
    // Порт занят (старый процесс/второй экземпляр) — мост не поднимется; раньше ошибка
    // молча съедалась, и «desk» просто не работал без единого следа в логах.
    console.warn(`[desk] bridge недоступен: ${(err && err.message) || err}`);
  });
  server.listen(PORT, "127.0.0.1");
  return server;
}

module.exports = { start };

