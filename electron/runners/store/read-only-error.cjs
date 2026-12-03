const { path, fs, SCHEMA_VERSION } = require("./00-requires.cjs");
const p01 = require("./max-reports-per-runner.cjs");
const p02 = require("./stat-safe.cjs");


function readOnlyError(file, version) {
  const error = new Error(`read-only: ${path.basename(file)} was written by a newer app version`);
  error.code = "READ_ONLY";
  error.reason = "unsupported-schema-version";
  error.file = file;
  error.version = version;
  return error;
}


async function copyDirTree(srcDir, destDir) {
  await fs.promises.mkdir(destDir, { recursive: true });
  const items = await fs.promises.readdir(srcDir, { withFileTypes: true });
  for (const item of items) {
    const from = path.join(srcDir, item.name);
    const to = path.join(destDir, item.name);
    if (item.isDirectory()) await copyDirTree(from, to);
    else if (item.isFile()) await fs.promises.copyFile(from, to);
  }
}


function validateEntryName(entryName) {
  const name = String(entryName == null ? "" : entryName);
  const unsafe =
    !name ||
    name === "." ||
    name === ".." ||
    name.includes("/") ||
    name.includes("\\") ||
    name.includes("\u0000");
  if (unsafe) {
    const error = new Error(`invalid trash entry name: ${name}`);
    error.code = "INVALID_NAME";
    throw error;
  }
  return name;
}


/** Ids become file/directory names, so they must not be able to leave the runners tree. */
function isSafePathId(value) {
  const id = String(value == null ? "" : value);
  if (!id || id === "." || id === "..") return false;
  return !id.includes("/") && !id.includes("\\") && !id.includes("\u0000");
}


function withIndexLock(runnerId, task) {
  const key = String(runnerId || "");
  const previous = p01.indexLocks.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const tail = run.catch(() => {});
  p01.indexLocks.set(key, tail);
  tail.then(() => {
    if (p01.indexLocks.get(key) === tail) p01.indexLocks.delete(key);
  });
  return run;
}


async function listRunnerFiles() {
  await p01.ensureDirs();
  try {
    const names = await fs.promises.readdir(p01.runnersRoot());
    return names.filter((n) => n.endsWith(".json") && !n.endsWith(".tmp.json"));
  } catch {
    return [];
  }
}


async function readRunnerFile(id) {
  try {
    const raw = await fs.promises.readFile(p01.runnerPath(id), "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}


/**
 * Read a task record together with its schema state (M15).
 * @returns {{data: object|null, version: 1|2|"unsupported", readOnly: boolean}}
 */
async function readRunnerRecord(id) {
  const rid = String(id == null ? "" : id);
  if (!isSafePathId(rid)) return { data: null, version: 1, readOnly: false };
  const state = await p02.inspectFileSafe(p01.runnerPath(rid));
  if (!state.exists) return { data: null, version: 1, readOnly: false };
  return { data: state.data, version: state.version, readOnly: state.readOnly };
}


async function writeRunnerFile(runner) {
  if (!runner || typeof runner !== "object" || !runner.id) {
    const error = new Error("runner id is required");
    error.code = "INVALID_ID";
    throw error;
  }
  if (!isSafePathId(runner.id)) {
    const error = new Error(`invalid runner id: ${runner.id}`);
    error.code = "INVALID_ID";
    throw error;
  }
  await p01.ensureDirs();
  const file = p01.runnerPath(runner.id);
  const state = await p02.inspectFile(file);
  if (state.readOnly) throw readOnlyError(file, state.rawVersion);
  // Legacy version (no/older version) or damaged file: keep one copy before rewriting.
  if (state.exists && (state.version === 1 || state.corrupt)) await p02.backupOnce(file);
  // Keep the caller's in-memory record in sync with what lands on disk.
  runner.version = SCHEMA_VERSION;
  const payload = { ...runner, version: SCHEMA_VERSION };
  await p02.atomicWriteJson(file, payload);
  return payload;
}
exports.readOnlyError = readOnlyError;
exports.copyDirTree = copyDirTree;
exports.validateEntryName = validateEntryName;
exports.isSafePathId = isSafePathId;
exports.withIndexLock = withIndexLock;
exports.listRunnerFiles = listRunnerFiles;
exports.readRunnerFile = readRunnerFile;
exports.readRunnerRecord = readRunnerRecord;
exports.writeRunnerFile = writeRunnerFile;
