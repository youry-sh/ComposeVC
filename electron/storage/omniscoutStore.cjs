const fs = require("fs");
const path = require("path");

/**
 * Omniscout — deep-research transcripts on disk.
 *
 * Layout (all under <userData>/omniscout/):
 *   index.json          { v, activeThreadId, threads:[summary] }
 *   threads/<id>.json   full thread (config + messages + tool trails)
 *
 * Separate files keep the index small: the rail lists summaries only, and a
 * thread body is read when the user actually opens it. Every write is atomic
 * (tmp + rename), every read is normalised — a corrupt file degrades to an
 * empty/short transcript instead of crashing the workspace.
 */

const MAX_SUMMARIES = 200;
const MAX_MESSAGES = 160;
const MAX_TEXT = 200_000;
const MAX_TOOL_RESULT = 8_000;
const MAX_TOOLS = 200;
const MAX_NOTES = 200;
const MAX_SOURCES = 400;
const ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

function rootDir(userDataPath) {
  return path.join(userDataPath, "omniscout");
}

function indexPath(userDataPath) {
  return path.join(rootDir(userDataPath), "index.json");
}

function threadsDir(userDataPath) {
  return path.join(rootDir(userDataPath), "threads");
}

function threadPath(userDataPath, id) {
  return path.join(threadsDir(userDataPath), `${id}.json`);
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanString(value, max) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

function cleanNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function cleanId(value) {
  return typeof value === "string" && ID_RE.test(value) ? value : "";
}

function cleanDepth(value) {
  return ["quick", "standard", "deep", "exhaustive"].includes(value) ? value : "standard";
}

function cleanFreshness(value) {
  return ["any", "day", "week", "month", "year"].includes(value) ? value : "any";
}

function cleanLanguage(value) {
  const allowed = [
    "auto", "en", "ru", "uk", "de", "fr", "es", "pt", "it", "zh", "ja", "ko", "ar", "tr", "pl",
  ];
  return allowed.includes(value) ? value : "auto";
}

function cleanEffort(value) {
  return ["off", "low", "high", "max"].includes(value) ? value : "high";
}

function cleanConfig(raw) {
  const src = isObject(raw) ? raw : {};
  const breadth = Math.round(cleanNumber(src.breadth, 3));
  return {
    depth: cleanDepth(src.depth),
    breadth: Math.min(5, Math.max(1, breadth)),
    verify: typeof src.verify === "boolean" ? src.verify : true,
    freshness: cleanFreshness(src.freshness),
    language: cleanLanguage(src.language),
    planFirst: typeof src.planFirst === "boolean" ? src.planFirst : true,
    reasoningEffort: cleanEffort(src.reasoningEffort),
    tor: typeof src.tor === "boolean" ? src.tor : true,
  };
}

function cleanToolStep(raw) {
  if (!isObject(raw)) return null;
  const name = cleanString(raw.name, 64);
  if (!name) return null;
  const status = ["running", "done", "error"].includes(raw.status) ? raw.status : "done";
  const step = {
    id: cleanString(raw.id, 120) || `${name}-${Math.random().toString(36).slice(2, 8)}`,
    name,
    label: cleanString(raw.label, 600),
    status,
    startedAt: cleanNumber(raw.startedAt, Date.now()),
    result: cleanString(raw.result, MAX_TOOL_RESULT) || undefined,
    endedAt: raw.endedAt === undefined ? undefined : cleanNumber(raw.endedAt, undefined),
  };
  if (typeof raw.ok === "boolean") step.ok = raw.ok;
  if (Array.isArray(raw.children)) {
    const children = raw.children
      .slice(0, 40)
      .map(cleanToolStep)
      .filter(Boolean);
    if (children.length) step.children = children;
  }
  return step;
}

function cleanNote(raw) {
  if (!isObject(raw)) return null;
  const text = cleanString(raw.text, 4000);
  if (!text) return null;
  return {
    id: cleanString(raw.id, 120) || `n-${Math.random().toString(36).slice(2, 8)}`,
    kind: raw.kind === "status" ? "status" : "narration",
    text,
    at: cleanNumber(raw.at, Date.now()),
  };
}

/** A tool that was still running when the app exited becomes an honest "interrupted" row. */
function settleInterrupted(step, stale) {
  if (!step) return step;
  if (Array.isArray(step.children)) {
    step.children = step.children.map((child) => settleInterrupted(child, stale));
  }
  if (!stale || step.status !== "running") return step;
  return {
    ...step,
    status: "error",
    ok: false,
    endedAt: step.endedAt || Date.now(),
    result: step.result || "Interrupted before this step finished.",
  };
}

function cleanMessage(raw) {
  if (!isObject(raw)) return null;
  const role = raw.role === "user" ? "user" : "assistant";
  const status = ["streaming", "done", "error", "stopped"].includes(raw.status)
    ? raw.status
    : "done";
  const message = {
    id: cleanString(raw.id, 120) || `m-${Math.random().toString(36).slice(2, 10)}`,
    role,
    // A stream interrupted by app exit is stored as `stopped`, never as a
    // half-finished streaming bubble that would animate forever.
    status: status === "streaming" ? "stopped" : status,
    text: cleanString(raw.text, MAX_TEXT),
    createdAt: cleanNumber(raw.createdAt, Date.now()),
    tools: Array.isArray(raw.tools)
      ? raw.tools
          .slice(0, MAX_TOOLS)
          .map(cleanToolStep)
          .filter(Boolean)
          .map((step) => settleInterrupted(step, status !== "streaming"))
      : [],
    notes: Array.isArray(raw.notes) ? raw.notes.slice(0, MAX_NOTES).map(cleanNote).filter(Boolean) : [],
    sources: Array.isArray(raw.sources)
      ? raw.sources
          .filter((url) => typeof url === "string" && /^https?:\/\//i.test(url))
          .slice(0, MAX_SOURCES)
      : [],
  };
  const reasoning = cleanString(raw.reasoning, MAX_TEXT);
  if (reasoning) message.reasoning = reasoning;
  const error = cleanString(raw.error, 4000);
  if (error) message.error = error;
  const statusLabel = cleanString(raw.statusLabel, 200);
  if (statusLabel) message.statusLabel = statusLabel;
  if (raw.finishedAt !== undefined) message.finishedAt = cleanNumber(raw.finishedAt, undefined);
  if (raw.contextTokens !== undefined) {
    message.contextTokens = Math.max(0, Math.round(cleanNumber(raw.contextTokens, 0)));
  }
  return message;
}

function cleanThread(raw) {
  if (!isObject(raw)) return null;
  const id = cleanId(raw.id);
  if (!id) return null;
  const messages = Array.isArray(raw.messages)
    ? raw.messages.slice(-MAX_MESSAGES).map(cleanMessage).filter(Boolean)
    : [];
  const createdAt = cleanNumber(raw.createdAt, Date.now());
  return {
    id,
    title: cleanString(raw.title, 200) || "Untitled search",
    createdAt,
    updatedAt: cleanNumber(raw.updatedAt, createdAt),
    sessionId: typeof raw.sessionId === "string" && raw.sessionId ? cleanString(raw.sessionId, 200) : null,
    modelId: typeof raw.modelId === "string" && raw.modelId ? cleanString(raw.modelId, 200) : null,
    config: cleanConfig(raw.config),
    // The workspace's own instructions travel with the transcript (never the
    // global/project instruction files). Kept verbatim — no length cap.
    instructions: typeof raw.instructions === "string" ? raw.instructions : "",
    messages,
  };
}

function summaryOf(thread) {
  return {
    id: thread.id,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    messageCount: thread.messages.length,
    modelId: thread.modelId,
  };
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function readIndex(userDataPath) {
  const raw = readJson(indexPath(userDataPath));
  const threads = [];
  const seen = new Set();
  if (isObject(raw) && Array.isArray(raw.threads)) {
    for (const entry of raw.threads) {
      if (!isObject(entry)) continue;
      const id = cleanId(entry.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      threads.push({
        id,
        title: cleanString(entry.title, 200) || "Untitled search",
        createdAt: cleanNumber(entry.createdAt, 0),
        updatedAt: cleanNumber(entry.updatedAt, 0),
        messageCount: Math.max(0, Math.round(cleanNumber(entry.messageCount, 0))),
        modelId: typeof entry.modelId === "string" ? entry.modelId : null,
      });
    }
  }
  threads.sort((a, b) => b.updatedAt - a.updatedAt);
  const activeRaw = isObject(raw) ? cleanId(raw.activeThreadId) : "";
  const activeThreadId =
    activeRaw && threads.some((item) => item.id === activeRaw) ? activeRaw : threads[0]?.id || null;
  return { threads: threads.slice(0, MAX_SUMMARIES), activeThreadId };
}

async function writeJsonAtomic(file, data) {
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2), "utf8");
  await fs.promises.rename(tmp, file);
}

async function writeIndex(userDataPath, index) {
  await writeJsonAtomic(indexPath(userDataPath), {
    v: 1,
    activeThreadId: index.activeThreadId || null,
    threads: index.threads.slice(0, MAX_SUMMARIES),
  });
}

const SCOPE_README = `# Omniscout research scope

Scratch folder for the Omniscout deep-research workspace.

It exists so research runs have a stable, isolated working directory that is NOT
the user's project: nothing the scout does may touch project files, and project
chat history stays free of research transcripts.

Do not keep work here — the workspace only stores its transcripts in
<userData>/omniscout/.
`;

/**
 * Stable scope folder handed to the agent as `rootPath`.
 * Keeps Omniscout sessions out of every project's chat history while still
 * giving the tool layer a real directory (so shell tools have a cwd).
 */
async function ensureScope(userDataPath) {
  const dir = path.join(rootDir(userDataPath), "scope");
  await fs.promises.mkdir(dir, { recursive: true });
  const readme = path.join(dir, "README.md");
  try {
    await fs.promises.access(readme);
  } catch {
    try {
      await fs.promises.writeFile(readme, SCOPE_README, "utf8");
    } catch {
      /* read-only disk: the folder alone is enough */
    }
  }
  return dir;
}

async function list(userDataPath) {
  const index = readIndex(userDataPath);
  // Drop index rows whose body file disappeared (manual cleanup / broken write).
  const existing = [];
  for (const entry of index.threads) {
    try {
      await fs.promises.access(threadPath(userDataPath, entry.id));
      existing.push(entry);
    } catch {
      /* missing body → forget the row */
    }
  }
  const activeThreadId =
    index.activeThreadId && existing.some((item) => item.id === index.activeThreadId)
      ? index.activeThreadId
      : existing[0]?.id || null;
  if (existing.length !== index.threads.length || activeThreadId !== index.activeThreadId) {
    await writeIndex(userDataPath, { threads: existing, activeThreadId });
  }
  let scopePath = null;
  try {
    scopePath = await ensureScope(userDataPath);
  } catch {
    /* no scope folder is survivable — the renderer falls back to a null root */
  }
  return { ok: true, threads: existing, activeThreadId, scopePath };
}

async function load(userDataPath, rawId) {
  const id = cleanId(rawId);
  if (!id) return { ok: false, error: "invalid-id" };
  const thread = cleanThread(readJson(threadPath(userDataPath, id)));
  if (!thread) return { ok: false, error: "not-found" };
  return { ok: true, thread };
}

async function save(userDataPath, rawThread) {
  const thread = cleanThread(rawThread);
  if (!thread) return { ok: false, error: "invalid-thread" };
  thread.updatedAt = Date.now();
  await writeJsonAtomic(threadPath(userDataPath, thread.id), { v: 1, ...thread });

  const index = readIndex(userDataPath);
  const summary = summaryOf(thread);
  const rest = index.threads.filter((entry) => entry.id !== thread.id);
  const threads = [summary, ...rest].slice(0, MAX_SUMMARIES);
  const activeThreadId = index.activeThreadId || thread.id;
  await writeIndex(userDataPath, { threads, activeThreadId });

  // Threads pushed out of the index by the cap lose their body too.
  const keep = new Set(threads.map((entry) => entry.id));
  for (const dropped of rest) {
    if (keep.has(dropped.id)) continue;
    try {
      await fs.promises.unlink(threadPath(userDataPath, dropped.id));
    } catch {
      /* already gone */
    }
  }

  return { ok: true, summary, activeThreadId };
}

async function remove(userDataPath, rawId) {
  const id = cleanId(rawId);
  if (!id) return { ok: false, error: "invalid-id" };
  try {
    await fs.promises.unlink(threadPath(userDataPath, id));
  } catch {
    /* already gone */
  }
  const index = readIndex(userDataPath);
  const threads = index.threads.filter((entry) => entry.id !== id);
  const activeThreadId =
    index.activeThreadId === id ? threads[0]?.id || null : index.activeThreadId;
  await writeIndex(userDataPath, { threads, activeThreadId });
  return { ok: true, activeThreadId };
}

async function setActive(userDataPath, rawId) {
  const index = readIndex(userDataPath);
  const id = cleanId(rawId);
  const activeThreadId = id && index.threads.some((entry) => entry.id === id) ? id : null;
  await writeIndex(userDataPath, { threads: index.threads, activeThreadId });
  return { ok: true, activeThreadId };
}

module.exports = { list, load, save, remove, setActive };
