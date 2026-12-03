const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const WINDOWS = process.platform === "win32";

const IGNORED_DIRS = new Set([
  ".git",
  ".hg",
  ".svn",
  ".verify",
  ".verify-harness",
  "node_modules",
  "bower_components",
  ".venv",
  "venv",
  "env",
  "__pycache__",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".tox",
  "dist",
  "build",
  "out",
  "target",
  "obj",
  "bin",
  ".next",
  ".nuxt",
  ".cache",
  "coverage",
  ".idea",
  ".vs",
  ".gradle",
  "Pods",
]);

const IGNORED_FILES = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const TEXT_EXTENSIONS = new Set([
  ".py", ".pyi", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".mts", ".cts",
  ".go", ".rs", ".java", ".kt", ".cs", ".c", ".h", ".cc", ".cpp", ".cxx", ".hpp", ".hxx",
  ".php", ".rb", ".swift", ".scala", ".json", ".jsonc", ".yaml", ".yml", ".toml", ".ini",
  ".cfg", ".conf", ".md", ".txt", ".sql", ".sh", ".ps1", ".bat", ".gradle", ".xml",
]);

const MAX_PROJECT_FILES = 20000;
const MAX_COPY_FILE_BYTES = 8 * 1024 * 1024;

function longPath(target) {
  if (!WINDOWS) return target;
  const resolved = path.resolve(target);
  if (resolved.startsWith("\\\\?\\")) return resolved;
  if (resolved.startsWith("\\\\")) return "\\\\?\\UNC\\" + resolved.slice(2);
  return "\\\\?\\" + resolved;
}

function fsPath(target) {
  return WINDOWS ? longPath(target) : target;
}

function ensureDir(target) {
  fs.mkdirSync(fsPath(target), { recursive: true });
  return target;
}

function exists(target) {
  if (typeof target !== "string" || !target) return false;
  try {
    fs.accessSync(fsPath(target));
    return true;
  } catch {
    return false;
  }
}

function removeTree(target) {
  if (!exists(target)) return;
  fs.rmSync(fsPath(target), { recursive: true, force: true, maxRetries: 5, retryDelay: 120 });
}

function isTextExtension(file) {
  return TEXT_EXTENSIONS.has(path.extname(file).toLowerCase());
}

function walkProject(root, { ignoreDirs = IGNORED_DIRS, maxFiles = MAX_PROJECT_FILES, maxFileBytes = 0 } = {}) {
  const files = [];
  const skipped = [];
  const queue = [""];
  while (queue.length && files.length < maxFiles) {
    const relDir = queue.shift();
    const absDir = relDir ? path.join(root, relDir) : root;
    let entries;
    try {
      entries = fs.readdirSync(fsPath(absDir), { withFileTypes: true });
    } catch (error) {
      skipped.push({ path: relDir || ".", reason: `unreadable: ${error.code || error.message}` });
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relDir ? path.join(relDir, entry.name) : entry.name;
      if (entry.isSymbolicLink()) {
        skipped.push({ path: rel, reason: "symlink" });
        continue;
      }
      if (entry.isDirectory()) {
        if (ignoreDirs.has(entry.name)) {
          skipped.push({ path: rel, reason: "ignored-directory" });
          continue;
        }
        queue.push(rel);
        continue;
      }
      if (!entry.isFile()) continue;
      if (IGNORED_FILES.has(entry.name)) continue;
      if (maxFileBytes > 0) {
        let stat;
        try {
          stat = fs.statSync(fsPath(path.join(root, rel)));
        } catch {
          skipped.push({ path: rel, reason: "stat-failed" });
          continue;
        }
        if (stat.size > maxFileBytes) {
          skipped.push({ path: rel, reason: `file-too-large (${stat.size} bytes)` });
          continue;
        }
      }
      files.push(rel.split(path.sep).join("/"));
      if (files.length >= maxFiles) break;
    }
  }
  return { files, skipped };
}

function copyFileRaw(from, to) {
  ensureDir(path.dirname(to));
  fs.copyFileSync(fsPath(from), fsPath(to));
}

function copyProject(root, destination, options = {}) {
  const walk = walkProject(root, options);
  ensureDir(destination);
  let copied = 0;
  for (const rel of walk.files) {
    const parts = rel.split("/");
    const depth = parts.length - 1;
    if (depth > 24) continue;
    try {
      copyFileRaw(path.join(root, rel), path.join(destination, rel));
      copied += 1;
    } catch (error) {
      walk.skipped.push({ path: rel, reason: `copy-failed: ${error.code || error.message}` });
    }
  }
  return { files: walk.files.slice(0, copied), skipped: walk.skipped, count: copied };
}

function assertInside(root, target) {
  const base = path.resolve(root);
  const resolved = path.resolve(target);
  const rel = path.relative(base, resolved);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return resolved;
  throw new Error(`path escapes sandbox root: ${target}`);
}

function sha256File(target) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(fsPath(target), "r");
  const buffer = Buffer.allocUnsafe(1 << 20);
  try {
    let read = 0;
    do {
      read = fs.readSync(fd, buffer, 0, buffer.length, null);
      if (read > 0) hash.update(buffer.subarray(0, read));
    } while (read > 0);
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function hashRelativeFiles(root, relFiles) {
  const out = {};
  for (const rel of relFiles) {
    const abs = path.join(root, rel);
    try {
      out[rel] = sha256File(abs);
    } catch (error) {
      out[rel] = `unreadable:${error.code || "error"}`;
    }
  }
  return out;
}

function hashTree(root) {
  const walk = walkProject(root, { maxFileBytes: MAX_COPY_FILE_BYTES });
  return { hash: hashRelativeFiles(root, walk.files), files: walk.files };
}

function dirSize(target) {
  if (!exists(target)) return 0;
  let total = 0;
  const queue = [target];
  while (queue.length) {
    const current = queue.pop();
    let entries;
    try {
      entries = fs.readdirSync(fsPath(current), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const abs = path.join(current, entry.name);
      if (entry.isDirectory()) queue.push(abs);
      else if (entry.isFile()) {
        try {
          total += fs.statSync(fsPath(abs)).size;
        } catch {
        }
      }
    }
  }
  return total;
}

function readJsonSafe(target, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(fsPath(target), "utf8"));
  } catch {
    return fallback;
  }
}

function writeText(target, text) {
  ensureDir(path.dirname(target));
  fs.writeFileSync(fsPath(target), text, "utf8");
  return target;
}

function writeJson(target, value) {
  const tmp = target + ".tmp";
  writeText(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(fsPath(tmp), fsPath(target));
  return target;
}

function readTextSafe(target, limit = 0) {
  try {
    const text = fs.readFileSync(fsPath(target), "utf8");
    return limit > 0 && text.length > limit ? text.slice(0, limit) : text;
  } catch {
    return null;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function randomId(prefix = "run") {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  return `${prefix}-${stamp}-${crypto.randomBytes(4).toString("hex")}`;
}

function tailText(text, max = 4000) {
  if (!text) return "";
  const value = String(text);
  if (value.length <= max) return value;
  return `…[truncated ${value.length - max} chars]…\n` + value.slice(value.length - max);
}

function quoteArg(value) {
  const text = String(value);
  if (text === "") return '""';
  if (/^[A-Za-z0-9_@./:=+\\-]+$/.test(text)) return text;
  return `"${text.replace(/"/g, '\\"')}"`;
}

function formatCommand(cmd, args = []) {
  return [cmd, ...args].map(quoteArg).join(" ");
}

function normalizeNewlines(text) {
  return String(text == null ? "" : text).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function toPosix(rel) {
  return String(rel).split(path.sep).join("/");
}

function unpackedPath(target) {
  if (typeof target !== "string") return target;
  return target.includes("app.asar" + path.sep) || target.includes("app.asar/")
    ? target.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`).replace("app.asar/", "app.asar.unpacked/")
    : target;
}

function slashJoin(...parts) {
  return parts.filter(Boolean).join("/");
}

function tmpRoot() {
  return path.join(os.tmpdir(), "composevc-verify");
}

function humanBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = Number(bytes) || 0;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

module.exports = {
  WINDOWS,
  IGNORED_DIRS,
  MAX_COPY_FILE_BYTES,
  longPath,
  fsPath,
  ensureDir,
  exists,
  removeTree,
  isTextExtension,
  walkProject,
  copyProject,
  assertInside,
  sha256File,
  hashRelativeFiles,
  hashTree,
  dirSize,
  readJsonSafe,
  readTextSafe,
  writeText,
  writeJson,
  nowIso,
  randomId,
  tailText,
  formatCommand,
  normalizeNewlines,
  toPosix,
  unpackedPath,
  slashJoin,
  tmpRoot,
  humanBytes,
};
