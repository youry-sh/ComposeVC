/**
 * Live proxy traffic snapshot — the one source the right column reads.
 *
 * The proxy gateway may run as a managed child process or as a standalone
 * instance started next to the app (`LOPSTER_PROXY_EXTERNAL=1`); in the second
 * case the renderer never sees `proxy:log` at all. So the tracker lives inside
 * the gateway itself (server.cjs → emitLog), parses the request markers the
 * pipeline already prints, and writes an atomically replaced
 * `<userData>/proxy/traffic.json` that any window can poll.
 *
 * Markers (see electron/proxy/pipeline.cjs):
 *   → provider/mode model [n/m] account      attempt opened
 *   ← ok via account …                       attempt closed, success
 *   ✗ account: kind HTTP …                   attempt closed, failure
 *
 * The file is written at most every WRITE_MS while something changes; when the
 * gateway is idle nothing is written and the snapshot simply ages (`updatedAt`).
 */

const fs = require("fs");
const path = require("path");

const FILE_DIR = "proxy";
const FILE_NAME = "traffic.json";

const RECENT_LIMIT = 6;
const OPEN_LIMIT = 10;
const STALE_MS = 180_000;
const STARTS_KEEP_MS = 120_000;
const STARTS_LIMIT = 400;
const WRITE_MS = 600;

const START_RE = /^→\s+([^/\s]+)\/([^\s]+)\s+(.+?)\s+\[(\d+)\/(\d+)\]\s+(.+)$/;
const OK_RE = /^←\s+ok\s+via\s+(.+)$/;
const FAIL_RE = /^✗\s+(.+?):\s*(.*)$/;
const STREAM_FAIL_RE = /^✗\s+stream\b/;
const ANSI_RE = /\u001b\[[0-9;]*m/g;
/** Human format of the standalone console: `[proxy 12:00:00] INFO …`. */
const HUMAN_PREFIX_RE = /^\[proxy[^\]]*\]\s*[A-Z]{3,10}\s+/;

let dir = "";
let running = false;
let seq = 1;
let open = [];
let recent = [];
let starts = [];
let counters = { ok: 0, err: 0 };
let updatedAt = 0;
let writeTimer = null;
/** Writes are serialized: an overlapping flush could otherwise rename a half-written tmp. */
let writeChain = Promise.resolve();
let tmpSeq = 0;
/** Aggregated usage counters, provided by server.cjs (`usageStats.getTotals`). */
let readTotals = null;

/** `DeepSeek (stream done) tokens=12` → `DeepSeek`; `(blocked fallback)` too. */
const cleanLabel = (value) =>
  String(value || "")
    .replace(/\s+tokens=.*$/i, "")
    .replace(/\s+\(.*$/, "")
    .trim();

const snapshot = () => {
  const now = Date.now();
  if (open.length) open = open.filter((attempt) => now - attempt.startedAt <= STALE_MS);
  if (starts.length) starts = starts.filter((at) => now - at <= STARTS_KEEP_MS);
  let totals = null;
  if (typeof readTotals === "function") {
    try {
      const row = readTotals() || {};
      totals = {
        requests: Number(row.requests) || 0,
        totalTokens: Number(row.totalTokens) || 0,
        errorRequests: Number(row.errorRequests) || 0,
      };
    } catch {
      totals = null;
    }
  }
  return {
    version: 1,
    running,
    updatedAt: updatedAt || now,
    ok: counters.ok,
    err: counters.err,
    totals,
    open: open.map((attempt) => ({ ...attempt })),
    recent: recent.map((row) => ({ ...row })),
    starts: starts.slice(),
  };
};

/**
 * Atomically publish one snapshot. Each write gets its own tmp name and the chain
 * keeps snapshots in order, so a slow disk cannot interleave two renames.
 */
function writeSnapshot(body) {
  if (!dir) return writeChain;
  const file = path.join(dir, FILE_DIR, FILE_NAME);
  const tmp = `${file}.${process.pid}.${(tmpSeq += 1)}.tmp`;
  writeChain = writeChain
    .then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(tmp, body, "utf8");
      await fs.promises.rename(tmp, file);
    })
    .catch(() => {
      /* the panel falls back to "no telemetry" */
      fs.promises.unlink(tmp).catch(() => {});
    });
  return writeChain;
}

function flush() {
  writeTimer = null;
  if (!dir) return;
  let body = "";
  try {
    body = JSON.stringify(snapshot());
  } catch {
    return;
  }
  writeSnapshot(body);
}

function scheduleWrite() {
  updatedAt = Date.now();
  if (!dir || writeTimer) return;
  writeTimer = setTimeout(flush, WRITE_MS);
  if (typeof writeTimer.unref === "function") writeTimer.unref();
}

function finish(label, ok, at) {
  if (!open.length) return;
  let index = -1;
  if (label) {
    index = open.findIndex((attempt) => attempt.label === label);
    // The close marker is printed by a different formatter than the start marker;
    // fall back to a case-insensitive match before guessing the oldest attempt.
    if (index < 0) {
      const key = label.toLowerCase();
      index = open.findIndex((attempt) => String(attempt.label || "").toLowerCase() === key);
    }
  }
  if (index < 0) index = 0;
  const [attempt] = open.splice(index, 1);
  recent.unshift({
    id: attempt.id,
    model: attempt.model,
    label: attempt.label,
    provider: attempt.provider,
    ms: Math.max(0, at - attempt.startedAt),
    ok,
    at,
  });
  if (recent.length > RECENT_LIMIT) recent.length = RECENT_LIMIT;
  if (ok) counters.ok += 1;
  else counters.err += 1;
  scheduleWrite();
}

function ingest(entry) {
  const raw = entry && typeof entry === "object" ? entry.msg : entry;
  if (typeof raw !== "string" || !raw) return;
  const msg = raw
    .replace(ANSI_RE, "")
    .trim()
    .replace(HUMAN_PREFIX_RE, "")
    .trim();
  if (!msg) return;

  const now = Date.now();
  const stamp = Number(entry && entry.ts);
  const at = stamp > 0 && Math.abs(now - stamp) < 86_400_000 ? stamp : now;

  const start = START_RE.exec(msg);
  if (start) {
    open.push({
      id: seq++,
      provider: start[1],
      mode: start[2],
      model: start[3].trim(),
      label: cleanLabel(start[6]),
      index: Number(start[4]) || 1,
      total: Number(start[5]) || 1,
      startedAt: at,
    });
    if (open.length > OPEN_LIMIT) open.splice(0, open.length - OPEN_LIMIT);
    starts.push(now);
    if (starts.length > STARTS_LIMIT) starts.splice(0, starts.length - STARTS_LIMIT);
    scheduleWrite();
    return;
  }

  if (msg.startsWith("← ok")) {
    const match = OK_RE.exec(msg);
    finish(cleanLabel(match ? match[1] : ""), true, at);
    return;
  }

  if (msg.startsWith("✗") && !STREAM_FAIL_RE.test(msg)) {
    const match = FAIL_RE.exec(msg);
    finish(cleanLabel(match ? match[1] : ""), false, at);
  }
}

/** Start tracking for one userData folder and publish an empty snapshot. */
function init(userDataPath, totalsProvider) {
  dir = String(userDataPath || "");
  readTotals = typeof totalsProvider === "function" ? totalsProvider : null;
  running = true;
  open = [];
  recent = [];
  starts = [];
  counters = { ok: 0, err: 0 };
  seq = 1;
  updatedAt = Date.now();
  scheduleWrite();
}

/** Gateway stopped: publish `running:false` so the panel can say so. */
function stop() {
  running = false;
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (!dir) return;
  let body = "";
  try {
    body = JSON.stringify(snapshot());
  } catch {
    return;
  }
  writeSnapshot(body);
}

module.exports = {
  init,
  stop,
  ingest,
  snapshot,
  /** Re-publish the snapshot (e.g. after the usage counters finished loading). */
  refresh: scheduleWrite,
  /** Only for tests / diagnostics. */
  _state: () => ({ open, recent, starts, counters, dir, running }),
};
