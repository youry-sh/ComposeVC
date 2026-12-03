const { spawn, spawnSync, execFile } = require("child_process");
const fs = require("fs");
const path = require("path");
const util = require("./util.cjs");

const active = new Map();
let seq = 0;

function killTree(pid, child) {
  if (!pid) return;
  if (process.platform === "win32") {
    try {
      spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 15000 });
    } catch {
    }
    if (child && !child.killed) {
      try {
        child.kill("SIGKILL");
      } catch {
      }
    }
    return;
  }
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
    }
  }
}

function killAll() {
  for (const [pid, child] of active) killTree(pid, child);
  active.clear();
}

function resolveExecutable(name, extraDirs = []) {
  if (!name) return null;
  if (path.isAbsolute(name) && util.exists(name)) return name;
  const extensions =
    process.platform === "win32" ? (path.extname(name) ? [""] : [".exe", ".cmd", ".bat", ".com"]) : [""];
  const dirs = [...extraDirs, ...String(process.env.PATH || "").split(path.delimiter)].filter(Boolean);
  for (const dir of dirs) {
    for (const ext of extensions) {
      const candidate = path.join(dir, name + ext);
      if (util.exists(candidate)) return candidate;
    }
  }
  return null;
}

function cleanEnv(extra = {}, { allowNetwork = false } = {}) {
  const env = {
    PATH: process.env.PATH || "",
    PATHEXT: process.env.PATHEXT || "",
    SystemRoot: process.env.SystemRoot || "",
    SYSTEMDRIVE: process.env.SYSTEMDRIVE || "",
    WINDIR: process.env.WINDIR || "",
    TEMP: process.env.TEMP || process.env.TMP || "",
    TMP: process.env.TMP || process.env.TEMP || "",
    HOME: process.env.HOME || process.env.USERPROFILE || "",
    USERPROFILE: process.env.USERPROFILE || "",
    LANG: "C.UTF-8",
    LC_ALL: "C.UTF-8",
    PYTHONIOENCODING: "utf-8",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONUNBUFFERED: "1",
    CI: "1",
    NO_COLOR: "1",
    FORCE_COLOR: "0",
    TERM: "dumb",
    VC_ALLOW_NETWORK: allowNetwork ? "1" : "0",
  };
  if (!allowNetwork) {
    env.HTTP_PROXY = "http://127.0.0.1:9";
    env.HTTPS_PROXY = "http://127.0.0.1:9";
    env.ALL_PROXY = "http://127.0.0.1:9";
    env.NO_PROXY = "";
    env.http_proxy = env.HTTP_PROXY;
    env.https_proxy = env.HTTPS_PROXY;
  }
  for (const [key, value] of Object.entries(extra || {})) {
    if (value === undefined || value === null) continue;
    env[key] = String(value);
  }
  return env;
}

function splitLines(chunk, state, onLine) {
  state.buffer += chunk;
  let index = state.buffer.indexOf("\n");
  while (index >= 0) {
    const line = state.buffer.slice(0, index).replace(/\r$/, "");
    state.buffer = state.buffer.slice(index + 1);
    if (onLine) onLine(line);
    index = state.buffer.indexOf("\n");
  }
  if (state.buffer.length > 64000) {
    if (onLine) onLine(state.buffer.slice(0, 64000));
    state.buffer = "";
  }
}

function readWorkingSetMb(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve(null);
    if (process.platform === "win32") {
      execFile("tasklist", ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
        if (error) return resolve(null);
        const line = String(stdout || "").trim().split(/\r?\n/)[0] || "";
        const fields = [...line.matchAll(/"([^"]*)"/g)].map((match) => match[1]);
        const memoryField = fields.length ? fields[fields.length - 1] : line;
        const digits = String(memoryField).replace(/[^0-9]/g, "");
        if (!digits) return resolve(null);
        resolve(Number(digits) / 1024);
      });
      return;
    }
    execFile("ps", ["-o", "rss=", "-p", String(pid)], { timeout: 5000 }, (error, stdout) => {
      if (error) return resolve(null);
      const kb = Number(String(stdout || "").trim().split(/\s+/)[0]);
      resolve(Number.isFinite(kb) ? kb / 1024 : null);
    });
  });
}

function runProc(options) {
  const {
    cmd,
    args = [],
    cwd,
    env = {},
    timeoutMs = 120000,
    maxOutputBytes = 4 * 1024 * 1024,
    logFile = null,
    onLine = null,
    signal = null,
    allowNetwork = false,
    shell = false,
    label = "",
    memoryState = null,
    maxMemoryMb = Number(options.maxMemoryMb || process.env.VC_MAX_MEMORY_MB || 450),
  } = options;

  return new Promise((resolve) => {
    const startedAt = Date.now();
    const id = `${++seq}`;
    const command = util.formatCommand(cmd, args);
    const logStream = logFile
      ? (util.ensureDir(path.dirname(logFile)),
        fs.createWriteStream(util.fsPath(logFile), { flags: "w" }))
      : null;
    const writeLog = (text) => {
      if (!logStream) return;
      logStream.write(text);
    };
    writeLog(`# ${label || "command"}\n# command: ${command}\n# cwd: ${cwd}\n# started: ${util.nowIso()}\n# timeout: ${timeoutMs}ms\n\n`);

    let child;
    try {
      child = spawn(cmd, args, {
        cwd,
        env: cleanEnv(
          {
            VC_MAX_MEMORY_MB: String(maxMemoryMb),
            ...(logFile ? { VC_MEMORY_MARKER: path.join(path.dirname(logFile), "memory-guard.log") } : {}),
            ...(env || {}),
          },
          { allowNetwork }
        ),
        windowsHide: true,
        detached: process.platform !== "win32",
        shell,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      if (logStream) logStream.end(`spawn-error: ${error.message}\n`);
      resolve({
        command,
        exitCode: null,
        signal: null,
        timedOut: false,
        aborted: false,
        spawnError: error.message,
        durationMs: 0,
        stdout: "",
        stderr: "",
        logFile,
        outputTruncated: false,
      });
      return;
    }

    if (child.pid) active.set(child.pid, child);
    const stdoutChunks = [];
    const stderrChunks = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let truncated = false;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let memoryExceeded = false;
    let peakMemoryMb = null;

    const memoryTimer = maxMemoryMb > 0
      ? setInterval(async () => {
          if (settled) return;
          const rss = await readWorkingSetMb(child.pid);
          if (rss === null) return;
          if (peakMemoryMb === null || rss > peakMemoryMb) peakMemoryMb = rss;
          if (rss > maxMemoryMb) {
            memoryExceeded = true;
            writeLog(`\n# memory limit exceeded: ${rss.toFixed(1)} MB > ${maxMemoryMb} MB, killing the process tree\n`);
            killTree(child.pid, child);
          }
        }, 1000)
      : null;
    if (memoryTimer.unref) memoryTimer.unref();
    if (maxMemoryMb > 0) {
      setTimeout(async () => {
        if (settled) return;
        const rss = await readWorkingSetMb(child.pid);
        if (rss !== null) peakMemoryMb = rss;
      }, 250).unref();
    }

    const handleChunk = (chunk, kind) => {
      const text = chunk.toString("utf8");
      if (kind === "out") {
        stdoutBytes += text.length;
        stdoutChunks.push(text);
        if (stdoutChunks.length > 400) stdoutChunks.shift();
      } else {
        stderrBytes += text.length;
        stderrChunks.push(text);
        if (stderrChunks.length > 400) stderrChunks.shift();
      }
      if (stdoutBytes + stderrBytes <= maxOutputBytes) {
        writeLog(text);
      } else if (!truncated) {
        truncated = true;
        writeLog("\n# output limit reached; remaining output dropped from raw log\n");
      }
    };

    const outState = { buffer: "" };
    const errState = { buffer: "" };
    if (child.stdout) {
      child.stdout.on("data", (chunk) => {
        handleChunk(chunk, "out");
        splitLines(chunk.toString("utf8"), outState, onLine ? (line) => onLine(line, "stdout") : null);
      });
    }
    if (child.stderr) {
      child.stderr.on("data", (chunk) => {
        handleChunk(chunk, "err");
        splitLines(chunk.toString("utf8"), errState, onLine ? (line) => onLine(line, "stderr") : null);
      });
    }

    const finish = (info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (memoryTimer) clearInterval(memoryTimer);
      if (signal && abortHandler) signal.removeEventListener("abort", abortHandler);
      if (child.pid) active.delete(child.pid);
      if (outState.buffer && onLine) onLine(outState.buffer, "stdout");
      if (errState.buffer && onLine) onLine(errState.buffer, "stderr");
      const stdout = util.normalizeNewlines(stdoutChunks.join(""));
      const stderr = util.normalizeNewlines(stderrChunks.join(""));
      if (memoryState) {
        try {
          const state = JSON.parse(fs.readFileSync(memoryState, "utf8"));
          if (Number.isFinite(Number(state.peakMb)) && Number(state.peakMb) > Number(peakMemoryMb || 0)) peakMemoryMb = Number(state.peakMb);
        } catch {
        }
      }
      const result = {
        id,
        command,
        exitCode: info.exitCode,
        signal: info.signal || null,
        timedOut,
        aborted,
        memoryExceeded,
        peakMemoryMb,
        memoryLimitMb: maxMemoryMb,
        spawnError: info.spawnError || null,
        durationMs: Date.now() - startedAt,
        stdout,
        stderr,
        logFile,
        outputTruncated: truncated,
        stdoutBytes,
        stderrBytes,
      };
      writeLog(`\n# exit: ${result.exitCode} signal: ${result.signal} duration: ${result.durationMs}ms timedOut: ${timedOut}\n`);
      if (logStream) logStream.end(() => resolve(result));
      else resolve(result);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child.pid, child);
      setTimeout(() => finish({ exitCode: null, signal: "TIMEOUT" }), 1500);
    }, Math.max(1000, timeoutMs));

    let abortHandler = null;
    if (signal) {
      abortHandler = () => {
        aborted = true;
        killTree(child.pid, child);
        setTimeout(() => finish({ exitCode: null, signal: "ABORTED" }), 1200);
      };
      if (signal.aborted) abortHandler();
      else signal.addEventListener("abort", abortHandler, { once: true });
    }

    child.on("error", (error) => finish({ exitCode: null, signal: null, spawnError: error.message }));
    child.on("close", (code, sig) => finish({ exitCode: code, signal: sig }));
  });
}

function runSync(cmd, args = [], options = {}) {
  try {
    const result = spawnSync(cmd, args, {
      cwd: options.cwd,
      env: cleanEnv(options.env || {}, { allowNetwork: options.allowNetwork === true }),
      windowsHide: true,
      timeout: options.timeoutMs || 20000,
      encoding: "utf8",
      shell: options.shell === true,
      maxBuffer: 8 * 1024 * 1024,
    });
    if (result.error) return { ok: false, error: result.error.message };
    return { ok: result.status === 0, status: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

module.exports = { runProc, runSync, resolveExecutable, killTree, killAll, cleanEnv, readWorkingSetMb, activeCount: () => active.size };
