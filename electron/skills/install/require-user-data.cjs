const { store, path } = require("./00-requires.cjs");
const { skillError, fsp } = require("./fsp.cjs");


function requireUserData(userDataPath) {
  try {
    return store.requireUserDataPath(userDataPath);
  } catch (error) {
    throw skillError("INVALID_PATH", error?.message || "Skills требуют Electron userDataPath", {
      field: "userDataPath",
      value: typeof userDataPath === "string" ? userDataPath : "",
      reason: "user-data-path",
    });
  }
}


/* ----------------------------------------------------------- job folders */

/** Relative-path containment test, used before any `realpath` is available. */
function isInside(root, target) {
  const relative = path.relative(root, target);
  return relative === "" || (Boolean(relative) && !relative.startsWith("..") && !path.isAbsolute(relative));
}


function quarantineRoot(userDataPath) {
  return path.join(userDataPath, "skills-quarantine");
}


function backupRoot(userDataPath) {
  return path.join(userDataPath, "skills-backup");
}


function trashRoot(userDataPath) {
  return path.join(userDataPath, "skills-trash");
}


function quarantineJobDir(userDataPath, jobId) {
  const root = quarantineRoot(userDataPath);
  const dir = path.join(root, jobId);
  if (!isInside(root, dir) || dir === root) {
    throw skillError("INVALID_PATH", "Путь карантина вышел за пределы папки карантина", {
      field: "jobId",
      value: jobId,
      expected: `внутри ${root}`,
    });
  }
  return dir;
}


function backupStamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, "-");
}


/** `….startsWith(root + path.sep)` — the only accepted containment test (M10). */
function assertInsideRoot(root, target, details = {}) {
  const rootResolved = path.resolve(root);
  const targetResolved = path.resolve(target);
  if (targetResolved !== rootResolved && !targetResolved.startsWith(rootResolved + path.sep)) {
    throw skillError("INVALID_PATH", "Путь выходит за пределы разрешённой папки", {
      field: details.field || "path",
      value: String(target),
      expected: `внутри ${rootResolved}`,
      ...(details.reason ? { reason: details.reason } : {}),
    });
  }
  return targetResolved;
}


async function lstatOrNull(target) {
  try {
    return await fsp.lstat(target);
  } catch {
    return null;
  }
}


/** `realpath` + "must be a real directory" — never follows the last segment twice. */
async function realDirOrThrow(target, message) {
  let real;
  try {
    real = await fsp.realpath(target);
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw skillError("NOT_FOUND", message || `Папка не найдена: ${target}`, {
        field: "path",
        value: String(target),
      });
    }
    throw skillError("IO_ERROR", `Не удалось разрешить путь "${target}": ${error?.message || error}`, {
      field: "path",
      value: String(target),
    });
  }
  const stats = await lstatOrNull(real);
  if (!stats || !stats.isDirectory()) {
    throw skillError("NOT_FOUND", message || `Папка не найдена: ${target}`, {
      field: "path",
      value: String(target),
    });
  }
  return real;
}
module.exports = { requireUserData, isInside, quarantineRoot, backupRoot, trashRoot, quarantineJobDir, backupStamp, assertInsideRoot, lstatOrNull, realDirOrThrow };
