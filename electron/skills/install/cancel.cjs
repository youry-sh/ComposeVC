const { errorResult, activeJobs, KILL_GRACE_MS, okResult } = require("./fsp.cjs");
const { emitProgress } = require("./move-directory.cjs");
const { normalizeJobId, disposeJob } = require("./acquire-slug-lock.cjs");
const { killTree } = require("./kill-tree.cjs");


/**
 * Cancel a job by id (M9).
 *
 * Kills the git process tree and drops the late clone answer; a prepared job is
 * disposed before the answer returns (quarantine removed, slug lock released,
 * nothing in the index) and a clone in flight resolves as CANCELLED.
 * Cancelling after a successful commit is impossible — the job is gone by then
 * → NOT_FOUND.
 *
 * @returns {Promise<{ok:true, data:{cancelled:true, jobId:string}} | {ok:false, error:{code,message,details}}>}
 */
async function cancel(jobId) {
  const key = normalizeJobId(jobId);
  if (!key) {
    return errorResult("NOT_FOUND", "Не указан jobId установки", {
      field: "jobId",
      value: typeof jobId === "string" ? jobId : "",
      reason: "invalid-job-id",
    });
  }
  const job = activeJobs.get(key);
  if (!job) {
    return errorResult("NOT_FOUND", `Установка "${key}" не найдена или уже завершена`, {
      field: "jobId",
      value: key,
      reason: "unknown-job",
    });
  }
  if (job.state === "committing") {
    // The folder is being renamed into skills/ — a cancel now could orphan it.
    return errorResult("CONFLICT", "Установка уже записывается — отмена невозможна", {
      field: "jobId",
      value: key,
      reason: "commit-in-progress",
    });
  }

  const wasPreparing = job.state === "preparing";
  job.cancelled = true;
  if (!job.cancelReason) job.cancelReason = "cancelled";
  if (!wasPreparing) job.state = "cancelled";
  killTree(job.child);
  emitProgress(job, "cancelled", { message: "Cancelled by user" });
  job.cancelEmitted = true;

  const finishClone = typeof job.finish === "function" ? job.finish : null;
  if (finishClone) {
    // A clone is in flight: unblock its promise after the kill grace period so
    // prepare() answers CANCELLED instead of waiting for git to die.
    const timer = setTimeout(() => {
      try {
        finishClone({ ok: false, code: "cancelled", error: "Установка отменена" });
      } catch {
        /* already settled */
      }
    }, KILL_GRACE_MS);
    if (typeof timer.unref === "function") timer.unref();
  } else if (!wasPreparing) {
    // Nothing is in flight (prepare already returned): clean up before answering
    // so "cancelled" never leaves a quarantine folder behind.
    await disposeJob(job);
  }
  return okResult({ cancelled: true, jobId: key });
}


/* ------------------------------------------------------------ URL parsing */

/**
 * Accepts https://, http://, ssh:// and scp-style git@host:owner/repo URLs.
 * @returns {{ok:true, url:string} | {ok:false, code:string, error:string}}
 */
function normalizeRepoUrl(input) {
  const value = typeof input === "string" ? input.trim() : "";
  if (!value) {
    return { ok: false, code: "invalid-url", error: "Укажите git-URL репозитория со скилом" };
  }
  if (value.length > 2048) {
    return { ok: false, code: "invalid-url", error: "URL репозитория слишком длинный" };
  }
  if (/[\u0000-\u001f\s]/.test(value)) {
    return { ok: false, code: "invalid-url", error: "URL содержит пробелы или недопустимые символы" };
  }
  if (value.startsWith("-")) {
    return { ok: false, code: "invalid-url", error: "URL не может начинаться с дефиса" };
  }
  // A link to a folder inside a repo (…/tree/<ref>/<path>) cannot be cloned as
  // is: say so instead of cloning the default branch and silently installing a
  // different revision than the one the user pointed at.
  if (/^https?:\/\/[^/]+\/[^/]+\/[^/]+\/(?:tree|blob)\//i.test(value)) {
    return {
      ok: false,
      code: "invalid-url",
      error:
        "URL указывает на папку внутри репозитория. Укажите URL самого репозитория (например https://github.com/owner/repo) и subpath (например skills/my-skill).",
    };
  }
  const allowed =
    /^https?:\/\/[^\s]+$/i.test(value) ||
    /^ssh:\/\/[^\s]+$/i.test(value) ||
    /^git@[A-Za-z0-9._-]+:[^\s]+$/.test(value);
  if (!allowed) {
    return {
      ok: false,
      code: "invalid-url",
      error: "Поддерживаются только https://, http://, ssh:// и git@host:owner/repo",
    };
  }
  return { ok: true, url: value };
}
module.exports = { cancel, normalizeRepoUrl };
