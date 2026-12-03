const { path } = require("./00-requires.cjs");
const { normPath } = require("./to-budget-int.cjs");
const { isIndexableString } = require("./is-indexable-string.cjs");


// ─── parse one file ─────────────────────────────────────────────────────────

/**
 * Lightweight multi-lang outline. Not a full AST — enough for agent impact.
 * @returns {{ imports: string[], exports: string[], symbols: string[], strings: string[],
 *   ipcHandlers: string[], ipcInvokes: string[], registers: string[], requires: string[],
 *   toolNames: string[], kindHints: string[] }}
 */
function parseFileContent(content, filePath) {
  const text = String(content || "");
  const rel = normPath(filePath);
  const ext = path.extname(rel).toLowerCase();

  const imports = [];
  const exports = [];
  const symbols = [];
  const strings = [];
  const ipcHandlers = [];
  const ipcInvokes = [];
  const registers = [];
  const requires = [];
  const toolNames = [];
  const kindHints = [];

  const pushUnique = (arr, v) => {
    if (!v) return;
    const s = String(v).trim();
    if (!s || s.length > 200) return;
    if (!arr.includes(s)) arr.push(s);
  };

  // require / import paths
  const reRequire = /require\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const reImportFrom = /import\s+(?:type\s+)?(?:[^'"\n]+?\s+from\s+)?['"]([^'"]+)['"]/g;
  const reExportFrom = /export\s+.+?\s+from\s+['"]([^'"]+)['"]/g;
  const reDynamicImport = /import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const reGoImport = /^\s*"([^"]+)"\s*$/gm;

  let m;
  while ((m = reRequire.exec(text))) {
    pushUnique(requires, m[1]);
    pushUnique(imports, m[1]);
  }
  while ((m = reImportFrom.exec(text))) pushUnique(imports, m[1]);
  while ((m = reExportFrom.exec(text))) pushUnique(imports, m[1]);
  while ((m = reDynamicImport.exec(text))) pushUnique(imports, m[1]);
  if (ext === ".go") {
    while ((m = reGoImport.exec(text))) {
      if (m[1].includes(".") || m[1].includes("/")) pushUnique(imports, m[1]);
    }
  }

  // exports / symbols
  const reModuleExport = /(?:module\.exports|exports)\s*=\s*\{([^}]{0,2000})\}/g;
  const reExportsDot = /exports\.([A-Za-z_$][\w$]*)/g;
  const reExportNamed =
    /export\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g;
  const reExportDefault = /export\s+default\s+(?:async\s+)?(?:function|class)?\s*([A-Za-z_$][\w$]*)?/g;
  const reFunc = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/g;
  const reClass = /class\s+([A-Za-z_$][\w$]*)/g;
  const reConstFn =
    /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/g;
  const reGoFunc = /^func\s+(?:\([^)]*\)\s*)?([A-Z][\w]*)/gm;

  while ((m = reModuleExport.exec(text))) {
    const body = m[1];
    for (const part of body.split(",")) {
      const name = part.split(":")[0].trim().replace(/['"]/g, "");
      if (/^[A-Za-z_$][\w$]*$/.test(name)) {
        pushUnique(exports, name);
        pushUnique(symbols, name);
      }
    }
  }
  while ((m = reExportsDot.exec(text))) {
    pushUnique(exports, m[1]);
    pushUnique(symbols, m[1]);
  }
  while ((m = reExportNamed.exec(text))) {
    pushUnique(exports, m[1]);
    pushUnique(symbols, m[1]);
  }
  while ((m = reExportDefault.exec(text))) {
    if (m[1]) {
      pushUnique(exports, m[1]);
      pushUnique(symbols, m[1]);
    } else {
      pushUnique(exports, "default");
    }
  }
  while ((m = reFunc.exec(text))) pushUnique(symbols, m[1]);
  while ((m = reClass.exec(text))) pushUnique(symbols, m[1]);
  while ((m = reConstFn.exec(text))) pushUnique(symbols, m[1]);
  if (ext === ".go") {
    while ((m = reGoFunc.exec(text))) {
      pushUnique(exports, m[1]);
      pushUnique(symbols, m[1]);
    }
  }

  // TOOLS = [ readFile, editFile ] style registers
  const reToolsArray = /\bTOOLS\s*=\s*\[([^\]]{0,4000})\]/g;
  while ((m = reToolsArray.exec(text))) {
    for (const part of m[1].split(",")) {
      const name = part.trim().split(/\s+/)[0];
      if (/^[A-Za-z_$][\w$]*$/.test(name)) pushUnique(registers, name);
    }
  }
  // ALL_TOOL_NAMES = [ "read_file", ... ]
  const reToolNamesArr = /\bALL_TOOL_NAMES\s*=\s*\[([^\]]{0,8000})\]/g;
  while ((m = reToolNamesArr.exec(text))) {
    const reStr = /['"]([a-z][a-z0-9_]{1,64})['"]/g;
    let sm;
    while ((sm = reStr.exec(m[1]))) pushUnique(toolNames, sm[1]);
  }
  // name: "ask_otp" / name = "edit_file" in tool modules
  const reToolNameField =
    /\bname\s*[:=]\s*['"]([a-z][a-z0-9_]{1,64})['"]/g;
  while ((m = reToolNameField.exec(text))) {
    // only count if looks like tool module path or near execute
    if (/tools\//.test(rel) || /\bexecute\s*[:(]/.test(text)) {
      pushUnique(toolNames, m[1]);
    }
  }

  // IPC — require ipcRenderer.invoke / ipc.invoke (not arbitrary SDK .invoke).
  // Skip tests/fixtures so sample source strings do not pollute the real graph.
  const skipIpcIndex = /(^|\/)(tests|test|__tests__|fixtures)\//i.test(rel);
  if (!skipIpcIndex) {
    const reIpcHandle = /ipcMain\.handle\s*\(\s*['"]([^'"]+)['"]/g;
    const reIpcOn = /ipcMain\.on\s*\(\s*['"]([^'"]+)['"]/g;
    const reInvoke =
      /(?:ipcRenderer|ipc)\.invoke\s*\(\s*['"]([^'"]+)['"]/g;
    // also window.api / electronAPI style bridges that pass channel string first
    const reBridgeInvoke =
      /(?:window\.)?(?:api|electronAPI|lopster|kitsune)\.\w+\s*\(\s*['"]([a-zA-Z][\w.-]*:[\w.-]+)['"]/g;
    while ((m = reIpcHandle.exec(text))) pushUnique(ipcHandlers, m[1]);
    while ((m = reIpcOn.exec(text))) pushUnique(ipcHandlers, m[1]);
    while ((m = reInvoke.exec(text))) pushUnique(ipcInvokes, m[1]);
    while ((m = reBridgeInvoke.exec(text))) pushUnique(ipcInvokes, m[1]);
  }

  // meaningful strings (identifiers, channels, tool-like) — NOT free user prose
  const reString = /['"`]([^'"`\n]{2,80})['"`]/g;
  const seenStr = new Set();
  while ((m = reString.exec(text))) {
    const s = m[1];
    if (seenStr.has(s)) continue;
    if (!isIndexableString(s)) continue;
    seenStr.add(s);
    pushUnique(strings, s);
    if (seenStr.size > 80) break;
  }

  // kind hints for convention rules
  // Agent tool modules ONLY under electron/tools/* (never tests/tools, proxy/*, etc.)
  if (/(^|\/)electron\/tools\/[^/]+\.(cjs|js|ts|mjs)$/.test(rel)) {
    if (!/\/registry\.(cjs|js|ts|mjs)$/i.test(rel)) {
      kindHints.push("tool_module");
    }
  }
  // Agent tool registry ONLY — not proxy/providers/registry or convert/registry.
  if (
    /(^|\/)electron\/tools\/registry\.(cjs|js|ts)$/.test(rel) ||
    /(^|\/)tools\/registry\.(cjs|js|ts)$/.test(rel)
  ) {
    kindHints.push("tool_registry");
  }
  // Prefer electron/ roots so random package main.ts is not treated as Electron main/preload
  if (/(^|\/)electron\/preload\.(cjs|js|ts)$/.test(rel) || /(^|\/)preload\.(cjs|js|ts)$/.test(rel)) {
    kindHints.push("preload");
  }
  if (/(^|\/)electron\/main\.(cjs|js|ts)$/.test(rel) || /(^|\/)main\.(cjs|js|ts)$/.test(rel)) {
    kindHints.push("main");
  }
  if (/(^|\/)context\.(cjs|js|ts)$/.test(rel)) kindHints.push("context_prompt");
  if (/(^|\/)lopsterHo\.(cjs|js|ts)$/.test(rel)) kindHints.push("ho_prompt");

  return {
    imports,
    exports,
    symbols,
    strings,
    ipcHandlers,
    ipcInvokes,
    registers,
    requires,
    toolNames,
    kindHints,
  };
}
module.exports = { parseFileContent };
