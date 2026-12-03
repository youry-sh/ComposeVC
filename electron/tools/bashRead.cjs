const fs = require("fs");
const path = require("path");
const backgroundTasks = require("../agent/backgroundTasks.cjs");

/**
 * bash_read — look at what a background `bash` task is doing.
 *
 * `bash background=true` detaches the command, writes stdout+stderr to a log
 * file and returns an `id`. This tool reads that log on demand:
 *   • only NEW bytes since the previous read (a cursor per chat + task),
 *   • the live status (running / exited) and the exit code when it finished,
 *   • optional `wait_ms` — block until new output or exit, no `sleep` needed.
 *
 * The result is a normal tool outcome, so the next model request already has the
 * output in its transcript: the agent can fire a long build/server, do other
 * work, then read the log and continue in the same stream.
 */

const DEFAULT_LIMIT = 8_000;
const MAX_LIMIT = 40_000;
const MAX_WAIT_MS = 120_000;
const POLL_MS = 200;
const CURSOR_TTL_MS = 6 * 60 * 60 * 1000;

// sessionId + task id -> { offset, at }
const cursors = new Map();

// CSI / OSC escape sequences from colored builds and dev servers.
const ANSI_RE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function cursorKey(sessionId, id) {
  return `${sessionId || "global"}\u0000${id}`;
}

function pruneCursors() {
  const now = Date.now();
  for (const [key, value] of cursors) {
    if (!value || now - value.at > CURSOR_TTL_MS) cursors.delete(key);
  }
}

function fileSize(file) {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
}

function stripAnsi(text) {
  return String(text || "").replace(ANSI_RE, "");
}

function clampNumber(value, min, max, fallback) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(number)));
}

function describeTasks(sessionId) {
  const tasks = backgroundTasks.recent(sessionId, 12);
  if (!tasks.length) return "No background bash tasks in this chat yet — start one with bash({background:true}).";
  return (
    "Known tasks (newest first): " +
    tasks.map((task) => `${task.id} [${task.status}]`).join(", ") +
    ". Pass id=<task id>."
  );
}

function resolveTask(input, sessionId) {
  const requested = String(input.id || input.task || input.job || "").trim();
  if (requested) {
    const task = backgroundTasks.get(requested);
    if (task) return task;
    // Convenience: a raw log file path works too.
    if (fs.existsSync(requested) && fs.statSync(requested).isFile()) {
      return {
        id: path.basename(requested),
        pid: null,
        command: "",
        cwd: "",
        sessionId,
        startedAt: 0,
        logFile: path.resolve(requested),
        status: "exited",
        exitCode: null,
        endedAt: null,
        error: null,
        killed: false,
      };
    }
    throw new Error(`bash_read: unknown background task "${requested}". ${describeTasks(sessionId)}`);
  }
  const tasks = backgroundTasks.recent(sessionId, 10);
  if (!tasks.length) throw new Error(describeTasks(sessionId));
  if (tasks.length === 1) return tasks[0];
  const running = tasks.filter((task) => task.status === "running");
  // Newest running task is the useful default; otherwise newest finished one.
  return running[0] || tasks[0];
}

function readSlice(task, { offset, limit, reset, sessionId, tail }) {
  const logFile = task.logFile ? path.resolve(task.logFile) : "";
  if (!logFile || !fs.existsSync(logFile)) {
    throw new Error(`bash_read: log file is missing for ${task.id}${logFile ? ` (${logFile})` : ""}.`);
  }
  const total = fileSize(logFile);
  const key = cursorKey(sessionId, task.id);
  const stored = cursors.get(key);
  let start = 0;
  let fromTail = false;

  if (offset != null) {
    start = clampNumber(offset, 0, total, 0);
  } else if (reset) {
    start = 0;
  } else if (stored && Number.isFinite(stored.offset)) {
    start = stored.offset;
    // The log was truncated/rotated: restart from the beginning instead of
    // silently returning an empty slice forever.
    if (start > total) start = 0;
  } else if (total > limit) {
    start = total - limit;
    fromTail = true;
  }

  const end = Math.min(total, start + limit);
  const length = Math.max(0, end - start);
  let text = "";
  if (length > 0) {
    const buffer = Buffer.allocUnsafe(length);
    const fd = fs.openSync(logFile, "r");
    try {
      fs.readSync(fd, buffer, 0, length, start);
    } finally {
      fs.closeSync(fd);
    }
    text = stripAnsi(buffer.toString("utf8"));
  }
  cursors.set(key, { offset: end, at: Date.now() });
  return {
    total,
    start,
    end,
    length,
    text,
    fromTail: fromTail || tail === true,
    truncated: end < total,
  };
}

async function waitForNewOutput(task, { waitMs, pending }) {
  if (!(waitMs > 0) || pending > 0) return;
  const deadline = Date.now() + Math.min(MAX_WAIT_MS, waitMs);
  const logFile = task.logFile;
  let last = pending > 0 ? 1 : fileSize(logFile);
  while (Date.now() < deadline) {
    await sleep(POLL_MS);
    const current = backgroundTasks.get(task.id);
    if (!current || current.status !== "running") return;
    const size = fileSize(logFile);
    if (size > last) return;
    last = Math.max(last, size);
  }
}

function taskLine(task, slice) {
  const status = task.status === "running" ? "running" : "exited";
  const exit = task.exitCode != null ? ` exit=${task.exitCode}` : task.killed ? " killed" : "";
  const pid = task.pid != null ? ` pid=${task.pid}` : "";
  const error = task.error ? ` error=${task.error}` : "";
  const range = `${slice.start}-${slice.end}`;
  return `${task.id} [${status}${exit}${pid}${error}] · ${range}/${slice.total} bytes${slice.truncated ? " (more later)" : ""}`;
}

function formatText(task, slice, text, filtered) {
  const lines = [];
  lines.push(taskLine(task, slice));
  if (task.command) lines.push(`command: ${task.command}`);
  if (task.cwd) lines.push(`cwd: ${task.cwd}`);
  if (task.logFile) lines.push(`log: ${task.logFile}`);
  if (slice.fromTail) lines.push("(started at the tail of a large log — pass reset=true for the beginning)");
  lines.push("--- output ---");
  lines.push(text || "(no new output)");
  if (filtered) lines.push("(filtered by grep)");
  lines.push("--- end ---");
  if (task.status === "running") {
    lines.push(`Task is still running. Call bash_read id=${task.id} again (wait_ms=...) or do other work first; it returns only new output.`);
  } else {
    lines.push(`Task has finished${task.exitCode != null ? ` with exit code ${task.exitCode}` : ""} — no need to poll again.`);
  }
  return lines.join("\n");
}

module.exports = {
  name: "bash_read",

  description:
    "Read the live log of a background bash task started with bash({background:true}) — the fast way to watch a long build, install, test run, dev server or daemon. " +
    "Returns ONLY new output since the previous bash_read of that task (a cursor is kept per task), the current status (running | exited), the exit code once it finished, and total log size. " +
    "No id → the newest background task of this chat; all=true → list tasks. " +
    "wait_ms blocks until new output or exit (max 120000) instead of sleeping — usually unnecessary: do other work, then read. " +
    "offset= reads from an explicit byte offset, reset=true re-reads from the beginning, limit caps returned chars (default 12000, max 40000), grep filters lines case-insensitively. " +
    "The output lands in the same tool result stream as any other tool, so the next model request already contains it — no extra round trip.",

  isReadOnly: true,

  inputSchema: {
    type: "object",
    properties: {
      id: {
        type: "string",
        description: "Background task id from the bash result (bg-...). Omit for the newest task of this chat.",
      },
      all: { type: "boolean", description: "List recent background tasks (id, status, command, exit code) instead of reading one log." },
      offset: { type: "number", description: "Read from this byte offset (overrides the remembered cursor)." },
      limit: { type: "number", description: `Max characters to return (default ${DEFAULT_LIMIT}, max ${MAX_LIMIT}).` },
      wait_ms: {
        type: "number",
        description: `Wait up to this many ms for NEW output or process exit before reading (default 0, max ${MAX_WAIT_MS}).`,
      },
      grep: { type: "string", description: "Only return lines containing this text (case-insensitive)." },
      reset: { type: "boolean", description: "Re-read the log from the beginning instead of continuing the cursor." },
      raw: { type: "boolean", description: "Keep ANSI color codes (they are stripped by default)." },
    },
    additionalProperties: true,
  },

  async execute(input = {}, context = {}) {
    const sessionId = context?.sessionId || context?.chatId || null;
    const limit = clampNumber(input.limit, 1_000, MAX_LIMIT, DEFAULT_LIMIT);
    const waitMs = clampNumber(input.wait_ms, 0, MAX_WAIT_MS, 0);

    if (input.all === true) {
      const tasks = backgroundTasks.recent(sessionId, 20);
      const text = tasks.length
        ? tasks
            .map((task) => {
              const exit = task.exitCode != null ? ` exit=${task.exitCode}` : task.killed ? " killed" : "";
              return `${task.id} [${task.status}${exit}] ${task.command || "(no command)"}${task.logFile ? `\n  log: ${task.logFile}` : ""}`;
            })
            .join("\n")
        : "No background bash tasks in this chat yet.";
      return {
        ok: true,
        background: true,
        tasks,
        __toolText: `Background tasks (${tasks.length}):\n${text}`,
      };
    }

    pruneCursors();
    let task = resolveTask(input, sessionId);
    const wantsTail = input.tail === true;

    // How much unread output already exists? Only wait when there is nothing yet.
    const stored = cursors.get(cursorKey(sessionId, task.id));
    const alreadyUnread =
      input.offset != null
        ? Math.max(0, fileSize(task.logFile) - Number(input.offset || 0))
        : stored
          ? Math.max(0, fileSize(task.logFile) - Number(stored.offset || 0))
          : fileSize(task.logFile);
    if (waitMs > 0 && task.status === "running") {
      await waitForNewOutput(task, { waitMs, pending: alreadyUnread });
      task = backgroundTasks.get(task.id) || task;
    }

    const slice = readSlice(task, {
      offset: input.offset,
      limit,
      reset: input.reset === true,
      sessionId,
      tail: wantsTail,
    });

    let text = input.raw === true ? slice.text : stripAnsi(slice.text);
    let filtered = false;
    if (typeof input.grep === "string" && input.grep.trim()) {
      const needle = input.grep.trim().toLowerCase();
      text = text
        .split(/\r?\n/)
        .filter((line) => line.toLowerCase().includes(needle))
        .join("\n");
      filtered = true;
    }

    return {
      ok: true,
      background: true,
      id: task.id,
      command: task.command || "",
      cwd: task.cwd || "",
      status: task.status,
      exitCode: task.exitCode ?? null,
      endedAt: task.endedAt || null,
      error: task.error || null,
      killed: task.killed === true,
      pid: task.pid ?? null,
      logFile: task.logFile || null,
      offset: slice.start,
      nextOffset: slice.end,
      totalBytes: slice.total,
      returnedBytes: slice.length,
      truncated: slice.truncated,
      fromTail: slice.fromTail,
      newOutput: text.length > 0,
      output: text,
      __toolText: formatText(task, slice, text, filtered),
    };
  },
};
