const { path } = require("./00-requires.cjs");
const { normPath, pathKey } = require("./to-budget-int.cjs");


/**
 * Reject chatty / noisy user words. Keep structural identifiers.
 * "сопли", "привет", random prose must NOT become edges.
 */
function isIndexableString(s) {
  if (!s || s.length < 2 || s.length > 80) return false;
  // paths / modules
  if (s.startsWith(".") || s.startsWith("/") || s.includes("/")) return true;
  // ipc-like a:b or a:b:c
  if (/^[a-zA-Z][\w.-]*:[\w.-]+$/.test(s)) return true;
  // snake tool names
  if (/^[a-z][a-z0-9]*(?:_[a-z0-9]+)+$/.test(s)) return true;
  // camel / Pascal identifiers
  if (/^[A-Za-z_$][\w$]{1,64}$/.test(s) && /[A-Z]/.test(s[0] + s.slice(1))) return true;
  if (/^[a-z][a-zA-Z0-9]{2,64}$/.test(s) && /[A-Z]/.test(s)) return true;
  // pure lower single words (user chat) — reject unless tool-like length with underscore already handled
  if (/^[a-zа-яёїієґ]+$/i.test(s) && !s.includes("_") && s.length < 24) return false;
  // spaces / punctuation prose
  if (/\s/.test(s)) return false;
  if (/[.,!?;:]/.test(s) && !s.includes(":")) return false;
  // hex hashes noise
  if (/^[a-f0-9]{16,}$/i.test(s)) return false;
  return false;
}


function resolveImport(fromRel, spec, fileIndex) {
  if (!spec) return null;
  if (!spec.startsWith(".") && !spec.startsWith("/")) {
    // bare package — not a project file edge
    return null;
  }
  if (!fileIndex || typeof fileIndex.has !== "function") return null;
  const fromDir = path.posix.dirname(normPath(fromRel) || "");
  const base = normPath(path.posix.join(fromDir, spec));
  const candidates = [
    base,
    base + ".cjs",
    base + ".js",
    base + ".mjs",
    base + ".ts",
    base + ".tsx",
    base + ".jsx",
    base + ".mts",
    base + ".cts",
    base + ".json",
    base + "/index.cjs",
    base + "/index.js",
    base + "/index.mjs",
    base + "/index.ts",
    base + "/index.tsx",
    base + "/index.jsx",
  ];
  for (const c of candidates) {
    if (fileIndex.has(c)) return c;
  }
  // Do not invent ghost edges for unresolved relatives
  return null;
}


/**
 * Resolve path seeds for impact: exact match first; basename only if unique;
 * path suffix only with / boundary. Never bare endsWith on short fragments.
 */
function resolveTouchedPaths(filesMap, paths) {
  const touched = new Set();
  const keys = [...filesMap.keys()];
  for (const p of paths || []) {
    const n = normPath(p);
    if (!n) continue;
    if (filesMap.has(n)) {
      touched.add(n);
      continue;
    }
    // suffix with directory boundary
    if (n.includes("/")) {
      const hits = keys.filter((rel) => rel === n || rel.endsWith("/" + n));
      for (const h of hits) touched.add(h);
      continue;
    }
    // basename-only: unique match required
    const baseHits = keys.filter((rel) => {
      const base = path.posix.basename(rel);
      return base === n || base === n + path.posix.extname(base) || rel.endsWith("/" + n);
    });
    // also exact basename without forcing ext
    const exactBase = keys.filter((rel) => path.posix.basename(rel) === n);
    const pool = exactBase.length ? exactBase : baseHits;
    if (pool.length === 1) touched.add(pool[0]);
    else if (pool.length > 1 && n.length >= 8) {
      // long unique-ish names: only if single endsWith("/"+n)
      const strict = keys.filter((rel) => rel.endsWith("/" + n));
      if (strict.length === 1) touched.add(strict[0]);
    }
  }
  // case-insensitive fallback (Windows/macOS callers often pass different casing)
  if (!touched.size && (paths || []).length) {
    const wanted = new Set((paths || []).map(pathKey).filter(Boolean));
    if (wanted.size) {
      const caseHits = keys.filter((rel) => {
        const rk = pathKey(rel);
        if (wanted.has(rk)) return true;
        const base = path.posix.basename(rk);
        for (const w of wanted) {
          if (!w.includes("/") && base === w) return true;
          if (w.includes("/") && rk.endsWith("/" + w)) return true;
        }
        return false;
      });
      if (caseHits.length === 1) touched.add(caseHits[0]);
    }
  }
  return touched;
}
module.exports = { isIndexableString, resolveImport, resolveTouchedPaths };
