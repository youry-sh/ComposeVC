const { path, fs, parseSkillMarkdown } = require("./00-requires.cjs");
const { requireSlug, skillsMetaPath, SKILL_FILE, createError } = require("./store-version.cjs");
const { withIndexLock } = require("./format-bytes.cjs");
const { readIndexFile } = require("./migrate-index-file.cjs");
const { requireSkillDir } = require("./write-meta.cjs");
const { buildSummary } = require("./build-summary.cjs");


/**
 * One skill with its full Markdown, parsed frontmatter and body.
 * Throws `not-found` when the folder or SKILL.md is missing.
 */
function getSkill(userDataPath, slug) {
  return withIndexLock(userDataPath, () => {
    const safe = requireSlug(slug);
    const dir = requireSkillDir(userDataPath, safe);
    const meta = readIndexFile(skillsMetaPath(userDataPath));
    const summary = buildSummary(userDataPath, safe, meta.entries[safe]);
    const skillFile = path.join(dir, SKILL_FILE);
    let markdown;
    try {
      markdown = fs.readFileSync(skillFile, "utf8");
    } catch (error) {
      if (error?.code === "ENOENT") {
        throw createError(`SKILL.md не найден в скиле "${safe}"`, "not-found");
      }
      throw createError(
        `Не удалось прочитать SKILL.md скила "${safe}": ${error?.message || error}`,
        "fs-error"
      );
    }
    const parsed = parseSkillMarkdown(markdown);
    return {
      slug: safe,
      summary,
      markdown,
      frontmatter: parsed.frontmatter,
      body: parsed.body,
      errors: parsed.errors,
    };
  });
}


function readUpTo(filePath, limit) {
  const fd = fs.openSync(filePath, "r");
  try {
    const buffer = Buffer.alloc(limit);
    const read = fs.readSync(fd, buffer, 0, limit, 0);
    return buffer.subarray(0, read);
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      /* ignore */
    }
  }
}


function looksBinary(buffer) {
  const limit = Math.min(buffer.length, 8000);
  for (let i = 0; i < limit; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}
module.exports = { getSkill, readUpTo, looksBinary };
