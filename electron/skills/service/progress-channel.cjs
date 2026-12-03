const { core } = require("./00-requires.cjs");


const PROGRESS_CHANNEL = "skills:progress";


/** M7: the preview lease lives 120 s and is refreshed by `open`. */
const PREVIEW_LEASE_MS = 120 * 1000;


/**
 * Budget of an agent's skills section (M2/M13): «N/8 · M/1500» in the header is
 * counted from the very same builder the prompt uses — the renderer never
 * recomputes a limit (A4).
 *
 * The numbers are owned by `skillsCore.LIMITS` (M1) and only re-exported here —
 * a second copy of 8/1500 is exactly the drift this channel must not have.
 */
const AGENT_CATALOG_LIMITS = Object.freeze({
  limitCount: core.LIMITS.agentSkills,
  limitChars: core.LIMITS.sectionChars,
});


/** `skills-trash/<slug>-<jobId>` — sibling of `skills/`, same file system (M11). */
const TRASH_DIR_NAME = "skills-trash";


const CHANNELS = [
  "skills:list",
  "skills:get",
  "skills:file",
  "skills:tree",
  "skills:install",
  "skills:installCommit",
  "skills:installCancel",
  "skills:importFolder",
  "skills:previewFile",
  "skills:previewLock",
  "skills:addToIndex",
  "skills:removeRecord",
  "skills:remove",
  "skills:toggle",
  "skills:openFolder",
  "skills:gitCheck",
  "skills:scout",
  "skills:search",
  "skills:mention",
];


/** `skills:scout` — how many skills are scored per pass over the library. */
const SCOUT_DEFAULT_CHUNK = 40;

const SCOUT_MAX_CHUNK = 400;

const SCOUT_MAX_TASK_CHARS = 8000;

const SCOUT_MAX_KEYWORDS = 48;


function pickString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}


function pickBoolean(...values) {
  for (const value of values) {
    if (typeof value === "boolean") return value;
  }
  return undefined;
}


function asObject(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}


/** `skills:get(slug)` or `skills:get({ slug })`. */
function slugArgument(first, second) {
  const object = asObject(first);
  if (object) return pickString(object.slug, object.id);
  return pickString(first, typeof second === "string" ? second : "");
}


/** `{jobId}` | `{installId}` | `{id}` | a bare string → job id. */
function jobIdArgument(first, second) {
  const object = asObject(first);
  if (object) return pickString(object.jobId, object.installId, object.id);
  return pickString(first, typeof second === "string" ? second : "");
}


/**
 * `skills:list({agentId})` | `skills:list()` — the optional agent whose catalog
 * counter is requested. No argument (or a blank one) means "all skills", where
 * there is no 8/1500 budget at all.
 */
function agentIdArgument(first) {
  const object = asObject(first);
  if (object) return pickString(object.agentId, object.id);
  return pickString(first);
}
module.exports = { PROGRESS_CHANNEL, PREVIEW_LEASE_MS, AGENT_CATALOG_LIMITS, TRASH_DIR_NAME, CHANNELS, SCOUT_DEFAULT_CHUNK, SCOUT_MAX_CHUNK, SCOUT_MAX_TASK_CHARS, SCOUT_MAX_KEYWORDS, pickString, pickBoolean, asObject, slugArgument, jobIdArgument, agentIdArgument };
