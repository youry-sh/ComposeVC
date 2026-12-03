const { path } = require("./00-requires.cjs");
const { errorFromException, SWEEP_MAX_AGE_MS, fsp, activeJobs, okResult } = require("./fsp.cjs");
const { requireUserData, quarantineRoot, trashRoot, lstatOrNull } = require("./require-user-data.cjs");
const { defaultSweepLog } = require("./preview-file.cjs");


/**
 * Startup hygiene (M8): drop `skills-quarantine/*` and `skills-trash/*` folders
 * older than 24 h, one log line each. Missing folders are not an error.
 *
 * @param {{userDataPath:string, maxAgeMs?:number, log?:Function}} input
 */
async function sweep(input = {}) {
  const options = input && typeof input === "object" ? input : {};
  let userDataPath;
  try {
    userDataPath = requireUserData(options.userDataPath);
  } catch (error) {
    return errorFromException(error, "INVALID_PATH");
  }

  const requested = Number(options.maxAgeMs);
  const maxAgeMs = Number.isFinite(requested) && requested > 0 ? requested : SWEEP_MAX_AGE_MS;
  const log = typeof options.log === "function" ? options.log : defaultSweepLog;
  const now = Date.now();
  const data = { removed: [], kept: [], failed: [], roots: 0 };

  for (const [label, root] of [
    ["quarantine", quarantineRoot(userDataPath)],
    ["trash", trashRoot(userDataPath)],
  ]) {
    let entries;
    try {
      entries = await fsp.readdir(root, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "ENOTDIR") continue;
      data.failed.push({ path: root, error: error?.message || String(error) });
      continue;
    }
    data.roots += 1;
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const abs = path.join(root, entry.name);
      // Never sweep a folder a live job still owns.
      if (label === "quarantine" && activeJobs.has(entry.name)) {
        data.kept.push(abs);
        continue;
      }
      const stats = await lstatOrNull(abs);
      if (!stats) continue;
      const age = now - Number(stats.mtimeMs || 0);
      if (!Number.isFinite(age) || age < maxAgeMs) {
        data.kept.push(abs);
        continue;
      }
      try {
        await fsp.rm(abs, { recursive: true, force: true });
        data.removed.push(abs);
        log(`[skills] sweep: удалена "${abs}" (старше ${Math.round(maxAgeMs / 3_600_000)} ч)`);
      } catch (error) {
        data.failed.push({ path: abs, error: error?.message || String(error) });
      }
    }
  }

  return okResult(data);
}
module.exports = { sweep };
