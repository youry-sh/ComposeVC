const { isRealUserMessage, messageContentToText, fs } = require("./00-requires.cjs");
const { COPY_TITLE_MAX, projectKey, getActivePointerPath, getProjectDir } = require("./get-history-dir.cjs");


function deriveTitle(messages) {
  // Prefer a real user turn — never title the chat after an internal continue nudge.
  // Multimodal: content may be string | ChatContentPart[] (+ optional images[]).
  const firstUser = (messages || []).find((message) => isRealUserMessage(message));
  if (!firstUser) return "New chat";
  let text = messageContentToText(firstUser.content).trim().replace(/\s+/g, " ");
  if (!text) {
    const imgCount = Array.isArray(firstUser.images)
      ? firstUser.images.length
      : Array.isArray(firstUser.content)
        ? firstUser.content.filter(
            (p) => p && typeof p === "object" && (p.type === "image_url" || p.type === "image")
          ).length
        : 0;
    if (imgCount > 0) return imgCount === 1 ? "Photo" : `${imgCount} photos`;
    return "New chat";
  }
  return text.length > 42 ? `${text.slice(0, 42)}…` : text;
}


// Title of a duplicated chat: "Copy of <source>", without stacking "Copy of Copy of …".
function buildCopyTitle(sourceTitle) {
  const trimmed = typeof sourceTitle === "string" ? sourceTitle.trim() : "";
  if (!trimmed || trimmed === "New chat") return "New chat";
  // A title that is nothing but "Copy of" strips to an empty base — keep it verbatim
  // instead of producing "Copy of Copy of".
  const base = trimmed.replace(/^(?:\s*copy of\s*)+/i, "").trim();
  const title = base ? `Copy of ${base}` : trimmed;
  return title.length > COPY_TITLE_MAX ? `${title.slice(0, COPY_TITLE_MAX - 1)}…` : title;
}


// In-memory session meta cache — avoids read-before-write on every tool step.
// Key: `${projectKey}::${sessionId}`
const sessionMetaCache = new Map();

// Last known active session per project (skip rewriting active.json when unchanged)
const activeSessionCache = new Map();


function metaKey(rootPath, sessionId) {
  return `${projectKey(rootPath)}::${sessionId}`;
}


function rememberSessionMeta(rootPath, sessionId, meta) {
  sessionMetaCache.set(metaKey(rootPath, sessionId), {
    title: meta.title || null,
    createdAt: meta.createdAt || Date.now(),
    contextTokens: typeof meta.contextTokens === "number" ? meta.contextTokens : null,
    usage: meta.usage && typeof meta.usage === "object" ? meta.usage : null,
    oneShot: meta.oneShot === true,
  });
}


async function getActiveSessionId(app, rootPath) {
  const cacheKey = projectKey(rootPath);
  if (activeSessionCache.has(cacheKey)) {
    return activeSessionCache.get(cacheKey);
  }
  try {
    const raw = await fs.promises.readFile(getActivePointerPath(app, rootPath), "utf8");
    const id = JSON.parse(raw).activeSessionId || null;
    activeSessionCache.set(cacheKey, id);
    return id;
  } catch {
    activeSessionCache.set(cacheKey, null);
    return null;
  }
}


async function setActiveSessionId(app, rootPath, sessionId) {
  const cacheKey = projectKey(rootPath);
  if (activeSessionCache.get(cacheKey) === sessionId) {
    return; // already pointing here — skip disk write
  }
  const dir = getProjectDir(app, rootPath);
  await fs.promises.mkdir(dir, { recursive: true });
  if (sessionId) {
    await fs.promises.writeFile(
      getActivePointerPath(app, rootPath),
      JSON.stringify({ activeSessionId: sessionId }),
      "utf8"
    );
    activeSessionCache.set(cacheKey, sessionId);
  } else {
    try {
      await fs.promises.unlink(getActivePointerPath(app, rootPath));
    } catch {
      // missing is fine
    }
    activeSessionCache.set(cacheKey, null);
  }
}
module.exports = { deriveTitle, buildCopyTitle, sessionMetaCache, activeSessionCache, metaKey, rememberSessionMeta, getActiveSessionId, setActiveSessionId };
