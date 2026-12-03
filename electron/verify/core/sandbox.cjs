const fs = require("fs");
const path = require("path");
const util = require("./util.cjs");

const ENGINE_VERSION = "1.0.0";
const KEEP_RUNS = 25;
const MAX_TOTAL_BYTES = 3 * 1024 * 1024 * 1024;

const PY_NETBLOCK = `import os
import socket
import threading
import time

_MEMORY_LIMIT_MB = int(os.environ.get("VC_MAX_MEMORY_MB", "0") or 0)


def _current_rss_mb():
    try:
        import resource
        usage = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        if os.name == "posix" and os.uname().sysname == "Darwin":
            return usage / (1024 * 1024)
        return usage / 1024
    except Exception:
        pass
    try:
        import ctypes
        from ctypes import wintypes

        class PROCESS_MEMORY_COUNTERS(ctypes.Structure):
            _fields_ = [
                ("cb", wintypes.DWORD),
                ("PageFaultCount", wintypes.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t),
                ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t),
                ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        counters = PROCESS_MEMORY_COUNTERS()
        counters.cb = ctypes.sizeof(counters)
        kernel32 = ctypes.windll.kernel32
        kernel32.GetCurrentProcess.restype = wintypes.HANDLE
        query = getattr(kernel32, "K32GetProcessMemoryInfo", None) or ctypes.windll.psapi.GetProcessMemoryInfo
        query.argtypes = [wintypes.HANDLE, ctypes.POINTER(PROCESS_MEMORY_COUNTERS), wintypes.DWORD]
        handle = kernel32.GetCurrentProcess()
        if query(handle, ctypes.byref(counters), counters.cb):
            return counters.WorkingSetSize / (1024 * 1024)
    except Exception:
        return None
    return None


if _MEMORY_LIMIT_MB > 0:
    _STATE_PATH = os.environ.get("VC_MEMORY_STATE")
    _PEAK = [0.0]

    def _write_state(rss):
        if not _STATE_PATH:
            return
        try:
            with open(_STATE_PATH, "w", encoding="utf-8") as handle:
                handle.write('{"pid": %d, "rssMb": %.2f, "peakMb": %.2f, "limitMb": %d}' % (os.getpid(), rss, _PEAK[0], _MEMORY_LIMIT_MB))
        except Exception:
            pass

    def _memory_watchdog():
        while True:
            rss = _current_rss_mb()
            if rss is not None:
                if rss > _PEAK[0]:
                    _PEAK[0] = rss
                _write_state(rss)
                if rss > _MEMORY_LIMIT_MB:
                    marker = os.environ.get("VC_MEMORY_MARKER")
                    if marker:
                        try:
                            with open(marker, "a", encoding="utf-8") as handle:
                                handle.write("memory_exceeded %s MB > %s MB pid=%s " % (rss, _MEMORY_LIMIT_MB, os.getpid()))
                        except Exception:
                            pass
                    os._exit(137)
            time.sleep(0.5)

    threading.Thread(target=_memory_watchdog, daemon=True).start()
    try:
        import resource
        if hasattr(resource, "RLIMIT_AS"):
            resource.setrlimit(resource.RLIMIT_AS, (_MEMORY_LIMIT_MB * 1024 * 1024, _MEMORY_LIMIT_MB * 1024 * 1024))
    except Exception:
        pass

if os.environ.get("VC_ALLOW_NETWORK") != "1":
    class NetworkBlocked(OSError):
        pass

    def _deny(*args, **kwargs):
        raise NetworkBlocked("network access is blocked by the verification sandbox")

    try:
        class _BlockedSocket(socket.socket):
            def connect(self, *args, **kwargs):
                _deny()

            def connect_ex(self, *args, **kwargs):
                _deny()

            def sendto(self, *args, **kwargs):
                _deny()

        socket.socket = _BlockedSocket
    except Exception:
        pass
    socket.create_connection = _deny
    socket.getaddrinfo = _deny
    socket.gethostbyname = _deny
    try:
        import ssl

        ssl.SSLContext.wrap_socket = _deny
    except Exception:
        pass
`;

const JS_NETBLOCK = `"use strict";
const memoryLimitMb = Number(process.env.VC_MAX_MEMORY_MB || 0);
const blocked = () => {
  throw new Error("network access is blocked by the verification sandbox");
};
const isLoopback = (host) => {
  if (host === undefined || host === null) return true;
  const value = String(host).toLowerCase();
  return value === "" || value === "localhost" || value === "::1" || value === "127.0.0.1" || value.startsWith("127.");
};
if (memoryLimitMb > 0) {
  const statePath = process.env.VC_MEMORY_STATE;
  const peak = { value: 0 };
  const timer = setInterval(() => {
    const rss = process.memoryUsage().rss / (1024 * 1024);
    if (rss > peak.value) peak.value = rss;
    if (statePath) {
      try {
        require("fs").writeFileSync(statePath, JSON.stringify({ pid: process.pid, rssMb: Number(rss.toFixed(2)), peakMb: Number(peak.value.toFixed(2)), limitMb: memoryLimitMb }));
      } catch (error) {}
    }
    if (rss > memoryLimitMb) {
      const marker = process.env.VC_MEMORY_MARKER;
      if (marker) {
        try {
          require("fs").appendFileSync(marker, "memory_exceeded " + rss.toFixed(1) + " MB > " + memoryLimitMb + " MB pid=" + process.pid + " ");
        } catch (error) {}
      }
      process.exit(137);
    }
  }, 500);
  if (timer.unref) timer.unref();
}
if (process.env.VC_ALLOW_NETWORK !== "1") {
  try {
    const net = require("net");
    const originalConnect = net.Socket.prototype.connect;
    net.Socket.prototype.connect = function (...args) {
      let host = null;
      const first = args[0];
      if (first && typeof first === "object" && !Array.isArray(first)) host = first.host;
      else if (typeof args[1] === "string") host = args[1];
      if (!isLoopback(host)) blocked();
      return originalConnect.apply(this, args);
    };
  } catch (error) {}
  for (const name of ["http", "https"]) {
    try {
      const mod = require(name);
      for (const key of ["request", "get"]) {
        const original = mod[key];
        if (typeof original !== "function") continue;
        mod[key] = function (...args) {
          let host = null;
          const first = args[0];
          if (typeof first === "string") {
            try {
              host = new URL(first).hostname;
            } catch (error) {
              host = first;
            }
          } else if (first && typeof first === "object") host = first.host || first.hostname;
          if (!isLoopback(host)) blocked();
          return original.apply(this, args);
        };
      }
    } catch (error) {}
  }
  try {
    const dns = require("dns");
    const originalLookup = dns.lookup;
    dns.lookup = function (hostname, ...rest) {
      if (!isLoopback(hostname)) blocked();
      return originalLookup.call(this, hostname, ...rest);
    };
  } catch (error) {}
  try {
    const tls = require("tls");
    const originalConnectTls = tls.connect;
    tls.connect = function (...args) {
      const first = args[0];
      const host = first && typeof first === "object" ? first.host : typeof args[1] === "string" ? args[1] : null;
      if (!isLoopback(host)) blocked();
      return originalConnectTls.apply(this, args);
    };
  } catch (error) {}
}
`;

function runsRoot(userDataPath) {
  return path.join(userDataPath, "verify-runs");
}

function runPaths(userDataPath, runId) {
  const root = path.join(runsRoot(userDataPath), runId);
  return {
    root,
    manifest: path.join(root, "run.json"),
    events: path.join(root, "events.ndjson"),
    report: path.join(root, "report.json"),
    logs: path.join(root, "logs"),
    project: path.join(root, "project"),
    harness: path.join(root, "harness"),
    artifacts: path.join(root, "artifacts"),
    netblock: path.join(root, "netblock"),
    toolchains: path.join(userDataPath, "verify-toolchains"),
  };
}

function writeEvent(run, event) {
  const payload = { at: util.nowIso(), elapsedMs: Date.now() - run.startedAt, ...event };
  try {
    fs.appendFileSync(util.fsPath(run.paths.events), JSON.stringify(payload) + "\n", "utf8");
  } catch {
  }
  if (typeof run.onEvent === "function") {
    try {
      run.onEvent(payload);
    } catch {
    }
  }
  return payload;
}

function rotate(userDataPath) {
  const root = runsRoot(userDataPath);
  if (!util.exists(root)) return { removed: [] };
  let entries = [];
  try {
    entries = fs
      .readdirSync(util.fsPath(root), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const full = path.join(root, entry.name);
        let mtime = 0;
        try {
          mtime = fs.statSync(util.fsPath(full)).mtimeMs;
        } catch {
        }
        return { name: entry.name, full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch {
    return { removed: [] };
  }
  const removed = [];
  let total = 0;
  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const size = util.dirSize(entry.full);
    total += size;
    if (index >= KEEP_RUNS || total > MAX_TOTAL_BYTES) {
      util.removeTree(entry.full);
      removed.push({ name: entry.name, bytes: size });
    }
  }
  return { removed, totalBytes: total };
}

function prepareNetblock(paths) {
  util.writeText(path.join(paths.netblock, "sitecustomize.py"), PY_NETBLOCK);
  util.writeText(path.join(paths.netblock, "netblock.cjs"), JS_NETBLOCK);
  return {
    pythonPath: paths.netblock,
    nodeRequire: path.join(paths.netblock, "netblock.cjs"),
  };
}

function createRun({ userDataPath, rootPath, targetPath, targetKind, options, onEvent }) {
  const runId = util.randomId("verify");
  const paths = runPaths(userDataPath, runId);
  util.ensureDir(paths.root);
  for (const dir of [paths.logs, paths.harness, paths.artifacts]) util.ensureDir(dir);
  const netblock = prepareNetblock(paths);

  const rootWalk = util.walkProject(rootPath, { maxFileBytes: util.MAX_COPY_FILE_BYTES });
  const hashesBefore = util.hashRelativeFiles(rootPath, rootWalk.files);

  const copyStart = Date.now();
  const copied = util.copyProject(rootPath, paths.project, { maxFileBytes: util.MAX_COPY_FILE_BYTES });
  const relativeTarget = path.relative(rootPath, targetPath);
  const run = {
    runId,
    engineVersion: ENGINE_VERSION,
    startedAt: Date.now(),
    userDataPath,
    rootPath,
    targetPath,
    targetKind,
    relativeTarget: relativeTarget === "" ? "." : util.toPosix(relativeTarget),
    paths,
    netblock,
    options,
    onEvent,
    files: rootWalk.files,
    skipped: [...rootWalk.skipped, ...copied.skipped].slice(0, 400),
    hashesBefore,
    copy: { count: copied.count, durationMs: Date.now() - copyStart },
    sandboxTarget: path.join(paths.project, relativeTarget === "" ? "" : relativeTarget),
  };

  util.writeJson(run.paths.manifest, {
    runId,
    engineVersion: ENGINE_VERSION,
    createdAt: util.nowIso(),
    projectRoot: rootPath,
    target: run.relativeTarget,
    targetKind,
    files: rootWalk.files.length,
    skipped: run.skipped.length,
    options,
  });
  writeEvent(run, { stage: "sandbox", status: "ok", message: `isolated copy created (${copied.count} files, ${Date.now() - copyStart} ms)`, artifact: run.paths.project });
  rotate(userDataPath);
  return run;
}

function finalizeIntegrity(run) {
  const after = util.hashRelativeFiles(run.rootPath, run.files);
  const changed = [];
  const missing = [];
  for (const rel of run.files) {
    if (after[rel] === undefined) missing.push(rel);
    else if (after[rel] !== run.hashesBefore[rel]) changed.push(rel);
  }
  return {
    checkedFiles: run.files.length,
    changed,
    missing,
    unchanged: changed.length === 0 && missing.length === 0,
    before: run.hashesBefore,
    after,
  };
}

function listRuns(userDataPath) {
  const root = runsRoot(userDataPath);
  if (!util.exists(root)) return [];
  const runs = [];
  for (const entry of fs.readdirSync(util.fsPath(root), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    const manifest = util.readJsonSafe(path.join(dir, "run.json"), null);
    const report = util.readJsonSafe(path.join(dir, "report.json"), null);
    runs.push({
      runId: entry.name,
      createdAt: manifest?.createdAt || null,
      target: manifest?.target || null,
      files: manifest?.files || null,
      verdict: report?.verdict?.status || null,
      findings: Array.isArray(report?.findings) ? report.findings.length : null,
      bytes: util.dirSize(dir),
      path: dir,
    });
  }
  return runs.sort((a, b) => String(b.runId).localeCompare(String(a.runId)));
}

function resolveRunFile(userDataPath, runId, relPath) {
  const paths = runPaths(userDataPath, runId);
  const target = util.assertInside(paths.root, path.join(paths.root, relPath || ""));
  if (!util.exists(target)) throw new Error(`artifact not found: ${relPath}`);
  return target;
}

function purge(userDataPath, { all = false, runId = null } = {}) {
  const root = runsRoot(userDataPath);
  if (!util.exists(root)) return { removed: [] };
  if (runId) {
    const dir = runPaths(userDataPath, runId).root;
    if (!util.exists(dir)) throw new Error(`run not found: ${runId}`);
    const bytes = util.dirSize(dir);
    util.removeTree(dir);
    return { removed: [{ runId, bytes }] };
  }
  if (!all) {
    return rotate(userDataPath);
  }
  let bytes = 0;
  let count = 0;
  for (const entry of fs.readdirSync(util.fsPath(root), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(root, entry.name);
    bytes += util.dirSize(dir);
    util.removeTree(dir);
    count += 1;
  }
  return { removed: [{ runId: "*", bytes, count }] };
}

module.exports = {
  ENGINE_VERSION,
  runsRoot,
  runPaths,
  createRun,
  writeEvent,
  finalizeIntegrity,
  listRuns,
  resolveRunFile,
  purge,
  rotate,
  utils: util,
};
