const { fs, path } = require("./00-requires.cjs");
const { STORE_VERSION, META_CORRUPT_SUFFIX, META_FILE, READ_ONLY_UNREADABLE_INDEX } = require("./store-version.cjs");
const { rememberNotice } = require("./format-bytes.cjs");
const { fsyncDirBestEffort, normalizeMeta } = require("./normalize-subpath.cjs");


/** Atomic JSON write: `<file>.<pid>.tmp` → fsync → rename. */
function writeFileAtomicSync(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  try {
    const fd = fs.openSync(tmpPath, "w");
    try {
      fs.writeFileSync(fd, data, "utf8");
      // Flush before the rename: a crash must leave either the old file or a
      // complete new one, never a zero-length index.
      fs.fsyncSync(fd);
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        /* the write above already failed and will be reported */
      }
    }
  } catch (error) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* nothing else to clean up; the real error is below */
    }
    throw error;
  }
  try {
    fs.renameSync(tmpPath, filePath);
  } catch (error) {
    if (["EPERM", "EEXIST", "EACCES"].includes(error?.code)) {
      try {
        fs.rmSync(filePath, { force: true });
      } catch {
        /* the retry below reports the real failure */
      }
      fs.renameSync(tmpPath, filePath);
      fsyncDirBestEffort(path.dirname(filePath));
      return;
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      /* ignore cleanup failure, the original error is more useful */
    }
    throw error;
  }
  fsyncDirBestEffort(path.dirname(filePath));
}


/** Write `{version:2, entries}`; returns the object that landed on disk. */
function persistIndex(metaFile, meta) {
  const normalized = normalizeMeta(meta);
  const payload = { version: STORE_VERSION, entries: normalized.entries };
  writeFileAtomicSync(metaFile, JSON.stringify(payload, null, 2));
  return { version: STORE_VERSION, entries: normalized.entries };
}


/* --------------------------------------------------- read / migrate / heal */

/**
 * Broken JSON: archive the file (never delete it) and start from an empty v2
 * index. If the archive rename fails we refuse to overwrite anything and open
 * the store read-only — the user can still rescue the file by hand.
 */
function recoverCorruptIndex(metaFile) {
  const base = `${metaFile}${META_CORRUPT_SUFFIX}`;
  const target = fs.existsSync(base) ? `${base}.${Date.now()}` : base;
  let archivedTo = null;
  try {
    fs.renameSync(metaFile, target);
    archivedTo = target;
  } catch {
    const notice = rememberNotice(metaFile, {
      code: "index-corrupt",
      message: `Файл ${META_FILE} повреждён и не может быть переименован в ${path.basename(base)} — индекс открыт только для чтения.`,
      file: metaFile,
      archivedTo: null,
    });
    return {
      version: STORE_VERSION,
      entries: {},
      readOnly: true,
      readOnlyReason: READ_ONLY_UNREADABLE_INDEX,
      notice,
    };
  }

  const meta = persistIndex(metaFile, { entries: {} });
  const notice = rememberNotice(metaFile, {
    code: "index-corrupt",
    message: `Файл ${META_FILE} повреждён: сохранён как ${path.basename(archivedTo)} и создан пустой индекс.`,
    file: metaFile,
    archivedTo,
  });
  return {
    ...meta,
    readOnly: false,
    readOnlyReason: null,
    notice,
  };
}
module.exports = { writeFileAtomicSync, persistIndex, recoverCorruptIndex };
