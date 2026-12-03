const { path } = require("./00-requires.cjs");
const { errorFromException, activeJobs, errorResult, skillError, fsp, HTTP_URL_WARNING, okResult } = require("./fsp.cjs");
const { requireUserData } = require("./require-user-data.cjs");
const { createJob, emitProgress } = require("./move-directory.cjs");
const { normalizeJobId, makeJobId, checkGit, cancelledResult, scheduleJobExpiry, disposeJob } = require("./acquire-slug-lock.cjs");
const { cloneRepository } = require("./clone-repository.cjs");
const { normalizeRepoUrl } = require("./cancel.cjs");
const { parseSkillSource } = require("./parse-source.cjs");
const { downloadGithubArchive } = require("./download-archive.cjs");
const { extractRepoName, isInsecureHttpUrl } = require("./is-insecure-http-url.cjs");
const { prepareQuarantine } = require("./choose-slug.cjs");
const { stageCandidate } = require("./stage-candidate.cjs");
const { scanSkillFolder } = require("../security.cjs");


/* ---------------------------------------------------------------- prepare */

/**
 * Install step 1 (M8): clone into the quarantine and validate. Nothing is
 * written to `skills/`, the index is untouched, the skill is NOT enabled.
 *
 * @param {{
 *   userDataPath: string,
 *   url: string,   // repo URL, GitHub tree/blob link (ref + folder) or owner/repo[/path]
 *   ref?: string,      // branch/tag; a tree link carries its own
 *   subpath?: string,
 *   overwrite?: boolean,
 *   jobId?: string,
 *   installId?: string,
 *   onProgress?: (event: {jobId:string, installId:string, phase:string, message?:string, line?:string, slug?:string}) => void
 * }} input
 * @returns {Promise<{ok:true, data:{jobId:string, candidate:{slug,name,description,valid,errors}, preview:{text,totalChars,truncated}}}
 *   | {ok:false, error:{code:string, message:string, details:object}}>}
 */
async function prepare(input = {}) {
  const options = input && typeof input === "object" ? input : {};
  const jobId = normalizeJobId(options.jobId) || normalizeJobId(options.installId) || makeJobId();
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;

  let userDataPath;
  try {
    userDataPath = requireUserData(options.userDataPath);
  } catch (error) {
    return errorFromException(error, "INVALID_PATH");
  }
  if (activeJobs.has(jobId)) {
    return errorResult("CONFLICT", `Задача установки "${jobId}" уже выполняется`, {
      field: "jobId",
      value: jobId,
      reason: "duplicate-job",
    });
  }

  const source = parseSkillSource(options.url, options.subpath);
  const urlCheck = normalizeRepoUrl(source ? source.url : options.url);
  if (!urlCheck.ok) {
    return errorResult("INVALID_PATH", urlCheck.error, {
      field: "url",
      value: String(options.url == null ? "" : options.url),
      expected: "https://, http://, ssh:// или git@host:owner/repo",
      reason: "invalid-url",
    });
  }

  const job = createJob({
    jobId,
    userDataPath,
    installKind: "git",
    sourceUrl: urlCheck.url,
    repoName: extractRepoName(urlCheck.url),
    overwrite: options.overwrite === true,
    onProgress,
  });
  activeJobs.set(jobId, job);

  let ready = false;
  try {
    const git = await checkGit();
    if (job.cancelled) return await cancelledResult(job);
    const githubRepo = source && source.github;
    if (!git.ok && !githubRepo) {
      throw skillError("OFFLINE", git.error || "Git не установлен", { reason: "git-missing" });
    }

    await prepareQuarantine(job);
    if (job.cancelled) return await cancelledResult(job);

    emitProgress(job, "clone", { message: "Cloning…" });
    const repoDir = path.join(job.jobDir, "repo");
    const emitClone = (_phase, payload) => emitProgress(job, "clone", payload || {});
    const ref = (source && source.ref) || (typeof options.ref === "string" ? options.ref.trim() : "");
    let clone = git.ok
      ? await cloneRepository({ url: urlCheck.url, ref, tmpDir: repoDir, record: job, emit: emitClone })
      : { ok: false, code: "no-git", error: git.error || "Git не установлен" };
    // No git or a failed clone of a GitHub repo: fall back to the codeload archive.
    if (!clone.ok && clone.code !== "cancelled" && githubRepo && !job.cancelled) {
      await fsp.rm(repoDir, { recursive: true, force: true }).catch(() => undefined);
      clone = await downloadGithubArchive({ ...githubRepo, ref, tmpDir: repoDir, record: job, emit: emitClone });
    }
    // The token is checked before anything is trusted: a late clone answer from
    // a cancelled job is thrown away here.
    if (job.cancelled) return await cancelledResult(job);
    if (!clone.ok) {
      if (clone.code === "cancelled") return await cancelledResult(job);
      throw skillError("OFFLINE", clone.error || "Не удалось склонировать репозиторий", {
        reason: clone.code || "clone-failed",
      });
    }

    await fsp.rm(path.join(repoDir, ".git"), { recursive: true, force: true }).catch(() => undefined);
    if (job.cancelled) return await cancelledResult(job);

    emitProgress(job, "validate", { message: "Checking SKILL.md…" });
    const staged = await stageCandidate({
      job,
      repoDir,
      subpath: source ? source.subpath : options.subpath,
      requireRootSkill: false,
    });
    emitProgress(job, "validate", { message: "Security scan…" });
    job.security = scanSkillFolder(job.skillDir);
    job.state = "ready";
    scheduleJobExpiry(job);
    ready = true;
    // `warnings` is additive to the M7 payload: a plain `http://` clone notifies.
    const warnings = isInsecureHttpUrl(urlCheck.url) ? [HTTP_URL_WARNING] : [];
    return okResult({ jobId, candidate: staged.candidate, preview: staged.preview, warnings, security: job.security });
  } catch (error) {
    if (job.cancelled) return await cancelledResult(job);
    emitProgress(job, "error", { message: (error && error.message) || "Install failed" });
    return errorFromException(error, "IO_ERROR");
  } finally {
    // No quarantine, no lock and no job record survive a failed prepare.
    if (!ready) await disposeJob(job);
  }
}
module.exports = { prepare };
