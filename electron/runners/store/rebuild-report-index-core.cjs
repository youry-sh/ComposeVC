const { path, fs } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");
const p03 = require("./read-only-error.cjs");
const p04 = require("./delete-runner-file.cjs");
const p05 = require("./normalize-index-entry.cjs");


/** Rebuild entries from the directory (names + metadata); unparsable reports are skipped (7.1). */
async function rebuildReportIndexCore(runnerId, opts = {}) {
  const rid = String(runnerId || "");
  const allowWrite = opts.allowWrite !== false;
  const dir = p01.reportsDirFor(rid);
  const ids = await p04.listReportIds(rid);
  const entries = [];
  const corrupt = new Map();
  for (const id of ids) {
    const file = path.join(dir, `${id}.json`);
    const report = await p04.readReportFile(rid, id);
    if (!report || typeof report !== "object" || Array.isArray(report)) {
      const stat = await p02.statSafe(file);
      // Gone between readdir and read: not corrupt, just deleted.
      if (stat) corrupt.set(id, p02.signatureOf(stat));
      continue;
    }
    const source = { ...report, id };
    const stat = await p02.statSafe(file);
    if (stat) source.sizeBytes = stat.size;
    entries.push(p05.buildReportIndexEntry(source));
  }
  entries.sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  if (allowWrite) {
    if (opts.indexCorrupt) await p05.quarantineIndex(rid);
    await p05.writeReportIndexCore(rid, entries);
  }
  p01.corruptReports.set(rid, corrupt);
  p01.log(
    `${allowWrite ? "rebuilt" : "parsed"} _index.json for runner ${rid}: ${entries.length} report(s), ${corrupt.size} corrupt file(s)`,
  );
  return entries;
}


/** M15: a task file written by a newer app is read-only, so its index is never updated. */
async function runnerRecordReadOnly(runnerId) {
  const state = await p02.inspectFileSafe(p01.runnerPath(runnerId));
  return state.exists && state.readOnly;
}


async function readReportIndexCore(runnerId, opts = {}) {
  const rid = String(runnerId || "");
  if (!p03.isSafePathId(rid)) return { entries: [], rebuilt: false, corrupt: 0 };
  // M15 is checked only when an index write is actually about to happen.
  const resolveAllowWrite = async () =>
    opts.allowWrite !== false ? !(await runnerRecordReadOnly(rid)) : false;
  const dir = p01.reportsDirFor(rid);
  const ids = await p04.listReportIds(rid);
  const idSet = new Set(ids);
  const indexFile = p01.reportIndexPath(rid);
  const indexExists = await p01.pathExists(indexFile);

  if (!indexExists) {
    if (!ids.length) {
      p01.corruptReports.delete(rid);
      return { entries: [], rebuilt: false, corrupt: 0 };
    }
    const entries = await rebuildReportIndexCore(rid, {
      allowWrite: await resolveAllowWrite(),
      indexCorrupt: false,
    });
    return { entries, rebuilt: true, corrupt: p05.corruptCount(rid) };
  }

  let payload = null;
  let indexCorrupt = false;
  // The file exists (pathExists), so a read failure is a real IO problem, not corruption.
  const indexRaw = await fs.promises.readFile(indexFile, "utf8");
  try {
    payload = JSON.parse(indexRaw);
  } catch {
    indexCorrupt = true;
  }
  if (!indexCorrupt && !p05.validateIndexPayload(payload, rid)) indexCorrupt = true;

  if (!indexCorrupt) {
    const entries = payload.reports.map(p05.normalizeIndexEntry).filter((entry) => entry.id);
    const entryIds = new Set(entries.map((entry) => entry.id));
    const count = p02.numberOrNull(payload.count);
    let stale = count !== entries.length;
    if (!stale) {
      for (const id of entryIds) {
        if (!idSet.has(id)) {
          stale = true;
          break;
        }
      }
    }
    if (!stale) {
      // Files without an entry are allowed only when they are the known-corrupt ones.
      const unexplained = ids.filter((id) => !entryIds.has(id));
      const cache = p01.corruptReports.get(rid) || new Map();
      const nextCache = new Map();
      for (const id of unexplained) {
        const signature = cache.get(id);
        const stat = signature ? await p02.statSafe(path.join(dir, `${id}.json`)) : null;
        if (!signature || !stat || p02.signatureOf(stat) !== signature) {
          stale = true;
          break;
        }
        nextCache.set(id, signature);
      }
      if (!stale) {
        if (nextCache.size) p01.corruptReports.set(rid, nextCache);
        else p01.corruptReports.delete(rid);
        return { entries, rebuilt: false, corrupt: nextCache.size };
      }
    }
  }

  const entries = await rebuildReportIndexCore(rid, {
    allowWrite: await resolveAllowWrite(),
    indexCorrupt,
  });
  return { entries, rebuilt: true, corrupt: p05.corruptCount(rid) };
}
exports.rebuildReportIndexCore = rebuildReportIndexCore;
exports.runnerRecordReadOnly = runnerRecordReadOnly;
exports.readReportIndexCore = readReportIndexCore;
