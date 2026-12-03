const { path, crypto } = require("./00-requires.cjs");
const { fsp, skillError, MAX_PROGRESS_LINE_CHARS, slugLocks } = require("./fsp.cjs");


/**
 * Move a directory. `rename` is atomic on one filesystem; EXDEV copies next to
 * the *target* (so the copy lands on the target filesystem) and renames that.
 */
async function moveDirectory(source, target, options = {}) {
  try {
    await fsp.rename(source, target);
    return;
  } catch (error) {
    if (error?.code !== "EXDEV") throw error;
  }
  const stagingRoot = options.stagingRoot || path.dirname(target);
  const staging = path.join(stagingRoot, `.tmp-${crypto.randomBytes(6).toString("hex")}`);
  try {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    await fsp.cp(source, staging, { recursive: true, force: true, dereference: false });
    await fsp.rename(staging, target);
  } catch (error) {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  await fsp.rm(source, { recursive: true, force: true }).catch(() => undefined);
}


/* --------------------------------------------------------------- skillsCore */

let coreModule = null;


/**
 * Validation/parsing belongs to `skillsCore` (M1). Loaded lazily so a build that
 * ships without it still boots — prepare() then answers a typed IO_ERROR
 * instead of crashing the main process at require time.
 */
function loadCore() {
  if (coreModule) return coreModule;
  let mod = null;
  let loadError = null;
  try {
    mod = require("../skillsCore.cjs");
  } catch (error) {
    mod = null;
    loadError = error;
  }
  if (
    !mod ||
    typeof mod.parseSkillMarkdown !== "function" ||
    typeof mod.validateSkill !== "function" ||
    typeof mod.isValidSlug !== "function"
  ) {
    throw skillError(
      "IO_ERROR",
      `Модуль skillsCore недоступен${loadError ? `: ${loadError.message}` : ""}`,
      { reason: "skills-core-missing" }
    );
  }
  coreModule = mod;
  return mod;
}


/* ------------------------------------------------------------ job records */

/** jobId → record used by cloneRepository (child / finish / cancelled). */
function createJob({ jobId, userDataPath, installKind, sourceUrl, sourcePath, repoName, overwrite, onProgress }) {
  return {
    jobId,
    installId: jobId,
    userDataPath,
    installKind: installKind === "folder" ? "folder" : "git",
    sourceUrl: sourceUrl || "",
    sourcePath: sourcePath || "",
    repoName: repoName || "",
    subpath: "",
    overwrite: overwrite === true,
    state: "preparing",
    cancelled: false,
    cancelReason: "",
    cancelEmitted: false,
    timedOut: false,
    child: null,
    finish: null,
    jobDir: "",
    skillDir: "",
    slug: "",
    candidate: null,
    createdAt: Date.now(),
    expiresAt: 0,
    timer: null,
    onProgress: typeof onProgress === "function" ? onProgress : null,
  };
}


function emitProgress(job, phase, payload = {}) {
  const listener = job && job.onProgress;
  if (typeof listener !== "function") return;
  const event = { jobId: job.jobId, installId: job.installId || job.jobId, phase };
  // Legacy fields stay: the current SkillInstallModal reads them (M9).
  if (payload.line) event.line = String(payload.line).slice(0, MAX_PROGRESS_LINE_CHARS);
  const slug = payload.slug || job.slug;
  if (slug) event.slug = slug;
  if (payload.message) event.message = String(payload.message).slice(0, 1000);
  try {
    listener(event);
  } catch {
    // A throwing renderer callback must never break an install.
  }
}


function releaseSlugLock(slug, jobId) {
  if (!slug) return;
  if (slugLocks.get(slug) === jobId) slugLocks.delete(slug);
}
module.exports = { moveDirectory, coreModule, loadCore, createJob, emitProgress, releaseSlugLock };
