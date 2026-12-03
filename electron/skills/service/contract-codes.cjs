

/* ------------------------------------------------------- typed errors (M6) */

/**
 * The codes the renderer knows (M6). There is deliberately no `UNKNOWN_VERSION`:
 * an unreadable index answers `READ_ONLY` with `details.reason`.
 */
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


/** `skillsStore` throws lower-case codes; this is the only place they are mapped. */
const STORE_CODE_MAP = {
  "invalid-slug": "INVALID_SLUG",
  "not-found": "NOT_FOUND",
  "invalid-path": "INVALID_PATH",
  "is-directory": "INVALID_PATH",
  "invalid-input": "IO_ERROR",
  "invalid-permissions": "IO_ERROR",
  "fs-error": "IO_ERROR",
  "meta-write-failed": "IO_ERROR",
  ENOENT: "NOT_FOUND",
  EACCES: "IO_ERROR",
  EPERM: "IO_ERROR",
  EEXIST: "EXISTS",
  EXDEV: "IO_ERROR",
  READ_ONLY: "READ_ONLY",
};


function contractCode(value, fallbackCode) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return fallbackCode || "IO_ERROR";
  const upper = raw.toUpperCase();
  if (CONTRACT_CODES.has(upper)) return upper;
  if (CONTRACT_CODES.has(raw)) return raw;
  return STORE_CODE_MAP[raw] || STORE_CODE_MAP[upper] || fallbackCode || "IO_ERROR";
}


function detailsOf(error) {
  return error && error.details && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details
    : {};
}


/** Any thrown value → `{code, message, details}` with a contract code. */
function describeError(error, fallbackCode) {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "string" && error.trim()
        ? error.trim()
        : "Неизвестная ошибка";
  return {
    code: contractCode(error && error.code, fallbackCode),
    message,
    details: { ...detailsOf(error) },
  };
}


/** `{ok:true, data}` — the M6 success half. */
function okEnvelope(data) {
  return { ok: true, data };
}


/** `{ok:false, error:{code, message, details}}` — the M6 failure half. */
function errorEnvelope(code, message, details) {
  return {
    ok: false,
    error: {
      code: contractCode(code),
      message: String(message == null ? "" : message),
      details: details && typeof details === "object" ? details : {},
    },
  };
}


function envelopeFromError(error, fallbackCode) {
  const described = describeError(error, fallbackCode);
  return errorEnvelope(described.code, described.message, described.details);
}
module.exports = { CONTRACT_CODES, STORE_CODE_MAP, contractCode, detailsOf, describeError, okEnvelope, errorEnvelope, envelopeFromError };
