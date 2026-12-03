const { path, emptyFrontmatter, fs, parseSkillMarkdown, validateSkill, MAX_NAME_CHARS, MAX_DESCRIPTION_CHARS } = require("./00-requires.cjs");
const { skillsRoot, SKILL_FILE, MAX_SKILL_MD_BYTES } = require("./store-version.cjs");
const { formatBytes } = require("./format-bytes.cjs");
const { directorySize, describeValidationError } = require("./directory-size.cjs");


/**
 * One skill summary: what is on disk + what `skills.json` says + typed errors.
 *
 * `error` (string) is kept for the existing renderer; `errors` (typed, M6) and
 * `frontmatter` / `dir` are additive and feed the v2 snapshot (D5).
 */
function buildSummary(userDataPath, slug, metaEntry) {
  const dir = path.join(skillsRoot(userDataPath), slug);
  const summary = {
    slug,
    name: slug,
    description: "",
    enabled: metaEntry ? metaEntry.enabled !== false : true,
    valid: false,
    errors: [],
    frontmatter: emptyFrontmatter(),
    dir,
    sizeBytes: directorySize(dir),
  };
  if (metaEntry && metaEntry.sourceUrl) summary.sourceUrl = metaEntry.sourceUrl;
  if (metaEntry && metaEntry.installedAt) summary.installedAt = metaEntry.installedAt;

  const skillFile = path.join(dir, SKILL_FILE);
  let stats;
  try {
    stats = fs.lstatSync(skillFile);
  } catch (error) {
    summary.errors = [
      {
        code: "NO_SKILL_MD",
        field: "file",
        value: error?.code === "ENOENT" ? null : String(error?.message || error),
        expected: SKILL_FILE,
      },
    ];
    summary.error =
      error?.code === "ENOENT"
        ? "SKILL.md не найден"
        : `SKILL.md недоступен: ${error?.message || error}`;
    return summary;
  }
  if (!stats.isFile()) {
    summary.errors = [
      { code: "NO_SKILL_MD", field: "file", value: SKILL_FILE, expected: "a regular file" },
    ];
    summary.error = "SKILL.md не является обычным файлом";
    return summary;
  }
  if (stats.size > MAX_SKILL_MD_BYTES) {
    summary.errors = [
      { code: "TOO_BIG", field: "file", value: stats.size, expected: MAX_SKILL_MD_BYTES },
    ];
    summary.error = `SKILL.md слишком большой (${formatBytes(stats.size)}), максимум ${formatBytes(MAX_SKILL_MD_BYTES)}`;
    return summary;
  }

  let markdown;
  try {
    markdown = fs.readFileSync(skillFile, "utf8");
  } catch (error) {
    summary.errors = [
      { code: "IO_ERROR", field: "file", value: String(error?.message || error), expected: null },
    ];
    summary.error = `Не удалось прочитать SKILL.md: ${error?.message || error}`;
    return summary;
  }

  const parsed = parseSkillMarkdown(markdown);
  const issues = [];
  const messages = [];

  // Parser problems are structural: the frontmatter could not be understood.
  for (const message of parsed.errors) {
    issues.push({ code: "PARSE_ERROR", field: "frontmatter", value: message, expected: null });
    messages.push(message);
  }
  // Contract problems are typed (NAME_MISMATCH / INVALID_DESCRIPTION / INVALID_SLUG).
  const validation = validateSkill({ slug, frontmatter: parsed.frontmatter });
  for (const issue of validation.errors) {
    issues.push(issue);
    messages.push(describeValidationError(issue, slug));
  }

  summary.frontmatter = parsed.frontmatter;
  summary.name = parsed.frontmatter.name ? parsed.frontmatter.name.slice(0, MAX_NAME_CHARS) : slug;
  summary.description = parsed.frontmatter.description.slice(0, MAX_DESCRIPTION_CHARS);
  summary.errors = issues;
  summary.valid = issues.length === 0;
  if (issues.length) summary.error = messages.join("; ");
  return summary;
}


/* ------------------------------------------------------------------- API */

/**
 * Deterministic codePoint order. `localeCompare` would make the backend order
 * depend on the OS locale, so it is not used here (D1/M2).
 */
function compareCodePoints(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
module.exports = { buildSummary, compareCodePoints };
