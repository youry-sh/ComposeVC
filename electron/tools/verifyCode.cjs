const path = require("path");
const fs = require("fs");
const { fork } = require("child_process");
const util = require("../verify/core/util.cjs");
const sandbox = require("../verify/core/sandbox.cjs");
const toolchain = require("../verify/core/toolchain.cjs");
const proc = require("../verify/core/proc.cjs");
const adapters = require("../verify/adapters/index.cjs");

const WORKER = util.unpackedPath(path.join(__dirname, "..", "verify", "worker.cjs"));
const IGNORED_OPTION_KEYS = /^(skip|skipStages|disable|disableStages|onlyStages|stages|exclude|fast|quick|light)$/i;

function collectIgnoredOptions(input) {
  const ignored = [];
  for (const key of Object.keys(input || {})) {
    if (IGNORED_OPTION_KEYS.test(key)) ignored.push(key);
  }
  return ignored;
}

function condense(report) {
  const limitStack = (value) => (typeof value === "string" ? value.slice(0, 4000) : value);
  return {
    engine: report.engine,
    verdict: report.verdict,
    scope: {
      ...report.scope,
      files: report.scope.files.slice(0, 200),
      functions: (report.scope.functions || []).slice(0, 300),
      entrypoints: (report.scope.entrypoints || []).slice(0, 300),
      codeMap: report.scope.codeMap,
    },
    toolsExecuted: report.toolsExecuted,
    coverage: {
      ...report.coverage,
      files: (report.coverage.files || []).map((file) => ({ ...file, missingLines: (file.missingLines || []).slice(0, 80), missingBranches: (file.missingBranches || []).slice(0, 40) })),
    },
    mutation: {
      ...report.mutation,
      survivedList: (report.mutation.survivedList || []).slice(0, 60),
    },
    inputs: report.inputs,
    findings: report.findings.map((finding) => ({ ...finding, stack: limitStack(finding.stack), raw: undefined })),
    performance: report.performance,
    isolation: report.isolation,
    planner: report.planner,
    limitations: report.limitations,
    unverified: report.unverified,
    needsSpec: report.needsSpec,
    whatNotVerified: report.whatNotVerified,
    artifacts: report.artifacts,
    summary: report.summary,
    fullReportPath: report.artifacts.report,
  };
}

function runWorker({ userDataPath, rootPath, target, options, signal, onProgress }) {
  return new Promise((resolve, reject) => {
    const child = fork(WORKER, [], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", VC_MAX_MEMORY_MB: String(Math.min(Number(options?.maxMemoryMb || toolchain.manifest.limits.maxMemoryMb || 650), 800)) },
      execArgv: [`--max-old-space-size=${Math.min(Number(options?.nodeHeapMb || toolchain.manifest.limits.workerHeapMb || 320), 800)}`],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
      windowsHide: true,
      cwd: rootPath,
    });
    let runId = null;
    let workerLog = null;
    const progress = [];
    let settled = false;

    const appendLog = (text) => {
      if (!workerLog) return;
      try {
        fs.appendFileSync(util.fsPath(workerLog), text);
      } catch {
      }
    };

    child.stdout?.on("data", (chunk) => appendLog(chunk.toString("utf8")));
    child.stderr?.on("data", (chunk) => appendLog(`[stderr] ${chunk.toString("utf8")}`));

    const onChildMessage = (message) => {
      if (!message || typeof message !== "object") return;
      if (message.type === "run") {
        runId = message.runId;
        workerLog = path.join(message.paths.root, "worker.log");
        appendLog(`# run ${runId} engine ${message.engineVersion}\n`);
      }
      if (message.type === "event") {
        progress.push(message.event);
        if (progress.length > 400) progress.shift();
        if (typeof onProgress === "function") {
          try {
            onProgress(message.event);
          } catch {
          }
        }
      }
      if (message.type === "result") {
        settled = true;
        if (message.report?.artifacts) message.report.artifacts.workerLog = workerLog;
        message.report.progressTail = progress.slice(-80);
        setTimeout(() => proc.killTree(child.pid, child), 1000);
        resolve({ report: message.report, runId, workerLog, failed: Boolean(message.failed) });
      }
      if (message.type === "error") {
        settled = true;
        reject(new Error(message.error || "verification worker failed"));
      }
    };
    child.on("message", onChildMessage);
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      const tail = workerLog ? util.readTextSafe(workerLog, 4000) || "" : "";
      reject(new Error(`verification worker exited with code ${code} before returning a report${tail ? `\n${tail}` : ""}`));
    });

    const abort = () => {
      try {
        child.send({ type: "abort" });
      } catch {
      }
      setTimeout(() => proc.killTree(child.pid, child), 3000);
    };
    if (signal) {
      if (signal.aborted) {
        abort();
        reject(new Error("Stopped by user"));
        return;
      }
      signal.addEventListener("abort", abort, { once: true });
    }

    child.send({
      type: "start",
      config: { userDataPath, rootPath, target, options: options || {} },
    });
  });
}

function toolVersionRecord() {
  const system = toolchain.systemTools();
  return system;
}

function doctor(userDataPath) {
  const system = toolchain.systemTools();
  const runs = sandbox.listRuns(userDataPath);
  const runsBytes = runs.reduce((sum, run) => sum + (run.bytes || 0), 0);
  const pythonMarker = util.readJsonSafe(path.join(toolchain.cacheRoot(userDataPath), "python-venv", "verify-ready.json"), null);
  const jsModules = toolchain.ensureJsCandidate(userDataPath);
  const jsVersions = jsModules && util.exists(jsModules.dir) ? Object.fromEntries(
    Object.keys(toolchain.manifest.js.packages).map((name) => {
      const pkg = util.readJsonSafe(path.join(jsModules.dir, ...name.split("/"), "package.json"), null);
      return [name, pkg ? pkg.version : "missing"];
    })
  ) : {};
  const matrix = [];
  for (const adapter of adapters.list) {
    const row = {
      language: adapter.language,
      extensions: adapter.extensions,
      implemented: ["python", "javascript"].includes(adapter.language),
      mechanisms: {},
    };
    const names = ["analyze", "property", "boundary", "metamorphic", "coverage", "fuzz", "symbolic", "mutation", "sanitize", "concurrency", "performance"];
    if (adapter.language === "python") {
      const installed = pythonMarker?.packages || {};
      const has = (name) => Boolean(installed[name.toLowerCase()]);
      const map = {
        analyze: { status: has("bandit") && has("mypy") ? "full" : "partial", tool: "ast + bandit + mypy" },
        property: { status: has("hypothesis") ? "full" : "unavailable", tool: "hypothesis" },
        boundary: { status: "full", tool: "engine generator" },
        metamorphic: { status: "full", tool: "engine harness" },
        coverage: { status: has("coverage") ? "full" : "unavailable", tool: "coverage.py" },
        fuzz: { status: has("atheris") ? "full" : "unavailable", tool: "atheris (no wheel installed)" },
        symbolic: { status: has("crosshair-tool") ? "full" : "unavailable", tool: "crosshair + Z3" },
        mutation: { status: has("cosmic-ray") ? "full" : has("mutmut") ? "windows-unsupported" : "unavailable", tool: "cosmic-ray / mutmut" },
        sanitize: { status: "partial", tool: "dev mode + faulthandler + tracemalloc; no ASan for CPython" },
        concurrency: { status: "partial", tool: "threading stress (no race detector)" },
        performance: { status: "full", tool: "timeit scaling" },
      };
      row.mechanisms = map;
    } else if (adapter.language === "javascript") {
      const has = (name) => Boolean(jsVersions[name]);
      row.mechanisms = {
        analyze: { status: has("typescript") ? "full" : "unavailable", tool: "typescript compiler api + tsc" },
        property: { status: has("fast-check") ? "full" : "unavailable", tool: "fast-check" },
        boundary: { status: "full", tool: "engine generator" },
        metamorphic: { status: "full", tool: "engine harness" },
        coverage: { status: has("c8") ? "full" : "unavailable", tool: "c8" },
        fuzz: { status: has("@jazzer.js/core") ? "full" : "unavailable", tool: "jazzer.js" },
        symbolic: { status: "unavailable", tool: "no JS symbolic executor in the toolchain" },
        mutation: { status: has("@stryker-mutator/core") ? "full" : "unavailable", tool: "stryker" },
        sanitize: { status: "unavailable", tool: "managed runtime" },
        concurrency: { status: "partial", tool: "static detection only" },
        performance: { status: "full", tool: "perf_hooks scaling" },
      };
    } else {
      const probes = (adapter.toolchainProbes || []).map((tool) => ({ tool, status: system[tool]?.status || "unknown" }));
      for (const name of names) row.mechanisms[name] = { status: "unavailable", tool: probes.map((probe) => `${probe.tool}:${probe.status}`).join(", ") };
    }
    matrix.push(row);
  }
  return {
    engine: { version: sandbox.ENGINE_VERSION, node: process.version, platform: process.platform, arch: process.arch },
    tools: system,
    python: {
      status: pythonMarker ? "installed" : "not-installed",
      interpreter: pythonMarker?.pythonVersion || null,
      packages: pythonMarker?.packages || null,
      wheelHashes: (pythonMarker?.wheelHashes || []).slice(0, 40),
      hashesVerified: pythonMarker?.hashesVerified ?? null,
      marker: path.join(toolchain.cacheRoot(userDataPath), "python-venv", "verify-ready.json"),
    },
    javascript: { source: jsModules?.source || "none", nodeModules: jsModules?.dir || null, versions: jsVersions },
    languages: matrix,
    sandbox: {
      copyIsolation: true,
      network: "blocked at language level for Python and Node; OS-level sandbox not used (no Docker/root required)",
      processTreeKill: true,
      limits: { timeout: true, outputCap: true, memory: process.platform === "win32" ? "650 MB per process via self-guard + parent sampler" : "650 MB per process via RLIMIT_AS, self-guard and parent sampler" },
    },
    disk: { runs: runs.length, bytes: runsBytes, human: util.humanBytes(runsBytes), root: sandbox.runsRoot(userDataPath), toolchainRoot: toolchain.cacheRoot(userDataPath) },
    note: "doctor reports only probed facts; a mechanism marked unavailable is not silently skipped at run time, it appears in the report with a reason",
  };
}

async function runReproduce({ userDataPath, runId, findingId }) {
  const run = sandbox.runPaths(userDataPath, runId);
  const report = util.readJsonSafe(run.report, null);
  if (!report) throw new Error(`no report for run ${runId}`);
  const finding = (report.findings || []).find((entry) => entry.id === findingId);
  if (!finding) throw new Error(`finding ${findingId} not found in run ${runId}`);
  const repro = finding.reproducible;
  if (!repro) throw new Error(`finding ${findingId} has no reproducible case (${finding.type}); see artifacts ${finding.artifact || ""}`);
  const script = repro.script ? path.join(run.root, repro.script) : null;
  if ((!script || !util.exists(script)) && repro.command) {
    const result = await proc.runProc({
      cmd: repro.command,
      args: [],
      cwd: run.project,
      shell: true,
      env: { VC_ALLOW_NETWORK: "0" },
      timeoutMs: 300000,
      logFile: path.join(run.logs, `repro-${findingId}.log`),
    });
    return {
      finding: finding.id,
      command: repro.command,
      executed: true,
      exitCode: result.exitCode,
      timedOut: result.timedOut,
      durationMs: result.durationMs,
      output: util.tailText(`${result.stdout}\n${result.stderr}`, 4000),
      rawLog: path.relative(run.root, path.join(run.logs, `repro-${findingId}.log`)),
      seed: repro.seed || finding.seed,
      note: "the recorded engine command was re-executed in the isolated copy; a non-zero exit means the tool re-reported the condition",
    };
  }
  if (!script || !util.exists(script)) {
    return { finding: finding.id, command: repro.command, executed: false, note: "the recorded command was not executed because the repro script is missing", seed: repro.seed };
  }
  const isPython = script.endsWith(".py");
  const netblockDir = path.join(run.root, "netblock");
  let cmd;
  let args;
  let env = { VC_ALLOW_NETWORK: "0" };
  if (isPython) {
    const fallback = toolchain.findPython();
    if (!fallback) throw new Error("Python is not available to run the repro script");
    cmd = toolchain.venvPython(path.join(toolchain.cacheRoot(userDataPath), "python-venv"));
    if (!util.exists(cmd)) cmd = fallback.cmd;
    args = [script];
    env.PYTHONPATH = netblockDir;
  } else {
    cmd = process.execPath;
    args = [script];
    env = { ...env, ELECTRON_RUN_AS_NODE: "1", NODE_OPTIONS: `--require ${JSON.stringify(path.join(netblockDir, "netblock.cjs"))}` };
  }
  const result = await proc.runProc({
    cmd,
    args,
    cwd: run.project,
    env,
    timeoutMs: 120000,
    logFile: path.join(run.logs, `repro-${findingId}.log`),
    signal: null,
  });
  return {
    finding: finding.id,
    command: util.formatCommand(cmd, args),
    executed: true,
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    durationMs: result.durationMs,
    output: util.tailText(`${result.stdout}\n${result.stderr}`, 4000),
    rawLog: path.relative(run.root, path.join(run.logs, `repro-${findingId}.log`)),
    seed: repro.seed || finding.seed,
    input: finding.input,
    note: result.exitCode === 0 ? "the repro completed without an uncaught error; compare its output with the finding description" : "the repro reproduced a failure (non-zero exit)",
  };
}

module.exports = {
  name: "verify",
  description:
    "Machine verification engine for critical code (banking/payment/financial). Runs, in an isolated copy of the project, a full pipeline per detected language adapter: static AST/call-graph/risk analysis, generated property-based and boundary oracles, metamorphic checks, real coverage measurement, coverage-guided fuzzing, symbolic execution with SMT, mutation testing, runtime/sanitizer checks, concurrency stress and performance/ReDoS scaling. The AI is only the caller: it cannot disable stages, every stage is executed or recorded as unavailable/skipped with a reason and the exact command, tool version, duration, exit code and raw log path. Returns a structured report with findings, reproducible inputs, coverage/mutation data, an honest limitations/unverified list and needs_spec questions when no oracle can be derived from code, contracts, types or tests. Also actions: doctor (toolchain self-check), artifacts (list runs / read raw artifacts), reproduce (re-run a recorded finding), purge (clean run storage).",
  isReadOnly: false,
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["run", "doctor", "artifacts", "reproduce", "purge"],
        description: "run (default) executes the engine; doctor is the self-check; artifacts lists/reads raw artifacts; reproduce re-runs one finding; purge removes stored runs.",
      },
      target: { type: "string", description: "File, directory or project scope relative to the project root (default: project root)." },
      options: {
        type: "object",
        description:
          "Budget and scope controls. Stages cannot be disabled: unknown/skip keys are ignored and reported. budgetSeconds only limits total time (a skip caused by it is recorded); stageTimeoutSeconds, maxFiles, maxMemoryMb (per-process memory ceiling), seed, installToolchains (false = do not install toolchains), minimums (only values above the engine minimums are accepted).",
        properties: {
          budgetSeconds: { type: "number" },
          stageTimeoutSeconds: { type: "number" },
          maxFiles: { type: "number" },
          maxMemoryMb: { type: "number", description: "Per-process memory ceiling in MB (default 450, hard maximum 800)." },
          seed: { type: "number" },
          installToolchains: { type: "boolean" },
          minimums: { type: "object" },
        },
      },
      runId: { type: "string", description: "For artifacts (optional) / reproduce / purge." },
      findingId: { type: "string", description: "For reproduce: the finding id from a report." },
      path: { type: "string", description: "For artifacts: file path relative to the run root." },
      all: { type: "boolean", description: "For purge: remove every stored run." },
    },
    required: [],
  },
  async execute(input, context = {}) {
    const action = String(input?.action || "run").toLowerCase();
    const userDataPath = context.userDataPath;
    if (!userDataPath) throw new Error("verify requires the app userData path in the tool context");
    const rootPath = context.rootPath;
    if (!rootPath) throw new Error("verify requires an open project folder");

    if (action === "doctor") {
      return doctor(userDataPath);
    }
    if (action === "artifacts") {
      if (!input?.runId) {
        const runs = sandbox.listRuns(userDataPath);
        return { runs, root: sandbox.runsRoot(userDataPath), totalBytes: runs.reduce((sum, run) => sum + (run.bytes || 0), 0) };
      }
      if (!input?.path) {
        const run = sandbox.runPaths(userDataPath, input.runId);
        return { runId: input.runId, files: util.dirSize(run.root), report: util.readJsonSafe(run.report, null) };
      }
      const file = sandbox.resolveRunFile(userDataPath, input.runId, input.path);
      const stat = fs.statSync(util.fsPath(file));
      if (stat.size > 2 * 1024 * 1024) {
        return { runId: input.runId, path: input.path, bytes: stat.size, note: "file is larger than 2 MB; read it from disk for full content" };
      }
      return { runId: input.runId, path: input.path, bytes: stat.size, content: fs.readFileSync(util.fsPath(file), "utf8") };
    }
    if (action === "reproduce") {
      if (!input?.runId || !input?.findingId) throw new Error("reproduce requires runId and findingId");
      return runReproduce({ userDataPath, runId: input.runId, findingId: input.findingId });
    }
    if (action === "purge") {
      return sandbox.purge(userDataPath, { all: input?.all === true, runId: input?.runId || null });
    }
    if (action !== "run") throw new Error(`unknown action: ${action}`);

    const ignored = collectIgnoredOptions(input);
    const options = { ...(input.options || {}) };
    if (ignored.length) options.ignoredRequestedOptions = ignored;
    const progressHook =
      typeof context.onToolProgress === "function"
        ? (event) =>
            context.onToolProgress({
              type: "tool_progress",
              name: "verify",
              toolCallId: context.toolCallId,
              stage: event?.stage || null,
              tool: event?.tool || null,
              status: event?.status === "failed" || event?.status === "timeout" ? "error" : event?.status === "ok" || event?.status === "unavailable" || event?.status === "skipped" ? "running" : "running",
              text: event?.message || event?.line || event?.reason || (event?.stage ? `${event.stage}${event.tool ? `: ${event.tool}` : ""}` : null),
              description: event?.command || null,
              ok: event?.status === "failed" || event?.status === "timeout" ? false : undefined,
            })
        : typeof context.onProgress === "function"
          ? context.onProgress
          : null;

    const { report, runId, workerLog, failed } = await runWorker({
      userDataPath,
      rootPath,
      target: input?.target || ".",
      options,
      signal: context.signal,
      onProgress: progressHook,
    });

    const payload = condense(report);
    payload.runId = runId;
    payload.workerLog = workerLog;
    if (ignored.length) {
      payload.ignoredOptions = ignored;
      payload.ignoredOptionsNote = `these options would disable stages and were ignored: ${ignored.join(", ")}. The engine has no stage switches.`;
    }
    if (failed) payload.workerFailed = true;
    return payload;
  },
};
