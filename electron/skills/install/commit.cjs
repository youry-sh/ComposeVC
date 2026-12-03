const { store, path } = require("./00-requires.cjs");
const { errorResult, activeJobs, normalizeCode, fsp, cancelledError, okResult, errorFromException } = require("./fsp.cjs");
const { realDirOrThrow, assertInsideRoot, lstatOrNull, backupRoot, backupStamp } = require("./require-user-data.cjs");
const { emitProgress, moveDirectory } = require("./move-directory.cjs");
const { normalizeJobId, cancelledResult, scheduleJobExpiry, jobStillActive, disposeJob } = require("./acquire-slug-lock.cjs");
const { hashInstalledSkill, mapIndexErrorCode } = require("./map-index-error-code.cjs");
const { formatScanReport } = require("../security.cjs");


/**
 * Install step 2 (M8): move the quarantine folder into `skills/`, then write the
 * index atomically. An index failure renames the folder back into the
 * quarantine, so the index never describes something that is not on disk.
 *
 * A skill whose security scan found a critical issue is refused unless the
 * caller passes `allowRisky: true` after showing the report to the user.
 *
 * @param {{jobId: string, enable: boolean, allowRisky?: boolean}} input
 * @returns {Promise<{ok:true, data:{slug:string, enabled:boolean}} | {ok:false, error:{code,message,details}}>}
 */
async function commit(input = {}) {
  const options = input && typeof input === "object" ? input : {};
  const jobId = normalizeJobId(options.jobId);
  const enable = options.enable === true;

  if (!jobId) {
    return errorResult("NOT_FOUND", "Не указан jobId установки", {
      field: "jobId",
      value: String(options.jobId == null ? "" : options.jobId),
      reason: "invalid-job-id",
    });
  }
  const job = activeJobs.get(jobId);
  if (!job) {
    return errorResult("NOT_FOUND", `Задача установки "${jobId}" не найдена или уже завершена`, {
      field: "jobId",
      value: jobId,
      reason: "unknown-job",
    });
  }
  if (job.cancelled) return await cancelledResult(job);
  if (job.state === "committing") {
    return errorResult("CONFLICT", "Установка уже записывается", {
      field: "jobId",
      value: jobId,
      reason: "commit-in-progress",
    });
  }
  if (job.state !== "ready") {
    return errorResult("CONFLICT", "Задача установки не готова к записи", {
      field: "jobId",
      value: jobId,
      reason: `state-${job.state}`,
    });
  }

  const candidate = job.candidate;
  const slug = job.slug;
  if (!candidate || !slug || !job.skillDir) {
    return errorResult("CONFLICT", "Задача установки не содержит проверенного навыка", {
      field: "jobId",
      value: jobId,
      reason: "no-candidate",
    });
  }
  if (job.security && job.security.verdict === "blocked" && options.allowRisky !== true) {
    return errorResult("CONFLICT", `Навык заблокирован проверкой безопасности.\n${formatScanReport(job.security, slug)}`, {
      field: "security",
      value: job.security.verdict,
      reason: "security-blocked",
    });
  }
  if (!candidate.valid) {
    const first = (candidate.errors && candidate.errors[0]) || {};
    return errorResult(
      normalizeCode(first.code, "PARSE_ERROR"),
      "Навык не прошёл проверку и не может быть установлен",
      {
        field: first.field || "SKILL.md",
        value: first.value === undefined ? null : first.value,
        expected: first.expected === undefined ? null : first.expected,
        reason: "invalid-candidate",
      }
    );
  }

  job.state = "committing";
  if (job.timer) {
    clearTimeout(job.timer);
    job.timer = null;
  }
  emitProgress(job, "commit", { message: `Installing ${slug}…`, slug });

  const userDataPath = job.userDataPath;
  const quarantineSkillDir = job.skillDir;
  let backupDir = "";

  // A read-only index refuses the write *before* anything moves (M6 / A42).
  try {
    const index = store.readMeta(userDataPath);
    if (index && index.readOnly === true) {
      job.state = "ready";
      scheduleJobExpiry(job);
      return errorResult("READ_ONLY", "Индекс навыков доступен только для чтения", {
        field: "skills.json",
        value: slug,
        reason: index.readOnlyReason || "unknown-version",
      });
    }
  } catch {
    // An unreadable index is reported by the write attempt below.
  }

  try {
    const root = store.skillsRoot(userDataPath);
    await fsp.mkdir(root, { recursive: true });
    const rootReal = await realDirOrThrow(root, "Папка навыков недоступна");
    const dest = path.join(rootReal, slug);
    assertInsideRoot(rootReal, dest, { field: "slug", value: slug, reason: "skills-root" });

    // Cancellation can land while the paths above are being resolved.
    if (!jobStillActive(job) || job.state !== "committing") {
      throw cancelledError();
    }

    if (await lstatOrNull(dest)) {
      if (!job.overwrite) {
        job.state = "ready";
        scheduleJobExpiry(job);
        return errorResult(
          "EXISTS",
          `Навык "${slug}" уже установлен. Перезапись не запрошена.`,
          { field: "slug", value: slug, reason: "already-installed" }
        );
      }
      // Never `rm -rf` an installed skill: keep it in skills-backup (A38).
      const backupRootPath = backupRoot(userDataPath);
      await fsp.mkdir(backupRootPath, { recursive: true });
      const backupReal = await realDirOrThrow(backupRootPath, "Папка резервных копий недоступна");
      backupDir = path.join(backupReal, slug, backupStamp());
      assertInsideRoot(backupReal, backupDir, { field: "slug", value: slug, reason: "backup-root" });
      await fsp.mkdir(path.dirname(backupDir), { recursive: true });
      await moveDirectory(dest, backupDir, { stagingRoot: path.dirname(backupDir) });
    }

    // Step 1 — the folder move. The cancel token is re-checked right before it.
    if (!jobStillActive(job) || job.state !== "committing") {
      if (backupDir) await moveDirectory(backupDir, dest, { stagingRoot: rootReal }).catch(() => undefined);
      throw cancelledError();
    }
    try {
      await moveDirectory(quarantineSkillDir, dest, { stagingRoot: rootReal });
    } catch (error) {
      // Put the previous version back, the job stays usable.
      if (backupDir) await moveDirectory(backupDir, dest, { stagingRoot: rootReal }).catch(() => undefined);
      job.state = "ready";
      scheduleJobExpiry(job);
      throw error;
    }
    job.skillDir = dest;

    // Step 2 — one atomic index write (skillsStore does tmp → rename).
    const contentHash = await hashInstalledSkill(dest);
    const now = new Date().toISOString();
    try {
      store.setSkillMeta(userDataPath, slug, {
        enabled: enable,
        sourceUrl: job.sourceUrl,
        subpath: job.subpath,
        installedAt: now,
        contentHash,
        lastCheckedAt: now,
        installKind: job.installKind,
      });
    } catch (error) {
      // Reverse step 1 so the index never describes a different disk.
      let restored = true;
      await moveDirectory(dest, quarantineSkillDir, {
        stagingRoot: job.jobDir || rootReal,
      }).catch(() => {
        restored = false;
      });
      if (backupDir) {
        await moveDirectory(backupDir, dest, { stagingRoot: rootReal }).catch(() => {
          restored = false;
        });
      }
      job.skillDir = restored ? quarantineSkillDir : dest;
      if (restored) {
        job.state = "ready";
        scheduleJobExpiry(job);
      } else {
        // The folder could not be moved back: the job is not retryable, the
        // folder now sits in skills/ without an index record (reconcile reports
        // it as hidden). Say so instead of pretending the state is clean.
        await disposeJob(job);
      }
      emitProgress(job, "error", { message: "Не удалось записать индекс навыков", slug });
      return errorResult(
        mapIndexErrorCode(error),
        `Не удалось записать индекс навыков: ${error?.message || error}`,
        {
          field: "skills.json",
          value: slug,
          reason: restored ? "index-write-failed" : "index-write-failed-restore-failed",
        }
      );
    }

    job.state = "done";
    emitProgress(job, "done", { message: `Done: ${slug}`, slug });
    await disposeJob(job);
    return okResult({ slug, enabled: enable });
  } catch (error) {
    if (error && error.code === "CANCELLED") {
      if (job.state === "committing") job.state = "ready";
      return await cancelledResult(job);
    }
    if (job.state === "committing") job.state = "ready";
    scheduleJobExpiry(job);
    emitProgress(job, "error", { message: (error && error.message) || "Install failed", slug });
    return errorFromException(error, "IO_ERROR");
  }
}
module.exports = { commit };
