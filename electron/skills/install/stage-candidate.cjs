const { path, store } = require("./00-requires.cjs");
const { skillError, MAX_FILE_BYTES, MAX_SKILL_BYTES, cancelledError, fsp } = require("./fsp.cjs");
const { realDirOrThrow, lstatOrNull, assertInsideRoot } = require("./require-user-data.cjs");
const { loadCore, moveDirectory } = require("./move-directory.cjs");
const { acquireSlugLock } = require("./acquire-slug-lock.cjs");
const { resolveSkillDir, computeSize } = require("./find-skill-candidates.cjs");
const { fromResolveError, resolveDirInsideRoot, chooseSlug, normalizeCandidateError, buildPreview } = require("./choose-slug.cjs");


/**
 * Shared tail of prepare() and importFolder(): pick the skill folder, enforce
 * the path / 2 MB / 100 MB rules, validate through `skillsCore`, move the skill
 * to `<quarantine>/<jobId>/<slug>` and build `{candidate, preview}`.
 *
 * A candidate that fails validation is still returned (`valid:false` + errors);
 * only structural problems throw.
 */
async function stageCandidate({ job, repoDir, subpath, requireRootSkill }) {
  const repoRootReal = await realDirOrThrow(repoDir, "Папка навыка не найдена");

  let rel = "";
  if (requireRootSkill) {
    const rootMd = await lstatOrNull(path.join(repoRootReal, store.SKILL_FILE));
    if (!rootMd || !rootMd.isFile()) {
      throw skillError("NO_SKILL_MD", `В выбранной папке нет ${store.SKILL_FILE} в корне`, {
        field: "path",
        value: repoRootReal,
        expected: store.SKILL_FILE,
      });
    }
  } else {
    const resolved = await resolveSkillDir(repoRootReal, subpath);
    if (!resolved.ok) throw fromResolveError(resolved, subpath);
    rel = resolved.rel || "";
  }

  const skillReal = rel
    ? await resolveDirInsideRoot(repoRootReal, rel, { field: "subpath", value: rel })
    : repoRootReal;
  assertInsideRoot(repoRootReal, skillReal, { field: "subpath", value: rel });

  const mdPath = path.join(skillReal, store.SKILL_FILE);
  const mdStats = await lstatOrNull(mdPath);
  if (!mdStats) {
    throw skillError("NO_SKILL_MD", `${store.SKILL_FILE} не найден в папке навыка`, {
      field: "path",
      value: rel || ".",
      expected: store.SKILL_FILE,
    });
  }
  if (mdStats.isSymbolicLink() || !mdStats.isFile()) {
    throw skillError("INVALID_PATH", `${store.SKILL_FILE} должен быть обычным файлом`, {
      field: "path",
      value: `${rel ? `${rel}/` : ""}${store.SKILL_FILE}`,
      expected: "обычный файл",
    });
  }
  if (mdStats.size > MAX_FILE_BYTES) {
    throw skillError("TOO_BIG", `${store.SKILL_FILE} больше ${store.formatBytes(MAX_FILE_BYTES)}`, {
      field: "SKILL.md",
      value: mdStats.size,
      expected: MAX_FILE_BYTES,
    });
  }

  const sizeBytes = await computeSize(skillReal);
  if (sizeBytes > MAX_SKILL_BYTES) {
    throw skillError(
      "TOO_BIG",
      `Навык больше ${store.formatBytes(MAX_SKILL_BYTES)}: ${store.formatBytes(sizeBytes)}`,
      { field: "size", value: sizeBytes, expected: MAX_SKILL_BYTES }
    );
  }
  if (job.cancelled) throw cancelledError();

  let markdown;
  try {
    markdown = await fsp.readFile(mdPath, "utf8");
  } catch (error) {
    throw skillError("IO_ERROR", `Не удалось прочитать ${store.SKILL_FILE}: ${error?.message || error}`, {
      field: "path",
      value: mdPath,
    });
  }

  const core = loadCore();
  const parsed = core.parseSkillMarkdown(markdown) || { frontmatter: {}, body: "", errors: [] };
  const frontmatter =
    parsed.frontmatter && typeof parsed.frontmatter === "object" ? parsed.frontmatter : {};

  const slug = chooseSlug({
    frontmatterName: frontmatter.name,
    subpath: rel,
    repoName: job.repoName,
  });
  if (!slug || !core.isValidSlug(slug)) {
    throw skillError(
      "INVALID_SLUG",
      "Не удалось получить slug: в frontmatter нет валидного name, а имя папки/репозитория не подходит",
      {
        field: "name",
        value: String(frontmatter.name == null ? "" : frontmatter.name),
        expected: "a-z, 0-9 и дефис, до 64 символов",
      }
    );
  }

  let validation;
  try {
    validation = core.validateSkill({ slug, frontmatter });
  } catch (error) {
    throw skillError("IO_ERROR", `Валидатор навыка упал: ${error?.message || error}`, {
      reason: "validator-failed",
    });
  }

  const errors = [];
  const seen = new Set();
  const pushError = (entry) => {
    const normalized = normalizeCandidateError(entry);
    const key = `${normalized.code}|${normalized.field}|${String(normalized.value)}`;
    if (seen.has(key)) return;
    seen.add(key);
    errors.push(normalized);
  };
  for (const entry of validation && Array.isArray(validation.errors) ? validation.errors : []) {
    pushError(entry);
  }
  for (const entry of Array.isArray(parsed.errors) ? parsed.errors : []) pushError(entry);

  // Invariants of the contract itself (M1 / A14): a skill whose frontmatter
  // name is missing or is not the slug, or whose description is over the limit,
  // is never reported as installable — even if a validator revision forgets it.
  const name = String(frontmatter.name || "");
  if ((!name || name !== slug) && !errors.some((entry) => entry.code === "NAME_MISMATCH")) {
    errors.push({ code: "NAME_MISMATCH", field: "name", value: name, expected: slug });
  }
  const descriptionLength = String(frontmatter.description || "").length;
  if (
    descriptionLength > store.MAX_DESCRIPTION_CHARS &&
    !errors.some((entry) => entry.code === "INVALID_DESCRIPTION")
  ) {
    errors.push({
      code: "INVALID_DESCRIPTION",
      field: "description",
      value: descriptionLength,
      expected: store.MAX_DESCRIPTION_CHARS,
    });
  }

  const candidate = {
    slug,
    name: String(frontmatter.name || "").slice(0, 200) || slug,
    description: String(frontmatter.description || "").slice(0, store.MAX_DESCRIPTION_CHARS),
    valid: errors.length === 0 && (!validation || validation.valid !== false),
    errors,
  };

  if (job.cancelled) throw cancelledError();
  if (!acquireSlugLock(slug, job.jobId)) {
    throw skillError("LOCKED", `Навык "${slug}" уже устанавливается другой задачей`, {
      field: "slug",
      value: slug,
      reason: "slug-locked",
    });
  }
  job.slug = slug;
  job.candidate = candidate;
  job.subpath = rel;

  const dest = path.join(job.jobDir, slug);
  assertInsideRoot(job.jobDir, dest, { field: "slug", value: slug });
  await fsp.rm(dest, { recursive: true, force: true }).catch(() => undefined);
  await moveDirectory(skillReal, dest, { stagingRoot: job.jobDir });
  // The clone's history must never ship with the skill.
  await fsp.rm(path.join(dest, ".git"), { recursive: true, force: true }).catch(() => undefined);
  job.skillDir = dest;

  return { candidate, preview: buildPreview(markdown) };
}
module.exports = { stageCandidate };
