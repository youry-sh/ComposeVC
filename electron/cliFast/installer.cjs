"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, execSync } = require("child_process");
const { BrowserWindow } = require("electron");
const { CLI_AGENTS_CATALOG } = require("./agentsCatalog.cjs");
const { buildEnhancedPath } = require("./terminalManager.cjs");

/** Active and recent install jobs: agentId -> job state */
const jobs = new Map();
/** Deduplicated prerequisite locks: runtime kind -> Promise<boolean> */
const prereqLocks = new Map();

function serializeJobs() {
  const list = [];
  for (const job of jobs.values()) {
    list.push({
      id: job.id,
      name: job.name,
      status: job.status,
      progress: job.progress,
      logs: job.logs,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt || null,
      exitCode: job.exitCode ?? null,
    });
  }
  return list;
}

function broadcastProgress(extra) {
  const payload = {
    jobs: serializeJobs(),
    activeIds: Array.from(jobs.values())
      .filter((j) => j.status === "running")
      .map((j) => j.id),
    ...(extra || {}),
  };
  for (const win of BrowserWindow.getAllWindows()) {
    try {
      if (!win.isDestroyed()) win.webContents.send("clifast:installProgress", payload);
    } catch {
      /* ignore */
    }
  }
}

function getShellEnv(extraEnv) {
  const env = { ...process.env, ...(extraEnv || {}) };
  const enhanced = buildEnhancedPath(env);
  if (process.platform === "win32") env.Path = enhanced;
  env.PATH = enhanced;
  return env;
}

let cachedUserNpmPrefix = null;

function resolveLinuxNpmPrefix(onLog) {
  if (process.platform === "win32") return null;
  if (cachedUserNpmPrefix) return cachedUserNpmPrefix;

  const home = os.homedir();
  const userPrefix = path.join(home, ".npm-global");
  const env = getShellEnv();

  let currentPrefix = "";
  try {
    currentPrefix = execSync("npm prefix -g", {
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    currentPrefix = "";
  }

  let writable = false;
  if (currentPrefix) {
    try {
      const targetDir = path.join(currentPrefix, "lib", "node_modules");
      fs.accessSync(fs.existsSync(targetDir) ? targetDir : currentPrefix, fs.constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }
  }

  if (writable) {
    cachedUserNpmPrefix = currentPrefix;
    return currentPrefix;
  }

  try {
    fs.mkdirSync(path.join(userPrefix, "bin"), { recursive: true });
    fs.mkdirSync(path.join(userPrefix, "lib", "node_modules"), { recursive: true });
    execSync(`npm config set prefix "${userPrefix}"`, { env, stdio: "ignore" });
    const exportLine = 'export PATH="$HOME/.npm-global/bin:$PATH"';
    for (const rc of [".bashrc", ".zshrc"]) {
      const rcPath = path.join(home, rc);
      if (fs.existsSync(rcPath)) {
        const content = fs.readFileSync(rcPath, "utf8");
        if (!content.includes(".npm-global/bin")) {
          fs.appendFileSync(rcPath, `\n# Added by ComposeVC Cli-fast\n${exportLine}\n`, "utf8");
        }
      }
    }
    if (onLog) {
      onLog(`⚙ Настроен пользовательский npm-префикс без root: ${userPrefix}`);
    }
    cachedUserNpmPrefix = userPrefix;
    return userPrefix;
  } catch {
    return null;
  }
}

function findBinaryOnPath(binName, env) {
  const isWin = process.platform === "win32";
  const pathStr = String((isWin ? env.Path || env.PATH : env.PATH) || "");
  const sep = isWin ? ";" : ":";
  const dirs = pathStr.split(sep).filter(Boolean);
  const exts = isWin ? ["", ".exe", ".cmd", ".bat", ".ps1"] : [""];

  for (const dir of dirs) {
    for (const ext of exts) {
      const full = path.join(dir, `${binName}${ext}`);
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return full;
        }
      } catch {
        /* ignore */
      }
    }
  }
  return null;
}

function detectEnvironment() {
  const env = getShellEnv();
  const node = findBinaryOnPath("node", env);
  const npm = findBinaryOnPath("npm", env);
  const python = findBinaryOnPath("python3", env) || findBinaryOnPath("python", env);
  const pip = findBinaryOnPath("pip3", env) || findBinaryOnPath("pip", env);
  const git = findBinaryOnPath("git", env);
  const curl = findBinaryOnPath("curl", env);
  return {
    platform: process.platform,
    node: Boolean(node),
    npm: Boolean(npm),
    python: Boolean(python),
    pip: Boolean(pip),
    git: Boolean(git),
    curl: Boolean(curl),
  };
}

function scanAgents() {
  const env = getShellEnv();
  const runtime = detectEnvironment();
  const agents = CLI_AGENTS_CATALOG.map((agent) => {
    let installedPath = null;
    for (const bin of agent.binaries) {
      const found = findBinaryOnPath(bin, env);
      if (found) {
        installedPath = found;
        break;
      }
    }
    return {
      ...agent,
      installed: Boolean(installedPath),
      installedPath: installedPath || "",
    };
  });
  return { ok: true, runtime, agents };
}

function runShellCommand(command, onLine, extraEnv, onSpawn) {
  return new Promise((resolve) => {
    const isWin = process.platform === "win32";
    const env = getShellEnv(extraEnv);
    const shell = isWin ? "powershell.exe" : "/bin/bash";
    const args = isWin
      ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command]
      : ["-lc", command];

    const child = spawn(shell, args, {
      cwd: os.homedir(),
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    if (onSpawn) onSpawn(child);

    const handleChunk = (buf) => {
      const lines = buf.toString("utf8").split(/\r?\n/);
      for (const line of lines) {
        const trimmed = line.trimEnd();
        if (trimmed) onLine(trimmed);
      }
    };

    child.stdout?.on("data", handleChunk);
    child.stderr?.on("data", handleChunk);
    child.on("error", (err) => {
      onLine(`[error] ${err?.message || err}`);
      resolve(1);
    });
    child.on("close", (code) => {
      resolve(typeof code === "number" ? code : 1);
    });
  });
}

async function ensurePrerequisite(kind, onLog) {
  if (prereqLocks.has(kind)) {
    return prereqLocks.get(kind);
  }
  const task = (async () => {
    const env = detectEnvironment();
    const isWin = process.platform === "win32";

    if (kind === "npm" && !env.npm) {
      onLog("⚙ Node.js / npm не найден — устанавливаю автоматически...");
      const cmd = isWin
        ? "winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements"
        : "if sudo -n true 2>/dev/null && command -v apt-get >/dev/null 2>&1; then sudo apt-get update && sudo apt-get install -y nodejs npm; " +
          "elif sudo -n true 2>/dev/null && command -v pacman >/dev/null 2>&1; then sudo pacman -Sy --noconfirm nodejs npm; " +
          "elif sudo -n true 2>/dev/null && command -v dnf >/dev/null 2>&1; then sudo dnf install -y nodejs npm; " +
          "else curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash && export NVM_DIR=\"$HOME/.nvm\" && . \"$NVM_DIR/nvm.sh\" && nvm install --lts; fi";
      const code = await runShellCommand(cmd, onLog);
      if (code !== 0) {
        onLog("⚠ Не удалось автоматически установить Node.js/npm.");
        return false;
      }
      onLog("✓ Node.js / npm установлен.");
    }

    if (kind === "pip" && (!env.python || !env.pip)) {
      const hasUv = Boolean(findBinaryOnPath("uv", getShellEnv()));
      const hasPipx = Boolean(findBinaryOnPath("pipx", getShellEnv()));
      if (!hasUv && !hasPipx) {
        onLog("⚙ Python / pip / uv не найден — устанавливаю uv (без root)...");
        const cmd = isWin
          ? "winget install --id Python.Python.3.12 -e --accept-source-agreements --accept-package-agreements"
          : "curl -LsSf https://astral.sh/uv/install.sh | sh";
        const code = await runShellCommand(cmd, onLog);
        if (code !== 0) {
          onLog("⚠ Не удалось автоматически установить Python/uv.");
          return false;
        }
        onLog("✓ Среда Python/uv установлена.");
      }
    }

    if (kind === "script" && !isWin && !env.curl) {
      onLog("⚙ curl не найден — устанавливаю автоматически...");
      const cmd =
        "if sudo -n true 2>/dev/null && command -v apt-get >/dev/null 2>&1; then sudo apt-get update && sudo apt-get install -y curl; " +
        "elif sudo -n true 2>/dev/null && command -v pacman >/dev/null 2>&1; then sudo pacman -Sy --noconfirm curl; " +
        "elif sudo -n true 2>/dev/null && command -v dnf >/dev/null 2>&1; then sudo dnf install -y curl; fi";
      await runShellCommand(cmd, onLog);
    }

    return true;
  })().finally(() => {
    prereqLocks.delete(kind);
  });

  prereqLocks.set(kind, task);
  return task;
}

async function runSingleAgentJob(agent) {
  const existing = jobs.get(agent.id);
  if (existing && existing.status === "running") {
    return;
  }

  const job = {
    id: agent.id,
    name: agent.name,
    status: "running",
    progress: 10,
    logs: [`▶ [${agent.name}] Подготовка к установке...`],
    startedAt: Date.now(),
    finishedAt: null,
    exitCode: null,
    child: null,
    canceled: false,
  };
  jobs.set(agent.id, job);
  broadcastProgress({ agentId: agent.id, line: job.logs[0] });

  const appendLog = (line) => {
    const formatted = line.startsWith("[") ? line : `[${agent.name}] ${line}`;
    job.logs.push(formatted);
    if (job.logs.length > 250) job.logs.splice(0, job.logs.length - 250);
    broadcastProgress({ agentId: agent.id, line: formatted });
  };

  await ensurePrerequisite(agent.runtime, appendLog);
  if (job.canceled) {
    job.status = "canceled";
    job.progress = 100;
    job.finishedAt = Date.now();
    appendLog("⏹ Установка отменена.");
    return;
  }

  const isWin = process.platform === "win32";
  const extraEnv = {};
  let cmd = isWin ? agent.installWin : agent.installLinux;

  if (agent.runtime === "npm") {
    // Force postinstall scripts and optional native binaries (e.g. Claude Code native binary)
    extraEnv.npm_config_ignore_scripts = "false";
    extraEnv.npm_config_optional = "true";
    extraEnv.npm_config_omit = "";
    extraEnv.npm_config_foreground_scripts = "true";
    if (!isWin) {
      const userPrefix = resolveLinuxNpmPrefix(appendLog);
      if (userPrefix) extraEnv.npm_config_prefix = userPrefix;
    }
    if (cmd.startsWith("npm install -g ")) {
      const pkgSpec = cmd.slice("npm install -g ".length).trim();
      cmd = `npm install -g --ignore-scripts=false --force ${pkgSpec}`;
    }
  }

  if (!isWin && agent.runtime === "pip") {
    const pipMatch = /pip install\s+(?:--user\s+)?(?:--upgrade\s+)?([^\s|&;]+)/.exec(cmd);
    if (pipMatch) {
      const pkg = pipMatch[1];
      cmd = `if command -v uv >/dev/null 2>&1; then uv tool install --reinstall --upgrade ${pkg}; elif command -v pipx >/dev/null 2>&1; then pipx install --force ${pkg}; else python3 -m pip install --user --break-system-packages --force-reinstall --upgrade ${pkg}; fi`;
    }
  }

  job.progress = 35;
  appendLog(`$ ${cmd}`);

  const exitCode = await runShellCommand(cmd, appendLog, extraEnv, (child) => {
    job.child = child;
  });

  // Safety net: if an npm package (like @anthropic-ai/claude-code) ships an explicit install.cjs
  // for its native binary and global npm skipped it, run it directly.
  if (exitCode === 0 && agent.runtime === "npm" && !job.canceled) {
    const pkgMatch = /^npm install -g .*?(@?[^\s]+)$/.exec(cmd);
    if (pkgMatch) {
      const pkgName = pkgMatch[1];
      try {
        const prefix = extraEnv.npm_config_prefix || execSync("npm prefix -g", {
          env: getShellEnv(extraEnv),
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        const modDir = isWin
          ? path.join(prefix, "node_modules", pkgName)
          : path.join(prefix, "lib", "node_modules", pkgName);
        const postInstallCjs = path.join(modDir, "install.cjs");
        if (fs.existsSync(postInstallCjs)) {
          appendLog(`⚙ Проверка нативного бинарника (${pkgName}/install.cjs)...`);
          await runShellCommand(`node "${postInstallCjs}"`, appendLog, extraEnv, (child) => {
            job.child = child;
          });
        }
      } catch {
        /* best-effort */
      }
    }
  }

  job.child = null;
  job.exitCode = exitCode;
  job.finishedAt = Date.now();
  job.progress = 100;

  if (job.canceled) {
    job.status = "canceled";
    appendLog("⏹ Установка отменена.");
  } else if (exitCode === 0) {
    job.status = "done";
    appendLog(`✓ ${agent.name} успешно установлен.`);
  } else {
    job.status = "error";
    appendLog(`✖ Ошибка установки (код ${exitCode}).`);
  }

  broadcastProgress({ agentId: agent.id, finished: true });
}

function installAgents(agentIds) {
  const ids = Array.isArray(agentIds) ? agentIds.filter((x) => typeof x === "string") : [];
  if (ids.length === 0) return { ok: false, error: "Не выбрано ни одного CLI-агента" };

  const started = [];
  for (const id of ids) {
    const agent = CLI_AGENTS_CATALOG.find((a) => a.id === id);
    if (!agent) continue;
    const existing = jobs.get(id);
    if (existing && existing.status === "running") continue;
    started.push(id);
    // Fire in background without blocking the caller or other parallel installs
    void runSingleAgentJob(agent);
  }

  return { ok: true, started, jobs: serializeJobs() };
}

function getInstallStatus() {
  return {
    ok: true,
    jobs: serializeJobs(),
    activeIds: Array.from(jobs.values())
      .filter((j) => j.status === "running")
      .map((j) => j.id),
  };
}

function cancelInstall(agentId) {
  const targets = agentId ? [jobs.get(agentId)].filter(Boolean) : Array.from(jobs.values());
  for (const job of targets) {
    if (job.status !== "running") continue;
    job.canceled = true;
    if (job.child) {
      try {
        job.child.kill();
      } catch {
        /* ignore */
      }
    }
  }
  broadcastProgress({});
  return { ok: true };
}

module.exports = {
  scanAgents,
  installAgents,
  getInstallStatus,
  cancelInstall,
};
