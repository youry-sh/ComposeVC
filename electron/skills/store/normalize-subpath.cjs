const { isValidSlug, fs } = require("./00-requires.cjs");
const { CONTENT_HASH_RE, INSTALL_KINDS } = require("./store-version.cjs");
const { normalizeInstalledAt, normalizeTimestampOrNull } = require("./format-bytes.cjs");


function normalizeSubpath(value) {
  if (typeof value !== "string") return "";
  const raw = value.replace(/\\/g, "/").trim().replace(/^\/+/, "").replace(/\/+$/, "");
  if (!raw) return "";
  if (raw.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) return "";
  if (/[\u0000-\u001f]/.test(raw)) return "";
  return raw.slice(0, 512);
}


/** sha256 hex or `null`; anything else (a partial write, a stale format) is null. */
function normalizeContentHash(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  return CONTENT_HASH_RE.test(text) ? text : null;
}


/** `'git' | 'folder' | null` — nothing else is meaningful (D7). */
function normalizeInstallKind(value) {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  return INSTALL_KINDS.has(text) ? text : null;
}


function normalizeMetaEntry(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const installedAt = normalizeInstalledAt(raw.installedAt);
  const entry = {
    enabled: raw.enabled !== false,
    sourceUrl: typeof raw.sourceUrl === "string" ? raw.sourceUrl.trim().slice(0, 2048) : "",
    subpath: normalizeSubpath(raw.subpath),
  };
  // No date ⇒ no field at all: `""` would look like a date that exists but is empty.
  if (installedAt) entry.installedAt = installedAt;
  // v2 fields are always present so the on-disk schema has one shape.
  entry.contentHash = normalizeContentHash(raw.contentHash);
  entry.lastCheckedAt = normalizeTimestampOrNull(raw.lastCheckedAt);
  entry.installKind = normalizeInstallKind(raw.installKind);
  return entry;
}


/** `{slug: entry}` from any object, dropping impossible slug names. */
function normalizeEntries(source) {
  const entries = {};
  if (!source || typeof source !== "object" || Array.isArray(source)) return entries;
  for (const [slug, entry] of Object.entries(source)) {
    if (!isValidSlug(slug)) continue;
    const normalized = normalizeMetaEntry(entry);
    if (normalized) entries[slug] = normalized;
  }
  return entries;
}


/**
 * D4: no version / 1 / "1" ⇒ v1 (migrate), 2 / "2" ⇒ v2, everything else
 * (3+, floats, unknown strings, objects) ⇒ `null` ⇒ read-only.
 */
function detectIndexVersion(value) {
  if (value === undefined || value === null) return 1;
  if (typeof value === "number") {
    if (value === 1) return 1;
    if (value === 2) return 2;
    return null;
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (text === "1") return 1;
    if (text === "2") return 2;
  }
  return null;
}


/**
 * Normalize any index object. `version` is the version actually found on disk
 * (1 or 2), or `null` when the value is not one this store understands — the
 * old "always report 1" behaviour is what made v2 impossible.
 */
function normalizeMeta(raw) {
  const record = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    version: detectIndexVersion(record.version),
    entries: normalizeEntries(record.entries),
  };
}


/* --------------------------------------------------------- atomic writes */

function fsyncDirBestEffort(dir) {
  try {
    const fd = fs.openSync(dir, "r");
    try {
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    /* not supported on every platform (Windows); the rename already happened */
  }
}
module.exports = { normalizeSubpath, normalizeContentHash, normalizeInstallKind, normalizeMetaEntry, normalizeEntries, detectIndexVersion, normalizeMeta, fsyncDirBestEffort };
