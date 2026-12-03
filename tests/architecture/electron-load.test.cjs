// Loads every main-process module with a stubbed `electron` and fails on any
// "Cannot find module" for our own files: catches broken require paths, including
// lazy and computed ones that the static import test cannot see.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");

const ROOT = path.resolve(__dirname, "..", "..");
const ELECTRON = path.join(ROOT, "electron");
const SKIP_FILES = new Set(["main.cjs", "preload.cjs", "runtimeMain.cjs", "workerPoolWorker.cjs", "standalone.cjs"]);
const SKIP_DIRS = new Set(["node_modules", "assets", "fixtures"]);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-load-"));

const special = {
  getPath: () => TMP,
  getAppPath: () => ROOT,
  getVersion: () => "0.0.0",
  getName: () => "ComposeVC",
  getLocale: () => "en",
  isPackaged: false,
  whenReady: () => new Promise(() => {}),
};
const stub = new Proxy(function stub() {}, {
  get(_t, prop) {
    if (prop in special) return special[prop];
    if (prop === Symbol.toPrimitive) return () => "";
    if (prop === "then") return undefined;
    return stub;
  },
  apply: () => stub,
  construct: () => stub,
});

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith(".cjs") && !SKIP_FILES.has(entry.name)) yield full;
  }
}

test("every electron module resolves its own requires", () => {
  const original = Module._load;
  const missing = [];
  Module._load = function (request, parent, isMain) {
    if (request === "electron") return stub;
    try {
      return original.call(this, request, parent, isMain);
    } catch (error) {
      const fromOurs = parent?.filename?.startsWith(ELECTRON + path.sep) && !parent.filename.includes(`${path.sep}node_modules${path.sep}`);
      if (error && error.code === "MODULE_NOT_FOUND" && fromOurs && /^\.\.?\//.test(request)) {
        missing.push(`${path.relative(ROOT, parent?.filename || "?")} -> ${request}`);
      }
      throw error;
    }
  };
  const origSetInterval = global.setInterval;
  global.setInterval = (...args) => {
    const handle = origSetInterval(...args);
    handle?.unref?.();
    return handle;
  };
  try {
    for (const file of walk(ELECTRON)) {
      try {
        require(file);
      } catch {
        /* runtime errors under the stub are fine; only missing modules count */
      }
    }
  } finally {
    Module._load = original;
    global.setInterval = origSetInterval;
  }
  const unique = [...new Set(missing)];
  for (const line of unique) console.error(`missing: ${line}`);
  assert.deepEqual(unique, [], `missing modules:\n${unique.join("\n")}`);
});

test.after(() => {
  fs.rmSync(TMP, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode || 0), 1500).unref();
});
