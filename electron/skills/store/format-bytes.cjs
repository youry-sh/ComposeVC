const { skillsMetaPath, STORE_VERSION } = require("./store-version.cjs");


function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} Б`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} КБ`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}


/* ------------------------------------------------------------------ meta */

/**
 * `skills.json` schema.
 *
 *   v1  {version:1, entries:{<slug>:{enabled, sourceUrl, subpath, installedAt}}}
 *   v2  {version:2, entries:{<slug>:{enabled, sourceUrl, subpath, installedAt,
 *                                   contentHash, lastCheckedAt, installKind}}}
 *
 * v1 files are migrated on read (defaults + `skills.json.bak-v1` + atomic
 * write). A version we do not know is never rewritten: the store opens
 * read-only and every mutation refuses with `READ_ONLY`.
 */

/* ------------------------------------------------------------ index lock */

/**
 * One critical section per `skills.json` file.
 *
 * Every read-modify-write of the index (`readMeta`, `writeMeta`,
 * `setSkillMeta`, `setEnabled`, `removeSkill`, `reconcile`, `getSnapshot`)
 * enters it, so a migration, a corruption rescue, a reconcile pass and a
 * toggle can never interleave — the classic bug being two writers that each
 * read v1 and then overwrite each other's entries or the `.bak-v1` copy.
 *
 * The public API of this module is synchronous (`skillsInstall` calls
 * `readMeta`/`setSkillMeta` from an async flow but never awaits *inside* one of
 * them), so the section is synchronous too: a promise queue could only be
 * awaited and would either deadlock those callers or force `readMeta` /
 * `writeMeta` to become async — i.e. break their published signatures. The
 * section never awaits and never calls into the prompt cache, so it cannot
 * deadlock with it. Re-entry from an internal helper is allowed through the
 * depth counter (instead of throwing), so no call order can wedge the store.
 */
const indexLocks = new Map();


function withIndexLockKey(key, operation) {
  const state = indexLocks.get(key) || { depth: 0 };
  state.depth += 1;
  indexLocks.set(key, state);
  try {
    return operation();
  } finally {
    state.depth -= 1;
    if (state.depth <= 0) indexLocks.delete(key);
  }
}


function withIndexLock(userDataPath, operation) {
  return withIndexLockKey(skillsMetaPath(userDataPath), operation);
}


/**
 * One pending notice per index file (M5/A43: told once per session).
 *
 * The first reader after the repair takes it (`takeNotice`) and every later
 * read in the same process is silent, so the message cannot repeat.
 */
const pendingNotices = new Map();


function rememberNotice(metaFile, payload) {
  if (!pendingNotices.has(metaFile)) pendingNotices.set(metaFile, payload);
  return pendingNotices.get(metaFile);
}


function takeNotice(metaFile) {
  const notice = pendingNotices.get(metaFile) || null;
  if (notice) pendingNotices.delete(metaFile);
  return notice;
}


function emptyMeta() {
  return { version: STORE_VERSION, entries: {}, readOnly: false, readOnlyReason: null };
}


function hasOwn(object, key) {
  return Boolean(object) && Object.prototype.hasOwnProperty.call(object, key);
}


function normalizeInstalledAt(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toISOString();
}


/** `null` instead of `""`: "never checked" is not a date. */
function normalizeTimestampOrNull(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}
module.exports = { formatBytes, indexLocks, withIndexLockKey, withIndexLock, pendingNotices, rememberNotice, takeNotice, emptyMeta, hasOwn, normalizeInstalledAt, normalizeTimestampOrNull };
