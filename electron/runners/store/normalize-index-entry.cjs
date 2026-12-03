const { SCHEMA_VERSION, fs, path } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");
const p03 = require("./read-only-error.cjs");


// ---------------------------------------------------------------------------
// Report index (`_index.json`, M11) — derived data, single writer = this module.
// ---------------------------------------------------------------------------

/** Exact index shape: metadata only, never text/prompt/summary. */
function normalizeIndexEntry(entry) {
  const source = entry && typeof entry === "object" && !Array.isArray(entry) ? entry : {};
  const startedAt = p02.numberOrNull(source.startedAt);
  const finishedAt = p02.numberOrNull(source.finishedAt);
  let durationMs = p02.numberOrNull(source.durationMs);
  if (durationMs == null && startedAt != null && finishedAt != null) {
    durationMs = Math.max(0, finishedAt - startedAt);
  }
  let toolCount = p02.numberOrNull(source.toolCount);
  if (toolCount == null) toolCount = Array.isArray(source.toolSteps) ? source.toolSteps.length : 0;
  toolCount = Math.max(0, Math.trunc(toolCount));
  const sizeBytes = p02.numberOrNull(source.sizeBytes);
  return {
    id: String(source.id == null ? "" : source.id),
    status: typeof source.status === "string" && source.status.trim() ? source.status.trim() : "unknown",
    startedAt: startedAt == null ? 0 : startedAt,
    finishedAt,
    durationMs,
    modelName: typeof source.modelName === "string" && source.modelName ? source.modelName : null,
    toolCount,
    sizeBytes: sizeBytes == null || sizeBytes < 0 ? 0 : Math.trunc(sizeBytes),
    hidden: source.hidden === true || source.hidden === "true",
  };
}


/**
 * Index entry for a report body. `sizeBytes` is taken from the caller when known
 * (exact file size), otherwise measured from the serialized body.
 */
function buildReportIndexEntry(report) {
  const source = report && typeof report === "object" && !Array.isArray(report) ? report : {};
  const hasSize = p02.numberOrNull(source.sizeBytes) != null;
  const entry = normalizeIndexEntry(source);
  if (!hasSize) {
    let bytes = 0;
    try {
      bytes = Buffer.byteLength(JSON.stringify(source), "utf8");
    } catch {
      bytes = 0;
    }
    entry.sizeBytes = bytes;
  }
  return entry;
}


function validateIndexPayload(payload, runnerId) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return false;
  if (!Array.isArray(payload.reports)) return false;
  if (payload.runnerId != null && String(payload.runnerId) !== String(runnerId)) return false;
  return payload.reports.every(
    (item) => item && typeof item === "object" && !Array.isArray(item) && typeof item.id === "string" && item.id,
  );
}


function corruptCount(runnerId) {
  const cache = p01.corruptReports.get(runnerId);
  return cache ? cache.size : 0;
}


async function writeReportIndexCore(runnerId, entries) {
  const rid = String(runnerId || "");
  if (!p03.isSafePathId(rid)) {
    const error = new Error(`invalid runner id: ${rid}`);
    error.code = "INVALID_ID";
    throw error;
  }
  const reports = [];
  const seen = new Set();
  for (const raw of Array.isArray(entries) ? entries : []) {
    const entry = normalizeIndexEntry(raw);
    if (!entry.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    reports.push(entry);
  }
  const payload = {
    version: SCHEMA_VERSION,
    runnerId: rid,
    updatedAt: Date.now(),
    count: reports.length,
    reports,
  };
  await p02.atomicWriteJson(p01.reportIndexPath(rid), payload);
  return payload;
}


/** A broken index is kept as `_index.json.corrupt` (never silently deleted). */
async function quarantineIndex(runnerId) {
  const file = p01.reportIndexPath(runnerId);
  let target = `${file}${p01.CORRUPT_INDEX_SUFFIX}`;
  try {
    // Never destroy an earlier quarantined copy: keep the newest under a timestamped name.
    if (await p01.pathExists(target)) target = `${target}-${Date.now().toString(36)}`;
    await fs.promises.rename(file, target);
    p01.log(`quarantined damaged index of ${runnerId} as ${path.basename(target)}`);
  } catch (error) {
    if (!error || error.code !== "ENOENT") {
      p01.log(`could not quarantine index for ${runnerId}: ${error?.message || error}`);
    }
  }
}
exports.normalizeIndexEntry = normalizeIndexEntry;
exports.buildReportIndexEntry = buildReportIndexEntry;
exports.validateIndexPayload = validateIndexPayload;
exports.corruptCount = corruptCount;
exports.writeReportIndexCore = writeReportIndexCore;
exports.quarantineIndex = quarantineIndex;
