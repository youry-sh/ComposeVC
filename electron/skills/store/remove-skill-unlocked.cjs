const { fs, path } = require("./00-requires.cjs");
const { requireSlug, skillsMetaPath, createError, META_FILE } = require("./store-version.cjs");
const { hasOwn, withIndexLock } = require("./format-bytes.cjs");
const { persistIndex } = require("./write-file-atomic-sync.cjs");
const { ensureWritable, readIndexFile } = require("./migrate-index-file.cjs");
const { skillDir } = require("./write-meta.cjs");


/** Delete a skill folder (and its meta entry). Throws `not-found` if absent. */
function removeSkillUnlocked(userDataPath, slug) {
  const safe = requireSlug(slug);
  const metaFile = skillsMetaPath(userDataPath);
  const meta = ensureWritable(readIndexFile(metaFile));
  const dir = skillDir(userDataPath, safe);
  let stats;
  try {
    stats = fs.lstatSync(dir);
  } catch (error) {
    if (error?.code === "ENOENT") throw createError(`Скил "${safe}" не найден`, "not-found");
    throw createError(`Не удалось удалить скил "${safe}": ${error?.message || error}`, "fs-error");
  }
  if (stats.isSymbolicLink()) {
    // Never follow a link out of the skills folder — drop the link only.
    fs.unlinkSync(dir);
  } else if (stats.isDirectory()) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } else {
    throw createError(`Скил "${safe}" не найден`, "not-found");
  }

  if (hasOwn(meta.entries, safe)) {
    delete meta.entries[safe];
    persistIndex(metaFile, meta);
  }
  return { removed: true, slug: safe };
}


function removeSkill(userDataPath, slug) {
  return withIndexLock(userDataPath, () => removeSkillUnlocked(userDataPath, slug));
}


/* -------------------------------------------------------------- reconcile */

/**
 * Folder passed to reconcile: the skills root, or a userData folder (then
 * `<dir>/skills`). Falls back to the root recorded in the snapshot, then to
 * the parent of the first skill folder.
 */
function resolveSkillsRootForReconcile(dir, snapshot) {
  const explicit = typeof dir === "string" ? dir.trim() : "";
  if (explicit) {
    const abs = path.resolve(explicit);
    if (path.basename(abs) === "skills") return abs;
    if (fs.existsSync(path.join(abs, META_FILE))) return abs;
    return path.join(abs, "skills");
  }
  if (snapshot && typeof snapshot.root === "string" && snapshot.root.trim()) {
    return path.resolve(snapshot.root);
  }
  if (snapshot && Array.isArray(snapshot.skills)) {
    const first = snapshot.skills.find(
      (item) => item && typeof item.dir === "string" && item.dir.trim()
    );
    if (first) return path.dirname(path.resolve(first.dir));
  }
  return "";
}


/** Newest of the folder mtime and the SKILL.md mtime (0 when unreadable). */
function newestContentMtimeMs(dir, skillFile) {
  let newest = 0;
  for (const target of [dir, skillFile]) {
    try {
      newest = Math.max(newest, fs.lstatSync(target).mtimeMs);
    } catch {
      /* a missing half is not a change signal on its own */
    }
  }
  return newest;
}
module.exports = { removeSkillUnlocked, removeSkill, resolveSkillsRootForReconcile, newestContentMtimeMs };
