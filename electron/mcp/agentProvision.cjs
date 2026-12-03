/**
 * Local coding agent (mcp-agent) — zero-setup provisioning.
 *
 * The installer ships the agent read-only in resources/mcp-agent. On first
 * launch (and after every app update) this module makes it runnable without a
 * single manual step:
 *
 *   1. sync    resources/mcp-agent → <userData>/mcp-agent (writable copy;
 *              .env, .venv, approved zones and logs of the user are kept)
 *   2. token   .env with a fresh random MCP_TOKEN if there is none yet
 *   3. python  find Python 3.10+ (py -3 / python / python3 / known paths);
 *              if missing, install it through the Setup component installer
 *   4. venv    <agent>/.venv + `pip install -r requirements.txt`, redone only
 *              when requirements.txt changes (hash marker in the venv)
 *
 * Everything external (process runner, python installer, token source) is
 * injected, so tests drive the whole flow without Python or network.
 */

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

/** Never copied from the bundle and never overwritten in the user's copy. */
const KEEP = new Set([
  ".env",
  ".venv",
  "__pycache__",
  ".backup",
  "bin",
  "approved_zones.json",
  "audit.log",
  ".server_pid",
  ".cf_pid",
  ".public_url",
  ".provision.json",
]);
const MIN_PY = [3, 10];
const MARKER = "requirements.sha256";

function isKept(name) {
  return KEEP.has(name) || name.endsWith(".log");
}

function copyTree(src, dst) {
  let copied = 0;
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (isKept(entry.name)) continue;
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copied += copyTree(from, to);
    else if (entry.isFile()) {
      const next = fs.readFileSync(from);
      let same = false;
      try {
        same = fs.readFileSync(to).equals(next);
      } catch {
        same = false;
      }
      if (!same) {
        fs.writeFileSync(to, next);
        try {
          fs.chmodSync(to, fs.statSync(from).mode);
        } catch {
          /* windows */
        }
        copied += 1;
      }
    }
  }
  return copied;
}

/** Copy the bundled agent into the writable folder when the bundle changed. */
function syncBundle(src, dst, bundleVersion) {
  if (!fs.existsSync(path.join(src, "server.py"))) {
    throw new Error(`В сборке нет агента: ${src}`);
  }
  const markerFile = path.join(dst, ".provision.json");
  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(markerFile, "utf8")).bundle || null;
  } catch {
    previous = null;
  }
  if (previous === bundleVersion && fs.existsSync(path.join(dst, "server.py"))) return 0;
  const copied = copyTree(src, dst);
  fs.writeFileSync(markerFile, JSON.stringify({ bundle: bundleVersion, at: Date.now() }, null, 2));
  return copied;
}

function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

/** .env with a real MCP_TOKEN; other lines the user added stay untouched. */
function ensureEnv(dir, makeToken = newToken) {
  const envFile = path.join(dir, ".env");
  let text = "";
  try {
    text = fs.readFileSync(envFile, "utf8");
  } catch {
    try {
      text = fs.readFileSync(path.join(dir, ".env.example"), "utf8");
    } catch {
      text = "";
    }
  }
  const match = text.match(/^\s*MCP_TOKEN\s*=\s*(.*)$/m);
  const current = match ? match[1].trim().replace(/^["']|["']$/g, "") : "";
  if (current && !/CHANGE_ME/i.test(current) && fs.existsSync(envFile)) return false;
  const line = `MCP_TOKEN=${makeToken()}`;
  const next = match ? text.replace(/^\s*MCP_TOKEN\s*=.*$/m, line) : `${text.replace(/\s*$/, "\n")}${line}\n`;
  fs.writeFileSync(envFile, next, { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(envFile, 0o600); // an existing .env keeps its old mode otherwise
  } catch {
    /* windows */
  }
  return true;
}

function venvPython(dir, platform) {
  return platform === "win32"
    ? path.join(dir, ".venv", "Scripts", "python.exe")
    : path.join(dir, ".venv", "bin", "python");
}

function parsePyVersion(output) {
  const m = String(output || "").match(/(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

function versionOk(v) {
  return Boolean(v) && (v[0] > MIN_PY[0] || (v[0] === MIN_PY[0] && v[1] >= MIN_PY[1]));
}

function pythonCandidates(platform, extraPaths = []) {
  const list =
    platform === "win32"
      ? [
          { bin: "py", pre: ["-3"] },
          { bin: "python", pre: [] },
          { bin: "python3", pre: [] },
        ]
      : [
          { bin: "python3", pre: [] },
          { bin: "python", pre: [] },
        ];
  for (const p of extraPaths) list.push({ bin: p, pre: [] });
  return list;
}

async function findPython({ platform, run, extraPaths }) {
  for (const cand of pythonCandidates(platform, extraPaths)) {
    // The Windows Store alias is a stub that prints nothing useful — the version probe rejects it.
    const res = await run(cand.bin, [...cand.pre, "-c", "import sys;print('%d.%d'%sys.version_info[:2])"], {});
    if (res.code !== 0) continue;
    const version = parsePyVersion(res.stdout);
    if (versionOk(version)) return { ...cand, version: version.join(".") };
  }
  return null;
}

function requirementsHash(dir) {
  try {
    return crypto.createHash("sha256").update(fs.readFileSync(path.join(dir, "requirements.txt"))).digest("hex");
  } catch {
    return "";
  }
}

async function ensureVenv({ dir, python, platform, run, say }) {
  const vpy = venvPython(dir, platform);
  if (!fs.existsSync(vpy)) {
    say("создаю окружение Python", "venv");
    const made = await run(python.bin, [...python.pre, "-m", "venv", ".venv"], { cwd: dir, timeoutMs: 180_000 });
    if (made.code !== 0 || !fs.existsSync(vpy)) {
      const hint = platform === "linux" ? " Установите пакет python3-venv (Настройки → Компоненты → Python)." : "";
      throw new Error(`Не удалось создать окружение Python.${hint} ${tail(made.stderr)}`.trim());
    }
  }
  const hash = requirementsHash(dir);
  const markerFile = path.join(dir, ".venv", MARKER);
  let installed = "";
  try {
    installed = fs.readFileSync(markerFile, "utf8").trim();
  } catch {
    installed = "";
  }
  if (hash && installed === hash) return { vpy, installed: false };
  say("ставлю зависимости агента (pip)", "deps");
  const pip = await run(
    vpy,
    ["-m", "pip", "install", "--disable-pip-version-check", "--no-input", "-q", "-r", "requirements.txt"],
    { cwd: dir, timeoutMs: 15 * 60_000 }
  );
  if (pip.code !== 0) throw new Error(`pip не смог поставить зависимости агента. ${tail(pip.stderr)}`.trim());
  fs.writeFileSync(markerFile, hash);
  return { vpy, installed: true };
}

function tail(text) {
  const lines = String(text || "").trim().split(/\r?\n/).filter(Boolean);
  return lines.slice(-2).join(" ").slice(0, 300);
}

/** execFile as a promise that never rejects: { code, stdout, stderr }. */
function defaultRun(bin, args, { cwd, timeoutMs = 20_000 } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(
        bin,
        args,
        { cwd, timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (error, stdout, stderr) => {
          const code = error ? (typeof error.code === "number" ? error.code : 1) : 0;
          resolve({ code, stdout: String(stdout || ""), stderr: String(stderr || error?.message || "") });
        }
      );
    } catch (error) {
      resolve({ code: 1, stdout: "", stderr: String(error?.message || error) });
    }
  });
}

/**
 * Make the agent in `dir` runnable. `bundleDir` set → first sync the read-only
 * bundle into `dir`. `installPython()` is called once when no Python is found
 * (and `allowPythonInstall` is true).
 */
async function provision({
  dir,
  bundleDir = null,
  bundleVersion = "dev",
  platform = process.platform,
  run = defaultRun,
  extraPythonPaths = [],
  installPython = null,
  allowPythonInstall = true,
  makeToken = newToken,
  onProgress = () => {},
}) {
  const say = (text, phase) => {
    try {
      onProgress({ phase, text, at: Date.now() });
    } catch {
      /* listener gone */
    }
  };
  if (bundleDir) {
    const copied = syncBundle(bundleDir, dir, bundleVersion);
    if (copied) say(`агент обновлён (${copied} файлов)`, "sync");
  }
  if (!fs.existsSync(path.join(dir, "server.py"))) throw new Error(`server.py не найден в ${dir}`);
  if (ensureEnv(dir, makeToken)) say("создан токен доступа", "token");

  say("ищу Python 3.10+", "python");
  let python = await findPython({ platform, run, extraPaths: extraPythonPaths });
  if (!python && allowPythonInstall && typeof installPython === "function") {
    say("Python не найден — устанавливаю", "python-install");
    const res = await installPython();
    if (res && res.ok === false && res.error) say(`установка Python: ${res.error}`, "python-install");
    python = await findPython({ platform, run, extraPaths: extraPythonPaths });
  }
  if (!python) {
    throw new Error("Нужен Python 3.10+. Установите его в Настройки → Компоненты → Python и нажмите «Запустить» ещё раз.");
  }
  const venv = await ensureVenv({ dir, python, platform, run, say });
  say("агент готов", "ready");
  return { ok: true, dir, python: python.version, venvPython: venv.vpy, depsInstalled: venv.installed };
}

module.exports = {
  provision,
  syncBundle,
  ensureEnv,
  findPython,
  ensureVenv,
  venvPython,
  parsePyVersion,
  versionOk,
  defaultRun,
};
