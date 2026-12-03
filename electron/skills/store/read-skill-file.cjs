const { path, fs } = require("./00-requires.cjs");
const { requireSlug, isAbsoluteInputPath, createError, isInside, MAX_FILE_READ_BYTES } = require("./store-version.cjs");
const { requireSkillDir } = require("./write-meta.cjs");
const { readUpTo, looksBinary } = require("./get-skill.cjs");


/**
 * Read one file inside a skill folder.
 *
 * The caller always sends a path RELATIVE to the skill folder. Anything that
 * looks absolute — POSIX `/x`, Windows `C:\x` / `C:x`, UNC `\\server\share`,
 * `file://…` — is refused with `invalid-path` BEFORE any normalization: the
 * leading-slash strip below would otherwise re-base `/notes.txt` into the skill
 * folder and answer with a different file than the caller asked for (M10).
 *
 * The normalized relative path is then resolved and checked twice: lexically
 * against `<root>/<slug>` (no `..`, no escape) and again on `realpath`, so a
 * relative path like `../../skills.json` and a symlink pointing outside the
 * folder are both rejected.
 */
function readSkillFile(userDataPath, slug, relPath) {
  const safe = requireSlug(slug);
  const dir = requireSkillDir(userDataPath, safe);

  const rawInput = typeof relPath === "string" ? relPath.trim() : "";
  // Absolute path ⇒ caller bug, not a file name. Refused before the slash
  // folding / `./` stripping below can make it look relative.
  if (isAbsoluteInputPath(rawInput)) {
    throw createError(`Недопустимый путь файла: ${rawInput}`, "invalid-path");
  }
  const rawRel = rawInput.replace(/\\/g, "/");
  // A leading `./` is harmless and accepted (`./notes.txt`); a leading `/` can
  // no longer reach this line — `isAbsoluteInputPath` above already refused it.
  const cleaned = rawRel.replace(/^\.\/+/, "");
  if (!cleaned) throw createError("Не указан файл скила", "invalid-path");
  if (/[\u0000-\u001f]/.test(cleaned)) throw createError("Недопустимый путь файла", "invalid-path");
  if (/^[a-zA-Z]:/.test(cleaned)) throw createError("Недопустимый путь файла", "invalid-path");
  const normalized = path.posix.normalize(cleaned);
  if (normalized === "." || normalized === ".." || normalized.startsWith("../") || normalized.startsWith("/")) {
    throw createError(`Файл вне папки скила: ${rawRel}`, "invalid-path");
  }

  const abs = path.resolve(dir, ...normalized.split("/"));
  if (!isInside(dir, abs)) throw createError(`Файл вне папки скила: ${rawRel}`, "invalid-path");

  let realDir = dir;
  try {
    realDir = fs.realpathSync(dir);
  } catch {
    /* requireSkillDir already proved the folder exists */
  }
  let targetReal;
  try {
    targetReal = fs.realpathSync(abs);
  } catch (error) {
    if (error?.code === "ENOENT") throw createError(`Файл "${normalized}" не найден`, "not-found");
    throw createError(`Не удалось прочитать файл "${normalized}": ${error?.message || error}`, "fs-error");
  }
  if (!isInside(realDir, targetReal)) {
    throw createError(`Файл вне папки скила: ${normalized}`, "invalid-path");
  }

  let stats;
  try {
    stats = fs.statSync(targetReal);
  } catch (error) {
    throw createError(`Не удалось прочитать файл "${normalized}": ${error?.message || error}`, "fs-error");
  }
  if (stats.isDirectory()) throw createError(`"${normalized}" — папка, а не файл`, "is-directory");
  if (!stats.isFile()) throw createError(`"${normalized}" не является обычным файлом`, "invalid-type");

  const truncated = stats.size > MAX_FILE_READ_BYTES;
  const buffer = readUpTo(targetReal, MAX_FILE_READ_BYTES);
  const binary = looksBinary(buffer);
  return {
    slug: safe,
    relPath: normalized,
    path: targetReal,
    content: binary ? "" : buffer.toString("utf8"),
    size: stats.size,
    binary,
    truncated,
  };
}


function sortEntries(a, b) {
  const aDir = a.isDirectory() ? 0 : 1;
  const bDir = b.isDirectory() ? 0 : 1;
  if (aDir !== bDir) return aDir - bDir;
  return a.name.localeCompare(b.name);
}
module.exports = { readSkillFile, sortEntries };
