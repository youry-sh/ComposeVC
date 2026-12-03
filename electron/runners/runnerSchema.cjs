"use strict";

/**
 * Runner schema primitives (M15 / M16).
 *
 * Pure functions only — no electron, no fs, no module state. Every place that
 * needs the stored schema version or a sane `maxRetries` must come here, so the
 * clamp and the version rule exist exactly once.
 *
 * Stored files: `userData/runners/<id>.json` and
 * `userData/runners/reports/<runnerId>/<reportId>.json` carry `version: 2`.
 * Reading rules (M15):
 *   - no `version` field          -> 1 (legacy, writable, `.bak` before first rewrite)
 *   - any version < 2, non-integer -> 1 (legacy)
 *   - version === 2               -> 2
 *   - version > 2                 -> "unsupported" (read-only, never overwritten)
 */

const SCHEMA_VERSION = 2;
const DEFAULT_MAX_RETRIES = 2;
const MIN_MAX_RETRIES = 0;
const MAX_MAX_RETRIES = 5;

/**
 * Single clamping point for runner `maxRetries`.
 * Integer 0..5; NaN / non-numeric / undefined / null / booleans -> 2.
 * Fractions are truncated (4.9 -> 4) before clamping.
 *
 * @param {unknown} value raw value from IPC, the AI tool or an old file
 * @returns {number} integer 0..5
 */
function clampMaxRetries(value) {
  let numeric = NaN;
  if (typeof value === "number") {
    numeric = value;
  } else if (typeof value === "string" && value.trim() !== "") {
    numeric = Number(value.trim());
  }
  if (!Number.isFinite(numeric)) return DEFAULT_MAX_RETRIES;
  const truncated = Math.trunc(numeric);
  if (truncated < MIN_MAX_RETRIES) return MIN_MAX_RETRIES;
  if (truncated > MAX_MAX_RETRIES) return MAX_MAX_RETRIES;
  return truncated;
}

/**
 * Parse the schema version of a stored record.
 * Accepts the parsed record itself, a raw JSON string of that record, or the
 * bare version value (number/numeric string). Never throws.
 *
 * @param {unknown} raw record object | raw JSON text | version value
 * @returns {1|2|"unsupported"} 1 = legacy/writable, 2 = current, "unsupported" = newer app, read-only
 */
function parseSchemaVersion(raw) {
  let value = raw;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    value = value.version;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return 1;
    if (trimmed.charAt(0) === "{") {
      try {
        const parsed = JSON.parse(trimmed);
        value = parsed && typeof parsed === "object" ? parsed.version : undefined;
      } catch {
        return 1;
      }
    } else {
      value = Number(trimmed);
    }
  }
  if (value === undefined || value === null || value === "") return 1;
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  if (numeric > SCHEMA_VERSION) return "unsupported";
  return numeric === SCHEMA_VERSION ? SCHEMA_VERSION : 1;
}

module.exports = {
  SCHEMA_VERSION,
  clampMaxRetries,
  parseSchemaVersion,
};
