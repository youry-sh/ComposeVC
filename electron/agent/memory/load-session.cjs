const { fs, stripInternalUserNudges, path, crypto } = require("./00-requires.cjs");
const { getSessionPath, getLegacyHistoryDirs, projectKey } = require("./get-history-dir.cjs");
const { getActiveSessionId, setActiveSessionId, rememberSessionMeta } = require("./derive-title.cjs");
const { repairTruncatedSession, findSessionAcrossProjects, createSession } = require("./create-session.cjs");
const p07 = require("./save-session.cjs");


async function loadSession(app, rootPath, sessionId, options = {}) {
  const setActive = options.setActive !== false;
  let targetId = sessionId || (await getActiveSessionId(app, rootPath));

  if (targetId) {
    try {
      const raw = await fs.promises.readFile(getSessionPath(app, rootPath, targetId), "utf8");
      let parsed;
      let repaired = false;
      try {
        parsed = JSON.parse(raw);
      } catch {
        parsed = repairTruncatedSession(raw);
        if (!parsed) throw new Error("session payload is not valid JSON");
        repaired = true;
      }
      if (repaired) {
        await writeSessionFileAtomic(getSessionPath(app, rootPath, targetId), parsed).catch(() => {});
      }
      if (setActive) {
        await setActiveSessionId(app, rootPath, targetId);
      }
      // Scrub legacy sessions that still have internal continue messages as user turns.
      if (Array.isArray(parsed.messages)) {
        const cleaned = stripInternalUserNudges(parsed.messages);
        if (cleaned.length !== parsed.messages.length) {
          parsed.messages = cleaned;
          // Rewrite once so reopen stays clean without re-filtering forever.
          try {
            await writeSessionFileAtomic(
              getSessionPath(app, rootPath, targetId),
              { ...parsed, updatedAt: Date.now() }
            );
          } catch {
            /* best-effort */
          }
        }
      }
      rememberSessionMeta(rootPath, targetId, parsed);
      return parsed;
    } catch {
      for (const historyDir of getLegacyHistoryDirs(app)) {
        try {
          const raw = await fs.promises.readFile(path.join(historyDir, projectKey(rootPath), "sessions", `${targetId}.json`), "utf8");
          const parsed = JSON.parse(raw);
          await p07.saveSession(app, rootPath, targetId, parsed.messages || [], {
            usage: parsed.usage,
            contextTokens: parsed.contextTokens,
          });
          return parsed;
        } catch {
          // try next legacy history dir
        }
      }
      const recovered = await findSessionAcrossProjects(app, targetId);
      if (recovered) {
        rememberSessionMeta(rootPath, targetId, recovered);
        await p07.saveSession(app, rootPath, targetId, recovered.messages || [], {
          usage: recovered.usage,
          contextTokens: recovered.contextTokens,
          oneShot: recovered.oneShot === true,
        }).catch(() => {});
        return recovered;
      }
    }
  }

  // A concrete history id must never silently turn into a brand-new chat.
  // Only an empty slot (no requested id) starts a fresh session.
  if (sessionId) return null;
  return createSession(app, rootPath, { setActive });
}


const SAVE_THROTTLE_MS = 900;

const pendingSaves = new Map();

const lastSaveAt = new Map();

const saveInFlight = new Map();


async function writeSessionFileAtomic(sessionPath, payload) {
  await fs.promises.mkdir(path.dirname(sessionPath), { recursive: true });
  const temp = `${sessionPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.promises.writeFile(temp, JSON.stringify(payload), "utf8");
  await fs.promises.rename(temp, sessionPath);
}
exports.loadSession = loadSession;
exports.SAVE_THROTTLE_MS = SAVE_THROTTLE_MS;
exports.pendingSaves = pendingSaves;
exports.lastSaveAt = lastSaveAt;
exports.saveInFlight = saveInFlight;
exports.writeSessionFileAtomic = writeSessionFileAtomic;
