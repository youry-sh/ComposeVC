const { fs, path } = require("./00-requires.cjs");
const { META_BACKUP_SUFFIX, createError, STORE_VERSION, READ_ONLY_UNREADABLE_INDEX, META_FILE, READ_ONLY_UNKNOWN_VERSION, skillsMetaPath } = require("./store-version.cjs");
const { emptyMeta, hasOwn, takeNotice, withIndexLock } = require("./format-bytes.cjs");
const { detectIndexVersion, normalizeEntries } = require("./normalize-subpath.cjs");
const { persistIndex, recoverCorruptIndex } = require("./write-file-atomic-sync.cjs");


/**
 * v1 → v2. The backup is the original bytes and is created exactly once
 * (`COPYFILE_EXCL`): after this write the file says `version:2`, so a second
 * run never migrates again — a crash between backup and write only repeats
 * the same migration.
 */
function migrateIndexFile(metaFile, entries) {
  const backup = `${metaFile}${META_BACKUP_SUFFIX}`;
  try {
    fs.copyFileSync(metaFile, backup, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (error?.code !== "EEXIST") {
      throw createError(
        `Не удалось создать резервную копию ${path.basename(backup)}: ${error?.message || error}`,
        "meta-write-failed"
      );
    }
  }
  const meta = persistIndex(metaFile, { entries });
  return { ...meta, readOnly: false, readOnlyReason: null };
}


/**
 * Read the index file. Never mutates it except for the two documented repairs
 * (v1 → v2 migration, unparsable JSON archive) — a v2 read does not rewrite
 * the file, so its bytes (and mtime) stay stable.
 */
function readIndexFileCore(metaFile) {
  let text;
  try {
    text = fs.readFileSync(metaFile, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return emptyMeta();
    // Something else occupies the index path (a folder, a file where the
    // skills folder should be). Do not overwrite it: read-only is truthful.
    if (error?.code === "EISDIR" || error?.code === "ENOTDIR") {
      return {
        version: STORE_VERSION,
        entries: {},
        readOnly: true,
        readOnlyReason: READ_ONLY_UNREADABLE_INDEX,
      };
    }
    throw createError(
      `Не удалось прочитать ${META_FILE}: ${error?.message || error}`,
      error?.code === "EACCES" ? "invalid-permissions" : "meta-read-failed"
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return recoverCorruptIndex(metaFile);
  }

  const record = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  const version = detectIndexVersion(record.version);
  const entries = normalizeEntries(record.entries);

  if (version === 1) return migrateIndexFile(metaFile, entries);
  if (version === 2) {
    return { version: STORE_VERSION, entries, readOnly: false, readOnlyReason: null };
  }
  // Version 3+, a float, an unknown word… — not ours to touch (D4/A7).
  return {
    version: STORE_VERSION,
    indexVersion: hasOwn(record, "version") ? record.version : null,
    entries,
    readOnly: true,
    readOnlyReason: READ_ONLY_UNKNOWN_VERSION,
  };
}


/**
 * Index read with the pending session notice attached (taken, so it is
 * reported exactly once — including when this very read healed the file).
 */
function readIndexFile(metaFile) {
  const meta = readIndexFileCore(metaFile);
  const notice = takeNotice(metaFile);
  return notice ? { ...meta, notice } : meta;
}


function readOnlyError(meta) {
  const reason = meta && meta.readOnlyReason ? meta.readOnlyReason : READ_ONLY_UNKNOWN_VERSION;
  const found = meta && hasOwn(meta, "indexVersion") ? String(meta.indexVersion) : "";
  const message =
    reason === READ_ONLY_UNKNOWN_VERSION
      ? `Индекс скилов открыт только для чтения: неизвестная версия ${META_FILE}${found ? ` (${found})` : ""}. Файл не изменяется.`
      : `Индекс скилов открыт только для чтения: ${META_FILE} не читается как индекс. Файл не изменяется.`;
  const error = createError(message, "READ_ONLY");
  error.details = { reason };
  return error;
}


function ensureWritable(meta) {
  if (meta && meta.readOnly === true) throw readOnlyError(meta);
  return meta;
}


/* ------------------------------------------------------------- public API */

/** Read `skills.json` under the index lock (migrates v1, heals broken JSON). */
function readMeta(userDataPath) {
  return withIndexLock(userDataPath, () => readIndexFile(skillsMetaPath(userDataPath)));
}
module.exports = { migrateIndexFile, readIndexFileCore, readIndexFile, readOnlyError, ensureWritable, readMeta };
