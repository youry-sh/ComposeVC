/**
 * Local Coding Agent MCP — запуск/остановка внешнего MCP-сервера (9brains-mcp-agent)
 * + временный Cloudflare-туннель. Отдаёт в UI готовые данные коннектора и промт.
 *
 * IPC:
 *   localAgent:getConfig  -> { ok, agentDir, exists }
 *   localAgent:setDir     (dir)  -> { ok, agentDir, exists }
 *   localAgent:pickDir    -> { ok, agentDir?, exists? }
 *   localAgent:status     -> { ok, state }
 *   localAgent:start      -> { ok, state, error? }
 *   localAgent:stop       -> { ok, state }
 *
 * Токен читается из <agentDir>/.env (MCP_TOKEN) при каждом запросе — в коде не хранится.
 */

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { spawn, execFile } = require("child_process");
const localAgentOAuth = require("./mcp/localAgentOAuth.cjs");
const agentProvision = require("./mcp/agentProvision.cjs");

const IS_WIN = process.platform === "win32";
// Агент лежит внутри проекта: <ComposeVC>/mcp-agent (рядом с electron/).
// В упакованном приложении — resources/mcp-agent (extraResources).
function resolveDefaultAgentDir() {
  const candidates = [
    path.join(__dirname, "..", "mcp-agent"),
    process.resourcesPath ? path.join(process.resourcesPath, "mcp-agent") : null,
  ].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, "server.py"))) || candidates[0];
}
const DEFAULT_AGENT_DIR = resolveDefaultAgentDir();
/** Packaged app: the agent ships read-only in resources/ and runs from a writable copy in userData. */
const BUNDLED = Boolean(process.resourcesPath) && DEFAULT_AGENT_DIR.startsWith(process.resourcesPath);
const LEGACY_AGENT_DIRS = [
  path.join(process.env.USERPROFILE || process.env.HOME || "", "Desktop", "9brains-mcp-agent"),
];
const URL_RE = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/gi;

const FALLBACK_INSTRUCTION = `# Инструкция для Notion Agent (вставь в Custom instructions агента или первым сообщением)

Ты — кодинг-агент с доступом к компьютеру владельца через MCP-сервер local-coding-agent.

Правила:
1. Сначала всегда вызывай system_info и fs_list, чтобы понять структуру. Не гадай пути.
2. Файлы читай через fs_read постранично (offset/limit). Большие файлы — кусками.
3. Ищи файлы через fs_glob ('**/*.py'), содержимое — через fs_grep, прежде чем читать всё дерево.
4. Правки: предпочитай точечный fs_edit. Полный fs_write — только для новых файлов.
5. shell_run: короткие команды (timeout 10-30с). Долгие (npm install, pytest, build) — через shell_run_async + shell_poll.
6. Если в клиенте включён approval-режим — уважай его.
7. Не выводи секреты и токены в чат.
8. После изменений кода запускай проверку (pytest / npm test / tsc) и показывай короткий итог.
9. Если инструмент вернул {"ok": false} — прочитай error, исправься, не повторяй тот же вызов.
10. ВАЖНО — правило новой папки: если ответ содержит need_approval с zone,
    ОСТАНОВИСЬ и спроси пользователя в чате: «дать доступ к <zone>?».
    Только после явного «да» вызови approve_zone(zone, confirm=true)
    и повтори исходный вызов. Знакомые папки подтверждение не требуют.`;

// ---------- persisted settings ----------
let settingsFile = null;
let agentDir = DEFAULT_AGENT_DIR;
/** ngrok authtoken (dashboard.ngrok.com) — the fallback tunnel. */
let ngrokToken = "";
/** Static ngrok domain (dashboard → Domains): the same public URL on every start. */
let ngrokDomain = "";
/** Auto-start OAuth2.0 + ngrok tunnel automatically when ComposeVC launches. */
let oauthAutoStart = false;

function loadSettings(userDataPath) {
  settingsFile = path.join(userDataPath, "local-agent-mcp.json");
  try {
    const raw = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
    if (raw && typeof raw.agentDir === "string" && raw.agentDir.trim()) {
      const saved = raw.agentDir.trim();
      // Старый путь с рабочего стола больше не используем — агент теперь внутри проекта.
      const isLegacy = LEGACY_AGENT_DIRS.some((d) => path.resolve(d).toLowerCase() === path.resolve(saved).toLowerCase());
      if (!isLegacy && fs.existsSync(path.join(saved, "server.py"))) agentDir = saved;
    }
    if (raw && typeof raw.ngrokToken === "string") ngrokToken = raw.ngrokToken.trim();
    if (raw && typeof raw.ngrokDomain === "string") ngrokDomain = raw.ngrokDomain.trim();
    if (raw && typeof raw.oauthAutoStart === "boolean") oauthAutoStart = raw.oauthAutoStart;
  } catch {
    /* defaults */
  }
}

function saveSettings() {
  if (!settingsFile) return;
  try {
    fs.writeFileSync(
      settingsFile,
      JSON.stringify({ agentDir, ngrokToken, ngrokDomain, oauthAutoStart }, null, 2),
      "utf8"
    );
  } catch {
    /* */
  }
}

// ---------- zero-setup provisioning (copy, token, Python, venv, deps) ----------
let userDataDir = null;
let provisionPromise = null;
let provisionState = { phase: "idle", text: "", error: null, python: null };

function managedAgentDir() {
  return userDataDir ? path.join(userDataDir, "mcp-agent") : DEFAULT_AGENT_DIR;
}

function appVersion() {
  try {
    return require("electron").app.getVersion();
  } catch {
    return "dev";
  }
}

function knownPythonPaths() {
  try {
    const plat = process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux";
    return require("./setup/detect.cjs").knownPaths("python", plat);
  } catch {
    return [];
  }
}

/** One provisioning run at a time; every caller awaits the same promise. */
function ensureReady(onProgress, { allowPythonInstall = true } = {}) {
  if (provisionPromise) return provisionPromise;
  const bundleDir = BUNDLED && agentDir === managedAgentDir() ? DEFAULT_AGENT_DIR : null;
  provisionState = { ...provisionState, phase: "working", text: "", error: null };
  provisionPromise = agentProvision
    .provision({
      dir: agentDir,
      bundleDir,
      bundleVersion: appVersion(),
      extraPythonPaths: knownPythonPaths(),
      allowPythonInstall,
      installPython: () => require("./setup/index.cjs").install(userDataDir, "python"),
      onProgress: (p) => {
        provisionState = { ...provisionState, phase: p.phase, text: p.text };
        try {
          onProgress?.(p);
        } catch {
          /* window gone */
        }
      },
    })
    .then(
      (res) => {
        provisionState = { phase: "ready", text: "агент готов", error: null, python: res.python };
        return res;
      },
      (error) => {
        provisionState = { ...provisionState, phase: "error", error: error?.message || String(error) };
        throw error;
      }
    )
    .finally(() => {
      provisionPromise = null;
    });
  return provisionPromise;
}

// ---------- helpers ----------
function readEnv(dir) {
  const out = {};
  try {
    for (const line of fs.readFileSync(path.join(dir, ".env"), "utf8").split(/\r?\n/)) {
      const t = line.trim();
      if (!t || t.startsWith("#")) continue;
      const i = t.indexOf("=");
      if (i < 1) continue;
      let v = t.slice(i + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
      out[t.slice(0, i).trim()] = v;
    }
  } catch {
    /* */
  }
  return out;
}

function readPort(dir) {
  const env = readEnv(dir);
  if (env.MCP_PORT && /^\d+$/.test(env.MCP_PORT)) return Number(env.MCP_PORT);
  try {
    const m = fs.readFileSync(path.join(dir, "config.yaml"), "utf8").match(/^\s*port:\s*(\d+)/m);
    if (m) return Number(m[1]);
  } catch {
    /* */
  }
  return 8000;
}

function readToken(dir) {
  const t = readEnv(dir).MCP_TOKEN || "";
  return /CHANGE_ME/.test(t) ? "" : t;
}

function readInstruction(dir) {
  try {
    const txt = fs.readFileSync(path.join(dir, "AGENT.md"), "utf8").trim();
    if (txt) return txt;
  } catch {
    /* */
  }
  return FALLBACK_INSTRUCTION;
}

function pythonPath(dir) {
  const venv = IS_WIN ? path.join(dir, ".venv", "Scripts", "python.exe") : path.join(dir, ".venv", "bin", "python");
  if (fs.existsSync(venv)) return venv;
  return IS_WIN ? "python" : "python3";
}

function cloudflaredPath(dir) {
  const name = IS_WIN ? "cloudflared.exe" : "cloudflared";
  for (const candidate of [path.join(dir, "bin", name), userDataBin(name)]) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  return "cloudflared";
}

/* ── ngrok tunnel (used when Cloudflare is blocked in the user's network) ─── */
let ngrokListener = null;
let ngrokUrl = null;
let ngrokError = null;

function ngrokStatus() {
  return {
    tokenPresent: Boolean(ngrokToken),
    running: Boolean(ngrokListener && ngrokUrl),
    url: ngrokUrl || "",
    domain: ngrokDomain,
    error: ngrokError || "",
  };
}

async function startNgrokTunnel(port) {
  const token = String(ngrokToken || "").trim();
  if (!token) throw new Error("ngrok-токен не задан");
  await stopNgrokTunnel();
  let ngrok;
  try {
    ngrok = require("@ngrok/ngrok");
  } catch (e) {
    throw new Error(`модуль @ngrok/ngrok недоступен: ${e.message}`);
  }
  const domain = String(ngrokDomain || "").trim();
  try {
    // Static domain → the connector keeps the same URL across restarts instead
    // of a new random `xxxx.ngrok-free.app` every time.
    const listener = await ngrok.forward({
      addr: Number(port) || 8000,
      authtoken: token,
      ...(domain ? { domain } : {}),
    });
    const url =
      listener && typeof listener.url === "function" ? listener.url() : String(listener?.url || "");
    if (!url) throw new Error("ngrok не вернул публичный URL");
    ngrokListener = listener;
    ngrokUrl = String(url).replace(/\/+$/, "");
    ngrokError = null;
    return ngrokUrl;
  } catch (e) {
    ngrokError = e.message || String(e);
    throw new Error(ngrokError);
  }
}

async function stopNgrokTunnel() {
  const listener = ngrokListener;
  const url = ngrokUrl;
  ngrokListener = null;
  ngrokUrl = null;
  // Only our own listener: a bare `ngrok.disconnect()` would also tear down the
  // proxy's tunnel, which the Proxy tab may be running on the same session.
  try {
    if (listener && typeof listener.close === "function") await listener.close();
  } catch {
    /* */
  }
  if (url) {
    try {
      const ngrok = require("@ngrok/ngrok");
      await ngrok.disconnect(url);
    } catch {
      /* already closed */
    }
  }
}

/* ── cloudflared: detect + one-click install ─────────────────────────────────
   Quick tunnels need the Cloudflare binary. It is not shipped with the app, so
   the panel offers a download that lands in `<agentDir>/bin/` — after that every
   start uses the local copy (no PATH changes, no sudo, no package manager). */

let cfCache = { at: 0, value: null };
let cfInstalling = null;

/** Release asset name for this platform/arch (Cloudflare ships plain binaries). */
function cloudflaredAsset() {
  const arch = process.arch;
  if (IS_WIN) {
    if (arch === "ia32") return "cloudflared-windows-386.exe";
    if (arch === "arm64") return "cloudflared-windows-arm64.exe";
    return "cloudflared-windows-amd64.exe";
  }
  if (process.platform === "linux") {
    if (arch === "arm64") return "cloudflared-linux-arm64";
    if (arch === "arm") return "cloudflared-linux-arm";
    if (arch === "ia32") return "cloudflared-linux-386";
    return "cloudflared-linux-amd64";
  }
  return null;
}

/** `<userData>/bin/cloudflared` — fallback for a read-only agent folder (packaged app). */
function userDataBin(name) {
  if (!settingsFile) return "";
  return path.join(path.dirname(settingsFile), "bin", name);
}

/** First directory we can actually write the binary into, or null. */
function writableBinDir() {
  const name = IS_WIN ? "cloudflared.exe" : "cloudflared";
  for (const dir of [path.join(agentDir, "bin"), settingsFile ? path.join(path.dirname(settingsFile), "bin") : ""]) {
    if (!dir) continue;
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, ".write-probe");
      fs.writeFileSync(probe, "1");
      fs.unlinkSync(probe);
      return { dir, target: path.join(dir, name) };
    } catch {
      /* try the next location */
    }
  }
  return null;
}

/** `cloudflared --version` → its first line, or null when the binary is unusable. */
function cloudflaredVersion(exe) {
  return new Promise((resolve) => {
    execFile(exe, ["--version"], { timeout: 8000, windowsHide: true }, (err, stdout, stderr) => {
      if (err) return resolve(null);
      const out = `${stdout || ""}${stderr || ""}`.trim();
      resolve(out ? out.split(/\r?\n/)[0] : "cloudflared");
    });
  });
}

async function cloudflaredStatus(force = false) {
  const now = Date.now();
  if (!force && cfCache.value && now - cfCache.at < 20000) return cfCache.value;

  const name = IS_WIN ? "cloudflared.exe" : "cloudflared";
  const localPaths = [path.join(agentDir, "bin", name), userDataBin(name)].filter(Boolean);
  const local = localPaths.find((candidate) => fs.existsSync(candidate));
  let value;
  if (local) {
    value = {
      installed: true,
      source: "local",
      path: local,
      version: (await cloudflaredVersion(local)) || "",
    };
  } else {
    const version = await cloudflaredVersion("cloudflared");
    value = version
      ? { installed: true, source: "path", path: "cloudflared", version }
      : { installed: false, source: "missing", path: "", version: "" };
  }
  cfCache = { at: now, value };
  return value;
}

/** Streaming download with redirects (GitHub releases → objects.githubusercontent). */
function downloadFile(url, dest, onProgress, hops = 0) {
  return new Promise((resolve) => {
    if (hops > 6) return resolve({ ok: false, error: "слишком много редиректов" });
    const request = https.get(
      url,
      { timeout: 30000, headers: { "user-agent": "ComposeVC" } },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, url).toString();
          return resolve(downloadFile(next, dest, onProgress, hops + 1));
        }
        if (code !== 200) {
          res.resume();
          return resolve({ ok: false, error: `HTTP ${code}` });
        }
        const total = Number(res.headers["content-length"] || 0);
        let received = 0;
        const out = fs.createWriteStream(dest);
        res.on("data", (chunk) => {
          received += chunk.length;
          try {
            onProgress?.(received, total);
          } catch {
            /* */
          }
        });
        res.on("error", (e) => resolve({ ok: false, error: e.message }));
        out.on("error", (e) => resolve({ ok: false, error: e.message }));
        out.on("finish", () => out.close(() => resolve({ ok: true, bytes: received })));
        res.pipe(out);
      }
    );
    request.on("timeout", () => {
      request.destroy();
      resolve({ ok: false, error: "таймаут загрузки" });
    });
    request.on("error", (e) => resolve({ ok: false, error: e.message }));
  });
}

/** Download cloudflared into `<agentDir>/bin/` and verify it runs. */
function installCloudflared(onProgress) {
  if (cfInstalling) return cfInstalling;
  const task = (async () => {
    const asset = cloudflaredAsset();
    if (!asset) {
      return {
        ok: false,
        error: `Автоустановка не поддерживается на ${process.platform}/${process.arch} — поставь cloudflared вручную.`,
      };
    }
    if (!fs.existsSync(path.join(agentDir, "server.py"))) {
      return { ok: false, error: `Нет папки агента: ${agentDir} (нужен server.py).` };
    }
    const slot = writableBinDir();
    if (!slot) {
      return {
        ok: false,
        error: "некуда записать cloudflared — нет прав на папку агента и на userData.",
      };
    }
    const target = slot.target;
    const tmp = `${target}.part`;

    const url = `https://github.com/cloudflare/cloudflared/releases/latest/download/${asset}`;
    onProgress?.({ phase: "download", received: 0, total: 0, percent: 0 });
    let lastTick = 0;
    const written = await downloadFile(url, tmp, (received, total) => {
      const now = Date.now();
      if (now - lastTick < 250) return;
      lastTick = now;
      onProgress?.({
        phase: "download",
        received,
        total,
        percent: total ? Math.min(99, Math.round((received / total) * 100)) : 0,
      });
    });
    if (!written.ok) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        /* */
      }
      return { ok: false, error: `не удалось скачать cloudflared: ${written.error}` };
    }
    try {
      fs.renameSync(tmp, target);
    } catch (e) {
      return { ok: false, error: `не удалось записать ${target}: ${e.message}` };
    }
    if (!IS_WIN) {
      try {
        fs.chmodSync(target, 0o755);
      } catch {
        /* */
      }
    }

    onProgress?.({ phase: "verify", received: written.bytes || 0, total: written.bytes || 0, percent: 100 });
    const version = await cloudflaredVersion(target);
    if (!version) {
      try {
        fs.unlinkSync(target);
      } catch {
        /* */
      }
      return { ok: false, error: "файл скачался, но не запускается — попробуй ещё раз" };
    }
    cfCache = { at: 0, value: null };
    onProgress?.({
      phase: "done",
      received: written.bytes || 0,
      total: written.bytes || 0,
      percent: 100,
      version,
    });
    return { ok: true, version, path: target, state: await buildState() };
  })();
  cfInstalling = task.finally(() => {
    cfInstalling = null;
  });
  return cfInstalling;
}

function getUrl(url, timeoutMs) {
  return new Promise((resolve) => {
    const lib = url.startsWith("https") ? https : http;
    const req = lib.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function lastTunnelUrl(dir) {
  try {
    const txt = fs.readFileSync(path.join(dir, "cloudflared.err.log"), "utf8");
    const all = (txt.match(URL_RE) || []).filter((url) => !/^https:\/\/api\./i.test(url));
    return all.length ? all[all.length - 1] : null;
  } catch {
    return null;
  }
}

/** The quick-tunnel API refused: cloudflared writes the reason to its log. */
function tunnelFailure(dir) {
  try {
    const txt = fs.readFileSync(path.join(dir, "cloudflared.err.log"), "utf8");
    const explicit = txt.match(/failed to request quick Tunnel:\s*([^\n]+)/i);
    if (explicit) return explicit[1].trim();
    if (/context deadline exceeded/i.test(txt)) {
      return "api.trycloudflare.com не отвечает (context deadline exceeded)";
    }
    if (/failed to (start|connect|dial)|no such host|i\/o timeout/i.test(txt)) {
      const line = txt.split(/\r?\n/).filter((row) => /fail|error/i.test(row)).pop();
      return (line || "").trim() || null;
    }
    return null;
  } catch {
    return null;
  }
}

/** Reachability probe: any HTTP answer counts (unlike `getUrl`, which wants 200). */
function probeHost(url, timeoutMs) {
  return new Promise((resolve) => {
    const lib = url.startsWith("https") ? https : http;
    let settled = false;
    const done = (value) => {
      if (!settled) {
        settled = true;
        resolve(value);
      }
    };
    const req = lib.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      done(true);
    });
    req.on("timeout", () => {
      req.destroy();
      done(false);
    });
    req.on("error", () => done(false));
  });
}

function listAgentProcesses(dir, port) {
  return new Promise((resolve) => {
    if (!IS_WIN) {
      execFile("ps", ["-eo", "pid=,command="], (err, stdout) => {
        if (err) return resolve([]);
        const rows = String(stdout)
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean)
          .map((l) => {
            const sp = l.indexOf(" ");
            return { pid: Number(l.slice(0, sp)), cmd: l.slice(sp + 1) };
          });
        resolve(rows);
      });
      return;
    }
    const ps =
      "Get-CimInstance Win32_Process -Filter \"Name='python.exe' OR Name='cloudflared.exe'\" | " +
      "ForEach-Object { \"$($_.ProcessId)`t$($_.Name)`t$($_.CommandLine)\" }; " +
      `Get-NetTCPConnection -LocalPort ${Number(port) || 8000} -State Listen -ErrorAction SilentlyContinue | ` +
      "ForEach-Object { \"$($_.OwningProcess)`tLISTENER`t\" }";
    execFile("powershell", ["-NoProfile", "-Command", ps], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve([]);
      const rows = String(stdout)
        .split(/\r?\n/)
        .filter(Boolean)
        .map((l) => {
          const [pid, name, ...rest] = l.split("\t");
          return { pid: Number(pid), name, cmd: rest.join("\t") };
        });
      resolve(rows);
    });
  }).then((rows) => {
    const low = dir.toLowerCase();
    const tunnelArg = `127.0.0.1:${port}`;
    // Процесс, который держит порт, считаем сервером агента, если это python с server.py
    // (запуск через системный python не содержит путь папки в CommandLine).
    const listenerPids = new Set(rows.filter((r) => r.name === "LISTENER").map((r) => r.pid));
    const procs = rows.filter((r) => r.name !== "LISTENER");
    return {
      server: procs.filter(
        (r) =>
          /server\.py/i.test(r.cmd || "") &&
          ((r.cmd || "").toLowerCase().includes(low) || listenerPids.has(r.pid))
      ),
      tunnel: procs.filter(
        (r) => /cloudflared/i.test(r.cmd || "") && ((r.cmd || "").toLowerCase().includes(low) || (r.cmd || "").includes(tunnelArg))
      ),
    };
  });
}

function killPids(pids) {
  for (const pid of pids) {
    try {
      process.kill(pid);
    } catch {
      /* */
    }
  }
}

// ---------- persistent (outlives the app) spawn ----------
// На Windows процессы запускаются через WMI (Win32_Process.Create): их родитель —
// служба WMI, а не приложение. Поэтому закрытие окна, выход из приложения,
// "Снять задачу" в диспетчере или kill дерева процессов НЕ убивают MCP и туннель.
// Остановить их можно только кнопкой Stop MCP (или stop.bat агента).
function psQuote(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function spawnPersistentWin(exe, args, cwd, outFile, errFile) {
  const q = (s) => `"${s}"`;
  const inner = [q(exe), ...args.map((a) => (/[\s"]/.test(a) ? q(a) : a))].join(" ");
  const cmdLine = `cmd.exe /d /s /c "${inner} 1>${q(outFile)} 2>${q(errFile)}"`;
  const script =
    "$si = New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ ShowWindow = [uint16]0 }; " +
    `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${psQuote(cmdLine)}; ` +
    `CurrentDirectory = ${psQuote(cwd)}; ProcessStartupInformation = $si }; ` +
    "Write-Output \"$($r.ReturnValue) $($r.ProcessId)\"";
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  return new Promise((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
      { windowsHide: true, timeout: 20000 },
      (err, stdout) => {
        const m = String(stdout || "").trim().match(/(\d+)\s+(\d+)/);
        if (err || !m || m[1] !== "0") {
          return resolve({ ok: false, error: err ? err.message : `Win32_Process.Create вернул ${m ? m[1] : "?"}` });
        }
        resolve({ ok: true, pid: Number(m[2]) });
      }
    );
  });
}

// Запуск процесса, который переживает приложение. Возвращает { ok, pid?, error? }.
async function spawnPersistent(exe, args, cwd, outFile, errFile) {
  if (IS_WIN) {
    const res = await spawnPersistentWin(exe, args, cwd, outFile, errFile);
    if (res.ok) return res;
    // fallback ниже — обычный detached-спавн
  }
  return new Promise((resolve) => {
    let out;
    let err;
    try {
      out = fs.openSync(outFile, "w");
      err = fs.openSync(errFile, "w");
    } catch (e) {
      return resolve({ ok: false, error: e.message });
    }
    const child = spawn(exe, args, { cwd, detached: true, windowsHide: true, stdio: ["ignore", out, err] });
    let done = false;
    child.on("error", (e) => {
      if (!done) {
        done = true;
        resolve({ ok: false, error: e.message });
      }
    });
    child.unref();
    setTimeout(() => {
      if (!done) {
        done = true;
        resolve({ ok: true, pid: child.pid });
      }
    }, 300);
  });
}

// ---------- state ----------
let busy = false;
let lastError = null;
let publicOk = null;
/** Which tunnel actually served the last start: "cloudflare" | "ngrok" | null. */
let tunnelProvider = null;

async function buildState() {
  const dir = agentDir;
  const exists = fs.existsSync(path.join(dir, "server.py"));
  const port = readPort(dir);
  const localOk = exists ? await getUrl(`http://127.0.0.1:${port}/health`, 2500) : false;
  const procs = exists ? await listAgentProcesses(dir, port) : { server: [], tunnel: [] };
  const ngrok = ngrokStatus();
  const cfBase = procs.tunnel.length > 0 ? lastTunnelUrl(dir) : null;
  const oauthState = localAgentOAuth.state();
  // OAuth-прокси сам отдаёт /mcp: когда он поднят, его адрес — тоже адрес MCP.
  const oauthBase = oauthState.running ? oauthState.base : "";
  const base = ngrok.url || cfBase;
  const publicBase = base || oauthBase;
  const tunnelRunning = Boolean(publicBase);
  const token = exists ? readToken(dir) : "";
  return {
    agentDir: dir,
    exists,
    busy,
    port,
    localOk,
    serverPids: procs.server.map((p) => p.pid),
    tunnelRunning,
    publicOk: base ? publicOk : oauthBase ? true : null,
    running: localOk && Boolean(publicBase),
    error: lastError,
    provision: provisionState,
    tunnelProvider: ngrok.url ? "ngrok" : cfBase ? "cloudflare" : oauthState.provider || tunnelProvider,
    ngrok,
    cloudflared: await cloudflaredStatus(),
    oauth: oauthState,
    oauthAutoStart,
    connector: {
      name: "local-coding-agent",
      url: publicBase ? `${publicBase}/mcp` : "",
      transport: "Streamable HTTP",
      auth: "Bearer token",
      prefix: "Bearer",
      token,
      description: "",
    },
    instruction: readInstruction(dir),
  };
}

async function stopAll() {
  const dir = agentDir;
  const port = readPort(dir);
  const procs = await listAgentProcesses(dir, port);
  killPids([...procs.server, ...procs.tunnel].map((p) => p.pid));
  for (const f of [".server_pid", ".cf_pid", ".public_url"]) {
    try {
      fs.unlinkSync(path.join(dir, f));
    } catch {
      /* */
    }
  }
  publicOk = null;
  tunnelProvider = null;
  await stopNgrokTunnel();
  await sleep(800);
}

async function startAll(onProgress) {
  const dir = agentDir;
  const say = (text, phase) => {
    try {
      onProgress?.({ phase: phase || "start", text, at: Date.now() });
    } catch {
      /* */
    }
  };
  // Копия агента, токен, Python, venv и зависимости — сами, без ручных шагов.
  say("готовлю агента", "prepare");
  await ensureReady((p) => say(p.text, p.phase));
  if (!readToken(dir)) {
    throw new Error(`MCP_TOKEN не задан в ${path.join(dir, ".env")}`);
  }
  const port = readPort(dir);

  // Чистый старт: гасим старые процессы этого агента (дубли server.py ломают /health).
  say("останавливаю старые процессы", "stop");
  await stopAll();

  // 1) MCP-сервер
  say("запускаю Python-сервер", "server");
  const srv = await spawnPersistent(
    pythonPath(dir),
    ["server.py"],
    dir,
    path.join(dir, "server.log"),
    path.join(dir, "server.err.log")
  );
  if (!srv.ok) throw new Error(`Не удалось запустить Python: ${srv.error}`);
  try {
    fs.writeFileSync(path.join(dir, ".server_pid"), String(srv.pid || ""));
  } catch {
    /* */
  }

  say(`жду /health на порту ${port}`, "server");
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    await sleep(500);
    up = await getUrl(`http://127.0.0.1:${port}/health`, 1500);
  }
  if (!up) throw new Error(`Сервер не ответил на /health за 20с. Смотри ${path.join(dir, "server.err.log")}`);

  // 2) Публичный туннель. Если задан постоянный домен ngrok — сначала он
  // (только так адрес не меняется), иначе Cloudflare quick tunnel + ngrok fallback.
  let base = null;
  let provider = null;
  let cfProblem = "";
  const oauthState = localAgentOAuth.state();
  if (ngrokDomain && oauthState.running && oauthState.provider === "ngrok") {
    // Домен уже занят OAuth-прокси, а он сам отдаёт /mcp — второй туннель не нужен.
    say("адрес уже отдаёт OAuth2.0 — отдельный туннель не поднимаю", "tunnel");
  } else if (ngrokDomain && ngrokToken) {
    say("поднимаю ngrok на постоянном домене", "tunnel");
    try {
      base = await startNgrokTunnel(port);
      provider = "ngrok";
    } catch (e) {
      cfProblem = e.message || String(e);
    }
  }
  if (!base && !(ngrokDomain && oauthState.running && oauthState.provider === "ngrok")) {
    try {
      base = await startCloudflareTunnel(dir, port, say);
      provider = "cloudflare";
    } catch (e) {
      cfProblem = cfProblem ? `${cfProblem}; ${e.message || e}` : e.message || String(e);
      if (!ngrokToken) {
        throw new Error(
          `${cfProblem} Вставь ngrok-токен в этом окне (dashboard.ngrok.com → Your Authtoken) — ngrok обычно проходит там, где Cloudflare закрыт.`
        );
      }
      say("cloudflared не поднялся — поднимаю ngrok", "tunnel");
      try {
        base = await startNgrokTunnel(port);
        provider = "ngrok";
      } catch (e2) {
        throw new Error(`${cfProblem} ngrok тоже не поднялся: ${e2.message || e2}`);
      }
    }
  }
  tunnelProvider = provider;
  try {
    fs.writeFileSync(path.join(dir, ".public_url"), base || "");
  } catch {
    /* */
  }

  // 3) Проверка снаружи — только для собственного туннеля (у OAuth-адреса своя).
  if (!base) return;
  say("проверяю туннель снаружи", "public");
  publicOk = false;
  for (let i = 0; i < 8 && !publicOk; i++) {
    await sleep(1500);
    publicOk = await getUrl(`${base}/health`, 4000);
  }
  say(publicOk ? "готово" : "туннель поднят, но снаружи не отвечает", "done");
}

/** Поднять только Python-сервер (без туннеля): нужен OAuth-прокси, когда MCP ещё не запускали. */
async function ensureServerUp(say) {
  const dir = agentDir;
  const port = readPort(dir);
  if (await getUrl(`http://127.0.0.1:${port}/health`, 2000)) return port;
  await ensureReady((p) => say?.(p.text, p.phase));
  if (!readToken(dir)) throw new Error(`MCP_TOKEN не задан в ${path.join(dir, ".env")}`);
  say?.("запускаю Python-сервер", "server");
  const srv = await spawnPersistent(
    pythonPath(dir),
    ["server.py"],
    dir,
    path.join(dir, "server.log"),
    path.join(dir, "server.err.log")
  );
  if (!srv.ok) throw new Error(`Не удалось запустить Python: ${srv.error}`);
  try {
    fs.writeFileSync(path.join(dir, ".server_pid"), String(srv.pid || ""));
  } catch {
    /* */
  }
  for (let i = 0; i < 40; i += 1) {
    await sleep(500);
    if (await getUrl(`http://127.0.0.1:${port}/health`, 1500)) return port;
  }
  throw new Error(`Сервер не ответил на /health за 20с. Смотри ${path.join(dir, "server.err.log")}`);
}

/** Cloudflare quick tunnel; возвращает публичный базовый URL или бросает причину. */
async function startCloudflareTunnel(dir, port, say) {
  say("проверяю доступность api.trycloudflare.com", "preflight");
  const reachable = await probeHost("https://api.trycloudflare.com/", 4000);
  if (!reachable) {
    throw new Error(
      "api.trycloudflare.com недоступен из этой сети — quick tunnel не поднять."
    );
  }

  const cfLog = path.join(dir, "cloudflared.err.log");
  let base = null;
  let reason = "";
  let cfPid = 0;
  for (let attempt = 0; attempt < 2 && !base; attempt += 1) {
    say(attempt ? "повторяю туннель" : "запускаю cloudflared", "tunnel");
    // старый URL/ошибка в логе не должны подхватиться как новые
    try {
      fs.writeFileSync(cfLog, "");
    } catch {
      /* */
    }
    const cf = await spawnPersistent(
      cloudflaredPath(dir),
      ["tunnel", "--url", `http://127.0.0.1:${port}`, "--no-autoupdate"],
      dir,
      path.join(dir, "cloudflared.log"),
      cfLog
    );
    if (!cf.ok) {
      const missing = /ENOENT|not found|не найден/i.test(String(cf.error || ""));
      throw new Error(
        missing
          ? "cloudflared не установлен. Нажми «Установить cloudflared» — приложение скачает бинарник само."
          : `cloudflared не запустился: ${cf.error}`
      );
    }
    cfPid = cf.pid || 0;

    say("жду публичный URL", "tunnel");
    for (let i = 0; i < 90 && !base; i += 1) {
      await sleep(400);
      base = lastTunnelUrl(dir);
      if (base) break;
      const failure = tunnelFailure(dir);
      if (failure) {
        reason = failure;
        break;
      }
    }
    if (!base && attempt === 0) {
      // Быстрый, но транзиентный отказ API — одна повторная попытка.
      const procs = await listAgentProcesses(dir, port);
      killPids(procs.tunnel.map((p) => p.pid));
      await sleep(800);
      say("туннель не поднялся, пробую ещё раз", "tunnel");
    }
  }
  if (!base) {
    throw new Error(
      `Туннель cloudflared не поднялся${reason ? `: ${reason}` : " (нет URL за 36с)"}. Лог: ${cfLog}`
    );
  }
  try {
    fs.writeFileSync(path.join(dir, ".cf_pid"), String(cfPid || ""));
  } catch {
    /* */
  }
  return base;
}

// ---------- IPC ----------
function registerLocalAgentHandlers(ipcMain, getUserDataPath) {
  loadSettings(getUserDataPath());
  userDataDir = getUserDataPath();

  // Установленное приложение: агент живёт в <userData>/mcp-agent и готовится сам
  // при первом запуске (и после каждого обновления) — пользователю ничего не настраивать.
  // Старый путь внутри resources (меняется у AppImage при каждом запуске) не используем.
  if (BUNDLED && (agentDir === DEFAULT_AGENT_DIR || !fs.existsSync(path.join(agentDir, "server.py")))) {
    agentDir = managedAgentDir();
  }
  if (BUNDLED && agentDir === managedAgentDir()) {
    try {
      agentProvision.syncBundle(DEFAULT_AGENT_DIR, agentDir, appVersion());
      agentProvision.ensureEnv(agentDir);
    } catch (error) {
      provisionState = { ...provisionState, phase: "error", error: error?.message || String(error) };
    }
  }
  // Python/venv/pip — в фоне, чтобы окно открылось сразу. На Linux установка самого
  // Python просит пароль, поэтому она только по кнопке «Запустить», не при старте.
  const warmup = setTimeout(() => {
    void ensureReady(null, { allowPythonInstall: process.platform !== "linux" }).catch(() => {
      /* причина видна в state().provision */
    });
  }, 4000);
  if (typeof warmup.unref === "function") warmup.unref();

  const cfg = () => ({ ok: true, agentDir, exists: fs.existsSync(path.join(agentDir, "server.py")) });

  ipcMain.handle("localAgent:getConfig", async () => cfg());

  ipcMain.handle("localAgent:setDir", async (_e, dir) => {
    if (typeof dir === "string" && dir.trim()) {
      agentDir = dir.trim();
      saveSettings();
    }
    return cfg();
  });

  ipcMain.handle("localAgent:pickDir", async () => {
    const { dialog, BrowserWindow } = require("electron");
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      title: "Папка local-coding-agent (где лежит server.py)",
      defaultPath: agentDir,
      properties: ["openDirectory"],
    });
    if (res.canceled || !res.filePaths[0]) return { ok: false };
    agentDir = res.filePaths[0];
    saveSettings();
    return cfg();
  });

  ipcMain.handle("localAgent:status", async () => ({ ok: true, state: await buildState() }));

  ipcMain.handle("localAgent:cloudflared", async () => ({
    ok: true,
    cloudflared: await cloudflaredStatus(true),
  }));

  ipcMain.handle("localAgent:installCloudflared", async (event) => {
    const send = (payload) => {
      try {
        event?.sender?.send?.("localAgent:cloudflaredProgress", payload);
      } catch {
        /* window gone */
      }
    };
    try {
      const res = await installCloudflared(send);
      if (res?.ok) return { ...res, state: res.state || (await buildState()) };
      return { ok: false, error: res?.error || "Не удалось установить cloudflared" };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });

  ipcMain.handle("localAgent:start", async (event) => {
    const send = (payload) => {
      try {
        event?.sender?.send?.("localAgent:progress", payload);
      } catch {
        /* window gone */
      }
    };
    if (busy) return { ok: false, error: "Уже запускается", state: await buildState() };
    busy = true;
    lastError = null;
    try {
      await startAll(send);
      busy = false;
      return { ok: true, state: await buildState() };
    } catch (e) {
      lastError = e.message || String(e);
      busy = false;
      send({ phase: "error", text: lastError, at: Date.now() });
      return { ok: false, error: lastError, state: await buildState() };
    }
  });

  ipcMain.handle("localAgent:setNgrokToken", async (_event, token) => {
    ngrokToken = typeof token === "string" ? token.trim() : "";
    saveSettings();
    await stopNgrokTunnel();
    return { ok: true, state: await buildState() };
  });

  // Статический домен ngrok: с ним и MCP, и OAuth поднимаются на одном и том же URL.
  // Пустая строка — сброс: следующий запуск даст новый случайный адрес.
  ipcMain.handle("localAgent:setNgrokDomain", async (_event, domain) => {
    ngrokDomain = typeof domain === "string" ? domain.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "") : "";
    saveSettings();
    if (ngrokUrl) await stopNgrokTunnel();
    return { ok: true, state: await buildState() };
  });

  ipcMain.handle("localAgent:stop", async () => {
    lastError = null;
    await stopAll();
    return { ok: true, state: await buildState() };
  });

  // Общий запуск OAuth2.0 + ngrok/туннель — используется и кнопкой в UI, и автостартом при запуске IDE.
  const startOauthService = async (send = () => {}) => {
    if (!fs.existsSync(path.join(agentDir, "server.py"))) {
      return { ok: false, error: `server.py не найден в ${agentDir}` };
    }
    const port = await ensureServerUp(send);
    // Тот же домен не может висеть на двух туннелях сразу: когда OAuth берёт
    // статический домен, MCP-туннель отпускает его (OAuth всё равно отдаёт /mcp).
    if (ngrokDomain && ngrokUrl) await stopNgrokTunnel();
    const res = await localAgentOAuth.start({
      userDataPath: getUserDataPath(),
      mcpPort: port,
      mcpToken: readToken(agentDir),
      ngrokToken,
      ngrokDomain,
      preferNgrok: Boolean(ngrokToken) || Boolean(ngrokUrl) || tunnelProvider === "ngrok",
    });
    send({ phase: res.ok ? "done" : "error", text: res.ok ? "OAuth2.0 поднят" : res.error, at: Date.now() });
    return res;
  };

  // OAuth2.0 перед MCP: публичный /authorize + /token, всё остальное — прокси в
  // Python-сервер, поэтому один адрес отдаёт и токен, и сами тулзы.
  ipcMain.handle("localAgent:oauthStart", async (event) => {
    const send = (payload) => {
      try {
        event?.sender?.send?.("localAgent:progress", payload);
      } catch {
        /* window gone */
      }
    };
    try {
      const res = await startOauthService(send);
      return { ...res, state: await buildState() };
    } catch (e) {
      return { ok: false, error: e.message || String(e), state: await buildState() };
    }
  });

  ipcMain.handle("localAgent:oauthStop", async () => {
    await localAgentOAuth.stop();
    return { ok: true, state: await buildState() };
  });

  ipcMain.handle("localAgent:oauthConfig", async (_event, patch) => {
    if (typeof patch?.redirectUri === "string") {
      localAgentOAuth.setRedirectUri(patch.redirectUri);
    }
    if (typeof patch?.autoStart === "boolean") {
      oauthAutoStart = patch.autoStart;
      saveSettings();
    }
    return { ok: true, state: await buildState() };
  });

  // Автостарт OAuth2.0 + ngrok вместе с приложением, если включён рычаг.
  let autoStartTimer = null;
  if (oauthAutoStart) {
    autoStartTimer = setTimeout(() => {
      autoStartTimer = null;
      if (!oauthAutoStart || localAgentOAuth.state().running) return;
      void startOauthService(() => {}).catch(() => {
        /* ошибка отразится в state().error и будет видна во вкладке Прокси */
      });
    }, 1500);
  }

  // OAuth живёт в этом процессе, его туннель — нет: убираем за собой при выходе.
  try {
    const { app } = require("electron");
    app.once("will-quit", () => {
      if (autoStartTimer) {
        clearTimeout(autoStartTimer);
        autoStartTimer = null;
      }
      void localAgentOAuth.stop();
    });
  } catch {
    /* electron недоступен (тесты) */
  }
}

module.exports = {
  registerLocalAgentHandlers,
  spawnPersistent,
  listAgentProcesses,
  stopNgrokTunnel,
  getNgrokDomain: () => ngrokDomain,
  getCloudflaredPath: () => cloudflaredPath(agentDir),
};
