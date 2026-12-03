const { path, fs, crypto } = require("./00-requires.cjs");


function getHistoryDir(app) {
  return path.join(app.getPath("userData"), "lopster_history");
}


function getLegacyHistoryDirs(app) {
  const appData = app.getPath("appData");
  const current = getHistoryDir(app);
  const known = [
    path.join(appData, "lopster-ide", "lopster_history"),
    path.join(appData, "ComposeVC Copy", "lopster_history"),
    path.join(appData, "lopster", "lopster_history"),
    path.join(appData, "lopster-ide-1-4-copy", "lopster_history"),
    path.join(appData, "lopster-ide-copy", "lopster_history"),
    path.join(appData, "lopster-ide-copy-lopster1-4-copy", "lopster_history"),
  ];

  // Also scan AppData for any other ComposeVC* / lopster* installs that keep
  // chat history under <name>/lopster_history (copies, hashed dev instances).
  try {
    for (const entry of fs.readdirSync(appData, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const name = entry.name;
      if (!/lopster/i.test(name)) continue;
      known.push(path.join(appData, name, "lopster_history"));
    }
  } catch {
    // appData unreadable — fall back to known list only
  }

  const seen = new Set();
  const dirs = [];
  for (const dir of known) {
    const key = dir.toLowerCase();
    if (seen.has(key) || key === current.toLowerCase()) continue;
    seen.add(key);
    dirs.push(dir);
  }
  return dirs;
}


function projectKey(rootPath) {
  const key = rootPath || "no-project";
  return crypto.createHash("sha1").update(key).digest("hex").slice(0, 16);
}


function getProjectDir(app, rootPath) {
  return path.join(getHistoryDir(app), projectKey(rootPath));
}


function getSessionsDir(app, rootPath) {
  return path.join(getProjectDir(app, rootPath), "sessions");
}


function getSessionPath(app, rootPath, sessionId) {
  return path.join(getSessionsDir(app, rootPath), `${sessionId}.json`);
}


function getActivePointerPath(app, rootPath) {
  return path.join(getProjectDir(app, rootPath), "active.json");
}


function getBookmarksPath(app) {
  return path.join(getHistoryDir(app), "chat_bookmarks.json");
}


// Session ids are UUIDs (crypto.randomUUID) — never build a path from anything else.
const SESSION_ID_RE = /^[a-f0-9-]{36}$/i;

const COPY_TITLE_MAX = 120;


// ---------------------------------------------------------------------------
// Per-chat scroll memory
// Remembers where each transcript was scrolled to, so reopening a chat (or the
// whole app) lands on the same place instead of snapping to the first message.
// File: <history>/<projectKey>/scroll-state.json — small, versioned, atomic.
// ---------------------------------------------------------------------------
const SCROLL_STATE_FILE = "scroll-state.json";

const SCROLL_STATE_VERSION = 1;

const SCROLL_STATE_MAX_ENTRIES = 400;

const scrollStateCache = new Map();
 // file path → { version, entries }
const scrollStateTimers = new Map();
 // file path → flush timer

function getScrollStatePath(app, rootPath) {
  return path.join(getProjectDir(app, rootPath), SCROLL_STATE_FILE);
}


function normalizeScrollEntry(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const top = Number(value.top);
  return {
    top: Number.isFinite(top) && top > 0 ? Math.round(top) : 0,
    atBottom: value.atBottom === true,
    updatedAt: Number.isFinite(Number(value.updatedAt)) ? Number(value.updatedAt) : Date.now(),
  };
}
module.exports = { getHistoryDir, getLegacyHistoryDirs, projectKey, getProjectDir, getSessionsDir, getSessionPath, getActivePointerPath, getBookmarksPath, SESSION_ID_RE, COPY_TITLE_MAX, SCROLL_STATE_FILE, SCROLL_STATE_VERSION, SCROLL_STATE_MAX_ENTRIES, scrollStateCache, scrollStateTimers, getScrollStatePath, normalizeScrollEntry };
