const { crypto, fs, path } = require("./00-requires.cjs");
const { getSessionsDir, getSessionPath, SESSION_ID_RE, getHistoryDir } = require("./get-history-dir.cjs");
const { setActiveSessionId, rememberSessionMeta } = require("./derive-title.cjs");


/**
 * @param {object} [options]
 * @param {boolean} [options.setActive=true] — when false, do not steal UI active session pointer
 * @param {string} [options.title]
 */
async function createSession(app, rootPath, options = {}) {
  const setActive = options.setActive !== false;
  const title =
    typeof options.title === "string" && options.title.trim() ? options.title.trim() : "New chat";
  const sessionId = crypto.randomUUID();
  const dir = getSessionsDir(app, rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  const payload = {
    sessionId,
    title,
    messages: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
    oneShot: options.oneShot === true,
  };
  // Compact JSON — history files can get large; pretty-print was pure overhead.
  await fs.promises.writeFile(getSessionPath(app, rootPath, sessionId), JSON.stringify(payload), "utf8");
  if (setActive) {
    await setActiveSessionId(app, rootPath, sessionId);
  }
  rememberSessionMeta(rootPath, sessionId, payload);
  return payload;
}


/**
 * Recover a session transcript that was cut off by a crash or an interrupted
 * non-atomic write. Keeps every complete message before the damaged tail.
 */
function repairTruncatedSession(raw) {
  if (typeof raw !== "string" || !raw) return null;
  const marker = raw.indexOf('"messages"');
  if (marker < 0) return null;
  const arrStart = raw.indexOf("[", marker);
  if (arrStart < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastComplete = -1;
  for (let index = arrStart + 1; index < raw.length; index += 1) {
    const char = raw[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{") {
      depth += 1;
      continue;
    }
    if (char === "}") {
      depth -= 1;
      if (depth === 0) lastComplete = index + 1;
    }
  }
  if (lastComplete <= arrStart + 1) return null;
  const body = raw.slice(arrStart + 1, lastComplete).replace(/,\s*$/, "");
  const head = raw.slice(0, arrStart + 1);
  const repaired = `${head}${body}],"createdAt":${Date.now()},"updatedAt":${Date.now()},"oneShot":false}`;
  try {
    return JSON.parse(repaired);
  } catch {
    return null;
  }
}


/**
 * @param {object} [options]
 * @param {boolean} [options.setActive=true] — when false, load without writing active.json
 */
async function findSessionAcrossProjects(app, sessionId) {
  if (!SESSION_ID_RE.test(String(sessionId || ""))) return null;
  let projectDirs = [];
  try {
    projectDirs = await fs.promises.readdir(getHistoryDir(app), { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of projectDirs) {
    if (!entry.isDirectory()) continue;
    const file = path.join(getHistoryDir(app), entry.name, "sessions", `${sessionId}.json`);
    try {
      const raw = await fs.promises.readFile(file, "utf8");
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = repairTruncatedSession(raw);
      }
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      // keep looking in other project histories
    }
  }
  return null;
}
module.exports = { createSession, repairTruncatedSession, findSessionAcrossProjects };
