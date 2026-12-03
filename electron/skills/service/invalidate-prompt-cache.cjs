const { path, store, fs, core } = require("./00-requires.cjs");


/* --------------------------------------------------------- prompt cache */

/**
 * The system prompt caches per `<root>::skills:<signature>` (context.cjs), so a
 * removed skill cannot be served from a stale entry — the key itself moves. The
 * explicit invalidation just drops the dead entries from memory.
 *
 * A build without the invalidator is not a failure (the signature key already
 * protects correctness): it is logged. A throwing invalidator is a real error of
 * M11 step 4 and the caller rolls the delete back.
 */
function invalidatePromptCache() {
  let context = null;
  try {
    context = require("../../agent/context.cjs");
  } catch (error) {
    console.error("[skills] context.cjs недоступен, кеш промпта не очищен:", error?.message || error);
    return { ok: false, reason: "context-module-missing" };
  }
  if (!context || typeof context.invalidateContextCache !== "function") {
    console.error("[skills] invalidateContextCache отсутствует — кеш промпта не очищен");
    return { ok: false, reason: "invalidator-missing" };
  }
  // No root path: every project's cached prompt may contain this skill.
  context.invalidateContextCache();
  return { ok: true };
}


/**
 * A41: the hash of the SKILL.md bytes that are on disk *right now*, for
 * `skills:addToIndex`.
 *
 * One file, one `lstat` + one read: the skill folder is never walked and never
 * copied (M5) — only `<skills>/<slug>/SKILL.md` is touched, which is the single
 * input `contentHash` is defined over (`skillsCore.hashContent`, the same
 * function `skillsStore.reconcile` compares against).
 *
 * The hash is metadata: an unreadable / absent / oversized / non-regular
 * SKILL.md is logged and answered with `contentHash:null`, `lastCheckedAt:null`
 * — the record is still written, and the next reconcile adopts the real bytes
 * (a first observation is not a "change"), exactly like a fresh install.
 *
 * @param {string} userData `<userData>` folder
 * @param {string} slug validated slug
 * @returns {Promise<{contentHash: string|null, lastCheckedAt: string|null}>}
 */
async function readSkillContentHash(userData, slug) {
  const failed = { contentHash: null, lastCheckedAt: null };
  let skillFile;
  try {
    skillFile = path.join(store.skillDir(userData, slug), store.SKILL_FILE);
  } catch (error) {
    console.error(`[skills] addToIndex: путь SKILL.md для "${slug}" не разрешён:`, error?.message || error);
    return failed;
  }
  try {
    // `lstat`: a symlinked SKILL.md is not the skill's own bytes (same rule as
    // `skillsStore.reconcile` / `listSkills`).
    const stats = await fs.promises.lstat(skillFile);
    if (!stats.isFile()) throw new Error("SKILL.md отсутствует или не является обычным файлом");
    // Same cap as every other SKILL.md read (`LIMITS.fileBytes`) — the index
    // write must not pull an arbitrarily large file into the main process.
    if (stats.size > core.LIMITS.fileBytes) {
      throw new Error(`SKILL.md больше ${core.LIMITS.fileBytes} байт`);
    }
    const hash = core.hashContent(await fs.promises.readFile(skillFile, "utf8"));
    if (typeof hash !== "string" || !hash) throw new Error("hashContent вернул пустое значение");
    return { contentHash: hash, lastCheckedAt: new Date().toISOString() };
  } catch (error) {
    console.error(
      `[skills] addToIndex: contentHash для "${slug}" не вычислен (${skillFile}):`,
      error?.message || error
    );
    return failed;
  }
}
module.exports = { invalidatePromptCache, readSkillContentHash };
