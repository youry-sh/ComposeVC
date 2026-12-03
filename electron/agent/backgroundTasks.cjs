// Background shell tasks: launch a command as a detached process that keeps
// running after the tool call returns (and after the app exits), then let the
// renderer show a per-chat "still running" badge with a stop (X) button.
//
// Records are persisted to <userData>/background-tasks.json so the UI can still
// see (and stop) a task after the app restarts. Liveness is checked by pid on
// read; dead pids are pruned.
const { spawn, spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

const IS_WIN = process.platform === "win32";

// id -> { id, pid, command, cwd, sessionId, startedAt, logFile, child? }
// `child` is in-memory only (never persisted).
const tasks = new Map();

// Zero-padded local timestamp (YYYYMMDD-HHmmss-SSS) so log file names inside the
// same second sort lexicographically in chronological order. Unpadded parts used
// to produce e.g. "2025116-9325" which sorts after "20251115-100000".
function logStamp(d) {
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`
  );
}

let userDataPath = null;
let storePath = null;
let logDir = null;
let broadcast = null;
let initialized = false;

// Finished tasks are kept (id + exit code + log path) after the process is gone,
// so `bash_read` can still report "already finished, exit=0" and the log tail.
// The UI list (`list`) keeps showing only live tasks; this history is agent-facing.
const HISTORY_LIMIT = 24;
const history = new Map();
let historyPath = null;

function snapshot(t) {
  return {
    id: t.id,
    pid: t.pid,
    command: t.command,
    cwd: t.cwd,
    sessionId: t.sessionId,
    startedAt: t.startedAt,
    logFile: t.logFile,
  };
}

function persist() {
  if (!storePath) return;
  try {
    const records = [...tasks.values()].map(snapshot);
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(`${storePath}.tmp`, JSON.stringify(records, null, 2), "utf8");
    fs.renameSync(`${storePath}.tmp`, storePath);
  } catch {
    /* best-effort persistence */
  }
}

function isAlive(pid) {
  if (!Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM means the process exists but we can't signal it.
    return Boolean(err && err.code === "EPERM");
  }
}

function load() {
  if (!storePath) return;
  try {
    const raw = fs.readFileSync(storePath, "utf8");
    const records = JSON.parse(raw);
    if (!Array.isArray(records)) return;
    for (const r of records) {
      if (!r || !Number.isFinite(r.pid)) continue;
      // Another app instance may have written the task. Merge it, but never
      // replace a live entry: that object still owns the ChildProcess handle.
      if (tasks.has(String(r.id))) continue;
      tasks.set(String(r.id), {
        id: String(r.id),
        pid: r.pid,
        command: String(r.command || ""),
        cwd: String(r.cwd || ""),
        sessionId: r.sessionId ?? null,
        startedAt: Number(r.startedAt) || Date.now(),
        logFile: r.logFile || null,
        child: null,
      });
    }
  } catch {
    /* first run / corrupt store */
  }
}

function historySnapshot(record) {
  return {
    id: String(record.id || ""),
    pid: Number.isFinite(record.pid) ? record.pid : null,
    command: String(record.command || ""),
    cwd: String(record.cwd || ""),
    sessionId: record.sessionId ?? null,
    startedAt: Number(record.startedAt) || Date.now(),
    logFile: record.logFile || null,
    exitCode: Number.isFinite(record.exitCode) ? record.exitCode : null,
    endedAt: Number(record.endedAt) || null,
    error: record.error ? String(record.error) : null,
    killed: record.killed === true,
  };
}

function persistHistory() {
  if (!historyPath) return;
  try {
    const records = [...history.values()].map(historySnapshot);
    fs.mkdirSync(path.dirname(historyPath), { recursive: true });
    fs.writeFileSync(`${historyPath}.tmp`, JSON.stringify(records, null, 2), "utf8");
    fs.renameSync(`${historyPath}.tmp`, historyPath);
  } catch {
    /* best-effort persistence */
  }
}

function loadHistory() {
  if (!historyPath) return;
  try {
    const records = JSON.parse(fs.readFileSync(historyPath, "utf8"));
    if (!Array.isArray(records)) return;
    for (const record of records) {
      if (!record || !record.id) continue;
      // A pruned/deleted log can never be read again — drop the record.
      if (record.logFile && !fs.existsSync(record.logFile)) continue;
      history.set(String(record.id), historySnapshot(record));
    }
  } catch {
    /* first run / corrupt store */
  }
}

/** Move a finished task into the agent-facing history (bounded, persisted). */
function remember(task, patch = {}) {
  if (!task || !task.id) return;
  const record = historySnapshot({
    ...task,
    exitCode: patch.exitCode ?? null,
    endedAt: patch.endedAt || Date.now(),
    error: patch.error || null,
    killed: patch.killed === true,
  });
  history.set(record.id, record);
  if (history.size > HISTORY_LIMIT) {
    const doomed = [...history.values()]
      .sort((a, b) => (a.endedAt || a.startedAt || 0) - (b.endedAt || b.startedAt || 0))
      .slice(0, history.size - HISTORY_LIMIT);
    for (const entry of doomed) history.delete(entry.id);
  }
  persistHistory();
}

function init(opts = {}) {
  if (initialized) return;
  userDataPath = opts.userDataPath || null;
  broadcast = typeof opts.broadcast === "function" ? opts.broadcast : null;
  if (userDataPath) {
    storePath = path.join(userDataPath, "background-tasks.json");
    logDir = path.join(userDataPath, "background-logs");
    historyPath = path.join(userDataPath, "background-history.json");
  }
  load();
  loadHistory();
  initialized = true;
}

function launch({ command, cwd, sessionId }) {
  if (!initialized) throw new Error("backgroundTasks is not initialized");

  const startedAt = Date.now();
  const random = Math.random().toString(36).slice(2, 8).padEnd(4, "0");
  const id = `bg-${startedAt.toString(36)}-${random}`;
  if (logDir) {
    try { fs.mkdirSync(logDir, { recursive: true }); } catch { /* ignore */ }
  }
  // Human/sort friendly name; the id stays the primary key.
  const logFile = logDir
    ? path.join(logDir, `${logStamp(new Date(startedAt))}_${id}.log`)
    : null;

  let out = null;
  if (logFile) {
    try { out = fs.openSync(logFile, "a"); } catch { out = null; }
  }
  const closeLog = () => {
    if (out == null) return;
    try { fs.closeSync(out); } catch { /* ignore */ }
    // Never close the same number twice: 'error' and 'exit' may both fire and the
    // fd may already belong to another file by then.
    out = null;
  };
  const stdio = out != null ? ["ignore", out, out] : "ignore";

  // On Windows `detached: true` is NOT usable here: a detached PowerShell exits
  // in ~100ms without running the command or writing a single byte (verified on
  // Windows 11 / PowerShell 5.1), which made every background build log empty.
  // A normal child with windowsHide (CREATE_NO_WINDOW) has no console of its own,
  // so it survives the app window/console closing, and unref() below detaches it
  // from the Node event loop. POSIX still needs a real detached process group.
  const detached = !IS_WIN;
  let child;
  try {
    if (IS_WIN) {
      // PowerShell writes console output in the system codepage; force UTF-8 so
      // Cyrillic etc. in the log file is not mojibake.
      const encoded = `$ProgressPreference = 'SilentlyContinue'; [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; ${command}`;
      child = spawn(
        "powershell.exe",
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", encoded],
        { cwd, detached, windowsHide: true, stdio }
      );
    } else {
      child = spawn("/bin/bash", ["-c", command], { cwd, detached, stdio });
    }
  } catch (err) {
    // A synchronous spawn failure must not leak the log fd or leave a record.
    closeLog();
    throw err;
  }

  const pid = child.pid;
  if (!Number.isFinite(pid) || pid <= 0) {
    // The process could not start at all (missing cwd/executable); the 'error'
    // event lands asynchronously, so consume it and report the failure now
    // instead of handing the caller a task record with no pid.
    child.on("error", () => {});
    closeLog();
    throw new Error(
      `could not start background process in ${cwd || process.cwd()} (${IS_WIN ? "powershell.exe" : "/bin/bash"})`
    );
  }
  const task = {
    id,
    pid,
    command,
    cwd,
    sessionId: sessionId || null,
    startedAt,
    logFile,
    child,
  };
  tasks.set(id, task);
  // Detach from this process's lifecycle so the task survives an app close.
  child.unref();
  persist();

  const cleanup = () => {
    closeLog();
    if (tasks.get(id) && tasks.get(id).child === child) {
      tasks.delete(id);
      persist();
    }
  };

  const finish = (patch) => {
    const current = tasks.get(id);
    if (current) remember(current, patch);
    cleanup();
  };

  child.on("exit", (code) => {
    finish({ exitCode: code });
    broadcast?.({ type: "exited", id, pid, exitCode: code });
  });
  child.on("error", (err) => {
    finish({ error: err?.message || String(err) });
    broadcast?.({ type: "exited", id, pid, error: err?.message || String(err) });
  });

  broadcast?.({ type: "launched", task: snapshot(task) });
  return snapshot(task);
}

function list(sessionId) {
  // Pick up shells launched by another ComposeVC instance sharing this userData
  // (several agents/windows). The in-memory map only knows what THIS process
  // launched, so without this merge their `shell · N` never reaches the composer.
  try {
    load();
  } catch {
    /* first run / corrupt store */
  }
  let changed = false;
  for (const [id, t] of [...tasks]) {
    if (!isAlive(t.pid)) {
      tasks.delete(id);
      changed = true;
    }
  }
  if (changed) persist();
  const all = [...tasks.values()].map(snapshot);
  if (sessionId == null) return all;
  return all.filter((t) => t.sessionId === sessionId);
}

function kill(id) {
  const key = String(id || "");
  const t = tasks.get(key);
  if (!t) return { ok: false, error: "not found" };

  if (t.child && typeof t.child.kill === "function") {
    try { t.child.kill(); } catch { /* already stopped */ }
  }
  if (IS_WIN) {
    try {
      spawnSync("taskkill", ["/PID", String(t.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
    } catch { /* already gone */ }
  } else {
    try { process.kill(-t.pid, "SIGTERM"); } catch { try { process.kill(t.pid, "SIGTERM"); } catch { /* gone */ } }
    try { process.kill(-t.pid, "SIGKILL"); } catch { try { process.kill(t.pid, "SIGKILL"); } catch { /* gone */ } }
  }

  remember(t, { killed: true, endedAt: Date.now() });
  tasks.delete(key);
  persist();
  broadcast?.({ type: "killed", id: key, pid: t.pid });
  return { ok: true, id: key, pid: t.pid };
}

/**
 * One task by id — live first, then the finished-task history. Always JSON-safe
 * (no ChildProcess handles), so tools can return it directly.
 */
function get(id) {
  const key = String(id || "").trim();
  if (!key) return null;
  const live = tasks.get(key);
  if (live) {
    const alive = isAlive(live.pid);
    return {
      ...snapshot(live),
      status: alive ? "running" : "exited",
      exitCode: null,
      endedAt: null,
      error: null,
      killed: false,
    };
  }
  const record = history.get(key);
  return record ? { ...record, status: "exited" } : null;
}

/** Newest tasks for one chat, live + recently finished (newest first). */
function recent(sessionId, limit = 10) {
  const found = new Map();
  for (const task of tasks.values()) {
    found.set(task.id, {
      ...snapshot(task),
      status: isAlive(task.pid) ? "running" : "exited",
      exitCode: null,
      endedAt: null,
      error: null,
      killed: false,
    });
  }
  for (const record of history.values()) {
    if (found.has(record.id)) continue;
    found.set(record.id, { ...record, status: "exited" });
  }
  return [...found.values()]
    .filter((task) => sessionId == null || String(task.sessionId || "") === String(sessionId))
    .sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0))
    .slice(0, Math.max(1, Number(limit) || 10));
}

module.exports = { init, launch, list, kill, isAlive, get, recent };
