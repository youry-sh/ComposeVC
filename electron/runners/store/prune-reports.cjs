const { fs, path } = require("./00-requires.cjs");
const { MAX_REPORTS_PER_RUNNER, reportIndexPath, reportPath, log, corruptReports, trashRoot } = require("./max-reports-per-runner.cjs");
const { statSafe, signatureOf } = require("./stat-safe.cjs");
const { isSafePathId, withIndexLock } = require("./read-only-error.cjs");
const { listReportIds, readReportFile } = require("./delete-runner-file.cjs");
const { validateIndexPayload, normalizeIndexEntry, buildReportIndexEntry, writeReportIndexCore } = require("./normalize-index-entry.cjs");


// ---------------------------------------------------------------------------
// Retention
// ---------------------------------------------------------------------------

/**
 * Keep the newest `max` reports per runner (hidden ones occupy the limit too),
 * then rewrite `_index.json` synchronously so the list never disagrees with the disk.
 */
async function pruneReports(runnerId, max = MAX_REPORTS_PER_RUNNER) {
  const rid = String(runnerId == null ? "" : runnerId);
  if (!isSafePathId(rid)) return { removed: 0, kept: 0 };
  const rawMax = Number(max);
  const limit = Number.isFinite(rawMax) && rawMax >= 0 ? Math.trunc(rawMax) : MAX_REPORTS_PER_RUNNER;
  return withIndexLock(rid, async () => {
    const ids = await listReportIds(rid);
    if (ids.length <= limit) return { removed: 0, kept: ids.length };
    const diskIds = new Set(ids);

    let indexed = [];
    try {
      const payload = JSON.parse(await fs.promises.readFile(reportIndexPath(rid), "utf8"));
      if (validateIndexPayload(payload, rid)) indexed = payload.reports.map(normalizeIndexEntry);
    } catch {
      indexed = [];
    }

    const byId = new Map(indexed.map((entry) => [entry.id, entry]));
    // Ids whose body could actually be read — only those belong in the index (7.1).
    const validIds = new Set(indexed.map((entry) => entry.id));
    const corruptSignatures = new Map();
    for (const id of ids) {
      if (byId.has(id)) continue;
      const report = await readReportFile(rid, id);
      if (report && typeof report === "object") {
        const file = reportPath(rid, id);
        const stat = await statSafe(file);
        const source = { ...report, id };
        if (stat) source.sizeBytes = stat.size;
        byId.set(id, buildReportIndexEntry(source));
        validIds.add(id);
      } else {
        // Corrupt bodies still count towards retention; they are pruned oldest-first.
        byId.set(id, normalizeIndexEntry({ id, startedAt: 0 }));
        const stat = await statSafe(reportPath(rid, id));
        if (stat) corruptSignatures.set(id, signatureOf(stat));
      }
    }

    const ordered = Array.from(byId.values()).sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
    const keep = ordered.slice(0, limit);
    const drop = ordered.slice(limit);
    let removed = 0;
    for (const item of drop) {
      try {
        await fs.promises.unlink(reportPath(rid, item.id));
        removed += 1;
      } catch (error) {
        if (error && error.code !== "ENOENT") {
          log(`prune could not remove report ${item.id} of ${rid}: ${error?.message || error}`);
        }
      }
    }

    const keepIds = new Set(keep.map((entry) => entry.id));
    const indexEntries = keep
      .filter((entry) => validIds.has(entry.id) && diskIds.has(entry.id))
      .map(normalizeIndexEntry);
    await writeReportIndexCore(rid, indexEntries);
    const keptCorrupt = new Map();
    for (const [id, signature] of corruptSignatures) {
      if (keepIds.has(id)) keptCorrupt.set(id, signature);
    }
    if (keptCorrupt.size) corruptReports.set(rid, keptCorrupt);
    else corruptReports.delete(rid);
    return { removed, kept: keepIds.size };
  });
}


// ---------------------------------------------------------------------------
// Soft delete: `runners/.trash/<id>-<ts>/` (M7 / 6.1)
// ---------------------------------------------------------------------------

async function createTrashEntryDir(id, deletedAt) {
  await fs.promises.mkdir(trashRoot(), { recursive: true });
  const base = `${id}-${deletedAt}`;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const name = attempt === 0 ? base : `${base}-${attempt}`;
    try {
      await fs.promises.mkdir(path.join(trashRoot(), name));
      return name;
    } catch (error) {
      if (error && error.code === "EEXIST") continue;
      throw error;
    }
  }
  const error = new Error(`could not allocate a trash entry for ${id}`);
  error.code = "TRASH_CONFLICT";
  throw error;
}
module.exports = { pruneReports, createTrashEntryDir };
