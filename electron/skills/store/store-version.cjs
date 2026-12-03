const { LIMITS, path, MAX_SLUG_CHARS, isValidSlug } = require("./00-requires.cjs");


/** Index schema version written by this module (M5/D4). */
const STORE_VERSION = 2;

const SKILL_FILE = "SKILL.md";

const META_FILE = "skills.json";

/** Pre-migration copy of `skills.json`, created once and never overwritten. */
const META_BACKUP_SUFFIX = ".bak-v1";

/** Unparsable `skills.json` is moved here — never deleted. */
const META_CORRUPT_SUFFIX = ".corrupt";

/** `readOnlyReason` values; only the first one is part of the v1 contract (D4). */
const READ_ONLY_UNKNOWN_VERSION = "unknown-version";

const READ_ONLY_UNREADABLE_INDEX = "index-unreadable";

const CONTENT_HASH_RE = /^[0-9a-f]{64}$/;

const INSTALL_KINDS = new Set(["git", "folder"]);


const MAX_SKILL_MD_BYTES = LIMITS.fileBytes;

const MAX_FILE_READ_BYTES = LIMITS.fileBytes;

const MAX_TREE_DEPTH = LIMITS.treeDepth;

const MAX_TREE_NODES = LIMITS.treeNodes;

const MAX_SIZE_ENTRIES = 50_000;


function createError(message, code) {
  const error = new Error(message);
  if (code) error.code = code;
  return error;
}


function requireUserDataPath(userDataPath) {
  const value = typeof userDataPath === "string" ? userDataPath.trim() : "";
  if (!value) throw createError("Skills требуют Electron userDataPath", "invalid-input");
  return path.resolve(value);
}


/** `<userData>/skills` — the only folder this module ever writes into. */
function skillsRoot(userDataPath) {
  return path.join(requireUserDataPath(userDataPath), "skills");
}


function skillsMetaPath(userDataPath) {
  return path.join(skillsRoot(userDataPath), META_FILE);
}


/**
 * `My Skill!` → `my-skill`. Never returns something that fails isValidSlug:
 * the result is stripped of leading/trailing dashes and cut to 64 chars.
 */
function slugifySlug(value) {
  const text = String(value == null ? "" : value)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  const slug = text
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, MAX_SLUG_CHARS)
    .replace(/-+$/, "");
  return isValidSlug(slug) ? slug : "";
}


function requireSlug(value) {
  const slug = typeof value === "string" ? value.trim() : "";
  if (!slug) throw createError("Не указан slug скила", "invalid-slug");
  if (!isValidSlug(slug)) {
    throw createError(
      `Недопустимый slug скила: "${slug}". Разрешены a-z, 0-9 и дефис, до ${MAX_SLUG_CHARS} символов.`,
      "invalid-slug"
    );
  }
  return slug;
}


function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}


/**
 * Does a renderer-supplied relative path actually name an absolute location?
 *
 * Checked on the RAW string — before backslashes are folded and before any
 * leading slash would be stripped. The distinction matters: `path.resolve(dir,
 * "/etc/passwd")` is `/etc/passwd` (outside, so containment catches it), while
 * `"/notes.txt"` looks like a plain file name after the strip and would silently
 * answer with a *different* file than the caller named. Both are the same caller
 * mistake and both are refused with `invalid-path` (M10):
 *
 *   /etc/passwd            POSIX absolute
 *   \\server\share\x     UNC (and `//server/share/x` once slashes are folded)
 *   C:\x, C:/x, C:x        Windows drive (absolute or drive-relative)
 *   file:///etc/passwd     URL form
 */
function isAbsoluteInputPath(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return false;
  if (/^file:/i.test(text)) return true;
  if (text.startsWith("/") || text.startsWith("\\")) return true;
  return /^[a-zA-Z]:/.test(text);
}
module.exports = { STORE_VERSION, SKILL_FILE, META_FILE, META_BACKUP_SUFFIX, META_CORRUPT_SUFFIX, READ_ONLY_UNKNOWN_VERSION, READ_ONLY_UNREADABLE_INDEX, CONTENT_HASH_RE, INSTALL_KINDS, MAX_SKILL_MD_BYTES, MAX_FILE_READ_BYTES, MAX_TREE_DEPTH, MAX_TREE_NODES, MAX_SIZE_ENTRIES, createError, requireUserDataPath, skillsRoot, skillsMetaPath, slugifySlug, requireSlug, isInside, isAbsoluteInputPath };
