const { path } = require("./00-requires.cjs");
const { fsp } = require("./fsp.cjs");


/**
 * Plain `http://` stays supported (local / corporate mirrors) but the clone is
 * then unauthenticated, so the caller has to surface a warning.
 */
function isInsecureHttpUrl(url) {
  return /^http:\/\//i.test(String(url || "").trim());
}


/** `https://host/owner/my-skill.git?x#y` → `my-skill` */
function extractRepoName(url) {
  const clean = String(url || "")
    .split("#")[0]
    .split("?")[0]
    .replace(/\/+$/, "");
  const parts = clean.split(/[/:]/).map((part) => part.trim()).filter(Boolean);
  const last = parts.length ? parts[parts.length - 1] : "";
  return last.replace(/\.git$/i, "");
}


/**
 * Absolute forms a subpath must never take (M10). They are checked on the raw
 * string, BEFORE any slash/prefix cleanup: `path.resolve(root, "/etc/passwd")`
 * is `/etc/passwd` (outside the root), so silently re-basing it to
 * `etc/passwd` would hide the caller's mistake instead of reporting it — and
 * `"/notes.txt"` would silently answer with a *different* file than the one the
 * caller named.
 *
 *   /etc/passwd           POSIX absolute
 *   \\server\share\x    UNC (and `//server/share/x`)
 *   C:\x, C:/x, C:x       Windows drive (absolute or drive-relative)
 *   file:///etc/passwd    URL form
 *
 * Same rules as `skillsStore.isAbsoluteInputPath()`, so both modules refuse the
 * same input.
 */
const ABSOLUTE_SUBPATH_PATTERNS = [
  /^[\\/]/, // POSIX `/…`, UNC `\\server\share`, `//server/share`
  /^[A-Za-z]:/, // Windows drive: `C:\…`, `c:/…`, drive-relative `C:x`
  /^file:/i, // `file://` URL (and the `file:/…` spellings)
];


/** @returns {boolean} true when `value` is an absolute path / file URL. */
function isAbsoluteSubpath(value) {
  const raw = typeof value === "string" ? value : String(value == null ? "" : value);
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return ABSOLUTE_SUBPATH_PATTERNS.some((pattern) => pattern.test(trimmed));
}


/**
 * Validate a user-supplied subpath: relative, no drive letters, no `..`.
 * An absolute path (or `file://` URL) is refused — M10: a subpath is always
 * relative to the repository root and never re-based from an absolute one.
 */
function safeSubpath(value) {
  if (isAbsoluteSubpath(value)) {
    return {
      ok: false,
      error: `Недопустимый subpath: абсолютный путь не может быть subpath репозитория: ${value}`,
    };
  }
  const raw = String(value == null ? "" : value)
    .replace(/\\/g, "/")
    .trim()
    .replace(/^\.\/+/, "")
    .replace(/\/+$/, "");
  if (!raw) return { ok: true, rel: "" };
  if (/[\u0000-\u001f]/.test(raw) || /^[A-Za-z]:/.test(raw)) {
    return { ok: false, error: `Недопустимый subpath: ${value}` };
  }
  const normalized = path.posix.normalize(raw);
  if (normalized === ".") {
    // "a/b/../.." collapses to the root itself: an explicit `..` walk is never a valid subpath.
    if (raw.split("/").includes("..")) {
      return { ok: false, error: `subpath выходит за пределы репозитория: ${value}` };
    }
    return { ok: true, rel: "" };
  }
  if (normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) {
    return { ok: false, error: `subpath выходит за пределы репозитория: ${value}` };
  }
  return { ok: true, rel: normalized };
}


async function statOrNull(target) {
  try {
    return await fsp.stat(target);
  } catch {
    return null;
  }
}


/** Folders that never contain a skill and are expensive to walk. */
const SKIP_DIRECTORIES = new Set([".git", "node_modules", ".hg", ".svn", "vendor", "target", "dist", "build"]);
module.exports = { isInsecureHttpUrl, extractRepoName, ABSOLUTE_SUBPATH_PATTERNS, isAbsoluteSubpath, safeSubpath, statOrNull, SKIP_DIRECTORIES };
