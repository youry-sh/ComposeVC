const { fs, isValidSlug, emptyFrontmatter, path } = require("./00-requires.cjs");
const { skillsRoot, skillsMetaPath, createError, STORE_VERSION } = require("./store-version.cjs");
const { withIndexLock, hasOwn } = require("./format-bytes.cjs");
const { readIndexFile } = require("./migrate-index-file.cjs");
const { buildSummary, compareCodePoints } = require("./build-summary.cjs");


/**
 * List every skill folder found on disk merged with `skills.json`.
 * Folders with an invalid name are ignored (they cannot be addressed by the
 * API); folders without SKILL.md stay in the list as `valid:false`.
 *
 * Order is by slug, codePoint — the renderer re-sorts by name for display.
 *
 * @returns {{ skills: Array<object>, version:number, readOnly:boolean, notice?:object }}
 */
function listSkillsUnlocked(userDataPath, providedMeta) {
  const root = skillsRoot(userDataPath);
  const meta = providedMeta || readIndexFile(skillsMetaPath(userDataPath));
  let dirents;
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

  const skills = [];
  for (const dirent of dirents) {
    if (!dirent.isDirectory()) continue;
    const slug = dirent.name;
    if (!isValidSlug(slug)) continue;
    try {
      skills.push(buildSummary(userDataPath, slug, meta.entries[slug]));
    } catch (error) {
      const entry = meta.entries[slug];
      skills.push({
        slug,
        name: slug,
        description: "",
        enabled: entry ? entry.enabled !== false : true,
        valid: false,
        errors: [
          { code: "IO_ERROR", field: "folder", value: String(error?.message || error), expected: null },
        ],
        frontmatter: emptyFrontmatter(),
        dir: path.join(root, slug),
        error: `Не удалось прочитать скил: ${error?.message || error}`,
        sizeBytes: 0,
      });
    }
  }

  skills.sort((a, b) => compareCodePoints(a.slug, b.slug));

  const result = { skills, version: STORE_VERSION, readOnly: meta.readOnly === true };
  if (meta.readOnly) result.readOnlyReason = meta.readOnlyReason;
  if (meta.notice) result.notice = meta.notice;
  return result;
}


function listSkills(userDataPath) {
  return withIndexLock(userDataPath, () => listSkillsUnlocked(userDataPath));
}


/**
 * Snapshot contract shared with `catalog.cjs` (D5):
 *
 *   {version, readOnly, root, entries, skills:[{slug, name, description,
 *    enabled, valid, errors, frontmatter, dir}]}
 *
 * `entries` is the normalized index (v2 fields included), `skills` is one
 * summary per folder on disk. Extra summary fields (`sourceUrl`, `installedAt`,
 * `sizeBytes`, `error`) are additive and harmless for the catalogue builders.
 */
function getSnapshot(userDataPath) {
  return withIndexLock(userDataPath, () => {
    const root = skillsRoot(userDataPath);
    const metaFile = skillsMetaPath(userDataPath);
    const meta = readIndexFile(metaFile);
    const listed = listSkillsUnlocked(userDataPath, meta);
    const snapshot = {
      version: STORE_VERSION,
      readOnly: meta.readOnly === true,
      root,
      entries: meta.entries,
      skills: listed.skills,
    };
    if (snapshot.readOnly) snapshot.readOnlyReason = meta.readOnlyReason;
    if (hasOwn(meta, "indexVersion")) snapshot.indexVersion = meta.indexVersion;
    // `readIndexFile` already took the one-per-session corrupt notice.
    if (meta.notice) snapshot.notice = meta.notice;
    return snapshot;
  });
}
module.exports = { listSkillsUnlocked, listSkills, getSnapshot };
