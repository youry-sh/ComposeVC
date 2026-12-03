const path = require("path");
const fs = require("fs");
const util = require("./core/util.cjs");
const sandbox = require("./core/sandbox.cjs");
const toolchain = require("./core/toolchain.cjs");
const reportBuilder = require("./core/report.cjs");
const proc = require("./core/proc.cjs");
const adapters = require("./adapters/index.cjs");

let ctx = null;
let aborted = false;

function send(message) {
  if (process.send) process.send(message);
}

function emit(event) {
  if (!ctx) return;
  sandbox.writeEvent(ctx.run, event);
  send({ type: "event", event });
}

function checkAbort() {
  if (aborted || (ctx && ctx.signal && ctx.signal.aborted)) throw new Error("Stopped by user");
}

function withinBudget(ctx, requiredMs) {
  if (!ctx.budgetDeadline) return true;
  return Date.now() + requiredMs <= ctx.budgetDeadline;
}

function detectLanguages(files) {
  const counts = {};
  for (const adapter of adapters.list) {
    const matched = files.filter((file) => adapter.detect([file]) > 0);
    if (matched.length) counts[adapter.language] = matched;
  }
  return counts;
}

function collectAvailableTests(files) {
  return files.filter((file) => /(^|\/)(tests?\/|test_[^/]*\.py$|[^/]*_test\.py$|[^/]*\.test\.[a-z]+$|[^/]*\.spec\.[a-z]+$)/i.test(file));
}

function stageInputs(method, cases) {
  const total = Object.values(cases || {}).reduce((sum, value) => sum + Number(value || 0), 0);
  return {
    methods: [
      {
        method,
        cases: total,
        note: total ? "cases executed by this stage's generated oracles" : "no cases were executed by this stage",
        counters: cases || {},
      },
    ],
  };
}

function countContractFunctions(ctx) {
  const candidates = [path.join(ctx.paths.artifacts, "python-analysis.json"), path.join(ctx.paths.artifacts, "js-analysis.json")];
  let count = 0;
  for (const file of candidates) {
    const analysis = util.readJsonSafe(file, null);
    if (!analysis) continue;
    for (const module of analysis.modules || []) {
      for (const fn of module.functions || []) {
        const contracts = fn.contracts || {};
        if ((contracts.pre || []).length || (contracts.post || []).length || (contracts.invariant || []).length || contracts.idempotent || contracts.pure) count += 1;
      }
    }
  }
  return count;
}

async function runStage(ctx, adapter, name, executor) {
  if (!executor) {
    emit({ stage: name, status: "not_applicable", message: `${adapter.language}: stage not implemented by the adapter` });
    return { stage: name, findings: [], unverified: [`${adapter.language}: ${name} is not implemented by this adapter`] };
  }
  checkAbort();
  if (!withinBudget(ctx, 5000)) {
    const entry = {
      stage: name,
      mechanism: name,
      tool: null,
      status: "skipped",
      reason: "the user-specified time budget is exhausted",
      impact: "this stage produced no evidence in this run",
      durationMs: 0,
    };
    ctx.toolsExecuted.push(entry);
    emit({ stage: name, status: "skipped", reason: entry.reason });
    return { stage: name, findings: [], unverified: [`${adapter.language}/${name}: skipped because the user time budget was exhausted`] };
  }
  emit({ stage: name, status: "begin", message: `${adapter.language} ${name}`, tool: null });
  const started = Date.now();
  const entryIndex = ctx.toolsExecuted.length;
  try {
    const result = await executor();
    const normalized = { stage: name, ...result, durationMs: Date.now() - started };
    const recorded = ctx.toolsExecuted.slice(entryIndex).some((entry) => entry.mechanism === name || entry.stage === name);
    if (!recorded && ["skipped", "not_applicable", "unavailable"].includes(String(normalized.status || ""))) {
      ctx.toolsExecuted.push({
        stage: name,
        mechanism: name,
        tool: normalized.tool || null,
        status: normalized.status,
        reason: normalized.reason || "stage did not run",
        impact: "this mechanism produced no evidence in this run",
        durationMs: normalized.durationMs,
        exitCode: null,
        rawLog: normalized.rawLog || null,
      });
    }
    return normalized;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.toolsExecuted.push({
      stage: name,
      mechanism: name,
      tool: adapter.language,
      status: "failed",
      reason: message,
      durationMs: Date.now() - started,
      exitCode: null,
      rawLog: null,
      impact: "stage failed; its evidence is missing and the related property is unproven",
    });
    emit({ stage: name, status: "failed", reason: message });
    return { stage: name, findings: [], unverified: [`${adapter.language}/${name}: stage crashed with ${message}`] };
  }
}

function capabilitySkip(ctx, adapter, name, capability, reason) {
  const entry = {
    stage: name,
    mechanism: name,
    tool: capability.tool || null,
    status: "unavailable",
    reason: reason || capability.reason || "capability not available",
    impact: "this mechanism produced no evidence in this run",
    durationMs: 0,
  };
  ctx.toolsExecuted.push(entry);
  emit({ stage: name, status: "unavailable", tool: entry.tool, reason: entry.reason });
  return { stage: name, findings: [], unverified: [`${adapter.language}/${name}: unavailable - ${entry.reason}`] };
}

function isCapable(adapter, ctx, key) {
  const caps = adapter.capabilities(ctx);
  return caps[key] || { available: false, reason: "adapter did not declare this capability" };
}

async function runAdapter(ctx, adapter, languageFiles) {
  const sections = [];
  const caps = adapter.capabilities(ctx);
  ctx.languageCaps = ctx.languageCaps || {};
  ctx.languageCaps[adapter.language] = caps;

  const analyze = await runStage(ctx, adapter, "analyze", () => adapter.analyze(ctx));
  sections.push({ ...analyze, findings: analyze.findings || [] });
  ctx.contractFunctionCount += countContractFunctions(ctx);
  if (analyze.map?.functions) {
    ctx.functionInventory.push(...(analyze.map.entrypoints || []).slice(0, 400));
    ctx.entrypoints.push(...(analyze.map.entrypoints || []).slice(0, 400));
    ctx.codeMap = { ...(ctx.codeMap || {}), [adapter.language]: analyze.map };
    ctx.plannerDecisions.push({
      stage: "analyze",
      decision: "completed",
      reason: `AST built for ${analyze.map.functions} functions, ${analyze.map.branches} branches, max cyclomatic complexity ${analyze.map.maxComplexity}`,
    });
  }

  const prepare = await runStage(ctx, adapter, "prepare", () => adapter.prepare(ctx));
  sections.push(prepare);

  if (adapter.language === "javascript") {
    const transcompile = await runStage(ctx, adapter, "transpile", () => adapter.transcompile(ctx));
    sections.push(transcompile);
  }

  const harnessCapable = caps.property?.available !== false;
  const harness = harnessCapable
    ? await runStage(ctx, adapter, "harness", () => adapter.buildHarness(ctx))
    : capabilitySkip(ctx, adapter, "harness", caps.property, "the language adapter has no generator for executable oracles");
  sections.push(harness);

  for (const [stage, key, functionName] of [
    ["property", "property", "propertyStage"],
    ["boundary", "boundary", "boundaryStage"],
    ["metamorphic", "metamorphic", "metamorphicStage"],
  ]) {
    if (!harnessCapable || !adapter[functionName]) {
      sections.push(capabilitySkip(ctx, adapter, stage, caps[key] || { available: false }, "the adapter does not implement this stage"));
      continue;
    }
    const stageResult = await runStage(ctx, adapter, stage, () => adapter[functionName](ctx));
    sections.push({ ...stageResult, inputs: stageInputs(stage, stageResult.cases) });
  }

  const coverageCap = isCapable(adapter, ctx, "coverage");
  const coverageSection = coverageCap.available ? await runStage(ctx, adapter, "coverage", () => adapter.coverageStage(ctx)) : capabilitySkip(ctx, adapter, "coverage", coverageCap);
  sections.push({ ...coverageSection, coverage: coverageSection });

  const fuzzCap = isCapable(adapter, ctx, "coverageGuidedFuzzing");
  const fuzzSection = fuzzCap.available ? await runStage(ctx, adapter, "fuzz", () => adapter.fuzzStage(ctx)) : capabilitySkip(ctx, adapter, "fuzz", fuzzCap);
  sections.push({ ...fuzzSection, inputs: stageInputs("coverage-guided-fuzzing", fuzzSection.cases) });

  const symbolicCap = isCapable(adapter, ctx, "symbolic");
  sections.push(symbolicCap.available ? await runStage(ctx, adapter, "symbolic", () => adapter.symbolicStage(ctx)) : capabilitySkip(ctx, adapter, "symbolic", symbolicCap));

  const mutationCap = isCapable(adapter, ctx, "mutation");
  const mutationSection = mutationCap.available ? await runStage(ctx, adapter, "mutation", () => adapter.mutationStage(ctx)) : capabilitySkip(ctx, adapter, "mutation", mutationCap);
  sections.push({ ...mutationSection, mutation: mutationSection });

  const sanitizeCap = isCapable(adapter, ctx, "sanitizers");
  sections.push(sanitizeCap.available || sanitizeCap.reason?.includes("not applicable") ? await runStage(ctx, adapter, "sanitize", () => adapter.sanitizeStage(ctx)) : capabilitySkip(ctx, adapter, "sanitize", sanitizeCap));

  const concurrencyCap = isCapable(adapter, ctx, "concurrency");
  sections.push(concurrencyCap.available ? await runStage(ctx, adapter, "concurrency", () => adapter.concurrencyStage(ctx)) : capabilitySkip(ctx, adapter, "concurrency", concurrencyCap));

  const performanceCap = isCapable(adapter, ctx, "performance");
  const performanceSection = performanceCap.available ? await runStage(ctx, adapter, "performance", () => adapter.performanceStage(ctx)) : capabilitySkip(ctx, adapter, "performance", performanceCap);
  sections.push({ ...performanceSection, performance: performanceSection });

  const collected = await adapter.collect(ctx);
  sections.push({ stage: "collect", findings: collected.findings, inputs: { methods: [{ method: "oracle-executions", cases: Object.values(collected.cases || {}).reduce((sum, value) => sum + Number(value || 0), 0), note: "cases executed by generated oracles" }] } });

  if (collected.findings.length && !(harness.roundtrip_pairs > 0)) {
    ctx.plannerDecisions.push({ stage: "collect", decision: "findings recorded", reason: `${collected.findings.length} oracle failures after deduplication` });
  }
  return sections;
}

function buildIsolation(ctx) {
  const win = process.platform === "win32";
  return {
    level: win ? "copy-isolation + process-tree kill + time/output limits" : "copy-isolation + process-group kill + time/output limits",
    network: "blocked inside Python via sitecustomize socket patching and inside Node via a --require preload; not OS-enforced, native code can bypass it",
    limits: {
      processTreeKill: true,
      wallClockPerStage: `${Math.round(ctx.stageTimeoutMs / 1000)}s`,
      outputCapBytes: 4 * 1024 * 1024,
      memoryLimit: `${ctx.maxMemoryMb} MB per instrumented process: a Python watchdog (sitecustomize) and a Node preload abort the process at the ceiling, and the parent samples the direct child working set every 2 s and kills its tree on overflow; total engine footprint is therefore bounded by ${ctx.maxMemoryMb} MB + the Electron host`,
      cpuLimit: "not enforced",
      processCountLimit: "not enforced",
      networkDefault: "deny (language-level policy)",
    },
    evidence: [
      "each stage ran in an isolated copy under userData/verify-runs/<runId>/project",
      "original project files were hashed before the run and re-hashed afterwards",
      "every child process was killed through taskkill /T /F on Windows or a process group signal elsewhere when a stage exceeded its timeout",
      "raw command lines, exit codes and logs are recorded for every executed tool",
    ],
  };
}

function buildNeedsSpec(ctx, sections) {
  const questions = [];
  const hasOracle = sections.some((section) => ["property", "boundary", "metamorphic", "symbolic"].includes(section.stage) && (section.findings || []).length >= 0 && section.status === "ok");
  const missingContracts = ctx.contractFunctionCount === 0;
  if (missingContracts && hasOracle) {
    const samples = (ctx.functionInventory || []).slice(0, 12);
    for (const entry of samples) {
      questions.push(
        `What is the expected result and the postcondition for ${entry}? The engine found no docstring contract, assertion, type-level contract or existing test to derive an oracle; generated checks currently only detect crashes and nondeterminism.`
      );
    }
    if ((ctx.functionInventory || []).length > samples.length) {
      questions.push(`${(ctx.functionInventory || []).length - samples.length} more functions have the same missing-oracle problem; provide contracts or tests for the ones that matter.`);
    }
  }
  if (!ctx.availableTests.length) {
    questions.push("The project copy contains no detectable test suite. Which behaviours are already guaranteed by the team, and should existing business rules be supplied as executable tests for differential/mutation checks?");
  }
  return questions;
}

async function run(config) {
  const startedAt = Date.now();
  const rootPath = path.resolve(config.rootPath);
  const targetAbs = path.resolve(rootPath, config.target || ".");
  if (!util.exists(targetAbs)) throw new Error(`target not found: ${config.target}`);
  const stat = fs.statSync(util.fsPath(targetAbs));
  const targetKind = stat.isDirectory() ? "directory" : "file";

  const runState = sandbox.createRun({
    userDataPath: config.userDataPath,
    rootPath,
    targetPath: targetAbs,
    targetKind,
    options: config.options || {},
    onEvent: null,
  });

  const options = config.options || {};
  const minimums = { ...toolchain.manifest.limits.stageMinimums };
  for (const [key, value] of Object.entries(options.minimums || {})) {
    if (Number.isFinite(Number(value)) && Number(value) > Number(minimums[key] || 0)) minimums[key] = Number(value);
  }

  ctx = {
    engineVersion: sandbox.ENGINE_VERSION,
    run: runState,
    paths: runState.paths,
    rootPath,
    targetAbs: path.join(runState.paths.project, runState.relativeTarget === "." ? "" : runState.relativeTarget),
    targetIsDir: targetKind === "directory",
    netblock: runState.netblock,
    options,
    seed: Number.isFinite(Number(options.seed)) ? Number(options.seed) : 20261127,
    minimums,
    stageTimeoutMs: Math.max(60, Number(options.stageTimeoutSeconds || 600)) * 1000,
    maxMemoryMb: Math.min(Number(options.maxMemoryMb || toolchain.manifest.limits.maxMemoryMb || 650), 800),
    nodeHeapMb: Math.min(Number(options.nodeHeapMb || toolchain.manifest.limits.nodeHeapMb || 320), 800),
    toolsExecuted: [],
    findings: [],
    notes: [],
    emit,
    limitations: [],
    unverified: [],
    needsSpec: [],
    plannerDecisions: [],
    functionInventory: [],
    entrypoints: [],
    availableTests: [],
    scopeFiles: [],
    excludedFiles: runState.skipped,
    languages: {},
    versions: {},
    isolation: null,
    budgetDeadline: options.budgetSeconds ? startedAt + Number(options.budgetSeconds) * 1000 : null,
    signal: null,
    contractFunctionCount: 0,
  };
  ctx.isolation = buildIsolation(ctx);
  send({ type: "run", runId: runState.runId, paths: runState.paths, engineVersion: sandbox.ENGINE_VERSION });

  const files = runState.files;
  const targetPrefix = runState.relativeTarget === "." ? "" : runState.relativeTarget.replace(/\\/g, "/");
  let scoped = files.filter((file) => !targetPrefix || file === targetPrefix || file.startsWith(targetPrefix + "/"));
  if (targetKind === "file") scoped = [targetPrefix];
  const languageFiles = detectLanguages(scoped);
  ctx.languages = Object.fromEntries(Object.entries(languageFiles).map(([language, list]) => [language, { files: list.length }]));

  if (!Object.keys(languageFiles).length) {
    ctx.limitations.push(`No supported source file was found under ${runState.relativeTarget}. Supported extensions: ${adapters.list.flatMap((adapter) => adapter.extensions).join(", ")}.`);
    ctx.coreFailure = "no supported sources in scope";
    const integrity = sandbox.finalizeIntegrity(runState);
    const report = reportBuilder.buildReport(ctx, [], integrity);
    util.writeJson(runState.paths.report, report);
    return report;
  }

  const maxFilesPerLanguage = Math.max(1, Number(options.maxFiles || 40));
  ctx.scopeFiles = [];
  for (const [language, list] of Object.entries(languageFiles)) {
    const capped = list.slice(0, maxFilesPerLanguage);
    ctx.scopeFiles.push(...capped);
    if (list.length > capped.length) {
      ctx.excludedFiles.push({ path: `${list.length - capped.length} ${language} files`, reason: `file cap ${maxFilesPerLanguage} for this run; raise options.maxFiles to widen the scope` });
      ctx.unverified.push(`${list.length - capped.length} ${language} files were not analysed because the per-run file cap (${maxFilesPerLanguage}) was reached`);
    }
  }
  ctx.availableTests = collectAvailableTests(scoped);

  emit({ stage: "plan", status: "ok", message: `languages: ${Object.keys(languageFiles).join(", ")}; scope files: ${ctx.scopeFiles.length}`, command: null });
  ctx.plannerDecisions.push({
    stage: "plan",
    decision: "language detection",
    reason: Object.entries(languageFiles).map(([language, list]) => `${language}: ${list.length} file(s)`).join("; "),
  });

  const needsPython = languageFiles.python?.length > 0;
  const needsJs = languageFiles.javascript?.length > 0;
  if (needsPython) {
    const python = await toolchain.ensurePython({ userDataPath: config.userDataPath, allowInstall: options.installToolchains !== false, onEvent: emit, signal: options.abortSignal });
    ctx.python = python;
    ctx.versions = { ...(ctx.versions || {}) };
    if (python.status === "ok") {
      Object.assign(ctx.versions, python.packages || {});
      ctx.versions.python = python.version;
      ctx.limitations.push(`Python toolchain: ${python.cached ? "cached" : "installed"} in ${path.dirname(python.python)}; hashes ${python.hashesVerified ? "verified from downloaded wheels" : "NOT available (fallback install)"}; interpreter ${python.version}`);
    } else {
      ctx.python = { python: null, packages: {} };
      ctx.limitations.push(`Python toolchain unavailable: ${python.reason}`);
      for (const key of ["analyze", "property", "boundary", "metamorphic", "coverage", "fuzz", "symbolic", "mutation", "sanitize", "performance", "concurrency"]) {
        ctx.toolsExecuted.push({ stage: key, mechanism: key, tool: "python", status: "unavailable", reason: python.reason, impact: "the whole Python pipeline produced no evidence", durationMs: 0, exitCode: null, rawLog: null });
      }
    }
  }
  if (needsJs) {
    const js = await toolchain.ensureJs({ userDataPath: config.userDataPath, allowInstall: options.installToolchains !== false, onEvent: emit, signal: options.abortSignal });
    ctx.js = js;
    ctx.versions = { ...(ctx.versions || {}) };
    if (js.status === "ok") {
      Object.assign(ctx.versions, js.versions || {});
      ctx.versions.node = process.versions.node;
      ctx.limitations.push(`JavaScript toolchain resolved from ${js.source} (${js.nodeModules}); node ${process.versions.node}`);
    } else {
      ctx.js = { versions: {}, nodeModules: null };
      ctx.limitations.push(`JavaScript toolchain unavailable: ${js.reason}`);
    }
  }

  const sections = [];
  for (const [language, list] of Object.entries(languageFiles)) {
    checkAbort();
    const adapter = adapters.byLanguage(language);
    if (!adapter) {
      ctx.toolsExecuted.push({ stage: "analyze", mechanism: "analyze", tool: language, status: "unavailable", reason: `no adapter for ${language}`, impact: "this language was not verified", durationMs: 0, exitCode: null, rawLog: null });
      ctx.unverified.push(`${language}: no engine adapter in this build; ${list.length} file(s) were only inventoried`);
      continue;
    }
    if (language === "python" && !ctx.python?.python) continue;
    if (language === "javascript" && !ctx.js?.nodeModules) continue;
    ctx.currentLanguage = language;
    const languageSections = await runAdapter(ctx, adapter, list);
    sections.push(...languageSections);
    const collected = languageSections.find((section) => section.stage === "collect");
    if (collected?.findings?.length) {
      for (const finding of collected.findings) {
        if (finding.input && !finding.reproducible) {
          try {
            finding.reproducible = adapter.writeRepro(ctx, finding, ctx.findings.length);
            ctx.findings.push(finding);
          } catch (error) {
            ctx.findings.push(finding);
            ctx.notes.push(`repro script for ${finding.function || finding.type} could not be generated: ${error.message}`);
          }
        } else {
          ctx.findings.push(finding);
        }
      }
    }
  }

  checkAbort();
  if (ctx.findings.length) sections.push({ stage: "collect", findings: ctx.findings });
  const integrity = sandbox.finalizeIntegrity(runState);
  if (!integrity.unchanged) {
    ctx.limitations.push(
      `INTEGRITY FAILURE: ${integrity.changed.length} original file(s) changed and ${integrity.missing.length} disappeared during the run; findings must not be trusted`
    );
    ctx.coreFailure = "original project files changed during the run";
  }

  const report = reportBuilder.buildReport(ctx, sections, integrity);
  report.unverified = [...new Set([...(report.unverified || []), ...ctx.unverified])];
  report.needsSpec = buildNeedsSpec(ctx, sections);
  if (!report.needsSpec.length) report.needsSpec = [];
  report.artifacts.files = listArtifacts(runState.paths);
  util.writeJson(runState.paths.report, report);
  emit({ stage: "report", status: "ok", message: `report written to ${runState.paths.report}` });
  return report;
}

function listArtifacts(paths) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3 || out.length > 300) return;
    let entries = [];
    try {
      entries = fs.readdirSync(util.fsPath(dir), { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else {
        const rel = path.relative(paths.root, full).split(path.sep).join("/");
        if (rel.startsWith("project/")) continue;
        let size = 0;
        try {
          size = fs.statSync(util.fsPath(full)).size;
        } catch {
        }
        out.push({ path: rel, bytes: size });
      }
    }
  };
  walk(paths.root, 0);
  return out.slice(0, 300);
}

process.on("message", (message) => {
  if (!message || typeof message !== "object") return;
  if (message.type === "start") {
    run(message.config)
      .then((report) => {
        send({ type: "result", report });
        proc.killAll();
        setTimeout(() => process.exit(0), 200);
      })
      .catch((error) => {
        const messageText = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error ? error.stack : null;
        if (ctx) {
          try {
            ctx.coreFailure = ctx.coreFailure || messageText;
            const report = reportBuilder.buildReport(ctx, [], sandbox.finalizeIntegrity(ctx.run));
            report.engine.failure = { message: messageText, stack };
            util.writeJson(ctx.paths.report, report);
            send({ type: "result", report, failed: true });
            proc.killAll();
            setTimeout(() => process.exit(0), 200);
            return;
          } catch {
          }
        }
        send({ type: "error", error: messageText, stack });
        setTimeout(() => process.exit(1), 200);
      });
  }
  if (message.type === "abort") {
    aborted = true;
    proc.killAll();
    if (ctx && ctx.run) sandbox.writeEvent(ctx.run, { stage: "abort", status: "aborted", message: "stopped by user" });
  }
});

process.on("disconnect", () => {
  proc.killAll();
  process.exit(0);
});
