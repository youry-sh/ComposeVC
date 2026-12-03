/**
 * Disk-backed skills store.
 *
 * Layout (stable contract, shared with the renderer and the installer):
 *
 *   <userData>/skills/                     ← skillsRoot()
 *     skills.json                          ← meta index v2 (enabled / source /
 *                                            contentHash / lastCheckedAt / kind)
 *     skills.json.bak-v1                   ← the pre-migration v1 file, once
 *     skills.json.corrupt                  ← unparsable index, kept for rescue
 *     <slug>/SKILL.md                      ← one skill per folder
 *     <slug>/agents|references|scripts|assets/…   (optional content)
 *
 * Rules implemented here:
 *   • the folder name is the slug — rule owned by `skillsCore.cjs`;
 *   • SKILL.md is mandatory; a folder without it is listed but `valid:false`;
 *   • frontmatter.name must equal the slug, otherwise `valid:false` + typed
 *     errors (the skill still stays in the list so the user can see/remove it);
 *   • description is capped at 1024 chars;
 *   • `skills.json` is written atomically (tmp + fsync + rename) so a crash
 *     can never leave a half-written index; ENOENT ⇒ empty state; a v1 index
 *     is migrated to v2 once (backup, defaults, atomic write); unparsable JSON
 *     is renamed to `skills.json.corrupt` and an empty v2 index is created;
 *   • an index of an unknown version is opened READ-ONLY: nothing is written,
 *     every mutation refuses with `READ_ONLY` and reconcile returns an empty
 *     report;
 *   • every read-modify-write of the index runs inside one per-file critical
 *     section (see `withIndexLockKey`), so migration, corruption rescue,
 *     reconcile and toggles cannot interleave;
 *   • every path taken from the renderer is validated to stay inside the
 *     skill folder: absolute paths (`/x`, `C:\x`, UNC, `file://…`) are refused
 *     outright with `invalid-path`, relative ones are checked lexically and
 *     again on realpath (symlink escapes, M10).
 *
 * Errors are thrown as `Error` objects carrying a stable `.code`
 * (`not-found`, `invalid-slug`, `invalid-path`, `is-directory`, …) so the IPC
 * layer can turn them into `{ ok:false, code, error }` instead of leaking a
 * raw stack trace. The store is synchronous on purpose: all callers are IPC
 * handlers that `await` the value anyway, and a synchronous read-modify-write
 * cannot interleave with itself inside one process.
 */
const p01 = require("./store/store-version.cjs");
const p02 = require("./store/format-bytes.cjs");
const p03 = require("./store/normalize-subpath.cjs");
const p04 = require("./store/write-file-atomic-sync.cjs");
const p05 = require("./store/migrate-index-file.cjs");
const p06 = require("./store/write-meta.cjs");
const p07 = require("./store/directory-size.cjs");
const p08 = require("./store/build-summary.cjs");
const p09 = require("./store/list-skills-unlocked.cjs");
const p10 = require("./store/get-skill.cjs");
const p11 = require("./store/read-skill-file.cjs");
const p12 = require("./store/build-dir-node.cjs");
const p13 = require("./store/remove-skill-unlocked.cjs");
const p14 = require("./store/reconcile.cjs");
const { MAX_SLUG_CHARS, MAX_DESCRIPTION_CHARS, isValidSlug } = require("./store/00-requires.cjs");
module.exports = {
  STORE_VERSION: p01.STORE_VERSION,
  SKILL_FILE: p01.SKILL_FILE,
  META_FILE: p01.META_FILE,
  MAX_SLUG_CHARS,
  MAX_DESCRIPTION_CHARS,
  MAX_TREE_DEPTH: p01.MAX_TREE_DEPTH,
  MAX_TREE_NODES: p01.MAX_TREE_NODES,
  requireUserDataPath: p01.requireUserDataPath,
  skillsRoot: p01.skillsRoot,
  skillsMetaPath: p01.skillsMetaPath,
  isValidSlug,
  slugifySlug: p01.slugifySlug,
  requireSlug: p01.requireSlug,
  skillDir: p06.skillDir,
  listSkills: p09.listSkills,
  getSnapshot: p09.getSnapshot,
  getSkill: p10.getSkill,
  readSkillFile: p11.readSkillFile,
  skillTree: p12.skillTree,
  setEnabled: p12.setEnabled,
  removeSkill: p13.removeSkill,
  reconcile: p14.reconcile,
  readMeta: p05.readMeta,
  writeMeta: p06.writeMeta,
  setSkillMeta: p06.setSkillMeta,
  normalizeMetaEntry: p03.normalizeMetaEntry,
  normalizeMeta: p03.normalizeMeta,
  directorySize: p07.directorySize,
  formatBytes: p02.formatBytes,
  toBoolean: p06.toBoolean,
};
