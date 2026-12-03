/**
 * Cross-process lock for userData/proxy/store.json.
 *
 * External importers (e.g. the Grok bulk-login script) mutate the same file.
 * Without a shared lock, app save + script save interleave and one side wins
 * with a stale snapshot — which wipes freshly imported accounts.
 *
 * Protocol (must stay identical to script/grok/lopster_store.py FileLock):
 * - winner atomically creates <store>.lock via O_EXCL
 * - lock content is the owner pid
 * - locks older than STALE_MS are considered abandoned and broken
 */

const fs = require("fs");
const path = require("path");

const DEFAULT_TIMEOUT_MS = 20000;
const STALE_MS = 30000;
const RETRY_MS = 60;
const MAX_TIMEOUT_MS = 2_147_483_647;

function lockPathFor(file) {
  return `${file}.lock`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Jitter keeps several waiting processes from re-creating the lock in lockstep. */
function retryDelay() {
  return RETRY_MS + Math.floor(Math.random() * RETRY_MS);
}

/** NaN would make the deadline never pass (`Date.now() > NaN` is false) — i.e. hang forever. */
function normalizeTimeout(timeoutMs) {
  const n = Number(timeoutMs);
  if (!Number.isFinite(n) || n < 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(n, MAX_TIMEOUT_MS);
}

async function statOrNull(file) {
  try {
    return await fs.promises.stat(file);
  } catch {
    return null;
  }
}

async function acquire(file, timeoutMs = DEFAULT_TIMEOUT_MS) {
  const lockFile = lockPathFor(file);
  await fs.promises.mkdir(path.dirname(lockFile), { recursive: true });
  const deadline = Date.now() + normalizeTimeout(timeoutMs);

  for (;;) {
    try {
      const handle = await fs.promises.open(lockFile, "wx");
      try {
        await handle.writeFile(String(process.pid), "utf8");
      } catch (err) {
        // A lock file with no owner would block every other process until it goes
        // stale — drop it before surfacing the real failure.
        await fs.promises.unlink(lockFile).catch(() => {});
        throw err;
      } finally {
        await handle.close();
      }
      return lockFile;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      const first = await statOrNull(lockFile);
      const seenStale = first ? Date.now() - first.mtimeMs > STALE_MS : false;
      if (seenStale) {
        // Re-read right before unlinking: the old owner may have released and another
        // process may already have created a fresh lock — never break someone else's.
        const again = await statOrNull(lockFile);
        const stillSameStale =
          again && again.mtimeMs === first.mtimeMs && Date.now() - again.mtimeMs > STALE_MS;
        if (stillSameStale) {
          const removed = await fs.promises.unlink(lockFile).then(
            () => true,
            () => false
          );
          if (removed) continue;
        }
        // Not removable (permissions) or refreshed: wait instead of spinning hot.
      }
      if (Date.now() > deadline) return null;
      await sleep(retryDelay());
    }
  }
}

async function release(lockFile) {
  if (!lockFile) return;
  let owner;
  try {
    owner = (await fs.promises.readFile(lockFile, "utf8")).trim();
  } catch {
    return; // already released or never created
  }
  // Our lock may have been broken as stale and re-taken by another process:
  // deleting it then would hand two owners the same file.
  if (owner && owner !== String(process.pid)) return;
  await fs.promises.unlink(lockFile).catch(() => {});
}

/**
 * Run fn while holding the cross-process lock.
 * On timeout the work still runs (availability over strictness) — the store's
 * own anti-wipe guards remain the last line of defence.
 */
async function withFileLock(file, fn, timeoutMs = DEFAULT_TIMEOUT_MS) {
  if (typeof fn !== "function") throw new TypeError("withFileLock: fn must be a function");
  const lockFile = await acquire(file, timeoutMs);
  if (!lockFile) {
    console.error(`storeLock: timeout waiting for ${lockPathFor(file)} — proceeding unlocked`);
    return fn();
  }
  try {
    return await fn();
  } finally {
    await release(lockFile);
  }
}

module.exports = { withFileLock, acquire, release, lockPathFor, STALE_MS };
