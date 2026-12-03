const { fs } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p03 = require("./read-only-error.cjs");
const p05 = require("./normalize-index-entry.cjs");
const p06 = require("./rebuild-report-index-core.cjs");


/**
 * @param {string} runnerId
 * @param {{allowWrite?: boolean}} [opts] allowWrite:false = read-only runner (M15): never writes the index
 * @returns {Promise<{entries: Array<object>, rebuilt: boolean, corrupt: number}>}
 */
function readReportIndex(runnerId, opts = {}) {
  const rid = String(runnerId || "");
  return p03.withIndexLock(rid, () => p06.readReportIndexCore(rid, opts));
}


function writeReportIndex(runnerId, entries) {
  const rid = String(runnerId || "");
  return p03.withIndexLock(rid, () => p05.writeReportIndexCore(rid, entries));
}


/** Insert or replace one entry, keeping the index sorted by `startedAt` (newest first). */
async function applyIndexUpsert(runnerId, entries, target) {
  const list = Array.isArray(entries) ? entries.slice() : [];
  const position = list.findIndex((item) => item.id === target.id);
  if (position >= 0) {
    list[position] = target;
  } else {
    let insertAt = list.findIndex((item) => (item.startedAt || 0) < (target.startedAt || 0));
    if (insertAt < 0) insertAt = list.length;
    list.splice(insertAt, 0, target);
  }
  const payload = await p05.writeReportIndexCore(runnerId, list);
  const cache = p01.corruptReports.get(runnerId);
  if (cache) cache.delete(target.id);
  return payload;
}


function upsertReportIndexEntry(runnerId, entry) {
  const rid = String(runnerId || "");
  return p03.withIndexLock(rid, async () => {
    const target = p05.normalizeIndexEntry(entry);
    if (!target.id) return null;
    // M15: never touch the index of a task file written by a newer app.
    if (await p06.runnerRecordReadOnly(rid)) return null;
    const file = p01.reportIndexPath(rid);
    let payload = null;
    let exists = true;
    let corrupt = false;
    try {
      const raw = await fs.promises.readFile(file, "utf8");
      try {
        payload = JSON.parse(raw);
      } catch {
        corrupt = true;
      }
    } catch (error) {
      exists = false;
      if (error && error.code !== "ENOENT") p01.log(`could not read index for ${rid}: ${error?.message || error}`);
    }
    if (!exists || corrupt || !p05.validateIndexPayload(payload, rid)) {
      // No usable index (first run after upgrade, damaged file): build it from the directory first.
      const entries = await p06.rebuildReportIndexCore(rid, { allowWrite: true, indexCorrupt: corrupt });
      return applyIndexUpsert(rid, entries, target);
    }
    return applyIndexUpsert(rid, payload.reports.map(p05.normalizeIndexEntry), target);
  });
}


function removeReportIndexEntry(runnerId, id) {
  const rid = String(runnerId || "");
  const reportId = String(id == null ? "" : id);
  return p03.withIndexLock(rid, async () => {
    if (!reportId) return false;
    let payload = null;
    try {
      payload = JSON.parse(await fs.promises.readFile(p01.reportIndexPath(rid), "utf8"));
    } catch {
      return false;
    }
    if (!p05.validateIndexPayload(payload, rid)) return false;
    const entries = payload.reports.map(p05.normalizeIndexEntry);
    const next = entries.filter((entry) => entry.id !== reportId);
    const cache = p01.corruptReports.get(rid);
    if (cache) cache.delete(reportId);
    if (next.length === entries.length) return false;
    await p05.writeReportIndexCore(rid, next);
    return true;
  });
}
exports.readReportIndex = readReportIndex;
exports.writeReportIndex = writeReportIndex;
exports.applyIndexUpsert = applyIndexUpsert;
exports.upsertReportIndexEntry = upsertReportIndexEntry;
exports.removeReportIndexEntry = removeReportIndexEntry;
