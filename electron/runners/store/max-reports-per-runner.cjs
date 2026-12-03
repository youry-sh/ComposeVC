const { path, crypto, fs } = require("./00-requires.cjs");
const p11 = require("./hard-delete-trash-entry.cjs");


const MAX_REPORTS_PER_RUNNER = 300;

const MAX_REPORT_TEXT = 150000;

const MAX_TOOL_STEPS = 250;

const RUNNERS_DIR_NAME = "runners";

const REPORTS_DIR_NAME = "reports";

const TRASH_DIR_NAME = ".trash";

const INDEX_FILE_NAME = "_index.json";

const CORRUPT_INDEX_SUFFIX = ".corrupt";

const TRASH_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;


let userDataPath = null;

let logger = null;


/** runnerId -> Map(reportId -> "size:mtimeMs") for report files that do not parse. */
const corruptReports = new Map();

/** Serializes index mutations per runnerId (report write / prune / delete run concurrently). */
const indexLocks = new Map();


function start(opts = {}) {
  if (opts.userDataPath) userDataPath = opts.userDataPath;
  if (typeof opts.logger === "function") logger = opts.logger;
  // Trash retention is enforced on start; failures are logged, never fatal.
  if (userDataPath) void p11.purgeTrash().catch(() => {});
}


function log(message) {
  const line = `[runnerStore] ${message}`;
  try {
    if (logger) logger(line);
    else console.warn(line);
  } catch {
    /* logging must never break storage */
  }
}


function runnersRoot() {
  if (!userDataPath) throw new Error("runner store not started");
  return path.join(userDataPath, RUNNERS_DIR_NAME);
}


function reportsRoot() {
  return path.join(runnersRoot(), REPORTS_DIR_NAME);
}


function reportsDirFor(runnerId) {
  return path.join(reportsRoot(), String(runnerId || "unknown"));
}


function reportIndexPath(runnerId) {
  return path.join(reportsDirFor(runnerId), INDEX_FILE_NAME);
}


function runnerPath(id) {
  return path.join(runnersRoot(), `${id}.json`);
}


function reportPath(runnerId, reportId) {
  return path.join(reportsDirFor(runnerId), `${reportId}.json`);
}


function trashRoot() {
  return path.join(runnersRoot(), TRASH_DIR_NAME);
}


function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString("hex")}`;
}


async function ensureDirs() {
  await fs.promises.mkdir(runnersRoot(), { recursive: true });
}


function tempPathFor(file) {
  // Unique tmp name: two concurrent writers of the same record can never share a tmp file.
  return `${file}.${process.pid.toString(36)}${crypto.randomBytes(3).toString("hex")}.tmp`;
}


async function pathExists(file) {
  try {
    await fs.promises.access(file);
    return true;
  } catch {
    return false;
  }
}
exports.MAX_REPORTS_PER_RUNNER = MAX_REPORTS_PER_RUNNER;
exports.MAX_REPORT_TEXT = MAX_REPORT_TEXT;
exports.MAX_TOOL_STEPS = MAX_TOOL_STEPS;
exports.RUNNERS_DIR_NAME = RUNNERS_DIR_NAME;
exports.REPORTS_DIR_NAME = REPORTS_DIR_NAME;
exports.TRASH_DIR_NAME = TRASH_DIR_NAME;
exports.INDEX_FILE_NAME = INDEX_FILE_NAME;
exports.CORRUPT_INDEX_SUFFIX = CORRUPT_INDEX_SUFFIX;
exports.TRASH_RETENTION_MS = TRASH_RETENTION_MS;
exports.userDataPath = userDataPath;
exports.logger = logger;
exports.corruptReports = corruptReports;
exports.indexLocks = indexLocks;
exports.start = start;
exports.log = log;
exports.runnersRoot = runnersRoot;
exports.reportsRoot = reportsRoot;
exports.reportsDirFor = reportsDirFor;
exports.reportIndexPath = reportIndexPath;
exports.runnerPath = runnerPath;
exports.reportPath = reportPath;
exports.trashRoot = trashRoot;
exports.uid = uid;
exports.ensureDirs = ensureDirs;
exports.tempPathFor = tempPathFor;
exports.pathExists = pathExists;
