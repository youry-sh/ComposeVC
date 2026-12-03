const { path, fs, SCHEMA_VERSION } = require("./00-requires.cjs");
const { runnerPath, reportsDirFor, log, pathExists, trashRoot, REPORTS_DIR_NAME, corruptReports } = require("./max-reports-per-runner.cjs");
const { atomicWriteJson } = require("./stat-safe.cjs");
const { isSafePathId, readRunnerRecord, readOnlyError, copyDirTree } = require("./read-only-error.cjs");
const { listReportIds, listReportNamesIn } = require("./delete-runner-file.cjs");
const { readReportIndex } = require("./read-report-index.cjs");
const { createTrashEntryDir } = require("./prune-reports.cjs");


/**
 * Move a task record into `.trash/<id>-<ts>/` together with a verified copy of
 * its reports (including `_index.json`). File counts must match, otherwise the
 * trash entry is rolled back and an error with code "TRASH_VERIFY_FAILED" is thrown.
 *
 * @returns {Promise<{entryName: string, id: string, deletedAt: number, reportCount: number}>}
 */
async function moveRunnerToTrash(id) {
  const rid = String(id == null ? "" : id);
  if (!isSafePathId(rid)) {
    const error = new Error("runner id is required");
    error.code = "INVALID_ID";
    throw error;
  }
  const record = await readRunnerRecord(rid);
  if (!record.data) {
    const error = new Error(`runner not found: ${rid}`);
    error.code = "NOT_FOUND";
    throw error;
  }
  if (record.readOnly) throw readOnlyError(runnerPath(rid), record.version);

  const sourceReportsDir = reportsDirFor(rid);
  // 6.1/M11: the trash copy keeps `_index.json`, so build a fresh one first (best effort).
  try {
    await readReportIndex(rid);
  } catch (error) {
    log(`could not prepare report index for ${rid} before trash move: ${error?.message || error}`);
  }
  const sourceReportCount = (await listReportIds(rid)).length;
  const hasSourceReports = await pathExists(sourceReportsDir);
  const deletedAt = Date.now();
  const entryName = await createTrashEntryDir(rid, deletedAt);
  const entryDir = path.join(trashRoot(), entryName);
  const trashReportsDir = path.join(entryDir, REPORTS_DIR_NAME, rid);

  try {
    await fs.promises.mkdir(trashReportsDir, { recursive: true });
    const payload = { ...record.data, id: rid, version: SCHEMA_VERSION, deletedAt };
    await atomicWriteJson(path.join(entryDir, `${rid}.json`), payload);
    // The copy keeps `_index.json` too, so a restored runner lists reports instantly.
    if (hasSourceReports) {
      await copyDirTree(sourceReportsDir, trashReportsDir);
      const copiedCount = (await listReportNamesIn(trashReportsDir)).length;
      if (copiedCount !== sourceReportCount) {
        const error = new Error(
          `trash verification failed for ${rid}: expected ${sourceReportCount} report file(s), copied ${copiedCount}`,
        );
        error.code = "TRASH_VERIFY_FAILED";
        error.expected = sourceReportCount;
        error.actual = copiedCount;
        throw error;
      }
    }
  } catch (error) {
    await fs.promises.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  // Commit: the record leaves the runners root first, then the (already copied) reports.
  try {
    await fs.promises.unlink(runnerPath(rid));
  } catch (error) {
    await fs.promises.rm(entryDir, { recursive: true, force: true }).catch(() => {});
    if (error && error.code === "ENOENT") {
      const missing = new Error(`runner not found: ${rid}`);
      missing.code = "NOT_FOUND";
      throw missing;
    }
    throw error;
  }
  if (hasSourceReports) {
    try {
      await fs.promises.rm(sourceReportsDir, { recursive: true, force: true });
    } catch (error) {
      // The verified copy is in the trash; leftover files are only duplicates.
      log(`could not remove reports dir of ${rid}: ${error?.message || error}`);
    }
  }
  corruptReports.delete(rid);
  log(`moved runner ${rid} to trash ${entryName} (${sourceReportCount} report(s))`);
  return { entryName, id: rid, deletedAt, reportCount: sourceReportCount };
}
module.exports = { moveRunnerToTrash };
