const { path, fs } = require("./00-requires.cjs");
const { skillsMetaPath, requireSlug, skillsRoot, isInside, createError } = require("./store-version.cjs");
const { withIndexLock, normalizeInstalledAt, hasOwn, normalizeTimestampOrNull } = require("./format-bytes.cjs");
const { normalizeSubpath, normalizeContentHash, normalizeInstallKind } = require("./normalize-subpath.cjs");
const { persistIndex } = require("./write-file-atomic-sync.cjs");
const { ensureWritable, readIndexFile } = require("./migrate-index-file.cjs");


/** Replace the whole index atomically; refuses in read-only mode. */
function writeMeta(userDataPath, meta) {
  return withIndexLock(userDataPath, () => {
    const metaFile = skillsMetaPath(userDataPath);
    // The on-disk index decides whether writing is allowed at all.
    ensureWritable(readIndexFile(metaFile));
    return persistIndex(metaFile, meta);
  });
}


/**
 * Merge one skill's meta (used by the installer and by toggling).
 * `enabled` defaults to the previous value, then to true. v2 fields are
 * preserved when the patch does not mention them (D7).
 */
function setSkillMetaUnlocked(userDataPath, slug, patch) {
  const safe = requireSlug(slug);
  const metaFile = skillsMetaPath(userDataPath);
  const meta = ensureWritable(readIndexFile(metaFile));
  const patchInput = patch && typeof patch === "object" ? patch : {};
  const current = meta.entries[safe] || {};
  const installedAt = normalizeInstalledAt(patchInput.installedAt) || current.installedAt || "";
  const next = {
    enabled:
      patchInput.enabled === undefined ? current.enabled !== false : toBoolean(patchInput.enabled, true),
    sourceUrl:
      typeof patchInput.sourceUrl === "string"
        ? patchInput.sourceUrl.trim().slice(0, 2048)
        : current.sourceUrl || "",
  };
  // An unknown date stays absent instead of being persisted as `""`.
  if (installedAt) next.installedAt = installedAt;
  next.subpath = normalizeSubpath(patchInput.subpath) || current.subpath || "";
  next.contentHash = hasOwn(patchInput, "contentHash")
    ? normalizeContentHash(patchInput.contentHash)
    : normalizeContentHash(current.contentHash);
  next.lastCheckedAt = hasOwn(patchInput, "lastCheckedAt")
    ? normalizeTimestampOrNull(patchInput.lastCheckedAt)
    : normalizeTimestampOrNull(current.lastCheckedAt);
  next.installKind = hasOwn(patchInput, "installKind")
    ? normalizeInstallKind(patchInput.installKind)
    : normalizeInstallKind(current.installKind);
  meta.entries[safe] = next;
  persistIndex(metaFile, meta);
  return next;
}


function setSkillMeta(userDataPath, slug, patch = {}) {
  return withIndexLock(userDataPath, () => setSkillMetaUnlocked(userDataPath, slug, patch));
}


function toBoolean(value, fallback) {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "1", "yes", "on", "enabled"].includes(text)) return true;
    if (["false", "0", "no", "off", "disabled"].includes(text)) return false;
  }
  return fallback;
}


/* --------------------------------------------------------------- folders */

/** Absolute folder of a skill — validated slug, no filesystem access. */
function skillDir(userDataPath, slug) {
  const safe = requireSlug(slug);
  const root = skillsRoot(userDataPath);
  const dir = path.join(root, safe);
  if (!isInside(root, dir)) throw createError("Путь скила вне папки скилов", "invalid-path");
  return dir;
}


/** Same as skillDir, but the folder must exist and be a real directory. */
function requireSkillDir(userDataPath, slug) {
  const safe = requireSlug(slug);
  const dir = skillDir(userDataPath, safe);
  let stats;
  try {
    stats = fs.lstatSync(dir);
  } catch (error) {
    if (error?.code === "ENOENT") throw createError(`Скил "${safe}" не найден`, "not-found");
    throw createError(`Не удалось прочитать папку скила "${safe}": ${error?.message || error}`, "fs-error");
  }
  // A symlinked skill folder is never ours — do not follow it anywhere.
  if (!stats.isDirectory()) throw createError(`Скил "${safe}" не найден`, "not-found");
  return dir;
}
module.exports = { writeMeta, setSkillMetaUnlocked, setSkillMeta, toBoolean, skillDir, requireSkillDir };
