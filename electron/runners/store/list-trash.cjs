const { fs, path, SCHEMA_VERSION } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");
const p03 = require("./read-only-error.cjs");
const p04 = require("./delete-runner-file.cjs");


/** @returns {Promise<Array<{entryName: string, id: string, deletedAt: number|null, reportCount: number}>>} */
async function listTrash() {
  let items = [];
  try {
    items = await fs.promises.readdir(p01.trashRoot(), { withFileTypes: true });
  } catch {
    return [];
  }
  const entries = [];
  for (const item of items) {
    if (!item.isDirectory()) continue;
    let entryName = "";
    try {
      entryName = p03.validateEntryName(item.name);
    } catch {
      continue;
    }
    const entryDir = path.join(p01.trashRoot(), entryName);
    const files = await p02.readDirSafe(entryDir);
    const runnerFiles = files.filter(
      (file) => file.endsWith(".json") && !file.endsWith(".tmp.json") && !file.startsWith("_"),
    );
    if (!runnerFiles.length) continue;
    const id = runnerFiles[0].replace(/\.json$/i, "");
    const state = await p02.inspectFileSafe(path.join(entryDir, runnerFiles[0]));
    let deletedAt = state.data ? p02.timestampOf(state.data.deletedAt) : null;
    if (deletedAt == null) {
      const stat = await p02.statSafe(path.join(entryDir, runnerFiles[0]));
      deletedAt = stat ? stat.mtimeMs : null;
    }
    const reportCount = (await p04.listReportNamesIn(path.join(entryDir, p01.REPORTS_DIR_NAME, id))).length;
    entries.push({ entryName, id, deletedAt, reportCount });
  }
  entries.sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0));
  return entries;
}


/**
 * Restore a trashed runner. Refuses with code "CONFLICT" when `<id>.json` already
 * exists in the runners root (D5: no auto-rename, trash data is kept).
 *
 * @returns {Promise<{id: string, entryName: string, reportCount: number, record: object}>}
 */
async function restoreRunnerFromTrash(entryName) {
  const name = p03.validateEntryName(entryName);
  const entryDir = path.join(p01.trashRoot(), name);
  if (!(await p01.pathExists(entryDir))) {
    const error = new Error(`trash entry not found: ${name}`);
    error.code = "NOT_FOUND";
    throw error;
  }
  const files = await p02.readDirSafe(entryDir);
  const runnerFiles = files.filter(
    (file) => file.endsWith(".json") && !file.endsWith(".tmp.json") && !file.startsWith("_"),
  );
  if (runnerFiles.length !== 1) {
    const error = new Error(`trash entry ${name} does not contain exactly one runner file`);
    error.code = "NOT_FOUND";
    throw error;
  }
  const id = runnerFiles[0].replace(/\.json$/i, "");
  if (await p01.pathExists(p01.runnerPath(id))) {
    const error = new Error("Нельзя восстановить: id занят");
    error.code = "CONFLICT";
    error.id = id;
    error.entryName = name;
    throw error;
  }
  const trashRunnerFile = path.join(entryDir, runnerFiles[0]);
  const state = await p02.inspectFileSafe(trashRunnerFile);
  if (!state.data) {
    const error = new Error(`trash entry ${name} has a damaged runner file`);
    error.code = "CORRUPT";
    throw error;
  }
  if (state.readOnly) throw p03.readOnlyError(trashRunnerFile, state.rawVersion);

  const trashReportsDir = path.join(entryDir, p01.REPORTS_DIR_NAME, id);
  const sourceNames = await p04.listReportNamesIn(trashReportsDir);
  const hasTrashReports = await p01.pathExists(trashReportsDir);
  let reportCount = 0;
  // Reports first, record last: until the record is back the task stays absent from
  // the list, so a failure can always be retried without a CONFLICT.
  if (hasTrashReports) {
    const destDir = p01.reportsDirFor(id);
    await p03.copyDirTree(trashReportsDir, destDir);
    const destNames = new Set(await p04.listReportNamesIn(destDir));
    const missing = sourceNames.filter((file) => !destNames.has(file));
    if (missing.length) {
      const error = new Error(
        `restore verification failed for ${id}: ${missing.length} of ${sourceNames.length} report file(s) not restored`,
      );
      error.code = "RESTORE_VERIFY_FAILED";
      error.id = id;
      error.entryName = name;
      error.expected = sourceNames.length;
      error.missing = missing.length;
      throw error;
    }
    reportCount = sourceNames.length;
  }

  const payload = { ...state.data, id, version: SCHEMA_VERSION };
  delete payload.deletedAt;
  await p02.atomicWriteJson(p01.runnerPath(id), payload);

  p01.corruptReports.delete(id);
  try {
    await fs.promises.rm(entryDir, { recursive: true, force: true });
  } catch (error) {
    p01.log(`restored runner ${id} but could not clean trash entry ${name}: ${error?.message || error}`);
  }
  p01.log(`restored runner ${id} from trash ${name} (${reportCount} report(s))`);
  return { id, entryName: name, reportCount, record: payload };
}
exports.listTrash = listTrash;
exports.restoreRunnerFromTrash = restoreRunnerFromTrash;
