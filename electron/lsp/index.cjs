"use strict";

/**
 * Diagnostics for edit_file / create_file: right after a write the agent gets
 * the file's errors and warnings in the same tool result.
 *   1. JS/TS/JSX/TSX/JSON — built-in TypeScript service (worker thread, inline
 *      fallback), always available, also in the packaged exe.
 *   2. Other languages — an installed language server (warm, reused).
 *   3. No server — the language's own syntax check (python, gofmt, php, ...).
 * Never throws and never blocks longer than its time budget.
 */

const path = require("path");
const tsChecker = require("./tsChecker.cjs");
const { LspClient } = require("./client.cjs");
const { serverFor, resolveServer, findRoot } = require("./servers.cjs");
const { syntaxCheck } = require("./syntaxCheck.cjs");

const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const MAX_PROBLEMS = 12;
const TS_BUDGET_MS = 5000;
const LSP_COLD_BUDGET_MS = 6000;
const LSP_WARM_BUDGET_MS = 2500;
const IDLE_KILL_MS = 10 * 60_000;
const MAX_CLIENTS = 6;

// ---------- built-in TypeScript checker (worker thread, inline fallback) ----------

let tsWorker = null;
let tsWorkerBroken = false;
let tsSeq = 0;
const tsPending = new Map();

function failTsWorker() {
  tsWorkerBroken = true;
  tsWorker = null;
  for (const entry of tsPending.values()) entry.resolve({ fallback: true });
  tsPending.clear();
}

function getTsWorker() {
  if (tsWorkerBroken) return null;
  if (tsWorker) return tsWorker;
  try {
    const { Worker } = require("worker_threads");
    tsWorker = new Worker(path.join(__dirname, "tsWorker.cjs"));
    tsWorker.on("message", ({ id, items, error }) => {
      const entry = tsPending.get(id);
      if (!entry) return;
      tsPending.delete(id);
      entry.resolve(error ? { error } : { items });
    });
    tsWorker.on("error", failTsWorker);
    tsWorker.on("exit", () => {
      if (tsWorker) failTsWorker();
    });
    // After the listeners: attaching "message" re-refs the port, and an idle
    // checker must never keep the app (or a test run) alive.
    tsWorker.unref();
  } catch {
    failTsWorker();
  }
  return tsWorker;
}

async function runTs(filePath, text, budgetMs) {
  const worker = getTsWorker();
  if (worker) {
    const id = ++tsSeq;
    const reply = await new Promise((resolve) => {
      tsPending.set(id, { resolve });
      worker.postMessage({ id, filePath, text });
      const timer = setTimeout(() => {
        if (tsPending.delete(id)) resolve({ timedOut: true });
      }, budgetMs);
      timer.unref?.();
    });
    if (reply.items) return { items: reply.items };
    if (reply.timedOut) return { status: "slow" };
    if (!reply.fallback) return null;
  }
  try {
    return { items: tsChecker.check(filePath, text) };
  } catch {
    return null;
  }
}

// ---------- language server pool ----------

const clients = new Map(); // key -> LspClient

function getClient(server, command, root) {
  const key = `${server.id}|${root}`;
  let client = clients.get(key);
  if (client && client.dead) {
    clients.delete(key);
    client = null;
  }
  if (client) return { client, cold: false };
  if (clients.size >= MAX_CLIENTS) {
    const [oldKey, oldest] = [...clients.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
    oldest.dispose();
    clients.delete(oldKey);
  }
  client = new LspClient({ command: command.command, args: command.args, rootPath: root });
  clients.set(key, client);
  return { client, cold: true };
}

const idleTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, client] of clients) {
    if (client.dead || now - client.usedAt > IDLE_KILL_MS) {
      client.dispose();
      clients.delete(key);
    }
  }
}, 60_000);
idleTimer.unref?.();

function shutdown() {
  for (const client of clients.values()) client.dispose();
  clients.clear();
  if (tsWorker) {
    const worker = tsWorker;
    tsWorker = null;
    worker.terminate().catch(() => {});
  }
}
process.once("exit", shutdown);

function fromLsp(d) {
  const severity = d.severity === 2 ? "warning" : d.severity === 3 || d.severity === 4 ? null : "error";
  if (!severity) return null;
  const code = d.code !== undefined && d.code !== null ? String(typeof d.code === "object" ? d.code.value : d.code) : "";
  return {
    line: (d.range?.start?.line ?? 0) + 1,
    col: (d.range?.start?.character ?? 0) + 1,
    severity,
    code: [d.source, code].filter(Boolean).join(" "),
    message: String(d.message || "").replace(/\s+/g, " ").trim(),
  };
}

// ---------- result shaping ----------

function summarize(engine, items, extra = {}) {
  const list = (items || []).filter(Boolean);
  const errors = list.filter((p) => p.severity === "error");
  const warnings = list.filter((p) => p.severity === "warning");
  const byLine = (a, b) => a.line - b.line || a.col - b.col;
  const shown = [...errors.sort(byLine), ...warnings.sort(byLine)].slice(0, MAX_PROBLEMS);
  const out = { engine, errors: errors.length, warnings: warnings.length, ...extra };
  if (shown.length) {
    out.problems = shown.map((p) => `${p.line}:${p.col} ${p.severity}${p.code ? ` ${p.code}` : ""}: ${p.message}`);
    if (list.length > shown.length) out.more = list.length - shown.length;
  }
  return out;
}

function insideRoot(filePath, rootPath) {
  if (!rootPath) return false;
  const rel = path.relative(path.resolve(rootPath), path.resolve(filePath));
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Diagnostics of `filePath` whose current text is `text`.
 * Returns {engine, errors, warnings, problems?, more?, status?} or null.
 */
async function diagnoseFile(filePath, text, { rootPath } = {}) {
  try {
    if (typeof text !== "string" || Buffer.byteLength(text, "utf8") > MAX_TEXT_BYTES) return null;
    const file = path.resolve(filePath);

    if (tsChecker.canCheck(file)) {
      const res = await runTs(file, text, TS_BUDGET_MS);
      if (!res) return null;
      if (res.status) return { engine: "typescript", status: res.status };
      return summarize("typescript", res.items);
    }

    const match = serverFor(file);
    const stopAt = insideRoot(file, rootPath) ? rootPath : null;
    const command = match ? resolveServer(match.server, { rootPath: stopAt || undefined }) : null;
    if (match && command) {
      const root = findRoot(file, match.server.rootMarkers, stopAt);
      const { client, cold } = getClient(match.server, command, root);
      const items = await client.diagnose(file, text, match.languageId, cold ? LSP_COLD_BUDGET_MS : LSP_WARM_BUDGET_MS);
      if (items) return summarize(`lsp:${command.name}`, items.map(fromLsp));
      const syntax = await syntaxCheck(file, text, { rootPath: stopAt || undefined });
      if (syntax) return summarize(syntax.engine, syntax.items, { status: `${command.name} is still starting` });
      return { engine: `lsp:${command.name}`, status: "starting" };
    }

    const syntax = await syntaxCheck(file, text, { rootPath: stopAt || undefined });
    return syntax ? summarize(syntax.engine, syntax.items) : null;
  } catch {
    return null;
  }
}

/** Start the checker for a file the agent just read, so its edit gets a warm answer. */
function prewarm(filePath, text, opts = {}) {
  diagnoseFile(filePath, text, opts).catch(() => {});
}

module.exports = { diagnoseFile, prewarm, shutdown, summarize, fromLsp };
