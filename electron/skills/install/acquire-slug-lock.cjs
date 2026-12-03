const { crypto, execFile } = require("./00-requires.cjs");
const { slugLocks, activeJobs, fsp, JOB_TTL_MS, errorResult, MAX_JOB_ID_CHARS, GIT_CHECK_TIMEOUT_MS } = require("./fsp.cjs");
const { releaseSlugLock, emitProgress } = require("./move-directory.cjs");


/** Reserve the slug for this job; a live owner wins, a stale owner is evicted. */
function acquireSlugLock(slug, jobId) {
  const owner = slugLocks.get(slug);
  if (owner && owner !== jobId) {
    const ownerJob = activeJobs.get(owner);
    if (ownerJob && !ownerJob.cancelled && ownerJob.state !== "closed") return false;
    slugLocks.delete(slug);
  }
  slugLocks.set(slug, jobId);
  return true;
}


/** Drop the job, its lock, its expiry timer and (optionally) its quarantine. */
async function disposeJob(job, options = {}) {
  if (!job) return;
  const removeQuarantine = options.removeQuarantine !== false;
  if (job.timer) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  if (activeJobs.get(job.jobId) === job) activeJobs.delete(job.jobId);
  releaseSlugLock(job.slug, job.jobId);
  const wasCommitting = job.state === "committing";
  if (!wasCommitting) job.state = "closed";
  if (removeQuarantine && !wasCommitting && job.jobDir) {
    await fsp.rm(job.jobDir, { recursive: true, force: true }).catch(() => undefined);
  }
}


/** A prepared job that is never committed must not hold its quarantine forever. */
function scheduleJobExpiry(job) {
  if (job.timer) clearTimeout(job.timer);
  job.expiresAt = Date.now() + JOB_TTL_MS;
  job.timer = setTimeout(() => {
    if (activeJobs.get(job.jobId) !== job) return;
    if (job.state === "committing") return;
    job.cancelled = true;
    job.cancelReason = "expired";
    emitProgress(job, "cancelled", { message: "Cancelled by user" });
    void disposeJob(job);
  }, JOB_TTL_MS);
  if (typeof job.timer.unref === "function") job.timer.unref();
}


/** Token check: the job is still the owner of this jobId and not cancelled. */
function jobStillActive(job) {
  return Boolean(job) && activeJobs.get(job.jobId) === job && job.cancelled !== true;
}


async function cancelledResult(job, message) {
  if (job) job.cancelled = true;
  if (!job || !job.cancelEmitted) {
    emitProgress(job, "cancelled", { message: "Cancelled by user" });
    if (job) job.cancelEmitted = true;
  }
  await disposeJob(job);
  return errorResult("CANCELLED", message || "Установка отменена", {
    jobId: job ? job.jobId : "",
    reason: (job && job.cancelReason) || "cancelled",
  });
}


/* ------------------------------------------------------------ id helpers */

function normalizeJobId(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > MAX_JOB_ID_CHARS) return "";
  // `.` / `..` would escape the quarantine folder: the leading char must be alnum.
  return /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(text) ? text : "";
}


function makeJobId() {
  return `ski-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}



/* --------------------------------------------------------------- git core */

/**
 * Is git available? Never rejects.
 * @returns {Promise<{ok:boolean, installed:boolean, version?:string, code?:string, error?:string}>}
 */
function checkGit(options = {}) {
  const requested = Number(options && options.timeout);
  const timeout = Number.isFinite(requested) && requested > 0 ? requested : GIT_CHECK_TIMEOUT_MS;
  return new Promise((resolve) => {
    execFile("git", ["--version"], { timeout, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        const missing = error.code === "ENOENT";
        resolve({
          ok: false,
          installed: false,
          code: "no-git",
          error: missing
            ? "Git не установлен"
            : `Git недоступен: ${String(stderr || error.message || error).trim() || "неизвестная ошибка"}`,
        });
        return;
      }
      resolve({ ok: true, installed: true, version: String(stdout || "").trim() });
    });
  });
}
module.exports = { acquireSlugLock, disposeJob, scheduleJobExpiry, jobStillActive, cancelledResult, normalizeJobId, makeJobId, checkGit };
