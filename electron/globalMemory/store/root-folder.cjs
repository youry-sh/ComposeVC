const { path, fs } = require("./00-requires.cjs");


const ROOT_FOLDER = "global-memory";

const SETTINGS_FILE = "settings.json";

const INDEX_DIR = ".index";

const INDEX_VERSION = 3;

const DEFAULT_SETTINGS = Object.freeze({ digMinutes: 1, modelId: "", autoJournal: true, confirmOnMemory: false });

const DEFAULT_DIG_MINUTES = 1;

const MIN_DIG_MINUTES = 0.5;

const MAX_DIG_MINUTES = 60;


const KINDS = ["mistake", "fix", "action", "change", "decision", "lesson", "fact", "preference", "todo", "turn", "note"];


/** A chunk file rolls over past this size. */
const CHUNK_BYTES = 128 * 1024;

/** Bloom: ~10 bits per distinct trigram, k=3 → ~1–2% false positives per trigram. */
const BLOOM_MIN_BITS = 1 << 14;

const BLOOM_MAX_BITS = 1 << 22;

const BLOOM_K = 3;


/** One page of grep output — paging, not a search limit (offset continues). */
const GREP_PAGE = 120;

const MAX_LINE_CHARS = 400;

const CHAT_SNIPPET_RADIUS = 260;

const READ_PAGE_LINES = 400;

const CHAT_READ_CHARS = 4000;

const MAP_PAGE = 200;


function rootOf(userDataPath) {
  const base = typeof userDataPath === "string" ? userDataPath.trim() : "";
  if (!base) throw new Error("global memory requires userDataPath");
  return path.join(path.resolve(base), ROOT_FOLDER);
}


function historyRootOf(userDataPath) {
  return path.join(path.resolve(userDataPath), "lopster_history");
}


const toPosix = (value) => String(value).split(path.sep).join("/");


const README = `# ComposeVC global memory

Shared by every chat and project. Grows forever — nothing is deleted automatically.
Files are size-capped chunks (${CHUNK_BYTES / 1024} KB) grouped in folders:

- journal/<project>/<YYYY-MM>/<date>-NNN.md — knowledge written by agents (memory_write):
  mistakes, fixes, actions, changes, decisions, lessons, facts, preferences, todos.
- turns/<project>/<YYYY-MM>/<date>-NNN.md — automatic per-turn log.
- topics/<topic>/NNN.md — durable knowledge grouped by topic.
- digests/<YYYY-MM>/ — briefings produced by timed memory digs.
- .index/ — search indexes (rebuilt automatically, safe to delete).

Entry format:

    ## 2026-01-31 14:03:22 · MISTAKE · short title
    - id: m-1a2b3c4d
    - project: name (path)
    - chat: <sessionId>
    - tags: a, b
    - files: src/a.ts, src/b.ts

    body…
`;


function ensureLayout(userDataPath) {
  const root = rootOf(userDataPath);
  for (const dir of ["journal", "turns", "topics", "digests", INDEX_DIR]) fs.mkdirSync(path.join(root, dir), { recursive: true });
  const readme = path.join(root, "README.md");
  let current = "";
  try {
    current = fs.readFileSync(readme, "utf8");
  } catch {
    /* first run */
  }
  if (current !== README) {
    try {
      fs.writeFileSync(readme, README, "utf8");
    } catch {
      /* read-only or racing writer — harmless */
    }
  }
  return root;
}


// ── settings ──────────────────────────────────────────────────────────────

/** Per-chat dig duration (minutes): 0.5–60 in half-minute steps, default 1. */
function clampDigMinutes(value) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return DEFAULT_DIG_MINUTES;
  return Math.min(MAX_DIG_MINUTES, Math.max(MIN_DIG_MINUTES, Math.round(minutes * 2) / 2));
}
module.exports = { ROOT_FOLDER, SETTINGS_FILE, INDEX_DIR, INDEX_VERSION, DEFAULT_SETTINGS, DEFAULT_DIG_MINUTES, MIN_DIG_MINUTES, MAX_DIG_MINUTES, KINDS, CHUNK_BYTES, BLOOM_MIN_BITS, BLOOM_MAX_BITS, BLOOM_K, GREP_PAGE, MAX_LINE_CHARS, CHAT_SNIPPET_RADIUS, READ_PAGE_LINES, CHAT_READ_CHARS, MAP_PAGE, rootOf, historyRootOf, toPosix, README, ensureLayout, clampDigMinutes };
