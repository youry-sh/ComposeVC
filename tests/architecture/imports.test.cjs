// Every relative import/require/@import in src, electron, tests and scripts must
// resolve to a real file. Catches broken paths after moving or deleting modules.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..", "..");
const DIRS = ["src", "electron", "tests", "scripts"];
const SKIP = new Set(["node_modules", "fixtures", ".backup", "dist", "release", "release-assets"]);
const EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".css"]);
const SPEC = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\(\s*|@import\s+(?:url\()?\s*)["'](\.{1,2}\/[^"'`$]*)["']/g;
// Specifiers that are text of generated code (written into the user's project), not imports of ours.
const GENERATED = new Set([
  "electron/verify/adapters/javascript.cjs -> ./vc_runtime.cjs",
  "electron/verify/assets/js/harness.cjs -> ./vc_runtime.cjs",
]);
const TRY = ["", ".d.ts", ".ts", ".tsx", ".js", ".mjs", ".cjs", ".css", ".json", "/index.ts", "/index.tsx", "/index.js", "/index.cjs"];

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (EXTS.has(path.extname(entry.name))) yield full;
  }
}

function resolves(from, spec) {
  const base = path.resolve(path.dirname(from), spec.split("?")[0]);
  return TRY.some((ext) => {
    try {
      return fs.statSync(base + ext).isFile();
    } catch {
      return false;
    }
  });
}

test("all relative imports resolve", () => {
  const broken = [];
  for (const dir of DIRS) {
    const abs = path.join(ROOT, dir);
    if (!fs.existsSync(abs)) continue;
    for (const file of walk(abs)) {
      const text = fs.readFileSync(file, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "");
      for (const match of text.matchAll(SPEC)) {
        const ref = `${path.relative(ROOT, file)} -> ${match[1]}`;
        if (!GENERATED.has(ref) && !resolves(file, match[1])) broken.push(ref);
      }
    }
  }
  assert.deepEqual(broken, [], `unresolved imports:\n${broken.join("\n")}`);
});
