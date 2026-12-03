const { path } = require("./00-requires.cjs");
const { DEFAULT_IGNORE, SOURCE_EXT } = require("./default-ignore.cjs");


// ─── tiny helpers ───────────────────────────────────────────────────────────

/** Non-negative integer budget; non-finite/negative input falls back to `def`. */
function toBudgetInt(v, def) {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : def;
}


/**
 * Slice text to at most `max` chars, appending `suffix` inside that limit.
 * Never produces a negative slice when `max` is smaller than the suffix
 * and never honours a negative/NaN `max` (treated as 0).
 */
function capText(text, max, suffix = "…(truncated)") {
  const s = String(text ?? "");
  const limit = toBudgetInt(max, 0);
  if (s.length <= limit) return s;
  const tail = String(suffix ?? "");
  if (!tail || tail.length >= limit) return s.slice(0, limit);
  return s.slice(0, limit - tail.length) + tail;
}


/**
 * `n` clamped into [0, max] (0 when max is not a positive number).
 * Prevents negative slice bounds such as `list.slice(0, maxO - blockerSlots)`.
 */
function slotCount(n, max) {
  const m = toBudgetInt(max, 0);
  const v = toBudgetInt(n, 0);
  return Math.max(0, Math.min(v, m));
}


/** Map optional edge field to rank with a stable fallback for missing keys. */
function edgeOrder(edge) {
  const rank = {
    handles: 0,
    exposes: 0,
    registers: 1,
    imports: 2,
    test_pair: 2,
    strings_ref: 3,
    symbol_ref: 4,
  };
  return rank[edge] ?? 9;
}


// ─── path helpers ───────────────────────────────────────────────────────────

/**
 * Normalize a project-relative or absolute path for index comparisons:
 * backslashes → "/", file:// prefix dropped, "./" segments removed,
 * duplicate slashes collapsed, posix segments resolved ("a/b/../c" → "a/c").
 * Does NOT lowercase — comparisons use pathKey() for case-insensitive equality.
 */
function normPath(p) {
  let s = String(p ?? "");
  if (!s) return "";
  // file:// URLs (Windows + unix)
  if (/^file:\/\//i.test(s)) {
    try {
      s = decodeURIComponent(s.replace(/^file:\/\/(localhost)?/i, ""));
      if (/^\/[A-Za-z]:\//.test(s)) s = s.slice(1);
    } catch {
      s = s.replace(/^file:\/\/(localhost)?/i, "");
    }
  }
  s = s.replace(/\\/g, "/").replace(/\0/g, "");
  if (!s) return "";
  const abs = s.startsWith("/");
  s = path.posix.normalize(s);
  s = s.replace(/\/{2,}/g, "/");
  if (abs && !s.startsWith("/")) s = "/" + s;
  // strip leading "./" and trailing slash (except root); "./a" must become "a"
  s = s.replace(/^(\.\/)+/, "");
  if (s.length > 1) s = s.replace(/\/+$/, "");
  return s === "." ? "" : s;
}


/** Stable comparison key: normalized + case-insensitive (Windows/macOS parity). */
function pathKey(p) {
  return normPath(p).toLowerCase();
}


function relToRoot(root, abs) {
  return normPath(path.relative(root, abs));
}


function isIgnoredName(name) {
  if (!name) return true;
  if (DEFAULT_IGNORE.has(name)) return true;
  // secret / env material — never index
  if (name === ".env" || name.startsWith(".env.") || name.endsWith(".pem") || name.endsWith(".key")) {
    return true;
  }
  // hide most dotdirs; allow .env.example only for docs
  if (name.startsWith(".") && name !== ".env.example") return true;
  return false;
}


function isSourceFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return SOURCE_EXT.has(ext);
}
module.exports = { toBudgetInt, capText, slotCount, edgeOrder, normPath, pathKey, relToRoot, isIgnoredName, isSourceFile };
