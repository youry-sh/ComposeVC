const { path, store } = require("./00-requires.cjs");
const { normalizeCode, fsp } = require("./fsp.cjs");
const { loadCore } = require("./move-directory.cjs");


/* ----------------------------------------------------------------- commit */

/**
 * A failed index write is IO_ERROR (M8), except a deliberate READ_ONLY refusal
 * of the index (M6 / A42) which keeps its own code.
 */
function mapIndexErrorCode(error) {
  const code = error && typeof error.code === "string" ? normalizeCode(error.code, "") : "";
  return code === "READ_ONLY" ? "READ_ONLY" : "IO_ERROR";
}


/** `skillsCore.hashContent` over the installed SKILL.md; null is acceptable. */
async function hashInstalledSkill(dir) {
  try {
    const core = loadCore();
    if (typeof core.hashContent !== "function") return null;
    const text = await fsp.readFile(path.join(dir, store.SKILL_FILE), "utf8");
    const hash = core.hashContent(text);
    return typeof hash === "string" && hash ? hash : null;
  } catch {
    // The hash is metadata: missing ⇒ reconcile reports "changed". It must not
    // fail an install that is otherwise fine.
    return null;
  }
}
module.exports = { mapIndexErrorCode, hashInstalledSkill };
