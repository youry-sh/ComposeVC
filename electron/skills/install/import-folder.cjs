const { path } = require("./00-requires.cjs");
const { errorFromException, activeJobs, errorResult, okResult } = require("./fsp.cjs");
const { requireUserData } = require("./require-user-data.cjs");
const { createJob, emitProgress } = require("./move-directory.cjs");
const { normalizeJobId, makeJobId, cancelledResult, scheduleJobExpiry, disposeJob } = require("./acquire-slug-lock.cjs");
const { prepareQuarantine } = require("./choose-slug.cjs");
const { stageCandidate } = require("./stage-candidate.cjs");
const { scanSkillFolder } = require("../security.cjs");
const { pickFolder } = require("./load-electron.cjs");
const { scanFolderForSymlinks, copyFolder } = require("./scan-folder-for-symlinks.cjs");


/**
 * Import step 1 (M10): the dialog runs in main, the folder is copied into the
 * quarantine and then follows exactly the same validate/preview path as a clone.
 *
 * @param {{userDataPath: string, jobId?: string, folderPath?: string, overwrite?: boolean, onProgress?: Function}} input
 * @returns {Promise<{ok:true, data:{jobId, candidate, preview}} | {ok:false, error:{code,message,details}}>}
 */
async function importFolder(input = {}) {
  const options = input && typeof input === "object" ? input : {};
  const jobId = normalizeJobId(options.jobId) || makeJobId();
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

  let sourcePath;
  try {
    sourcePath = await pickFolder(options);
  } catch (error) {
    return errorFromException(error, "IO_ERROR");
  }

  const job = createJob({
    jobId,
    userDataPath,
    installKind: "folder",
    sourceUrl: sourcePath,
    sourcePath,
    repoName: path.basename(sourcePath),
    overwrite: options.overwrite === true,
    onProgress,
  });
  activeJobs.set(jobId, job);

  let ready = false;
  try {
    await prepareQuarantine(job);
    if (job.cancelled) return await cancelledResult(job);

    emitProgress(job, "clone", { message: "Copying folder…" });
    const scanRoot = await scanFolderForSymlinks(sourcePath);
    if (job.cancelled) return await cancelledResult(job);

    const repoDir = path.join(job.jobDir, "repo");
    await copyFolder(scanRoot, repoDir);
    if (job.cancelled) return await cancelledResult(job);

    emitProgress(job, "validate", { message: "Checking SKILL.md…" });
    const staged = await stageCandidate({
      job,
      repoDir,
      subpath: "",
      requireRootSkill: true,
    });
    job.state = "ready";
    scheduleJobExpiry(job);
    ready = true;
    job.security = scanSkillFolder(job.skillDir);
    return okResult({ jobId, candidate: staged.candidate, preview: staged.preview, security: job.security });
  } catch (error) {
    if (job.cancelled) return await cancelledResult(job);
    if (error && error.code === "CANCELLED") {
      emitProgress(job, "cancelled", { message: "Cancelled by user" });
    } else {
      emitProgress(job, "error", { message: (error && error.message) || "Install failed" });
    }
    return errorFromException(error, "IO_ERROR");
  } finally {
    if (!ready) await disposeJob(job);
  }
}
module.exports = { importFolder };
