const { fs, path, parseSchemaVersion } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");


async function statSafe(file) {
  try {
    return await fs.promises.stat(file);
  } catch {
    return null;
  }
}


function signatureOf(stat) {
  if (!stat) return null;
  return `${stat.size}:${stat.mtimeMs}`;
}


async function readDirSafe(dir) {
  try {
    return await fs.promises.readdir(dir);
  } catch {
    return [];
  }
}


function numberOrNull(value) {
  if (value === null || value === undefined || value === "") return null;
  const numeric = typeof value === "number" ? value : Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}


function timestampOf(value) {
  const numeric = numberOrNull(value);
  if (numeric != null) return numeric;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}


/** Atomic JSON write: target is either the previous file or the full new one. */
async function atomicWriteJson(file, data) {
  const body = JSON.stringify(data, null, 2);
  const tmp = p01.tempPathFor(file);
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  try {
    await fs.promises.writeFile(tmp, body, "utf8");
    await fs.promises.rename(tmp, file);
  } catch (error) {
    try {
      await fs.promises.unlink(tmp);
    } catch {
      /* own tmp file, cleanup is best effort */
    }
    throw error;
  }
  return { bytes: Buffer.byteLength(body, "utf8") };
}


/** Read a stored record without throwing: ENOENT -> exists:false, unparsable -> corrupt:true. */
async function inspectFile(file) {
  let raw = null;
  try {
    raw = await fs.promises.readFile(file, "utf8");
  } catch (error) {
    if (error && error.code === "ENOENT") {
      return { exists: false, data: null, version: 1, rawVersion: null, readOnly: false, corrupt: false };
    }
    throw error;
  }
  let data = null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
  } catch {
    data = null;
  }
  const version = parseSchemaVersion(data);
  return {
    exists: true,
    data,
    version,
    rawVersion: data && data.version !== undefined ? data.version : null,
    readOnly: version === "unsupported",
    corrupt: !data,
  };
}


async function inspectFileSafe(file) {
  try {
    return await inspectFile(file);
  } catch (error) {
    p01.log(`could not read ${path.basename(file)}: ${error?.message || error}`);
    return { exists: false, data: null, version: 1, rawVersion: null, readOnly: false, corrupt: false };
  }
}


/** M15: exactly one `<file>.bak` before the first rewrite of a legacy/damaged file. */
async function backupOnce(file) {
  const bak = `${file}.bak`;
  if (await p01.pathExists(bak)) return false;
  try {
    await fs.promises.copyFile(file, bak, fs.constants.COPYFILE_EXCL);
    return true;
  } catch (error) {
    if (error && (error.code === "EEXIST" || error.code === "ENOENT")) return false;
    p01.log(`could not create backup for ${path.basename(file)}: ${error?.message || error}`);
    return false;
  }
}
exports.statSafe = statSafe;
exports.signatureOf = signatureOf;
exports.readDirSafe = readDirSafe;
exports.numberOrNull = numberOrNull;
exports.timestampOf = timestampOf;
exports.atomicWriteJson = atomicWriteJson;
exports.inspectFile = inspectFile;
exports.inspectFileSafe = inspectFileSafe;
exports.backupOnce = backupOnce;
