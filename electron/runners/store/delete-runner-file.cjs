const { fs, SCHEMA_VERSION } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");
const p03 = require("./read-only-error.cjs");
const p05 = require("./normalize-index-entry.cjs");
const p07 = require("./read-report-index.cjs");


async function deleteRunnerFile(id) {
  try {
    await fs.promises.unlink(p01.runnerPath(id));
    return true;
  } catch {
    return false;
  }
}


/** Report file names of one directory: no `_index.json`, no `.tmp`, no `.bak`. */
async function listReportNamesIn(dir) {
  const names = await p02.readDirSafe(dir);
  return names.filter((n) => n.endsWith(".json") && !n.endsWith(".tmp.json") && !n.startsWith("_"));
}


async function listReportIds(runnerId) {
  const names = await listReportNamesIn(p01.reportsDirFor(runnerId));
  return names.map((n) => n.replace(/\.json$/i, ""));
}


async function listReportFiles(runnerId) {
  return listReportNamesIn(p01.reportsDirFor(runnerId));
}


/** Report directories under `reports/` — used to find reports without a task (7.3). */
async function listReportDirs() {
  try {
    const items = await fs.promises.readdir(p01.reportsRoot(), { withFileTypes: true });
    return items.filter((item) => item.isDirectory()).map((item) => item.name);
  } catch {
    return [];
  }
}


async function readReportFile(runnerId, reportId) {
  try {
    const raw = await fs.promises.readFile(p01.reportPath(runnerId, reportId), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}


/** Read a report together with its schema state (M15). */
async function readReportRecord(runnerId, reportId) {
  const rid = String(runnerId == null ? "" : runnerId);
  const rpid = String(reportId == null ? "" : reportId);
  if (!p03.isSafePathId(rid) || !p03.isSafePathId(rpid)) return { data: null, version: 1, readOnly: false };
  const state = await p02.inspectFileSafe(p01.reportPath(rid, rpid));
  if (!state.exists) return { data: null, version: 1, readOnly: false };
  return { data: state.data, version: state.version, readOnly: state.readOnly };
}


/**
 * Write one report: body first, then `_index.json` (M11). A read-only body
 * (version > 2) is never overwritten — the caller gets code "READ_ONLY".
 */
async function writeReportFile(report) {
  if (!report || typeof report !== "object" || Array.isArray(report)) {
    const error = new Error("report object is required");
    error.code = "INVALID_REPORT";
    throw error;
  }
  const runnerId = String(report.runnerId || "");
  const reportId = String(report.id || "");
  if (!p03.isSafePathId(runnerId) || !p03.isSafePathId(reportId)) {
    const error = new Error("report runnerId and id are required");
    error.code = "INVALID_REPORT";
    throw error;
  }
  const file = p01.reportPath(runnerId, reportId);
  const state = await p02.inspectFile(file);
  if (state.readOnly) throw p03.readOnlyError(file, state.rawVersion);
  if (state.exists && (state.version === 1 || state.corrupt)) await p02.backupOnce(file);
  report.version = SCHEMA_VERSION;
  const payload = { ...report, runnerId, id: reportId, version: SCHEMA_VERSION };
  const { bytes } = await p02.atomicWriteJson(file, payload);
  try {
    await p07.upsertReportIndexEntry(runnerId, p05.buildReportIndexEntry({ ...payload, sizeBytes: bytes }));
  } catch (error) {
    // The body is already durable; a failed index is rebuilt from the directory on next read.
    p01.log(`index update failed for report ${reportId}: ${error?.message || error}`);
  }
  return payload;
}


async function deleteReportFile(runnerId, reportId) {
  const rid = String(runnerId == null ? "" : runnerId);
  const rpid = String(reportId == null ? "" : reportId);
  if (!p03.isSafePathId(rid) || !p03.isSafePathId(rpid)) return false;
  try {
    await fs.promises.unlink(p01.reportPath(rid, rpid));
  } catch {
    return false;
  }
  try {
    await p07.removeReportIndexEntry(rid, rpid);
  } catch (error) {
    p01.log(`index update failed after deleting report ${rpid}: ${error?.message || error}`);
  }
  const cache = p01.corruptReports.get(rid);
  if (cache) cache.delete(rpid);
  return true;
}
exports.deleteRunnerFile = deleteRunnerFile;
exports.listReportNamesIn = listReportNamesIn;
exports.listReportIds = listReportIds;
exports.listReportFiles = listReportFiles;
exports.listReportDirs = listReportDirs;
exports.readReportFile = readReportFile;
exports.readReportRecord = readReportRecord;
exports.writeReportFile = writeReportFile;
exports.deleteReportFile = deleteReportFile;
