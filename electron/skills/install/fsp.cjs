const { fs } = require("./00-requires.cjs");

const fsp = fs.promises;


const CLONE_TIMEOUT_MS = 180_000;

const GIT_CHECK_TIMEOUT_MS = 10_000;

const KILL_GRACE_MS = 3_000;

const MAX_SKILL_BYTES = 100 * 1024 * 1024;

/** Deep enough for plugin marketplaces: plugins/<plugin>/skills/<skill>. */
const MAX_SEARCH_DEPTH = 4;

const MAX_CANDIDATES = 50;

const MAX_LOG_LINES = 40;

const MAX_PROGRESS_LINE_CHARS = 400;

const MAX_JOB_ID_CHARS = 120;

/** One file shown in the preview panel (M10). */
const MAX_FILE_BYTES = 2 * 1024 * 1024;

/** `preview.text` cap — `preview.totalChars` keeps the real length (M7 / A44). */
const PREVIEW_MAX_CHARS = 65_536;

/** Tree / folder-import walk budget (M10). */
const MAX_TREE_DEPTH = 5;

const MAX_TREE_NODES = 500;

/** A prepared job nobody commits is dropped (quarantine + lock) after this. */
const JOB_TTL_MS = 15 * 60 * 1000;

/** Quarantine / trash folders older than 24 h are swept at startup (M8). */
const SWEEP_MAX_AGE_MS = 24 * 60 * 60 * 1000;

const HTTP_URL_WARNING =
  "Установка по http:// без шифрования — содержимое скила может быть подменено";


/** jobId → job. A prepared job owns its quarantine until commit/cancel. */
const activeJobs = new Map();

/** slug → jobId. A second prepare() of the same slug answers LOCKED. */
const slugLocks = new Map();


/* -------------------------------------------------------- typed errors (M6) */

/** The only error codes the renderer knows about (M6). */
const CONTRACT_CODES = new Set([
  "NOT_FOUND",
  "EXISTS",
  "LOCKED",
  "CONFLICT",
  "INVALID_PATH",
  "TOO_BIG",
  "TOO_DEEP",
  "TOO_MANY_NODES",
  "NO_SKILL_MD",
  "INVALID_SLUG",
  "NAME_MISMATCH",
  "INVALID_DESCRIPTION",
  "PARSE_ERROR",
  "CANCELLED",
  "OFFLINE",
  "READ_ONLY",
  "IO_ERROR",
]);


function normalizeCode(code, fallback = "IO_ERROR") {
  const value = String(code == null ? "" : code).trim().toUpperCase();
  return CONTRACT_CODES.has(value) ? value : fallback;
}


function skillError(code, message, details) {
  const error = new Error(message || code);
  error.code = normalizeCode(code);
  error.details = details && typeof details === "object" ? details : {};
  error.isSkillError = true;
  return error;
}


function cancelledError(message) {
  return skillError("CANCELLED", message || "Установка отменена", { reason: "cancelled" });
}


function okResult(data) {
  return { ok: true, data };
}


function errorResult(code, message, details) {
  return {
    ok: false,
    error: {
      code: normalizeCode(code),
      message: String(message == null ? "" : message),
      details: details && typeof details === "object" ? details : {},
    },
  };
}


/** Any thrown value → the M6 result. Never leaks a bare string. */
function errorFromException(error, fallbackCode = "IO_ERROR") {
  if (error && error.isSkillError) return errorResult(error.code, error.message, error.details);
  const fsCode = error && typeof error.code === "string" ? error.code.toUpperCase() : "";
  const code = fsCode === "ENOENT" ? "NOT_FOUND" : normalizeCode(fallbackCode, "IO_ERROR");
  const message = (error && error.message) || String(error || "") || "Неизвестная ошибка";
  return errorResult(code, message, fsCode ? { reason: "fs-error", value: fsCode } : {});
}
module.exports = { fsp, CLONE_TIMEOUT_MS, GIT_CHECK_TIMEOUT_MS, KILL_GRACE_MS, MAX_SKILL_BYTES, MAX_SEARCH_DEPTH, MAX_CANDIDATES, MAX_LOG_LINES, MAX_PROGRESS_LINE_CHARS, MAX_JOB_ID_CHARS, MAX_FILE_BYTES, PREVIEW_MAX_CHARS, MAX_TREE_DEPTH, MAX_TREE_NODES, JOB_TTL_MS, SWEEP_MAX_AGE_MS, HTTP_URL_WARNING, activeJobs, slugLocks, CONTRACT_CODES, normalizeCode, skillError, cancelledError, okResult, errorResult, errorFromException };
