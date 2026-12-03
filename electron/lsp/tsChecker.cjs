"use strict";

/**
 * Built-in checker for JS/TS/JSX/TSX and JSON: an incremental TypeScript
 * LanguageService per project (tsconfig/jsconfig), no external server needed,
 * so it works the same in dev, on Linux, on Windows and inside the packaged exe.
 * Only edited files are roots; their imports are pulled in on demand.
 */

const fs = require("fs");
const path = require("path");

let ts = null;
function loadTs() {
  if (!ts) ts = require("typescript");
  return ts;
}

const SCRIPT_EXT = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const JSONC_NAMES = /^(tsconfig|jsconfig)(\..*)?\.json$|\.jsonc$/i;
const MAX_PROJECTS = 8;

const projects = new Map(); // key -> { service, roots: Map<file,{version,text}>, usedAt }
const registry = { value: null };

function defaultOptions(t) {
  return {
    allowJs: true,
    checkJs: false,
    jsx: t.JsxEmit.Preserve,
    target: t.ScriptTarget.ES2022,
    module: t.ModuleKind.ESNext,
    moduleResolution: t.ModuleResolutionKind.Bundler,
    skipLibCheck: true,
    noEmit: true,
    allowNonTsExtensions: true,
  };
}

function findConfig(t, dir) {
  return (
    t.findConfigFile(dir, t.sys.fileExists, "tsconfig.json") ||
    t.findConfigFile(dir, t.sys.fileExists, "jsconfig.json") ||
    null
  );
}

function readOptions(t, configPath) {
  if (!configPath) return defaultOptions(t);
  const read = t.readConfigFile(configPath, t.sys.readFile);
  if (read.error) return defaultOptions(t);
  const parsed = t.parseJsonConfigFileContent(read.config || {}, t.sys, path.dirname(configPath));
  const options = { ...parsed.options, noEmit: true, skipLibCheck: true, allowNonTsExtensions: true };
  if (path.basename(configPath) === "jsconfig.json" && options.allowJs === undefined) options.allowJs = true;
  return options;
}

function getProject(t, filePath) {
  const configPath = findConfig(t, path.dirname(filePath));
  const key = configPath || `inferred:${path.dirname(filePath)}`;
  let project = projects.get(key);
  if (!project) {
    if (projects.size >= MAX_PROJECTS) {
      const oldest = [...projects.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt)[0];
      oldest[1].service.dispose();
      projects.delete(oldest[0]);
    }
    const options = readOptions(t, configPath);
    const roots = new Map();
    const host = {
      getCompilationSettings: () => options,
      getScriptFileNames: () => [...roots.keys()],
      getScriptVersion: (file) => {
        const root = roots.get(file);
        if (root) return String(root.version);
        try {
          return String(fs.statSync(file).mtimeMs);
        } catch {
          return "0";
        }
      },
      getScriptSnapshot: (file) => {
        const root = roots.get(file);
        if (root) return t.ScriptSnapshot.fromString(root.text);
        const text = t.sys.readFile(file);
        return text === undefined ? undefined : t.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => (configPath ? path.dirname(configPath) : path.dirname(filePath)),
      getDefaultLibFileName: (opts) => t.getDefaultLibFilePath(opts),
      fileExists: t.sys.fileExists,
      readFile: t.sys.readFile,
      readDirectory: t.sys.readDirectory,
      directoryExists: t.sys.directoryExists,
      getDirectories: t.sys.getDirectories,
      useCaseSensitiveFileNames: () => t.sys.useCaseSensitiveFileNames,
    };
    if (!registry.value) registry.value = t.createDocumentRegistry(t.sys.useCaseSensitiveFileNames);
    project = { service: t.createLanguageService(host, registry.value), roots, usedAt: 0 };
    projects.set(key, project);
  }
  project.usedAt = Date.now();
  return project;
}

function toItem(t, d, fallbackFile) {
  const file = d.file || fallbackFile;
  let line = 1;
  let col = 1;
  if (file && typeof d.start === "number") {
    const pos = file.getLineAndCharacterOfPosition(d.start);
    line = pos.line + 1;
    col = pos.character + 1;
  }
  const severity = d.category === t.DiagnosticCategory.Error ? "error" : d.category === t.DiagnosticCategory.Warning ? "warning" : null;
  if (!severity) return null;
  return { line, col, severity, code: `TS${d.code}`, message: t.flattenDiagnosticMessageText(d.messageText, " ") };
}

function jsonPositionFromError(text, message) {
  const m = /position (\d+)/.exec(message) || [];
  const lc = /line (\d+) column (\d+)/.exec(message);
  if (lc) return { line: Number(lc[1]), col: Number(lc[2]) };
  const pos = m[1] ? Number(m[1]) : 0;
  const before = text.slice(0, pos).split("\n");
  return { line: before.length, col: before[before.length - 1].length + 1 };
}

function checkJson(t, filePath, text) {
  const source = t.parseJsonText(filePath, text);
  const items = (source.parseDiagnostics || []).map((d) => toItem(t, d, source)).filter(Boolean);
  if (!items.length && !JSONC_NAMES.test(path.basename(filePath))) {
    try {
      JSON.parse(text);
    } catch (err) {
      const where = jsonPositionFromError(text, String(err.message || ""));
      items.push({ ...where, severity: "error", code: "JSON", message: String(err.message || err) });
    }
  }
  return items;
}

function canCheck(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return SCRIPT_EXT.has(ext) || ext === ".json" || ext === ".jsonc";
}

/** Diagnostics for one file after a write: [{line, col, severity, code, message}]. */
function check(filePath, text) {
  const t = loadTs();
  const file = path.resolve(filePath);
  const ext = path.extname(file).toLowerCase();
  if (ext === ".json" || ext === ".jsonc") return checkJson(t, file, text);
  const project = getProject(t, file);
  const prev = project.roots.get(file);
  project.roots.set(file, { version: (prev?.version || 0) + 1, text });
  const service = project.service;
  const program = service.getProgram();
  const source = program && program.getSourceFile(file);
  const diags = [...service.getSyntacticDiagnostics(file)];
  if (!diags.length) diags.push(...service.getSemanticDiagnostics(file));
  return diags.map((d) => toItem(t, d, source)).filter(Boolean);
}

function reset() {
  for (const project of projects.values()) project.service.dispose();
  projects.clear();
}

module.exports = { canCheck, check, reset };
