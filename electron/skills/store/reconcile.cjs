const { path, fs, isValidSlug, hashContent } = require("./00-requires.cjs");
const { createError, META_FILE, SKILL_FILE, MAX_SKILL_MD_BYTES } = require("./store-version.cjs");
const { withIndexLockKey, hasOwn } = require("./format-bytes.cjs");
const { persistIndex } = require("./write-file-atomic-sync.cjs");
const { readIndexFile } = require("./migrate-index-file.cjs");
const { compareCodePoints } = require("./build-summary.cjs");
const { resolveSkillsRootForReconcile, newestContentMtimeMs } = require("./remove-skill-unlocked.cjs");


/**
 * Reconcile the index with the folders on disk (M5).
 *
 *   missing — an entry whose folder is gone;
 *   hidden  — a valid folder with no entry (never auto-added);
 *   changed — an entry whose SKILL.md content hash differs from the index.
 *
 * Only `contentHash` / `lastCheckedAt` are ever written. `enabled`, the entry
 * set and the folder set stay untouched — no automatic orphan cleanup, no
 * automatic adoption (that is `skills:addToIndex` / `skills:removeRecord`).
 *
 * A folder is re-hashed only when its mtime (or SKILL.md's — a content edit
 * does not touch the parent folder mtime) is newer than `lastCheckedAt`, so a
 * reconcile pass over 300 skills reads the files whose mtime actually moved.
 *
 * Read-only index ⇒ `{missing:[],hidden:[],changed:[]}`, nothing written.
 * A write failure is reported as `warning` instead of losing the report; the
 * hashes are simply recomputed on the next pass.
 *
 * @param {{readOnly?:boolean, skills?:Array<object>, root?:string}} snapshot
 * @param {string} dir skills root or userData folder
 * @returns {{missing:string[], hidden:string[], changed:string[], warning?:object}}
 */
function reconcile(snapshot, dir) {
  const root = resolveSkillsRootForReconcile(dir, snapshot);
  if (!root) {
    throw createError("Не удалось определить папку скилов для reconcile", "invalid-input");
  }
  const metaFile = path.join(root, META_FILE);

  return withIndexLockKey(metaFile, () => {
    const report = { missing: [], hidden: [], changed: [] };
    const meta = readIndexFile(metaFile);
    // Unknown index version: the file must not be rewritten at all (D4/A42).
    if (meta.readOnly === true) return report;

    const entries = meta.entries;

    let dirents = [];
    try {
      dirents = fs.readdirSync(root, { withFileTypes: true });
    } catch (error) {
      if (error?.code !== "ENOENT") {
        throw createError(
          `Не удалось прочитать папку скилов: ${error?.message || error}`,
          error?.code === "EACCES" ? "invalid-permissions" : "fs-error"
        );
      }
      dirents = [];
    }

    const onDisk = new Set();
    for (const dirent of dirents) {
      if (!dirent.isDirectory()) continue;
      if (!isValidSlug(dirent.name)) continue;
      onDisk.add(dirent.name);
    }

    for (const slug of Object.keys(entries)) {
      if (!onDisk.has(slug)) report.missing.push(slug);
    }
    for (const slug of onDisk) {
      if (!hasOwn(entries, slug)) report.hidden.push(slug);
    }

    const checkedAt = new Date().toISOString();
    let dirty = false;

    for (const slug of Object.keys(entries)) {
      if (!onDisk.has(slug)) continue;
      const entry = entries[slug];
      const skillDirPath = path.join(root, slug);
      const skillFile = path.join(skillDirPath, SKILL_FILE);

      let skillStats;
      try {
        skillStats = fs.lstatSync(skillFile);
      } catch {
        continue; // no SKILL.md ⇒ nothing to hash; the entry stays as it is
      }
      if (!skillStats.isFile() || skillStats.size > MAX_SKILL_MD_BYTES) continue;

      const newest = newestContentMtimeMs(skillDirPath, skillFile);
      const lastCheckedMs = Date.parse(entry.lastCheckedAt || "");
      // `floor`: an ISO timestamp keeps whole milliseconds while `mtimeMs` is a
      // float — without it every pass would re-hash a file that did not change.
      if (Number.isFinite(lastCheckedMs) && Math.floor(newest) <= lastCheckedMs) continue;

      let markdown;
      try {
        markdown = fs.readFileSync(skillFile, "utf8");
      } catch {
        continue; // unreadable file: reported by listSkills, not by reconcile
      }
      const hash = hashContent(markdown);
      entry.lastCheckedAt = checkedAt;
      dirty = true;
      if (!entry.contentHash) {
        // First observation: adopting the current bytes is not a "change".
        entry.contentHash = hash;
        continue;
      }
      if (hash !== entry.contentHash) {
        entry.contentHash = hash;
        report.changed.push(slug);
      }
    }

    if (dirty) {
      try {
        persistIndex(metaFile, meta);
      } catch (error) {
        report.warning = {
          code: error?.code || "meta-write-failed",
          message: `Не удалось записать ${META_FILE} после reconcile: ${error?.message || error}`,
        };
      }
    }

    report.missing.sort(compareCodePoints);
    report.hidden.sort(compareCodePoints);
    report.changed.sort(compareCodePoints);
    return report;
  });
}
module.exports = { reconcile };
