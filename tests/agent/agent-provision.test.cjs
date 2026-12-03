// Local coding agent: zero-setup provisioning with a fake process runner.
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const ap = require(path.join(root, "electron/mcp/agentProvision.cjs"));

function bundle() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-bundle-"));
  fs.writeFileSync(path.join(dir, "server.py"), "print('v1')\n");
  fs.writeFileSync(path.join(dir, "requirements.txt"), "mcp>=1.12,<2\n");
  fs.writeFileSync(path.join(dir, ".env.example"), "# token\nMCP_TOKEN=CHANGE_ME_x\n# PUBLIC_URL=\n");
  fs.writeFileSync(path.join(dir, "config.yaml"), "port: 8000\n");
  fs.mkdirSync(path.join(dir, "__pycache__"));
  fs.writeFileSync(path.join(dir, "__pycache__", "x.pyc"), "junk");
  return dir;
}

/** Fake runner: python3 → given version; `-m venv` creates the venv python; pip succeeds. */
function fakeRun({ version = "3.12", venvOk = true, pipOk = true, available = ["python3"], platform = "linux" } = {}) {
  const calls = [];
  const run = async (bin, args, opts) => {
    calls.push([path.basename(bin), ...args].join(" "));
    if (args.includes("venv")) {
      if (!venvOk) return { code: 1, stdout: "", stderr: "ensurepip is not available" };
      const vpy = ap.venvPython(opts.cwd, platform);
      fs.mkdirSync(path.dirname(vpy), { recursive: true });
      fs.writeFileSync(vpy, "");
      return { code: 0, stdout: "", stderr: "" };
    }
    if (args.includes("pip")) return pipOk ? { code: 0, stdout: "", stderr: "" } : { code: 1, stdout: "", stderr: "ERROR: no network" };
    if (args.includes("-c")) {
      return available.includes(path.basename(bin)) ? { code: 0, stdout: `${version}\n`, stderr: "" } : { code: 127, stdout: "", stderr: "not found" };
    }
    return { code: 1, stdout: "", stderr: "?" };
  };
  return { run, calls };
}

test("packaged first launch: copy, token, venv, deps — then nothing to redo", async () => {
  const src = bundle();
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  const { run, calls } = fakeRun();
  const steps = [];
  const res = await ap.provision({ dir: dst, bundleDir: src, bundleVersion: "1.0.0", platform: "linux", run, makeToken: () => "tok123", onProgress: (p) => steps.push(p.phase) });
  assert.equal(res.ok, true);
  assert.equal(res.python, "3.12");
  assert.equal(res.depsInstalled, true);
  assert.ok(fs.existsSync(path.join(dst, "server.py")));
  assert.equal(fs.existsSync(path.join(dst, "__pycache__")), false, "junk not copied");
  assert.match(fs.readFileSync(path.join(dst, ".env"), "utf8"), /^MCP_TOKEN=tok123$/m);
  assert.match(fs.readFileSync(path.join(dst, ".env"), "utf8"), /# PUBLIC_URL=/, "example comments kept");
  assert.ok(calls.some((c) => c.includes("-m venv .venv")));
  assert.ok(calls.some((c) => c.includes("pip install") && c.includes("requirements.txt")));
  assert.deepEqual([...new Set(steps)].filter((s) => ["sync", "token", "venv", "deps", "ready"].includes(s)), ["sync", "token", "venv", "deps", "ready"]);

  const second = fakeRun();
  const again = await ap.provision({ dir: dst, bundleDir: src, bundleVersion: "1.0.0", platform: "linux", run: second.run, makeToken: () => "other" });
  assert.equal(again.depsInstalled, false, "requirements unchanged → no pip");
  assert.equal(second.calls.filter((c) => c.includes("pip") || c.includes("venv")).length, 0);
  assert.match(fs.readFileSync(path.join(dst, ".env"), "utf8"), /MCP_TOKEN=tok123/, "token survives restarts");
});

test("app update: new bundle files land, the user's .env and venv stay", async () => {
  const src = bundle();
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  await ap.provision({ dir: dst, bundleDir: src, bundleVersion: "1.0.0", platform: "linux", run: fakeRun().run, makeToken: () => "keep-me" });
  fs.appendFileSync(path.join(dst, ".env"), "PUBLIC_URL=https://mine\n");
  fs.writeFileSync(path.join(src, "server.py"), "print('v2')\n");
  fs.writeFileSync(path.join(src, "requirements.txt"), "mcp>=1.12,<2\nuvicorn>=0.30\n");
  const { run, calls } = fakeRun();
  const res = await ap.provision({ dir: dst, bundleDir: src, bundleVersion: "1.0.1", platform: "linux", run });
  assert.equal(fs.readFileSync(path.join(dst, "server.py"), "utf8"), "print('v2')\n");
  const env = fs.readFileSync(path.join(dst, ".env"), "utf8");
  assert.match(env, /MCP_TOKEN=keep-me/);
  assert.match(env, /PUBLIC_URL=https:\/\/mine/);
  assert.equal(res.depsInstalled, true, "changed requirements → pip again");
  assert.equal(calls.filter((c) => c.includes("-m venv")).length, 0, "venv reused");
});

test("no Python: installs it through Setup, then continues", async () => {
  const src = bundle();
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  const fake = fakeRun({ available: [] });
  let installs = 0;
  const res = await ap.provision({
    dir: dst,
    bundleDir: src,
    platform: "linux",
    run: fake.run,
    installPython: async () => {
      installs += 1;
      fake.run.available = true;
      return { ok: true };
    },
    // after install python3 appears
    extraPythonPaths: [],
  }).catch((e) => e);
  // The fake runner still has no python → clear error after exactly one install attempt.
  assert.equal(installs, 1);
  assert.match(String(res.message), /Нужен Python 3\.10\+/);

  const fake2 = fakeRun({ available: [] });
  let installed = false;
  const run2 = async (bin, args, opts) => {
    if (installed && path.basename(bin) === "python3" && args.includes("-c")) return { code: 0, stdout: "3.11\n", stderr: "" };
    return fake2.run(bin, args, opts);
  };
  const ok = await ap.provision({ dir: dst, bundleDir: src, platform: "linux", run: run2, installPython: async () => ((installed = true), { ok: true }) });
  assert.equal(ok.python, "3.11");
});

test("python install can be disabled (Linux background warmup)", async () => {
  const src = bundle();
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  let installs = 0;
  await assert.rejects(
    ap.provision({ dir: dst, bundleDir: src, platform: "linux", run: fakeRun({ available: [] }).run, allowPythonInstall: false, installPython: async () => (installs += 1) }),
    /Нужен Python/
  );
  assert.equal(installs, 0);
});

test("Python older than 3.10 is skipped; Windows tries py -3 first", async () => {
  assert.equal(ap.versionOk([3, 9]), false);
  assert.equal(ap.versionOk([3, 10]), true);
  assert.equal(ap.versionOk([4, 0]), true);
  assert.deepEqual(ap.parsePyVersion("3.12\n"), [3, 12]);
  const seen = [];
  const run = async (bin, args) => {
    seen.push([bin, ...args.slice(0, 1)].join(" "));
    return bin === "python" ? { code: 0, stdout: "3.13", stderr: "" } : { code: 0, stdout: "3.8", stderr: "" };
  };
  const py = await ap.findPython({ platform: "win32", run, extraPaths: [] });
  assert.equal(py.bin, "python");
  assert.equal(seen[0], "py -3");
});

test("venv failure on Linux names python3-venv; pip failure is reported", async () => {
  const src = bundle();
  const dst = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  await assert.rejects(ap.provision({ dir: dst, bundleDir: src, platform: "linux", run: fakeRun({ venvOk: false }).run }), /python3-venv/);
  const dst2 = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cvc-ud-")), "mcp-agent");
  await assert.rejects(ap.provision({ dir: dst2, bundleDir: src, platform: "linux", run: fakeRun({ pipOk: false }).run }), /pip не смог.*no network/);
});

test("ensureEnv keeps a real token and replaces CHANGE_ME", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-env-"));
  fs.writeFileSync(path.join(dir, ".env"), "MCP_TOKEN=CHANGE_ME_generate\nX=1\n");
  assert.equal(ap.ensureEnv(dir, () => "fresh"), true);
  assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf8"), "MCP_TOKEN=fresh\nX=1\n");
  assert.equal(ap.ensureEnv(dir, () => "never"), false);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, ".env")).mode & 0o077, 0, "private file");
});

test("bundle without server.py is a clear error", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-empty-"));
  assert.throws(() => ap.syncBundle(empty, path.join(empty, "out"), "1"), /нет агента/);
});

test("localAgentMcp wires provisioning into start and app launch", () => {
  const src = fs.readFileSync(path.join(root, "electron/localAgentMcp.cjs"), "utf8");
  assert.match(src, /await ensureReady\(/);
  assert.match(src, /agentProvision\.syncBundle\(DEFAULT_AGENT_DIR, agentDir, appVersion\(\)\)/);
  assert.match(src, /allowPythonInstall: process\.platform !== "linux"/);
  assert.match(src, /provision: provisionState/);
});
