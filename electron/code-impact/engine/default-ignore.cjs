

const DEFAULT_IGNORE = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".next",
  ".vite",
  "coverage",
  ".backup",
  ".cache",
  "out",
  "target",
  "vendor",
  "__pycache__",
  ".turbo",
  ".idea",
  ".vscode",
  // bundled runtime data can hold generated JavaScript caches
  "profiles",
  // generated packaging output (harden-electron.mjs obfuscated bundle) — never index
  "release-assets",
  "Code Cache",
  "GPUCache",
  "logs",
  "tmp",
  "temp",
  ".tmp",
  ".temp",
  "runtime-app",
  "storybook-static",
  "dist-ssr",
  ".venv",
  "venv",
  "Pods",
  ".pnpm-store",
]);


/** Common export/symbol names that must not create cross-file symbol_ref obligations. */
const SYMBOL_NOISE = new Set([
  "default",
  "name",
  "exports",
  "module",
  "require",
  "execute",
  "init",
  "run",
  "main",
  "start",
  "stop",
  "close",
  "open",
  "get",
  "set",
  "create",
  "update",
  "delete",
  "dispatch",
  "handler",
  "handle",
  "render",
  "load",
  "save",
  "parse",
  "format",
  "toString",
  "value",
  "data",
  "error",
  "result",
  "config",
  "options",
  "setup",
  "test",
  "describe",
  "it",
  "before",
  "after",
]);


const SOURCE_EXT = new Set([
  ".js",
  ".cjs",
  ".mjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".go",
  ".json",
  ".md",
  ".py",
  ".rs",
  ".java",
  ".kt",
  ".cs",
  ".rb",
  ".php",
  ".vue",
  ".svelte",
]);


const SEVERITY_RANK = { blocker: 0, should: 1, info: 2 };


const DEFAULT_BUDGET = {
  maxObligations: 12,
  maxBlockers: 6,
  maxCardChars: 2200,
  maxCardLines: 48,
  maxNeighborsDepth: 2,
  maxStringHitFiles: 40,
  maxParseBytes: 512 * 1024,
};
module.exports = { DEFAULT_IGNORE, SYMBOL_NOISE, SOURCE_EXT, SEVERITY_RANK, DEFAULT_BUDGET };
