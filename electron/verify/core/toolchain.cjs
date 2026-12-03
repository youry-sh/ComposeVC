const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const util = require("./util.cjs");
const proc = require("./proc.cjs");

const manifest = require("../toolchains.json");

let cachedSystem = null;

function cacheRoot(userDataPath) {
  return path.join(userDataPath, "verify-toolchains");
}

function resourcesRoot() {
  if (typeof process.resourcesPath === "string" && process.resourcesPath && !process.resourcesPath.includes("node_modules")) {
    return process.resourcesPath;
  }
  return null;
}

function parseVersion(text) {
  const match = String(text || "").match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
}

function versionAtLeast(version, minimum) {
  if (!version) return false;
  for (let index = 0; index < minimum.length; index += 1) {
    const have = version[index] || 0;
    const need = minimum[index] || 0;
    if (have > need) return true;
    if (have < need) return false;
  }
  return true;
}

function findPython() {
  const candidates = [];
  if (process.env.VERIFY_PYTHON) candidates.push({ cmd: process.env.VERIFY_PYTHON, args: [] });
  const resources = resourcesRoot();
  if (resources) {
    const bundled = path.join(resources, "verify-runtime", "python");
    if (util.exists(path.join(bundled, "python.exe"))) candidates.push({ cmd: path.join(bundled, "python.exe"), args: [] });
    if (util.exists(path.join(bundled, "bin", "python3"))) candidates.push({ cmd: path.join(bundled, "bin", "python3"), args: [] });
  }
  for (const name of ["python3", "python", "py"]) {
    const resolved = proc.resolveExecutable(name);
    if (resolved) candidates.push({ cmd: resolved, args: name === "py" ? ["-3"] : [] });
  }
  for (const candidate of candidates) {
    const probe = proc.runSync(candidate.cmd, [...candidate.args, "-c", "import sys;print('%d.%d.%d' % sys.version_info[:3])"], { timeoutMs: 20000 });
    const version = parseVersion(probe.stdout);
    if (probe.ok && version) {
      return { cmd: candidate.cmd, argsPrefix: candidate.args, version: version.join("."), parsed: version };
    }
  }
  return null;
}

function venvPython(venvDir) {
  return process.platform === "win32"
    ? path.join(venvDir, "Scripts", "python.exe")
    : path.join(venvDir, "bin", "python");
}

function wheelHashLines(wheelDir) {
  const lines = [];
  const seen = new Map();
  let files = [];
  try {
    files = fs.readdirSync(util.fsPath(wheelDir));
  } catch {
    return { lines, hashes: [] };
  }
  for (const file of files.sort()) {
    const match = file.match(/^(.+?)-(\d[^-]*)(?:-(\d[^-]*))?-([^-]+)-([^-]+)-([^-]+)\.whl$/);
    if (!match) continue;
    const name = match[1].replace(/_/g, "-");
    const version = match[2];
    const hash = util.sha256File(path.join(wheelDir, file));
    const key = `${name}==${version}`;
    const previous = seen.get(key);
    if (previous && previous.hash !== hash) {
      const existing = lines.findIndex((line) => line.startsWith(`${key} `));
      if (existing >= 0) lines.splice(existing, 1);
      seen.delete(key);
      continue;
    }
    if (previous) continue;
    seen.set(key, { hash, file });
    lines.push(`${key} --hash=sha256:${hash}`);
  }
  const hashes = [...seen.entries()].map(([name, info]) => ({ package: name, sha256: info.hash, file: info.file }));
  return { lines, hashes };
}

async function ensurePython({ userDataPath, allowInstall = true, onEvent = null, signal = null } = {}) {
  const root = cacheRoot(userDataPath);
  const venvDir = path.join(root, "python-venv");
  const markerPath = path.join(venvDir, "verify-ready.json");
  const emit = (message, extra = {}) => {
    if (typeof onEvent === "function") onEvent({ stage: "toolchain", tool: "python", message, ...extra });
  };

  const marker = util.readJsonSafe(markerPath, null);
  const manifestHash = crypto.createHash("sha256").update(JSON.stringify(manifest.python.packages)).digest("hex");
  if (marker && marker.manifestHash === manifestHash && util.exists(venvPython(venvDir))) {
    const probe = proc.runSync(venvPython(venvDir), ["-c", "import sys,coverage,hypothesis,pytest;print(sys.version.split()[0])"], { timeoutMs: 30000 });
    if (probe.ok) return { status: "ok", python: venvPython(venvDir), version: marker.pythonVersion, packages: marker.packages, markerPath, cached: true, installLog: marker.installLog || null, wheelHashes: marker.wheelHashes || [] };
  }

  const base = findPython();
  if (!base) {
    return {
      status: "unavailable",
      reason:
        "Python 3.10+ was not found. The engine looks for a bundled runtime at resources/verify-runtime/python, then PYTHONPATH candidates python3/python/py. Install Python 3.10+ or set VERIFY_PYTHON.",
    };
  }
  if (!versionAtLeast(base.parsed, manifest.python.minVersion)) {
    return { status: "unavailable", reason: `Python ${base.version} is older than the required ${manifest.python.minVersion.join(".")}` };
  }

  if (!allowInstall) {
    return { status: "unavailable", reason: "Python toolchain packages are not installed and installation is disabled for this run", python: base.cmd };
  }

  emit(`creating isolated Python environment in ${venvDir}`, { command: `${base.cmd} -m venv ${venvDir}` });
  util.ensureDir(root);
  util.removeTree(venvDir);
  const venv = await proc.runProc({
    cmd: base.cmd,
    args: [...base.argsPrefix, "-m", "venv", venvDir],
    cwd: root,
    timeoutMs: 180000,
    logFile: path.join(root, "logs", "python-venv.log"),
    allowNetwork: false,
    signal,
    label: "python venv",
  });
  if (venv.exitCode !== 0) {
    return { status: "unavailable", reason: `python -m venv failed with exit code ${venv.exitCode}. See ${venv.logFile}`, log: venv.logFile };
  }
  const python = venvPython(venvDir);
  const pins = manifest.python.packages.filter((pkg) => !pkg.optional).map((pkg) => `${pkg.name}==${pkg.version}`);
  const optionalPins = manifest.python.packages.filter((pkg) => pkg.optional).map((pkg) => `${pkg.name}==${pkg.version}`);
  const wheelDir = path.join(root, "wheels");
  util.ensureDir(wheelDir);

  emit("downloading pinned wheels from PyPI", { command: `python -m pip download --only-binary=:all: ${pins.join(" ")}` });
  const download = await proc.runProc({
    cmd: python,
    args: ["-m", "pip", "download", "--disable-pip-version-check", "--only-binary=:all:", "--dest", wheelDir, ...pins],
    cwd: root,
    timeoutMs: 900000,
    logFile: path.join(root, "logs", "pip-download.log"),
    allowNetwork: true,
    signal,
    label: "pip download",
  });

  const hashed = wheelHashLines(wheelDir);
  let installResult;
  if (download.exitCode === 0 && hashed.lines.length) {
    const requirements = path.join(root, "requirements-hashed.txt");
    util.writeText(requirements, hashed.lines.join("\n") + "\n");
    emit("installing Python packages with hash verification", { command: `python -m pip install --require-hashes --no-index -r requirements-hashed.txt` });
    installResult = await proc.runProc({
      cmd: python,
      args: ["-m", "pip", "install", "--disable-pip-version-check", "--no-index", "--find-links", wheelDir, "--require-hashes", "-r", requirements],
      cwd: root,
      timeoutMs: 900000,
      logFile: path.join(root, "logs", "pip-install.log"),
      allowNetwork: false,
      signal,
      label: "pip install hashed",
    });
  } else {
    emit("wheel download failed, falling back to a direct pinned install (hashes unavailable)", {
      command: `python -m pip install ${pins.join(" ")}`,
      exitCode: download.exitCode,
    });
    installResult = await proc.runProc({
      cmd: python,
      args: ["-m", "pip", "install", "--disable-pip-version-check", ...pins],
      cwd: root,
      timeoutMs: 900000,
      logFile: path.join(root, "logs", "pip-install.log"),
      allowNetwork: true,
      signal,
      label: "pip install",
    });
  }

  if (installResult.exitCode !== 0) {
    return {
      status: "unavailable",
      reason: `pip install of the engine packages failed with exit code ${installResult.exitCode}`,
      log: installResult.logFile,
      logTail: util.tailText(installResult.stderr, 3000),
    };
  }

  if (optionalPins.length) {
    emit("installing optional packages", { command: `python -m pip install ${optionalPins.join(" ")}` });
    await proc.runProc({
      cmd: python,
      args: ["-m", "pip", "install", "--disable-pip-version-check", ...optionalPins],
      cwd: root,
      timeoutMs: 600000,
      logFile: path.join(root, "logs", "pip-install-optional.log"),
      allowNetwork: true,
      signal,
      label: "pip install optional",
    });
  }

  const freeze = proc.runSync(python, ["-m", "pip", "freeze"], { timeoutMs: 60000 });
  const packages = {};
  for (const line of String(freeze.stdout || "").split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_.-]+)==(.+)$/);
    if (match) packages[match[1].toLowerCase()] = match[2];
  }
  const probe = proc.runSync(python, ["-c", "import sys;print(sys.version.split()[0])"], { timeoutMs: 30000 });
  const payload = {
    pythonVersion: String(probe.stdout || "").trim(),
    packages,
    wheelHashes: hashed.hashes,
    hashesVerified: Boolean(hashed.lines.length),
    installLog: installResult.logFile,
    installedAt: util.nowIso(),
    manifestHash,
  };
  util.writeJson(markerPath, payload);
  return {
    status: "ok",
    python,
    version: payload.pythonVersion,
    packages,
    markerPath,
    cached: false,
    installLog: installResult.logFile,
    wheelHashes: hashed.hashes,
    hashesVerified: payload.hashesVerified,
  };
}

function npmCliPath() {
  const npm = proc.resolveExecutable("npm");
  if (!npm) return null;
  const dir = path.dirname(npm);
  const candidates = [
    path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ];
  for (const candidate of candidates) if (util.exists(candidate)) return candidate;
  return null;
}

function nodeModulesCandidates(userDataPath) {
  const list = [];
  if (process.env.VERIFY_JS_NODE_MODULES) list.push({ dir: process.env.VERIFY_JS_NODE_MODULES, source: "env" });
  const resources = resourcesRoot();
  if (resources) list.push({ dir: path.join(resources, "verify-runtime", "js", "node_modules"), source: "bundled" });
  list.push({ dir: path.join(cacheRoot(userDataPath), "js", "node_modules"), source: "cache" });
  return list;
}

function ensureJsCandidate(userDataPath) {
  for (const candidate of nodeModulesCandidates(userDataPath)) {
    if (util.exists(candidate.dir) && Object.keys(readJsVersions(candidate.dir)).length) return candidate;
  }
  return null;
}

function readJsVersions(nodeModules) {
  const versions = {};
  for (const name of Object.keys(manifest.js.packages)) {
    const pkgPath = path.join(nodeModules, ...name.split("/"), "package.json");
    const pkg = util.readJsonSafe(pkgPath, null);
    if (pkg) versions[name] = pkg.version;
  }
  return versions;
}

async function ensureJs({ userDataPath, allowInstall = true, onEvent = null, signal = null } = {}) {
  const emit = (message, extra = {}) => {
    if (typeof onEvent === "function") onEvent({ stage: "toolchain", tool: "node", message, ...extra });
  };
  for (const candidate of nodeModulesCandidates(userDataPath)) {
    if (!util.exists(candidate.dir)) continue;
    const versions = readJsVersions(candidate.dir);
    const wanted = Object.entries(manifest.js.packages);
    if (wanted.every(([name, version]) => versions[name] === version)) {
      return { status: "ok", nodeModules: candidate.dir, source: candidate.source, versions, node: process.versions.node };
    }
    if (candidate.source === "cache") {
      util.removeTree(candidate.dir);
      util.removeTree(path.join(path.dirname(candidate.dir), "package-lock.json"));
    }
  }
  const npmCli = npmCliPath();
  const npm = proc.resolveExecutable("npm");
  if (!npmCli && !npm) {
    return {
      status: "unavailable",
      reason:
        "npm was not found and no bundled JavaScript toolchain is present. The packaged build ships one via extraResources verify-runtime/js; in a source checkout install Node.js with npm.",
    };
  }
  if (!allowInstall) {
    return { status: "unavailable", reason: "JavaScript toolchain packages are not installed and installation is disabled" };
  }
  const dir = path.join(cacheRoot(userDataPath), "js");
  util.ensureDir(dir);
  const pkgJson = path.join(dir, "package.json");
  util.writeJson(pkgJson, {
    name: "composevc-verify-toolchain",
    private: true,
    version: "1.0.0",
    dependencies: manifest.js.packages,
  });
  const args = ["install", "--no-audit", "--no-fund", "--loglevel=error", "--prefix", dir];
  emit("installing pinned JavaScript analysis packages", {
    command: npmCli ? `${process.execPath} ${npmCli} ${args.join(" ")}` : `npm ${args.join(" ")}`,
  });
  const result = npmCli
    ? await proc.runProc({
        cmd: process.execPath,
        args: [npmCli, ...args],
        cwd: dir,
        timeoutMs: 900000,
        logFile: path.join(cacheRoot(userDataPath), "logs", "npm-install.log"),
        allowNetwork: true,
        signal,
        label: "npm install",
        env: { ELECTRON_RUN_AS_NODE: "1" },
      })
    : await proc.runProc({
        cmd: "npm",
        args,
        cwd: dir,
        timeoutMs: 900000,
        logFile: path.join(cacheRoot(userDataPath), "logs", "npm-install.log"),
        allowNetwork: true,
        signal,
        shell: true,
        label: "npm install",
      });
  if (result.exitCode !== 0) {
    return { status: "unavailable", reason: `npm install failed with exit code ${result.exitCode}`, log: result.logFile, logTail: util.tailText(result.stderr, 3000) };
  }
  const nodeModules = path.join(dir, "node_modules");
  const versions = readJsVersions(nodeModules);
  return { status: "ok", nodeModules, source: "cache", versions, node: process.versions.node, installLog: result.logFile };
}

function probeSdk(name) {
  const spec = manifest.sdks[name];
  if (!spec) return { status: "unavailable", reason: `unknown sdk ${name}` };
  const cacheBin = path.join(spec.bin || "");
  const cached = proc.resolveExecutable(path.basename(cacheBin), []);
  const resolved = proc.resolveExecutable(spec.probe[0], []);
  if (resolved) {
    const probe = proc.runSync(resolved, spec.probe.slice(1), { timeoutMs: 30000 });
    const text = `${probe.stdout || ""} ${probe.stderr || ""}`.trim();
    return { status: probe.ok ? "ok" : "unavailable", path: resolved, version: text.split(/\r?\n/)[0], raw: text.slice(0, 500) };
  }
  return {
    status: "unavailable",
    reason: `${spec.probe[0]} is not installed and the pinned SDK (${spec.pin}) has not been downloaded into the toolchain cache`,
    cacheHit: Boolean(cached),
  };
}

function systemTools() {
  if (cachedSystem) return cachedSystem;
  const definitions = {
    node: { cmd: process.execPath, args: ["-e", "console.log(process.versions.node)"], env: { ELECTRON_RUN_AS_NODE: "1" } },
    python: null,
    go: { cmd: "go", args: ["version"] },
    cargo: { cmd: "cargo", args: ["--version"] },
    javac: { cmd: "javac", args: ["-version"] },
    clang: { cmd: "clang", args: ["--version"] },
    gcc: { cmd: "gcc", args: ["--version"] },
    mvn: { cmd: "mvn", args: ["-v"] },
    gradle: { cmd: "gradle", args: "-v" },
    php: { cmd: "php", args: ["-v"] },
    dotnet: { cmd: "dotnet", args: ["--version"] },
    npm: { cmd: "npm", args: ["--version"] },
  };
  const out = {};
  for (const [key, def] of Object.entries(definitions)) {
    if (key === "python") {
      const py = findPython();
      out.python = py
        ? { status: "ok", path: py.cmd, version: py.version, command: `${py.cmd} --version` }
        : { status: "unavailable", reason: "not found" };
      continue;
    }
    const resolved = proc.resolveExecutable(def.cmd);
    if (!resolved && !path.isAbsolute(def.cmd)) {
      out[key] = { status: "unavailable", reason: "not found on PATH" };
      continue;
    }
    const probe = proc.runSync(resolved || def.cmd, def.args, { timeoutMs: 30000, env: def.env || {} });
    const text = `${probe.stdout || ""} ${probe.stderr || ""}`.trim();
    out[key] = probe.ok
      ? { status: "ok", path: resolved || def.cmd, version: text.split(/\r?\n/)[0].slice(0, 200), command: util.formatCommand(resolved || def.cmd, def.args) }
      : { status: "unavailable", reason: text.slice(0, 300) || `exit ${probe.status}`, command: util.formatCommand(resolved || def.cmd, def.args) };
  }
  cachedSystem = out;
  return out;
}

function sha256(text) {
  return crypto.createHash("sha256").update(text).digest("hex");
}

module.exports = {
  manifest,
  cacheRoot,
  resourcesRoot,
  findPython,
  ensurePython,
  ensureJs,
  ensureJsCandidate,
  systemTools,
  probeSdk,
  parseVersion,
  versionAtLeast,
  sha256,
  venvPython,
};
