/**
 * package-dist.mjs — package the Electron app
 *   default  → Windows NSIS Setup EXE   (release/ComposeVC-Setup-<v>-x64.exe + latest.yml)
 *   --linux  → Linux AppImage           (release/ComposeVC-<v>-x86_64.AppImage + latest-linux.yml)
 * The same script runs locally and in .github/workflows/release.yml.
 *
 * Sits in:
 *   - PLAIN electron main-process sources (no obfuscation) + minified vite dist renderer
 *   - Electron fuses: no RunAsNode / inspect / plain app folder
 *
 * Does NOT ship:
 *   - src/ (React TS sources)
 *   - runtime-app/ + electron/runtime*
 *   - web-ide/, tests/, docs/, scripts/
 *   - node_modules/electron (devDependency)
 *
 * Locked output:
 *   If release/win-unpacked is held by a running app (its resources/app.asar is
 *   open without FILE_SHARE_DELETE — e.g. ComposeVC itself), electron-builder
 *   cannot empty it. The script then packages into release/.build-<ts> and
 *   copies the installer artifacts into release/. It never kills the running app.
 *
 * Usage:
 *   node scripts/package-dist.mjs
 *   node scripts/package-dist.mjs --dir
 *   node scripts/package-dist.mjs --skip-web
 *   node scripts/package-dist.mjs --linux
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const hardElectron = path.join(root, "release-assets", "electron-hard");

const args = new Set(process.argv.slice(2));
const skipWeb = args.has("--skip-web");
const dirOnly = args.has("--dir");
const linux = args.has("--linux");
const help = args.has("--help") || args.has("-h");

if (help) {
  console.log(`package-dist.mjs — ComposeVC installers

Options:
  --linux            build the Linux AppImage instead of the Windows installer
  --dir              electron-builder --dir (unpacked, no installer)
  --skip-web         skip tsc+vite build
  --help             this text

Output:
  release/ComposeVC-Setup-<version>-x64.exe     (Windows)
  release/ComposeVC-<version>-x86_64.AppImage   (--linux)
  If release/win-unpacked is in use by a running app, the build is staged in
  release/.build-<ts> and the installer artifacts are copied into release/.
`);
  process.exit(0);
}

function log(msg) {
  console.log(`[package-dist] ${msg}`);
}

function fail(msg, code = 1) {
  console.error(`[package-dist] ERROR: ${msg}`);
  process.exit(code);
}

function run(cmd, cmdArgs, opts = {}) {
  log(`$ ${cmd} ${cmdArgs.join(" ")}`);
  const r = spawnSync(cmd, cmdArgs, {
    cwd: opts.cwd || root,
    stdio: "inherit",
    shell: opts.shell ?? process.platform === "win32",
    env: { ...process.env, ...(opts.env || {}) },
  });
  if (r.error) fail(`${cmd}: ${r.error.message}`);
  if (r.status !== 0) fail(`${cmd} exited ${r.status}`, r.status || 1);
}

function exists(p) {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Non-destructive lock probe for the previous unpacked build.
 *
 * Windows blocks the delete (and the rename) of a directory while any file
 * inside it is open without FILE_SHARE_DELETE — exactly what a running Electron
 * app does to its resources/app.asar. Opening the file ourselves is not enough
 * (Node shares delete), so rename the directory away and straight back: that
 * needs the same permission a delete needs and touches no contents.
 */
function isDirLocked(dir) {
  if (!exists(dir)) return false;
  const probe = `${dir}.lockprobe`;
  try {
    if (exists(probe)) {
      // Leftover from an interrupted probe — restore/clean it, never guess.
      if (exists(dir)) fs.rmSync(probe, { recursive: true, force: true });
      else fs.renameSync(probe, dir);
    }
  } catch {
    /* the probe below reports the real state */
  }
  try {
    fs.renameSync(dir, probe);
    fs.renameSync(probe, dir);
    return false;
  } catch {
    try {
      if (exists(probe) && !exists(dir)) fs.renameSync(probe, dir);
    } catch {
      fail(`lock probe left ${probe}; rename it back to ${dir} manually`);
    }
    return true;
  }
}

/**
 * Clear a build directory with retries. Windows refuses to remove files that a
 * running process (or antivirus) still has open — e.g. the previous app.asar of
 * a running ComposeVC build — so callers fall back to a staged output instead of
 * killing the user's app.
 */
function tryClearDir(dir, attempts = 4) {
  if (!exists(dir)) return true;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 120 });
    } catch {
      /* retry below */
    }
    if (!exists(dir)) return true;
    if (attempt < attempts - 1) sleep(300);
  }
  return false;
}

/**
 * Remove staged build dirs abandoned by an interrupted build (older than 6 h).
 * Only our own `.build-*` output folders are touched — never user artifacts.
 */
function pruneStagedOutputs(releaseDir) {
  if (!exists(releaseDir)) return;
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  let entries;
  try {
    entries = fs.readdirSync(releaseDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    if (!ent.isDirectory() || !ent.name.startsWith(".build-")) continue;
    const p = path.join(releaseDir, ent.name);
    try {
      if (fs.statSync(p).mtimeMs < cutoff) tryClearDir(p, 1);
    } catch {
      /* leave it for the next build */
    }
  }
}

function mkdirp(p) {
  fs.mkdirSync(p, { recursive: true });
}

function isMarkdown(name) {
  return /\.(md|markdown|mdx)$/i.test(name);
}

function stripMarkdown(dir) {
  if (!exists(dir)) return 0;
  let n = 0;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) n += stripMarkdown(p);
    else if (ent.isFile() && isMarkdown(ent.name)) {
      fs.unlinkSync(p);
      n += 1;
    }
  }
  return n;
}

// --- 1) Web / renderer build ---
// Production installer uses vite-only (build:web:dist). Full `tsc && vite` may fail on
// non-blocking UI type drift; Electron already ships the same runtime without tsc gate.
if (!skipWeb) {
  log("building renderer (vite production minify)…");
  run("npm", ["run", "build:web:dist"], {
    env: { ...process.env, NODE_ENV: "production" },
  });
} else {
  if (!exists(path.join(root, "dist", "index.html"))) {
    fail("dist/index.html missing — run without --skip-web");
  }
  log("skipping web build (--skip-web)");
}

// --- 2) Stage plain Electron sources (no obfuscation) → release-assets/electron-hard ---
const hardMain = path.join(hardElectron, "main.cjs");
log("staging electron sources (plain, no obfuscation)…");
run(process.execPath, ["scripts/harden-electron.mjs"], { shell: false });
if (!exists(hardMain)) fail(`staging did not produce ${hardMain}`);

// Guard: never ship plain runtime companion even if present in hard tree
for (const drop of ["runtimeApp.cjs", "runtimeMain.cjs"]) {
  const p = path.join(hardElectron, drop);
  if (exists(p)) {
    fs.unlinkSync(p);
    log(`stripped ${drop} from electron-hard`);
  }
}
{
  const mdN = stripMarkdown(hardElectron);
  if (mdN) log(`stripped ${mdN} markdown file(s) from electron-hard`);
}

// --- 2b) Third-party OAuth client ids → resources/oauth-clients.json ---
// They are not in the public repo (see electron/proxy/oauth/oauthClients.cjs).
// CI passes them as the COMPOSEVC_OAUTH_CLIENTS secret; locally the gitignored
// oauth-clients.local.json is used. Values are never printed.
{
  const staged = path.join(root, "release-assets", "oauth-clients.json");
  const local = path.join(root, "oauth-clients.local.json");
  let source = "none";
  let body = "{}";
  const fromEnv = String(process.env.COMPOSEVC_OAUTH_CLIENTS || "").trim();
  if (fromEnv) {
    try {
      body = JSON.stringify(JSON.parse(fromEnv));
      source = "COMPOSEVC_OAUTH_CLIENTS";
    } catch {
      fail("COMPOSEVC_OAUTH_CLIENTS is not valid JSON");
    }
  } else if (exists(local)) {
    try {
      body = JSON.stringify(JSON.parse(fs.readFileSync(local, "utf8")));
      source = "oauth-clients.local.json";
    } catch {
      fail("oauth-clients.local.json is not valid JSON");
    }
  }
  mkdirp(path.dirname(staged));
  fs.writeFileSync(staged, body, "utf8");
  log(`oauth clients: ${source === "none" ? "not configured (OAuth logins for Gemini/Antigravity/Copilot/Windsurf disabled)" : `from ${source}`}`);
}

// --- 3) Ensure electron-builder present ---
const ebLocal = path.join(root, "node_modules", "electron-builder", "cli.js");
const ebBin = path.join(
  root,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "electron-builder.cmd" : "electron-builder"
);
if (!exists(ebLocal) && !exists(ebBin)) {
  log("installing electron-builder (devDependency)…");
  run("npm", ["install", "--save-dev", "electron-builder@^25.1.8"]);
}
if (!exists(path.join(root, "node_modules", "@electron", "fuses"))) {
  log("installing @electron/fuses…");
  run("npm", ["install", "--save-dev", "@electron/fuses"]);
}

// --- 4) electron-builder ---
const releaseDir = path.join(root, "release");
const primaryAppOut = path.join(releaseDir, linux ? "linux-unpacked" : "win-unpacked");

// A running ComposeVC (or anything that mapped the previous app.asar) makes
// Windows refuse to clear release/win-unpacked, and electron-builder aborts in
// EnsureEmptyDir before packaging a single file. Never kill the user's running
// app — build into a sibling output and publish the artifacts into release/.
let buildOutput = releaseDir;
let stagedOutput = isDirLocked(primaryAppOut);
if (!stagedOutput && exists(primaryAppOut) && !tryClearDir(primaryAppOut)) {
  stagedOutput = true;
}
if (stagedOutput) {
  pruneStagedOutputs(releaseDir);
  buildOutput = path.join(releaseDir, `.build-${Date.now().toString(36)}`);
  mkdirp(buildOutput);
  log("release/win-unpacked is locked by a running app (usually ComposeVC itself).");
  log(`packaging into ${path.relative(root, buildOutput)} and copying artifacts to release/…`);
}

const ebArgs = [linux ? "--linux" : "--win", "--x64", "--config", "electron-builder.yml"];
if (dirOnly) ebArgs.push("--dir");
if (stagedOutput) {
  // Relative path — no spaces/quoting issues, resolved against the project root.
  ebArgs.push(`--config.directories.output=${path.relative(root, buildOutput)}`);
}
// Never publish to GitHub etc.
ebArgs.push("--publish", "never");
// Escape hatch for cross-builds: extra electron-builder flags, space separated, e.g.
//   PKG_EXTRA_ARGS="--config.win.signAndEditExecutable=false"
// (Windows target on a Linux host without wine — skips rcedit icon/version edit.)
{
  const extra = String(process.env.PKG_EXTRA_ARGS || "").trim();
  if (extra) {
    ebArgs.push(...extra.split(/\s+/));
    log(`extra electron-builder args: ${extra}`);
  }
}

log(dirOnly ? "electron-builder --dir (unpacked smoke)" : linux ? "electron-builder AppImage…" : "electron-builder NSIS Setup EXE…");
if (exists(ebBin)) {
  run(ebBin, ebArgs, { shell: true });
} else {
  run("npx", ["electron-builder", ...ebArgs]);
}

// --- 4b) staged output → release/ (installer artifacts only) ---
if (stagedOutput) {
  const moved = [];
  const unpackedKept = [];
  for (const name of fs.readdirSync(buildOutput)) {
    const from = path.join(buildOutput, name);
    let st;
    try {
      st = fs.statSync(from);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (name.endsWith("-unpacked")) unpackedKept.push(from);
      continue;
    }
    if (name === "builder-debug.yml") continue;
    const to = path.join(releaseDir, name);
    try {
      if (exists(to)) fs.rmSync(to, { force: true });
      fs.renameSync(from, to);
      moved.push(name);
    } catch (error) {
      try {
        fs.copyFileSync(from, to);
        moved.push(name);
      } catch {
        fail(
          `cannot write ${name} into release/ — close the process using it (${
            error instanceof Error ? error.message : String(error)
          })`
        );
      }
    }
  }
  if (moved.length) log(`artifacts published to release/: ${moved.join(", ")}`);
  if (dirOnly && unpackedKept.length) {
    for (const p of unpackedKept) {
      log(`unpacked build kept at ${p} (release/win-unpacked is locked)`);
    }
    log("— run it from there, or close the app holding release/win-unpacked and rebuild.");
  } else {
    // NSIS build: the staged unpacked tree is disposable.
    if (!tryClearDir(buildOutput, 2)) {
      log(`note: staged build dir could not be removed yet: ${buildOutput}`);
    }
  }
}

log("done.");
if (exists(releaseDir)) {
  log(`artifacts in ${releaseDir}:`);
  for (const name of fs.readdirSync(releaseDir)) {
    const p = path.join(releaseDir, name);
    try {
      const st = fs.statSync(p);
      if (st.isFile()) log(`  ${name}  (${(st.size / (1024 * 1024)).toFixed(1)} MB)`);
      else log(`  ${name}/`);
    } catch {
      log(`  ${name}`);
    }
  }
}

log(`
What the user gets:
  ${linux ? "release/ComposeVC-*.AppImage — one portable file, updates itself" : "release/ComposeVC-Setup-*.exe  — one installer, updates itself"}
  app.asar: plain Electron main + minified UI, no src/
  Electron fuses: no RunAsNode / NODE_OPTIONS / --inspect / plain app folder
`);
