const { path, fs } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");
const p03 = require("./read-only-error.cjs");
const p10 = require("./list-trash.cjs");


async function hardDeleteTrashEntry(entryName) {
  const name = p03.validateEntryName(entryName);
  const entryDir = path.join(p01.trashRoot(), name);
  if (!(await p01.pathExists(entryDir))) return false;
  await fs.promises.rm(entryDir, { recursive: true, force: true });
  p01.log(`hard-deleted trash entry ${name}`);
  return true;
}


/**
 * Accept milliseconds (canonical), `{maxAgeMs}` / `{maxAgeDays}`, and — for the
 * legacy caller `runnerActions.cjs` which forwards a day count — a small bare
 * number (1..999) as days. A retention under one second is meaningless, so this
 * never collides with a real millisecond value.
 */
function retentionMsOf(value) {
  if (value && typeof value === "object") {
    const ms = Number(value.maxAgeMs);
    if (Number.isFinite(ms) && ms >= 0) return ms;
    const days = Number(value.maxAgeDays);
    if (Number.isFinite(days) && days >= 0) return days * 24 * 60 * 60 * 1000;
    return p01.TRASH_RETENTION_MS;
  }
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < 0) return p01.TRASH_RETENTION_MS;
  if (numeric > 0 && numeric < 1000) return numeric * 24 * 60 * 60 * 1000;
  return numeric;
}


/** Drop trash entries older than `maxAgeMs` (30 days by default). Never throws. */
async function purgeTrash(maxAgeMs = p01.TRASH_RETENTION_MS) {
  const limitMs = retentionMsOf(maxAgeMs);
  let removed = 0;
  let kept = 0;
  let failed = 0;
  try {
    const entries = await p10.listTrash();
    const now = Date.now();
    for (const entry of entries) {
      const deletedAt = p02.timestampOf(entry.deletedAt);
      const age = deletedAt == null ? 0 : now - deletedAt;
      if (deletedAt == null || age < limitMs) {
        kept += 1;
        continue;
      }
      try {
        const done = await hardDeleteTrashEntry(entry.entryName);
        if (done) removed += 1;
        else kept += 1;
      } catch (error) {
        failed += 1;
        p01.log(`trash purge failed for ${entry.entryName}: ${error?.message || error}`);
      }
    }
  } catch (error) {
    failed += 1;
    p01.log(`trash purge failed: ${error?.message || error}`);
  }
  p01.log(`trash purge: removed ${removed}, kept ${kept}, failed ${failed} (retention ${Math.round(limitMs / 86400000)}d)`);
  return { removed, kept, failed };
}
exports.hardDeleteTrashEntry = hardDeleteTrashEntry;
exports.retentionMsOf = retentionMsOf;
exports.purgeTrash = purgeTrash;
