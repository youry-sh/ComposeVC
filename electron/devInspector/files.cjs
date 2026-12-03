/**
 * Dev Inspector — the four file tools (read / edit / create / delete), the
 * syntax-only verifier and a small source locator.
 *
 * Design rules:
 *  - every path is resolved inside the inspected project root, never outside;
 *  - a write is verified with a SYNTAX-ONLY check (typescript transpile, no
 *    type checking, no build, no tests) and is REVERTED when the syntax breaks,
 *    so the inspector can never leave a half-broken file behind;
 *  - the file state before a write goes into the IDE «История» via the same
 *    agent-write hook edit_file uses.
 */
"use strict";

const fs = require("fs");
const path = require("path");

function writeFileAtomic(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.tmp`;
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, targetPath);
}

const CODE_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".cjs", ".mjs", ".css", ".scss", ".json"]);
const SYNTAX_EXT = new Set([".ts", ".tsx", ".js", ".jsx", ".cjs", ".mjs", ".json", ".css", ".scss", ".less"]);
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".backup",
  "dist",
  "release",
  "build",
  "__pycache__",
  ".vite",
  "engine",
  "tdata",
  "profiles",
]);
/** Only these are refused for reads/writes: everything else is a normal project folder. */
const WRITE_FORBIDDEN_DIRS = new Set(["node_modules", ".git", ".backup", ".vite"]);
const LOCATE_FILE_BYTES = 700_000;
const LOCATE_MAX_FILES = 4000;
const LOCATE_MAX_HITS_PER_TOKEN = 4;
const LOCATE_MAX_HITS = 24;

/** Files a one-click UI edit must never delete. */
const DELETE_PROTECTED = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "tsconfig.json",
  "vite.config.ts",
  "electron-builder.yml",
  ".gitignore",
]);

let tsModule;
function loadTypeScript() {  if (tsModule !== undefined) return tsModule;
  try {
    tsModule = require("typescript");
  } catch {
    tsModule = null;
  }
  return tsModule;
}

function hasSrcFolder(root) {
  try {
    return Boolean(root) && fs.existsSync(path.join(root, "src"));
  } catch {
    return false;
  }
}

/**
 * The inspector edits the app it is running inside, so the ComposeVC source
 * tree wins; the open project is only a fallback (e.g. packaged build without
 * sources next to the exe).
 */
function resolveRoot(appRootPath, requestedRoot) {
  const candidates = [appRootPath, requestedRoot].filter(
    (value) => typeof value === "string" && value.trim().length > 0
  );
  for (const candidate of candidates) {
    if (hasSrcFolder(candidate)) return path.resolve(candidate);
  }
  return path.resolve(appRootPath || requestedRoot || process.cwd());
}

/**
 * dev-ai in the Web Engine edits the SITE's project, never the IDE itself, so
 * the requested folder is authoritative here (a site may have no `src/`).
 */
function resolveProjectRoot(requestedRoot, fallbackRoot) {
  const raw = typeof requestedRoot === "string" ? requestedRoot.trim() : "";
  if (raw) {
    try {
      const abs = path.resolve(raw);
      if (fs.statSync(abs).isDirectory()) return abs;
    } catch {
      /* fall through to the fallback */
    }
  }
  return path.resolve(fallbackRoot || process.cwd());
}

function toRelative(root, abs) {
  return path.relative(root, abs).split(path.sep).join("/");
}

function resolveInside(root, relPath) {
  const raw = typeof relPath === "string" ? relPath.trim() : "";
  if (!raw) throw new Error("path is required");
  const abs = path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(root, raw);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`path must stay inside the project (${root}): ${raw}`);
  }
  const segments = rel.split(path.sep);
  if (segments.some((part) => WRITE_FORBIDDEN_DIRS.has(part))) {
    throw new Error(`path is inside an excluded folder: ${raw}`);
  }
  return { abs, rel: rel.split(path.sep).join("/"), name: path.basename(abs) };
}

function extOf(filePath) {
  return path.extname(String(filePath || "")).toLowerCase();
}

/* ------------------------------------------------------------------ syntax */

/**
 * Syntax-only verification: `typescript.transpileModule` parses the file and
 * reports purely syntactic diagnostics. No type checking, no build, no tests.
 */
/**
 * CSS/SCSS/LESS syntax check without extra dependencies: strips comments and
 * strings, then verifies that braces and parentheses balance and that nothing
 * is left open. Catches the real breakage (missing `}`, unclosed string) while
 * never pretending to be a style linter.
 */
/** `//` starts a comment only when it does not continue a token such as `http://`. */
const startsLineComment = (prev) =>
  prev === undefined || prev === ";" || prev === "{" || prev === "}" || /\s/.test(prev);

function cssSyntaxCheck(filePath, content) {
  // SCSS/LESS also allow `//` line comments; plain CSS does not, so the extra
  // handling stays extension-gated instead of silently accepting broken CSS.
  const lineComments = /\.(scss|less)$/i.test(String(filePath || ""));
  const stack = [];
  let quote = "";
  let line = 1;
  const text = String(content);
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\n") {
      line += 1;
      continue;
    }
    if (quote) {
      if (ch === "\\") {
        // An escaped newline is still a newline — keep reported lines honest.
        if (text[i + 1] === "\n") line += 1;
        i += 1;
        continue;
      }
      if (ch === quote) quote = "";
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) {
        return { ok: false, file: filePath, line, error: "unterminated comment" };
      }
      for (let j = i; j < end; j += 1) if (text[j] === "\n") line += 1;
      i = end + 1;
      continue;
    }
    if (lineComments && ch === "/" && text[i + 1] === "/" && startsLineComment(text[i - 1])) {
      // Skip to the end of the line: a `//` note containing `{`, `"` or `)` used
      // to be parsed as code and produced phantom unbalanced-bracket errors.
      const end = text.indexOf("\n", i + 2);
      if (end === -1) break;
      i = end - 1; // the loop increment then lands on the newline itself
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "{" || ch === "(") {
      stack.push({ ch, line });
      continue;
    }
    if (ch === "}" || ch === ")") {
      const open = stack.pop();
      const expected = ch === "}" ? "{" : "(";
      if (!open || open.ch !== expected) {
        return { ok: false, file: filePath, line, error: `unexpected "${ch}"` };
      }
    }
  }
  if (quote) return { ok: false, file: filePath, line, error: `unterminated string (${quote})` };
  if (stack.length) {
    const last = stack[stack.length - 1];
    return { ok: false, file: filePath, line: last.line, error: `unclosed "${last.ch}"` };
  }
  return { ok: true, file: filePath };
}

function syntaxCheck(filePath, content) {
  const ext = extOf(filePath);
  if (!SYNTAX_EXT.has(ext)) {
    return { ok: true, file: filePath, skipped: true, reason: "not-a-code-file" };
  }
  if (ext === ".json") {
    try {
      JSON.parse(String(content));
      return { ok: true, file: filePath };
    } catch (error) {
      return { ok: false, file: filePath, error: `JSON: ${error?.message || error}` };
    }
  }
  if (ext === ".css" || ext === ".scss" || ext === ".less") {
    return cssSyntaxCheck(filePath, String(content));
  }
  const ts = loadTypeScript();
  if (!ts) {
    return { ok: true, file: filePath, skipped: true, reason: "typescript-unavailable" };
  }
  const scriptKind =
    ext === ".tsx"
      ? ts.ScriptKind.TSX
      : ext === ".ts"
        ? ts.ScriptKind.TS
        : ext === ".jsx"
          ? ts.ScriptKind.JSX
          : ts.ScriptKind.JS;
  try {
    const output = ts.transpileModule(String(content), {
      fileName: path.basename(filePath),
      reportDiagnostics: true,
      compilerOptions: {
        allowJs: true,
        isolatedModules: true,
        jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.ESNext,
      },
    });
    const errors = (output.diagnostics || []).filter(
      (diag) => diag.category === ts.DiagnosticCategory.Error
    );
    if (!errors.length) return { ok: true, file: filePath };
    const first = errors[0];
    let line;
    try {
      if (first.file && typeof first.start === "number") {
        line = first.file.getLineAndCharacterOfPosition(first.start).line + 1;
      }
    } catch {
      line = undefined;
    }
    return {
      ok: false,
      file: filePath,
      line,
      code: first.code,
      count: errors.length,
      error: ts.flattenDiagnosticMessageText(first.messageText, " "),
    };
  } catch (error) {
    return { ok: false, file: filePath, error: String(error?.message || error) };
  }
}

async function statSafe(abs) {
  try {
    return await fs.promises.stat(abs);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------- tools */

/**
 * The inspector uses the IDE's OWN file tools (`electron/tools/*.cjs`) instead
 * of private re-implementations: identical path handling, the same «История»
 * snapshots, the same file backups and the same error messages as the chat
 * agent. Only `delete_file` lives here, because the IDE has no such tool.
 */
const IDE_TOOLS = {
  read_file: require("../tools/readFile.cjs"),
  list_dir: require("../tools/listDir.cjs"),
  edit_file: require("../tools/editFile.cjs"),
  create_file: require("../tools/createFile.cjs"),
};

function ideContext(context) {
  return { rootPath: context.root, userDataPath: context.userDataPath };
}

async function readOrNull(abs) {
  try {
    return await fs.promises.readFile(abs, "utf8");
  } catch {
    return null;
  }
}

/**
 * Real paths that look like the one the model invented. A wrong guess must end
 * with a concrete list, otherwise fast models keep guessing file names:
 * first the actual files of the requested folder, then project-wide name matches.
 */
async function findSimilar(root, relPath) {
  const hits = [];
  const dir = path.dirname(path.join(root, relPath));
  const base = path.basename(String(relPath || "")).toLowerCase();
  const stem = base.replace(/\.[^.]+$/, "");
  const prefix = stem.slice(0, Math.max(3, stem.length - 2));

  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (hits.length >= 6) break;
      if (!entry.isFile()) continue;
      if (entry.name.startsWith(".")) continue;
      hits.push(toRelative(root, path.join(dir, entry.name)));
    }
  } catch {
    /* folder does not exist — fall through to the project-wide scan */
  }
  if (hits.length) return hits;

  let files = [];
  try {
    files = await walkSourceFiles(root, { maxFiles: 2000 });
  } catch {
    return hits;
  }
  for (const abs of files) {
    const name = path.basename(abs).toLowerCase();
    if (name === base || (prefix.length >= 3 && name.startsWith(prefix))) {
      hits.push(toRelative(root, abs));
      if (hits.length >= 6) break;
    }
  }
  return hits;
}

function missingFileResult(root, relPath, similar) {
  return {
    ok: false,
    path: relPath,
    error: `file not found: ${relPath}`,
    hint: similar.length
      ? `Возможно, имелось в виду: ${similar.join(", ")}. Не угадывай пути — открой list_dir и возьми реальное имя.`
      : "Не угадывай пути — открой list_dir, чтобы увидеть реальные файлы проекта.",
  };
}

async function readFileTool(context, input = {}) {
  const requested = typeof input.path === "string" ? input.path.trim() : "";
  if (!requested) return { ok: false, path: "", error: "path is required" };
  const target = resolveInside(context.root, requested);
  const stat = await statSafe(target.abs);
  if (!stat || !stat.isFile()) {
    return missingFileResult(context.root, target.rel, await findSimilar(context.root, target.rel));
  }
  const data = await IDE_TOOLS.read_file.execute({ ...input, path: target.abs });
  return {
    ok: true,
    path: target.rel,
    content: data?.content ?? "",
    totalLines: data?.totalLines ?? 0,
    truncated: data?.truncated === true,
    hint: data?.note || "",
  };
}

async function listDirTool(context, input = {}) {
  const raw = typeof input.path === "string" ? input.path.trim() : "";
  let abs = context.root;
  let rel = ".";
  if (raw && raw !== "." && raw !== "./" && path.resolve(context.root, raw) !== path.resolve(context.root)) {
    const target = resolveInside(context.root, raw);
    abs = target.abs;
    rel = target.rel;
  }
  const data = await IDE_TOOLS.list_dir.execute({ path: abs });
  const entries = Array.isArray(data?.entries) ? data.entries : [];
  return {
    ok: true,
    path: rel,
    entries: entries.slice(0, 120).map((entry) => ({
            name: entry.name,
      type: entry.type,
      path: entry.path ? toRelative(context.root, String(entry.path)) : "",    })),
    count: entries.length,
  };
}

async function recordHistory() {
  // Local history removed
}

async function editFileTool(context, input = {}) {
  const target = resolveInside(context.root, input.path);
  const oldString = typeof input.old_string === "string" ? input.old_string : "";
  const newString = typeof input.new_string === "string" ? input.new_string : "";
  if (!oldString) return { ok: false, path: target.rel, error: "old_string is required" };
  if (oldString === newString) return { ok: false, path: target.rel, error: "the edit would not change the file" };

  const stat = await statSafe(target.abs);
  if (!stat || !stat.isFile()) {
    return missingFileResult(context.root, target.rel, await findSimilar(context.root, target.rel));
  }

  const before = await readOrNull(target.abs);
  // The IDE's edit_file does the real work: exact → tolerant matching, unique
  // guard, backup + «История» snapshot, the same errors the chat agent gets.
  const data = await IDE_TOOLS.edit_file.execute(
    { ...input, path: target.abs },
    ideContext(context)
  );

  const after = await readOrNull(target.abs);
  const syntax = syntaxCheck(target.abs, after == null ? "" : after);
  if (!syntax.ok) {
    // Syntax-only safety net: put the previous content back and tell the model.
    if (typeof before === "string") await writeFileAtomic(target.abs, before);
    return {
      ok: false,
      path: target.rel,
      reverted: true,
      syntax_error: { line: syntax.line, message: syntax.error },
      error: `syntax error on line ${syntax.line || "?"}: ${syntax.error}. The change was reverted; fix it and retry.`,
    };
  }

  return {
    ok: true,
    path: target.rel,
    replacements: data?.replacements || 1,
    matchMode: data?.matchStrategy || "",
    syntax: { ok: true },
  };
}

async function createFileTool(context, input = {}) {
  const target = resolveInside(context.root, input.path);
  const content = typeof input.content === "string" ? input.content : "";
  if (!content) return { ok: false, path: target.rel, error: "content is required" };
  const stat = await statSafe(target.abs);
  if (stat) {
    return {
      ok: false,
      path: target.rel,
      error: "file already exists — use edit_file to change it.",
    };
  }

  const data = await IDE_TOOLS.create_file.execute(
    { ...input, path: target.abs },
    ideContext(context)
  );

  const syntax = syntaxCheck(target.abs, content);
  if (!syntax.ok) {
    await fs.promises.unlink(target.abs).catch(() => {});
    return {
      ok: false,
      path: target.rel,
      reverted: true,
      syntax_error: { line: syntax.line, message: syntax.error },
      error: `syntax error on line ${syntax.line || "?"}: ${syntax.error}. The file was removed; fix it and retry.`,
    };
  }
  return {
    ok: true,
    path: target.rel,
    created: true,
    bytes: data?.bytesWritten || 0,
    syntax: { ok: true },
  };
}

async function deleteFileTool(context, input = {}) {
  const target = resolveInside(context.root, input.path);
  if (DELETE_PROTECTED.has(target.name)) {
    return {
      ok: false,
      path: target.rel,
      error: `${target.name} is protected — deleting project configuration is not allowed.`,
    };
  }
  const stat = await statSafe(target.abs);
  if (!stat || !stat.isFile()) return { ok: false, path: target.rel, error: "file not found" };
  await recordHistory(context, target.abs, false);
  await fs.promises.unlink(target.abs);
  return { ok: true, path: target.rel, deleted: true };
}

async function runTool(context, name, input) {
  try {
    switch (name) {
      case "read_file":
        return await readFileTool(context, input || {});
      case "list_dir":
        return await listDirTool(context, input || {});
      case "edit_file":
        return await editFileTool(context, input || {});
      case "create_file":
        return await createFileTool(context, input || {});
      case "delete_file":
        return await deleteFileTool(context, input || {});
      default:
        return { ok: false, error: `unknown tool: ${name}` };
    }
  } catch (error) {
    // A rejected path / IO error is an answer for the model, never a crash.
    return { ok: false, path: typeof input?.path === "string" ? input.path : "", error: String(error?.message || error) };
  }
}

/* ----------------------------------------------------------------- locator */

async function walkSourceFiles(root, options = {}) {
  const maxFiles = Math.min(LOCATE_MAX_FILES, Number(options.maxFiles) || LOCATE_MAX_FILES);
  const files = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length && files.length < maxFiles) {
    const current = stack.pop();
    if (!current || current.depth > 8) continue;
    let entries = [];
    try {
      entries = await fs.promises.readdir(current.dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (files.length >= maxFiles) break;
      const name = entry.name;
      if (!name || name.startsWith(".") || SKIP_DIRS.has(name)) continue;
      const abs = path.join(current.dir, name);
      if (entry.isDirectory()) {
        stack.push({ dir: abs, depth: current.depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      if (!CODE_EXT.has(extOf(name))) continue;
      try {
        const stat = await fs.promises.stat(abs);
        if (!stat || stat.size > LOCATE_FILE_BYTES) continue;
      } catch {
        continue;
      }
      files.push(abs);
    }
  }
  return files;
}

/** Files under `src/` win: that is where the inspected renderer lives. */
function sourceRank(root, abs) {
  const rel = toRelative(root, abs);
  if (rel.startsWith("src/")) return 0;
  if (rel.startsWith("electron/")) return 1;
  return 2;
}

/**
 * Find the source of an inspected element: every token (class name, component
 * name, id) is matched against the project's code files and the hits are
 * ranked so the model sees the most probable file first.
 */
async function locateSources(root, tokens) {
  const wanted = [];
  for (const token of Array.isArray(tokens) ? tokens : []) {
    const text = typeof token === "string" ? token.trim() : "";
    if (text.length < 3 || text.length > 60) continue;
    if (!/^[A-Za-z_$][\w$-]*$/.test(text)) continue;
    if (!wanted.includes(text)) wanted.push(text);
    if (wanted.length >= 6) break;
  }
  if (!wanted.length) return { root, hits: [] };

  const files = await walkSourceFiles(root);
  files.sort((a, b) => sourceRank(root, a) - sourceRank(root, b));
  const perToken = new Map(wanted.map((token) => [token, 0]));
  const hits = [];
  const seen = new Set();

  for (const abs of files) {
    if (hits.length >= LOCATE_MAX_HITS) break;
    if (wanted.every((token) => perToken.get(token) >= LOCATE_MAX_HITS_PER_TOKEN)) break;
    let content;
    try {
      content = await fs.promises.readFile(abs, "utf8");
    } catch {
      continue;
    }
    const rel = toRelative(root, abs);
    const lines = content.split(/\r?\n/);
    const lowerLines = lines.map((line) => line.toLowerCase());
    for (const token of wanted) {
      if (perToken.get(token) >= LOCATE_MAX_HITS_PER_TOKEN) continue;
      const needle = token.toLowerCase();
      for (let index = 0; index < lines.length; index += 1) {
        if (perToken.get(token) >= LOCATE_MAX_HITS_PER_TOKEN) break;
        if (hits.length >= LOCATE_MAX_HITS) break;
        if (!lowerLines[index].includes(needle)) continue;
        const key = `${rel}:${index + 1}`;
        // One hit per line: the same line matched by a class and a component
        // name is the same evidence and must not be repeated in the prompt.
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push({
          token,
          file: rel,
          line: index + 1,
          preview: lines[index].trim().slice(0, 180),
        });
        perToken.set(token, perToken.get(token) + 1);
      }
    }
  }

  return { root, hits };
}

module.exports = {
  resolveRoot,
  resolveProjectRoot,
  resolveInside,
  syntaxCheck,
  readFileTool,
  editFileTool,
  createFileTool,
  deleteFileTool,
  runTool,
  locateSources,
  toRelative,
};
