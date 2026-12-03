const { store, path } = require("./00-requires.cjs");
const { fsp, skillError, PREVIEW_MAX_CHARS, normalizeCode } = require("./fsp.cjs");
const { quarantineJobDir, lstatOrNull, assertInsideRoot } = require("./require-user-data.cjs");


/**
 * Target folder name: frontmatter name → last subpath segment → repo name.
 * Only values that survive `slugifySlug` are used.
 */
function chooseSlug({ frontmatterName, subpath, repoName }) {
  const lastSegment = subpath ? subpath.split("/").filter(Boolean).pop() : "";
  for (const candidate of [frontmatterName, lastSegment, repoName]) {
    const slug = store.slugifySlug(candidate);
    if (slug) return slug;
  }
  return "";
}


/* ------------------------------------------------------------- quarantine */

/** Quarantine layout: `<ud>/skills-quarantine/<jobId>/<slug>` (M8). */
async function prepareQuarantine(job) {
  job.jobDir = quarantineJobDir(job.userDataPath, job.jobId);
  // A stale folder with the same id must not leak into this run.
  await fsp.rm(job.jobDir, { recursive: true, force: true }).catch(() => undefined);
  await fsp.mkdir(job.jobDir, { recursive: true });
  const stats = await lstatOrNull(job.jobDir);
  if (!stats || !stats.isDirectory()) {
    throw skillError("IO_ERROR", "Не удалось создать папку карантина", {
      field: "jobDir",
      value: job.jobDir,
    });
  }
}


/** `preview.text` is capped at 64 KiB; `totalChars` keeps the real length (A44). */
function buildPreview(text) {
  const source = typeof text === "string" ? text : "";
  const totalChars = source.length;
  const truncated = totalChars > PREVIEW_MAX_CHARS;
  let slice = truncated ? source.slice(0, PREVIEW_MAX_CHARS) : source;
  if (truncated) {
    const last = slice.charCodeAt(slice.length - 1);
    // Never leave half of a surrogate pair at the cut.
    if (last >= 0xd800 && last <= 0xdbff) slice = slice.slice(0, -1);
  }
  return { text: slice, totalChars, truncated };
}


/** `candidate.errors[]` entry in the M6/M1 shape `{code, field, value, expected}`. */
function normalizeCandidateError(entry) {
  if (entry && typeof entry === "object") {
    return {
      code: normalizeCode(entry.code, "PARSE_ERROR"),
      field: typeof entry.field === "string" ? entry.field : "",
      value: entry.value === undefined ? null : entry.value,
      expected: entry.expected === undefined ? null : entry.expected,
    };
  }
  return {
    code: "PARSE_ERROR",
    field: "frontmatter",
    value: String(entry == null ? "" : entry).slice(0, 400),
    expected: "корректный YAML frontmatter",
  };
}


/** resolve → lstat (no deref) → realpath → `startsWith(root + sep)` for one dir. */
async function resolveDirInsideRoot(rootReal, rel, details = {}) {
  const abs = path.resolve(rootReal, ...String(rel || "").split("/").filter(Boolean));
  assertInsideRoot(rootReal, abs, details);
  const stats = await lstatOrNull(abs);
  if (!stats) {
    throw skillError("NOT_FOUND", `Папка не найдена: ${rel || "."}`, {
      field: "subpath",
      value: rel || "",
    });
  }
  if (stats.isSymbolicLink()) {
    throw skillError("INVALID_PATH", `Символическая ссылка запрещена: ${rel || "."}`, {
      field: "subpath",
      value: rel || "",
      expected: "обычная папка внутри репозитория",
    });
  }
  if (!stats.isDirectory()) {
    throw skillError("INVALID_PATH", `Ожидалась папка: ${rel || "."}`, {
      field: "subpath",
      value: rel || "",
      expected: "папка",
    });
  }
  const real = await fsp.realpath(abs);
  assertInsideRoot(rootReal, real, { field: "subpath", value: rel || "" });
  return real;
}


/** Map `resolveSkillDir()` failures onto the contract codes (M6). */
function fromResolveError(resolved, subpath) {
  const value = String(subpath == null ? "" : subpath);
  if (resolved.code === "invalid-subpath") {
    return skillError("INVALID_PATH", resolved.error, { field: "subpath", value });
  }
  if (resolved.code === "multiple") {
    return skillError("CONFLICT", resolved.error, {
      field: "subpath",
      value,
      reason: "multiple-skills",
      candidates: Array.isArray(resolved.candidates) ? resolved.candidates : [],
    });
  }
  return skillError("NO_SKILL_MD", resolved.error, {
    field: "subpath",
    value,
    expected: store.SKILL_FILE,
  });
}
module.exports = { chooseSlug, prepareQuarantine, buildPreview, normalizeCandidateError, resolveDirInsideRoot, fromResolveError };
