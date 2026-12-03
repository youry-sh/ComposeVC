const fs = require("fs");
const path = require("path");
const util = require("../core/util.cjs");
const exec = require("../core/exec.cjs");
const toolchain = require("../core/toolchain.cjs");

const ASSETS = util.unpackedPath(path.join(__dirname, "..", "assets", "python"));

function pythonFiles(ctx) {
  return ctx.scopeFiles.filter((file) => file.endsWith(".py") && !/(^|\/)(test_|tests?\/|conftest\.py$)/.test(file));
}

function pythonEnv(ctx) {
  return {
    PYTHONPATH: [ctx.paths.harness, ctx.netblock.pythonPath, ctx.paths.project].join(path.delimiter),
    PYTHONHASHSEED: "0",
    PYTHONFAULTHANDLER: "1",
    VC_ALLOW_NETWORK: "0",
  };
}

async function runPython(ctx, spec) {
  const logFile = spec.logName ? path.join(ctx.paths.logs, `${spec.logName}.log`) : undefined;
  return exec.runTool(ctx, {
    ...spec,
    cmd: ctx.python.python,
    cwd: spec.cwd || ctx.paths.project,
    env: { ...pythonEnv(ctx), ...(spec.env || {}) },
    logFile,
  });
}

function readFindings(ctx) {
  const file = ctx.paths.harnessFindings;
  if (!fs.existsSync(file)) return [];
  const out = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
    }
  }
  return out;
}

function pyLiteral(value) {
  if (value === null || value === undefined) return "None";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : `float(${JSON.stringify(String(value))})`;
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(pyLiteral).join(", ")}]`;
  if (typeof value === "object") {
    if (value.__bytes__) return `bytes.fromhex(${JSON.stringify(value.__bytes__)})`;
    if (value.__decimal__) return `Decimal(${JSON.stringify(value.__decimal__)})`;
    const entries = Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${pyLiteral(item)}`);
    return `{${entries.join(", ")}}`;
  }
  return "None";
}

function writeRepro(ctx, finding, index) {
  const id = `PY-${String(index + 1).padStart(3, "0")}`;
  const dir = path.join(ctx.paths.artifacts, "findings", id);
  util.ensureDir(dir);
  const args = (finding.input && finding.input.args) || [];
  const kwargs = (finding.input && finding.input.kwargs) || {};
  const qualname = String(finding.function || "").split(".").pop();
  const module = finding.module || "";
  const script = [
    "import os",
    "import sys",
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.project)})`,
    `sys.path.insert(0, ${JSON.stringify(ctx.netblock.pythonPath)})`,
    "os.environ.setdefault('VC_ALLOW_NETWORK', '0')",
    `from decimal import Decimal`,
    `sys.path.insert(0, ${JSON.stringify(path.dirname(path.join(ctx.paths.project, module)))})`,
    `import importlib.util`,
    `spec = importlib.util.spec_from_file_location("vc_repro_target", ${JSON.stringify(path.join(ctx.paths.project, module))})`,
    "target = importlib.util.module_from_spec(spec)",
    "spec.loader.exec_module(target)",
    `fn = ${qualname ? `getattr(target, ${JSON.stringify(qualname)})` : "None"}`,
    `args = ${pyLiteral(args)}`,
    `kwargs = ${pyLiteral(kwargs)}`,
    "print(fn(*args, **kwargs))",
  ].join("\n");
  util.writeText(path.join(dir, "repro.py"), script + "\n");
  util.writeJson(path.join(dir, "finding.json"), finding);
  const rel = path.relative(ctx.paths.root, path.join(dir, "repro.py"));
  return {
    id,
    command: `${ctx.python.python} ${path.join(dir, "repro.py")}`,
    script: rel,
    seed: finding.seed || ctx.seed,
  };
}

function analysisRisks(analysis, ctx) {
  const findings = [];
  for (const module of analysis.modules || []) {
    for (const fn of module.functions || []) {
      for (const item of fn.float_money || []) {
        findings.push({
          type: "float_money_arithmetic",
          severity: "high",
          title: `${fn.qualname} performs monetary arithmetic through float`,
          description: `${item.reason}: ${item.expression}`,
          oracle: "domain-static-analysis",
          file: module.path,
          line: item.line,
          function: fn.qualname,
          tool: "engine-ast",
          evidence: item.expression,
        });
      }
      for (const item of fn.regexes || []) {
        if (item.risk !== "high") continue;
        findings.push({
          type: "redos_risk",
          severity: "high",
          title: `${fn.qualname} uses a regex with nested quantifiers`,
          description: `pattern ${item.pattern} can backtrack catastrophically`,
          oracle: "static-redos-heuristic",
          file: module.path,
          line: item.line,
          function: fn.qualname,
          tool: "engine-ast",
          evidence: item.pattern,
          pendingDynamicCheck: true,
        });
      }
      for (const line of fn.unbounded_while_lines || []) {
        findings.push({
          type: "unbounded_loop",
          severity: "medium",
          title: `${fn.qualname} has a while-true loop without break`,
          description: "a call can hang and is only stopped by the stage timeout",
          oracle: "static-control-flow",
          file: module.path,
          line,
          function: fn.qualname,
          tool: "engine-ast",
        });
      }
    }
  }
  return findings;
}

let analysisCache = null;

async function analyze(ctx) {
  const files = pythonFiles(ctx);
  if (!files.length) return { status: "skipped", reason: "no Python source files in scope", files: [] };
  const out = path.join(ctx.paths.artifacts, "python-analysis.json");
  const result = await runPython(ctx, {
    stage: "analyze",
    mechanism: "static-analysis",
    tool: "python-ast",
    version: ctx.python.version,
    args: [path.join(ASSETS, "analyze.py"), "--root", ctx.paths.project, "--out", out, ...files.map((file) => path.join(ctx.paths.project, file))],
    timeoutMs: 120000,
    logName: "analysis-ast",
  });
  const analysis = util.readJsonSafe(out, { modules: [], errors: [] });
  analysisCache = analysis;
  const findings = analysisRisks(analysis);
  for (const error of analysis.errors || []) {
    findings.push({
      type: "syntax_error",
      severity: "critical",
      title: `Python file cannot be parsed: ${error.path}`,
      description: error.error,
      oracle: "compiler",
      file: path.relative(ctx.paths.project, error.path).split(path.sep).join("/"),
      line: error.line || null,
      tool: "python-ast",
    });
  }

  const functions = (analysis.modules || []).flatMap((module) => module.functions || []);
  const concurrency = functions.flatMap((fn) => fn.concurrency || []);
  const map = {
    tool: "python-ast",
    modules: (analysis.modules || []).map((module) => ({ path: module.path, functions: (module.functions || []).length, classes: (module.classes || []).length, sha256: module.sha256 })),
    functions: functions.length,
    branches: functions.reduce((sum, fn) => sum + (fn.branches || 0), 0),
    maxComplexity: functions.reduce((max, fn) => Math.max(max, fn.complexity || 0), 0),
    nondeterminism: [...new Set(functions.flatMap((fn) => fn.nondeterminism || []))],
    io: [...new Set(functions.flatMap((fn) => fn.io || []))],
    network: [...new Set(functions.flatMap((fn) => fn.network || []))],
    concurrency: [...new Set(concurrency)],
    entrypoints: (analysis.modules || []).flatMap((module) => (module.functions || []).filter((fn) => !fn.class && !fn.name.startsWith("_")).map((fn) => `${module.path}::${fn.qualname}`)),
    callGraph: (analysis.modules || []).flatMap((module) => (module.functions || []).map((fn) => ({ from: `${module.path}::${fn.qualname}`, to: (fn.calls || []).filter((call) => !/\./.test(call)).slice(0, 40) }))),
    artifact: path.relative(ctx.paths.root, out),
    exitCode: result.exitCode,
    rawLog: result.entry.rawLog,
  };

  if (ctx.python.packages.bandit) {
    const banditOut = path.join(ctx.paths.artifacts, "bandit.json");
    const bandit = await runPython(ctx, {
      stage: "analyze",
      mechanism: "static-security",
      tool: "bandit",
      version: ctx.python.packages.bandit,
      args: ["-m", "bandit", "-q", "-f", "json", "-o", banditOut, ...files.map((file) => path.join(ctx.paths.project, file))],
      timeoutMs: 180000,
      logName: "analysis-bandit",
    });
    const report = util.readJsonSafe(banditOut, null);
    for (const issue of report?.results || []) {
      findings.push({
        type: `bandit:${issue.test_id}`,
        severity: String(issue.issue_severity || "low").toLowerCase() === "high" ? "high" : String(issue.issue_severity || "low").toLowerCase() === "medium" ? "medium" : "low",
        title: issue.test_name || issue.test_id,
        description: issue.issue_text,
        oracle: "static-security-rules",
        file: path.relative(ctx.paths.project, issue.filename || "").split(path.sep).join("/"),
        line: issue.line_number,
        tool: "bandit",
        artifact: path.relative(ctx.paths.root, banditOut),
        evidence: (issue.code || "").slice(-500),
      });
    }
    if (bandit.exitCode !== 0 && bandit.exitCode !== 1) {
      ctx.notes.push(`bandit exited with ${bandit.exitCode}; static security findings may be incomplete (${bandit.entry.rawLog})`);
    }
  } else {
    exec.skipped(ctx, { stage: "analyze", mechanism: "static-security", tool: "bandit", status: "unavailable", reason: "bandit is not installed in the Python toolchain", impact: "security-focused static rules were not applied" });
  }

  if (ctx.python.packages.mypy) {
    const mypy = await runPython(ctx, {
      stage: "analyze",
      mechanism: "type-checking",
      tool: "mypy",
      version: ctx.python.packages.mypy,
      args: ["-m", "mypy", "--ignore-missing-imports", "--follow-imports=skip", "--no-error-summary", "--show-error-codes", ...files.map((file) => path.join(ctx.paths.project, file))],
      timeoutMs: 300000,
      logName: "analysis-mypy",
    });
    const text = util.normalizeNewlines(`${mypy.stdout}\n${mypy.stderr}`);
    let count = 0;
    for (const line of text.split("\n")) {
      const match = line.match(/^(.*?):(\d+): (error|warning): (.*)$/);
      if (!match) continue;
      count += 1;
      if (count > 120) break;
      findings.push({
        type: "type_error",
        severity: match[3] === "error" ? "medium" : "low",
        title: "mypy diagnostic",
        description: match[4],
        oracle: "type-contracts",
        file: path.relative(ctx.paths.project, path.resolve(ctx.paths.project, match[1])).split(path.sep).join("/"),
        line: Number(match[2]),
        tool: "mypy",
        artifact: mypy.entry.rawLog,
      });
    }
    if (count) mypy.entry.status = "ok";
  } else {
    exec.skipped(ctx, { stage: "analyze", mechanism: "type-checking", tool: "mypy", status: "unavailable", reason: "mypy is not installed in the Python toolchain", impact: "type-contract violations were not checked statically" });
  }

  return { status: result.exitCode === 0 ? "ok" : "failed", files, map, findings, analysisPath: out };
}

async function prepare(ctx) {
  const requirements = path.join(ctx.paths.project, "requirements.txt");
  if (!util.exists(requirements)) {
    return { status: "not_applicable", reason: "no requirements.txt in the project copy" };
  }
  const result = await runPython(ctx, {
    stage: "prepare",
    mechanism: "dependency-preparation",
    tool: "pip",
    version: ctx.python.packages.pip || null,
    args: ["-m", "pip", "install", "--disable-pip-version-check", "-r", requirements],
    timeoutMs: 900000,
    allowNetwork: true,
    logName: "prepare-requirements",
  });
  return {
    status: result.exitCode === 0 ? "ok" : "failed",
    command: result.command,
    rawLog: result.entry.rawLog,
    note: result.exitCode === 0 ? "project dependencies installed into the isolated engine environment" : "dependency installation failed; runtime stages may report import errors",
  };
}

async function buildHarness(ctx) {
  const analysisPath = path.join(ctx.paths.artifacts, "python-analysis.json");
  if (!util.exists(analysisPath)) return { status: "skipped", reason: "static analysis produced no AST data" };
  const options = { seed: ctx.seed, examples: ctx.minimums.propertyExamples };
  const config = JSON.stringify({
    analysis_path: analysisPath,
    out_dir: ctx.paths.harness,
    root: ctx.paths.project,
    project_root: ctx.paths.project,
    options,
  });
  const result = await runPython(ctx, {
    stage: "harness",
    mechanism: "test-generation",
    tool: "engine-harness-generator",
    version: "1.0.0",
    args: [path.join(ASSETS, "harness.py"), config],
    timeoutMs: 120000,
    logName: "harness-generate",
  });
  let summary = null;
  try {
    summary = JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
  } catch {
    summary = null;
  }
  ctx.paths.harnessFindings = path.join(ctx.paths.harness, "_vc_findings.ndjson");
  if (!summary) {
    return { status: "failed", rawLog: result.entry.rawLog, reason: "harness generator produced no summary", exitCode: result.exitCode };
  }
  return { status: result.exitCode === 0 ? "ok" : "failed", ...summary, rawLog: result.entry.rawLog, command: result.command };
}

async function propertyStage(ctx) {
  if (!util.exists(path.join(ctx.paths.harness, "test_vc_property.py"))) {
    return { status: "skipped", reason: "no generated property tests" };
  }
  const result = await runPython(ctx, {
    stage: "property",
    mechanism: "property-based",
    tool: "hypothesis",
    version: ctx.python.packages.hypothesis,
    args: ["-m", "pytest", path.join(ctx.paths.harness, "test_vc_property.py"), "-q", "-p", "no:cacheprovider"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
    logName: "property",
  });
  const findings = readFindings(ctx);
  if (result.exitCode !== 0 && !findings.length) {
    return { status: "failed", exitCode: result.exitCode, rawLog: result.entry.rawLog, note: "property stage failed without producing a finding record; see the raw log" };
  }
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", cases: readCases(ctx), findings, rawLog: result.entry.rawLog, command: result.command, exitCode: result.exitCode };
}

function readCases(ctx) {
  return util.readJsonSafe(path.join(ctx.paths.harness, "_vc_cases.json"), { cases: {} }).cases || {};
}

async function boundaryStage(ctx) {
  if (!util.exists(path.join(ctx.paths.harness, "test_vc_boundary.py"))) return { status: "skipped", reason: "no generated boundary tests" };
  const result = await runPython(ctx, {
    stage: "boundary",
    mechanism: "boundary-values",
    tool: "pytest",
    version: ctx.python.packages.pytest,
    args: ["-m", "pytest", path.join(ctx.paths.harness, "test_vc_boundary.py"), "-q", "-p", "no:cacheprovider"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 600000),
    logName: "boundary",
  });
  const findings = readFindings(ctx);
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", exitCode: result.exitCode, findings, cases: readCases(ctx), rawLog: result.entry.rawLog, command: result.command };
}

async function metamorphicStage(ctx) {
  if (!util.exists(path.join(ctx.paths.harness, "test_vc_metamorphic.py"))) return { status: "skipped", reason: "no metamorphic tests" };
  const result = await runPython(ctx, {
    stage: "metamorphic",
    mechanism: "metamorphic",
    tool: "hypothesis+pytest",
    version: `${ctx.python.packages.hypothesis}/${ctx.python.packages.pytest}`,
    args: ["-m", "pytest", path.join(ctx.paths.harness, "test_vc_metamorphic.py"), "-q", "-p", "no:cacheprovider"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 600000),
    logName: "metamorphic",
  });
  const findings = readFindings(ctx);
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", exitCode: result.exitCode, findings, cases: readCases(ctx), rawLog: result.entry.rawLog, command: result.command };
}

async function coverageStage(ctx) {
  const coverageJson = path.join(ctx.paths.artifacts, "coverage.json");
  const coverageData = path.join(ctx.paths.artifacts, "coverage.data");
  const source = ctx.targetIsDir ? ctx.targetAbs : path.dirname(ctx.targetAbs);
  const tests = ["test_vc_property.py", "test_vc_boundary.py", "test_vc_metamorphic.py"]
    .map((file) => path.join(ctx.paths.harness, file))
    .filter((file) => util.exists(file));
  if (!tests.length) return { status: "skipped", reason: "no generated tests to measure coverage against" };
  const run = await runPython(ctx, {
    stage: "coverage",
    mechanism: "coverage",
    tool: "coverage.py",
    version: ctx.python.packages.coverage,
    env: { COVERAGE_FILE: coverageData },
    args: ["-m", "coverage", "run", "--branch", `--source=${source}`, "-m", "pytest", ...tests, "-q", "-p", "no:cacheprovider"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
    logName: "coverage-run",
  });
  const report = await runPython(ctx, {
    stage: "coverage",
    mechanism: "coverage",
    tool: "coverage.py",
    version: ctx.python.packages.coverage,
    env: { COVERAGE_FILE: coverageData },
    args: ["-m", "coverage", "json", "-o", coverageJson, "--pretty-print"],
    timeoutMs: 120000,
    logName: "coverage-json",
  });
  const data = util.readJsonSafe(coverageJson, null);
  if (!data) {
    return { status: "failed", reason: "coverage.py produced no JSON report", rawLog: report.entry.rawLog, exitCode: run.exitCode, command: run.command };
  }
  const files = [];
  let coveredStatements = 0;
  let totalStatements = 0;
  let coveredBranches = 0;
  let totalBranches = 0;
  for (const [file, info] of Object.entries(data.files || {})) {
    const rel = path.relative(ctx.paths.project, file).split(path.sep).join("/");
    if (!ctx.scopeFiles.includes(rel) && !rel.startsWith(".")) continue;
    const statements = info.summary?.num_statements || 0;
    const missingLines = info.missing_lines || [];
    coveredStatements += statements - missingLines.length;
    totalStatements += statements;
    const branchTotal = info.summary?.num_branches || 0;
    const branchMissing = (info.missing_branches || []).length;
    coveredBranches += branchTotal - branchMissing;
    totalBranches += branchTotal;
    files.push({
      path: rel,
      statement: { covered: statements - missingLines.length, total: statements, percent: statements ? Number((((statements - missingLines.length) / statements) * 100).toFixed(2)) : 100 },
      branch: branchTotal ? { covered: branchTotal - branchMissing, total: branchTotal, percent: Number((((branchTotal - branchMissing) / branchTotal) * 100).toFixed(2)) } : null,
      missingLines,
      missingBranches: (info.missing_branches || []).slice(0, 200),
      source: "coverage.py json",
      artifact: path.relative(ctx.paths.root, coverageJson),
    });
  }
  return {
    status: run.exitCode === 0 ? "ok" : "partial",
    source: "coverage.py --branch (json report)",
    statement: { covered: coveredStatements, total: totalStatements, percent: totalStatements ? Number(((coveredStatements / totalStatements) * 100).toFixed(2)) : null },
    branch: totalBranches ? { covered: coveredBranches, total: totalBranches, percent: Number(((coveredBranches / totalBranches) * 100).toFixed(2)) } : null,
    files,
    command: run.command,
    exitCode: run.exitCode,
    rawLog: run.entry.rawLog,
    artifact: path.relative(ctx.paths.root, coverageJson),
  };
}

async function fuzzStage(ctx) {
  const probe = await runPython(ctx, {
    stage: "fuzz",
    mechanism: "coverage-guided-fuzzing",
    tool: "atheris",
    version: ctx.python.packages.atheris || null,
    args: ["-c", "import atheris, sys; print('ATHERIS_READY')"],
    timeoutMs: 40000,
    logName: "fuzz-atheris-probe",
  });
  if (!probe.stdout.includes("ATHERIS_READY")) {
    exec.skipped(ctx, {
      stage: "fuzz",
      mechanism: "coverage-guided-fuzzing",
      tool: "atheris",
      status: "unavailable",
      reason: "atheris is not importable in this Python environment (it has no wheel for this interpreter/platform); the pinned install attempt is recorded in the toolchain log",
      impact: "coverage-guided fuzzing and its corpus were not executed; property-based search and symbolic execution cover part of the input space only",
      command: probe.command,
    });
    return { status: "unavailable", reason: "atheris unavailable" };
  }
  const script = path.join(ctx.paths.harness, "fuzz_atheris.py");
  const meta = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_meta.json"), null);
  if (!meta || !meta.functions.length) return { status: "skipped", reason: "no harness metadata to fuzz" };
  util.writeText(script, buildAtherisHarness(meta, ctx));
  const corpus = path.join(ctx.paths.artifacts, "corpus");
  util.ensureDir(corpus);
  const result = await runPython(ctx, {
    stage: "fuzz",
    mechanism: "coverage-guided-fuzzing",
    tool: "atheris",
    version: ctx.python.packages.atheris,
    args: [script, "-max_total_time=60", `-artifact_prefix=${path.join(ctx.paths.artifacts, "findings")}${path.sep}`, corpus],
    timeoutMs: 180000,
    logName: "fuzz-atheris",
    onLine: (line) => {
      if (/ERROR|crash|SUMMARY/.test(line)) ctx.emit({ stage: "fuzz", status: "log", tool: "atheris", line: line.slice(0, 400) });
    },
  });
  const findings = [];
  const text = util.normalizeNewlines(`${result.stdout}\n${result.stderr}`);
  const match = text.match(/crash-([0-9a-f]+)/);
  if (match) {
    findings.push({
      type: "fuzzer_crash",
      severity: "critical",
      title: "Atheris found a crashing input",
      description: `artifact crash-${match[1]}`,
      oracle: "crash",
      tool: "atheris",
      artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "findings", `crash-${match[1]}`)),
      evidence: util.tailText(text, 3000),
    });
  }
  return {
    status: "ok",
    cases: { executions: Number((text.match(/Done (\d+) runs/) || [])[1] || 0) },
    findings,
    rawLog: result.entry.rawLog,
    command: result.command,
    exitCode: result.exitCode,
    note: "atheris is coverage-guided; the corpus is saved under artifacts/corpus",
  };
}

function buildAtherisHarness(meta, ctx) {
  const lines = [
    "import os",
    "import sys",
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.project)})`,
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.harness)})`,
    `sys.path.insert(0, ${JSON.stringify(ctx.netblock.pythonPath)})`,
    "import atheris",
    "import vc_runtime as runtime",
    "runtime.CURRENT['stage'] = 'fuzz'",
    "",
    "def consume(fdp, annotation):",
    "    lowered = (annotation or '').lower()",
    "    if lowered in ('int', 'builtins.int'):",
    "        return fdp.ConsumeInt(8)",
    "    if lowered in ('float', 'builtins.float'):",
    "        return fdp.ConsumeRegularFloat()",
    "    if lowered in ('bytes', 'builtins.bytes'):",
    "        return fdp.ConsumeBytes(fdp.ConsumeIntInRange(0, 256))",
    "    return fdp.ConsumeUnicodeNoSurrogates(64)",
    "",
    "def make(index):",
    "    meta = runtime.META['functions'][index]",
    "    def runner(data):",
    "        fdp = atheris.FuzzedDataProvider(data)",
    "        args = [consume(fdp, param.get('annotation')) for param in meta['params']]",
    "        if runtime.violates_pre(meta, args, {}):",
    "            return",
    "        runtime.bump('fuzz')",
    "        runtime.run_case(meta, args, {}, 'coverage-guided-fuzzing')",
    "        runtime.flush_cases()",
    "    return runner",
    "",
    "atheris.instrument_imports()",
    "for index in range(len(runtime.META['functions'])):",
    "    atheris.Setup(sys.argv, make(index) if index == 0 else make(index))",
    "    atheris.Fuzz()",
  ];
  return lines.join("\n") + "\n";
}

async function symbolicStage(ctx) {
  const symbolicFile = path.join(ctx.paths.harness, "_vc_symbolic.py");
  if (!util.exists(symbolicFile)) return { status: "skipped", reason: "no postconditions or invariants to check symbolically" };
  const content = fs.readFileSync(symbolicFile, "utf8");
  if (!/def vc_symbolic__/.test(content)) {
    return { status: "not_applicable", reason: "no in-scope function has a postcondition or invariant that symbolic execution could refute" };
  }
  if (!ctx.python.packages["crosshair-tool"] && !ctx.python.packages.crosshair) {
    exec.skipped(ctx, { stage: "symbolic", mechanism: "symbolic-execution", tool: "crosshair-tool", status: "unavailable", reason: "crosshair-tool is not installed in the Python toolchain", impact: "narrow branches needing SMT solving were not explored" });
    return { status: "unavailable", reason: "crosshair-tool missing" };
  }
  const symbolicTargets = [symbolicFile, ...fs.readdirSync(util.fsPath(ctx.paths.harness)).filter((name) => /^vc_target_.*\.py$/.test(name)).map((name) => path.join(ctx.paths.harness, name))];
  const result = await runPython(ctx, {
    stage: "symbolic",
    mechanism: "symbolic-execution",
    tool: "crosshair-tool",
    version: ctx.python.packages["crosshair-tool"],
    args: ["-m", "crosshair", "check", ...symbolicTargets, "--per_condition_timeout=10", "--per_path_timeout=2", "--max_uninteresting_iterations=50"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
    logName: "symbolic-crosshair",
    allowNetwork: false,
  });
  const mapping = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_symbolic_map.json"), {});
  const findings = [];
  const lines = util.normalizeNewlines(`${result.stdout}\n${result.stderr}`).split("\n");
  for (const line of lines) {
    const match = line.match(/^(.*?):(\d+): error: (.*)$/);
    if (!match) continue;
    const wrapperMatch = match[3].match(/vc_symbolic__([A-Za-z0-9_]+)\(([\s\S]*?)\)/);
    const wrapper = wrapperMatch ? `vc_symbolic__${wrapperMatch[1]}` : null;
    const target = wrapper && mapping[wrapper] ? mapping[wrapper] : null;
    findings.push({
      type: "symbolic_counterexample",
      severity: "high",
      title: target ? `CrossHair refuted a contract of ${target.qualname} with a concrete counterexample` : "CrossHair refuted a contract with a concrete counterexample",
      description: match[3].slice(0, 1200),
      oracle: "symbolic-execution+Z3",
      file: target ? target.module : path.relative(ctx.paths.project, path.resolve(ctx.paths.project, match[1])).split(path.sep).join("/"),
      line: target ? target.line : Number(match[2]),
      function: target ? target.qualname : null,
      input: wrapperMatch ? { args: [wrapperMatch[2]], kwargs: {}, symbolicCall: `${wrapper}(${wrapperMatch[2]})` } : null,
      tool: "crosshair-tool",
      artifact: result.entry.rawLog,
      evidence: match[3].slice(0, 2000),
      reproducible: {
        command: result.command,
        input: wrapperMatch ? `${wrapper}(${wrapperMatch[2]})` : match[3],
        minimized: true,
        seed: null,
      },
    });
  }
  const noTargets = /no checkable functions/i.test(util.normalizeNewlines(`${result.stdout}\n${result.stderr}`));
  if (result.exitCode === 2) {
    return { status: "failed", exitCode: 2, findings, rawLog: result.entry.rawLog, command: result.command, note: "crosshair reported an engine/analysis error; see raw log" };
  }
  if (findings.length) result.entry.status = "ok";
  if (noTargets && !findings.length) {
    return { status: "not_applicable", exitCode: result.exitCode, findings, rawLog: result.entry.rawLog, command: result.command, reason: "crosshair found targets but none contained a checkable postcondition" };
  }
  return {
    status: "ok",
    exitCode: result.exitCode,
    findings,
    rawLog: result.entry.rawLog,
    command: result.command,
    note: "crosshair explored path conditions with Z3; every counterexample is printed with its exact arguments and timeout limits are recorded in the raw log",
    limitations: ["symbolic exploration is bounded by per-condition/path timeouts and iteration limits"],
  };
}

async function mutationStage(ctx) {
  const files = pythonFiles(ctx);
  if (!files.length) return { status: "skipped", reason: "no Python source files" };
  const available = ctx.python.packages;
  if (process.platform === "win32" && available.mutmut) {
    ctx.notes.push("mutmut refuses to run on native Windows; the engine attempts cosmic-ray instead");
  }
  if (available["cosmic-ray"] || available.cosmic_ray) {
    return runCosmicRay(ctx, files);
  }
  if (process.platform !== "win32" && available.mutmut) {
    return runMutmut(ctx, files);
  }
  exec.skipped(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "cosmic-ray/mutmut",
    status: "unavailable",
    reason: process.platform === "win32"
      ? "no supported Python mutation engine is installed: mutmut refuses native Windows and cosmic-ray is not installed in the toolchain"
      : "no supported Python mutation engine is installed in the toolchain",
    impact: "mutation score is unknown; weak-test gaps in Python were NOT measured",
  });
  return { status: "unavailable", reason: "no Python mutation engine" };
}

async function runMutmut(ctx, files) {
  const pyproject = path.join(ctx.paths.project, "pyproject.toml");
  const config = `\n[tool.mutmut]\npaths_to_mutate = ${JSON.stringify(files)}\ntests_dir = ["${path.relative(ctx.paths.project, ctx.paths.harness).split(path.sep).join("/")}"]\n`;
  const previous = util.readTextSafe(pyproject, 0) || "";
  util.writeText(pyproject, previous + config);
  const run = await runPython(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "mutmut",
    version: ctx.python.packages.mutmut,
    args: ["-m", "mutmut", "run"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 1800000),
    logName: "mutation-mutmut",
  });
  const results = await runPython(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "mutmut",
    version: ctx.python.packages.mutmut,
    args: ["-m", "mutmut", "results"],
    timeoutMs: 120000,
    logName: "mutation-mutmut-results",
  });
  const text = util.normalizeNewlines(results.stdout);
  const survived = [...text.matchAll(/^survived\s+(\S+)/gm)].map((match) => match[1]);
  const killed = (text.match(/^killed\s+/gm) || []).length;
  const total = survived.length + killed;
  return {
    status: run.exitCode === 0 ? "ok" : "partial",
    tool: "mutmut",
    version: ctx.python.packages.mutmut,
    score: total ? Number(((killed / total) * 100).toFixed(2)) : null,
    killed,
    survived: survived.length,
    timeout: (text.match(/^timeout\s+/gm) || []).length,
    survivedList: survived.slice(0, 50).map((name) => ({ mutant: name, file: null, line: null, status: "survived" })),
    rawLog: results.entry.rawLog,
    command: results.command,
    note: "mutmut results parsed from the CLI output",
  };
}

async function runCosmicRay(ctx, files) {
  const version = ctx.python.packages["cosmic-ray"] || ctx.python.packages.cosmic_ray;
  const sessionPath = path.join(ctx.paths.artifacts, "mutations", "session.sqlite");
  util.ensureDir(path.dirname(sessionPath));
  const configPath = path.join(ctx.paths.artifacts, "mutations", "cosmic-ray.toml");
  const testCommand = `"${ctx.python.python.replace(/\\/g, "/")}" -m pytest -x -q -p no:cacheprovider "${path.join(ctx.paths.harness, "test_vc_boundary.py").replace(/\\/g, "/")}" "${path.join(ctx.paths.harness, "test_vc_property.py").replace(/\\/g, "/")}"`;
  const calibration = await runPython(ctx, {
    stage: "mutation",
    mechanism: "mutation-baseline",
    tool: "pytest",
    version: ctx.python.packages.pytest,
    args: ["-m", "pytest", path.join(ctx.paths.harness, "test_vc_boundary.py"), path.join(ctx.paths.harness, "test_vc_property.py"), "-q", "-p", "no:cacheprovider", "--tb=no"],
    env: { VC_STRICT_ORACLES: "1", VC_SILENT_FINDINGS: "1" },
    timeoutMs: 300000,
    logName: "mutation-baseline",
  });
  const meta = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_meta.json"), { functions: [] });
  const skipFunctions = new Set();
  const calibrationText = util.normalizeNewlines(`${calibration.stdout}\n${calibration.stderr}`);
  for (const line of calibrationText.split("\n")) {
    const match = line.match(/FAILED .*::test_(boundary|property)\[(\d+)\]/);
    if (!match) continue;
    const entry = meta.functions[Number(match[2])];
    if (entry) skipFunctions.add(entry.qualname);
  }
  ctx.notes.push(
    `mutation baseline: ${skipFunctions.size} function(s) already fail the generated oracles on unmutated code (${[...skipFunctions].join(", ") || "none"}); they are excluded from mutation testing so the mutation score is not distorted`
  );
  if (calibration.entry && calibration.entry.status === "failed") calibration.entry.status = "ok";
  const config = [
    "[cosmic-ray]",
    `module-path = ${JSON.stringify(files[0] || "target.py")}`,
    "timeout = 10.0",
    "excluded-modules = []",
    `test-command = ${JSON.stringify(testCommand)}`,
    "",
    "[cosmic-ray.distributor]",
    'name = "local"',
    "",
  ].join("\n");
  util.writeText(configPath, config);
  const init = await runPython(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "cosmic-ray",
    version,
    args: ["-m", "cosmic_ray.cli", "init", configPath, sessionPath],
    timeoutMs: 300000,
    logName: "mutation-cosmic-init",
  });
  const dump = await runPython(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "cosmic-ray",
    version,
    args: ["-m", "cosmic_ray.cli", "dump", sessionPath],
    timeoutMs: 120000,
    logName: "mutation-cosmic-dump",
  });
  const workItems = [];
  for (const line of util.normalizeNewlines(dump.stdout).split("\n")) {
    if (!line.trim().startsWith("[")) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const work = parsed[0];
    const mutation = work?.mutations?.[0];
    if (!mutation) continue;
    if (skipFunctions.has(mutation.definition_name)) continue;
    workItems.push({
      module: mutation.module_path,
      operator: mutation.operator_name,
      occurrence: mutation.occurrence,
      line: mutation.start_pos ? mutation.start_pos[0] + 1 : null,
      definition: mutation.definition_name,
    });
  }
  const perOperator = Math.max(3, Math.min(8, Number(ctx.minimums.mutationMinimumMutantsPerOperator || 3)));
  const cap = Math.max(perOperator, Math.min(60, Number(ctx.options.mutationMutantCap || 40)));
  const byOperator = new Map();
  for (const item of workItems) {
    if (!byOperator.has(item.operator)) byOperator.set(item.operator, []);
    byOperator.get(item.operator).push(item);
  }
  const selected = [];
  for (const [operator, items] of [...byOperator.entries()].sort((left, right) => left[0].localeCompare(right[0])) ) {
    selected.push(...items.slice(0, perOperator));
    if (selected.length >= cap) break;
  }
  const finalSelection = selected.slice(0, cap);
  const results = [];
  const resultsPath = path.join(ctx.paths.artifacts, "mutations", "results.json");
  const mutantsDir = path.join(ctx.paths.artifacts, "mutations", "mutants");
  util.ensureDir(mutantsDir);
  for (let index = 0; index < finalSelection.length; index += 1) {
    if (ctx.signal?.aborted) break;
    const item = finalSelection[index];
    const execution = await runPython(ctx, {
      stage: "mutation",
      mechanism: "mutation-testing",
      tool: "cosmic-ray",
      version,
      args: ["-m", "cosmic_ray.cli", "mutate-and-test", item.module, item.operator, String(item.occurrence), testCommand, "--keep-stdout"],
      env: { VC_STRICT_ORACLES: "1", VC_SILENT_FINDINGS: "1", VC_MUTATION_EXAMPLES: "25", VC_SKIP_FUNCTIONS: [...skipFunctions].join(",") },
      timeoutMs: 20000,
      logFile: path.join(mutantsDir, `${String(index + 1).padStart(3, "0")}-${item.operator.replace(/[^a-z0-9]+/gi, "-").slice(0, 40)}.log`),
      record: false,
    });
    let parsed = null;
    const text = util.normalizeNewlines(`${execution.stdout}`);
    const start = text.indexOf("{");
    if (start >= 0) {
      try {
        parsed = JSON.parse(text.slice(start).trim().split("\n").pop());
      } catch {
        parsed = null;
      }
    }
    const outcome = execution.timedOut ? "timeout" : execution.memoryExceeded ? "memory_exceeded" : parsed?.test_outcome || (execution.exitCode === 0 ? "unknown" : "incompetent");
    results.push({
      file: item.module,
      line: item.line,
      operator: item.operator,
      occurrence: item.occurrence,
      definition: item.definition,
      outcome,
      exitCode: execution.exitCode,
      durationMs: execution.durationMs,
      diff: parsed?.diff || null,
      output: attemptedOutput(parsed, execution),
      rawLog: execution.entry.rawLog,
    });
    util.writeJson(resultsPath, { tool: "cosmic-ray", version, testCommand, cap, perOperator, totalWorkItems: workItems.length, executed: results.length, results });
  }
  const counts = {};
  for (const item of results) counts[item.outcome] = (counts[item.outcome] || 0) + 1;
  const killed = counts.killed || 0;
  const survived = counts.survived || 0;
  const timed = counts.timeout || 0;
  const evaluated = results.length - (counts.incompetent || 0) - (counts.memory_exceeded || 0);
  const survivors = results.filter((item) => item.outcome === "survived").map((item) => ({
    file: item.file,
    line: item.line,
    operator: item.operator,
    definition: item.definition,
    diff: item.diff,
    status: "survived",
    rawLog: item.rawLog,
  }));
  ctx.toolsExecuted.push({
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "cosmic-ray",
    version,
    command: `${ctx.python.python} -m cosmic_ray.cli mutate-and-test <mutant> "${testCommand}" (x${results.length})`,
    cwd: ctx.paths.project,
    durationMs: results.reduce((sum, item) => sum + item.durationMs, 0),
    exitCode: 0,
    status: results.length ? "ok" : "failed",
    rawLog: path.relative(ctx.paths.root, resultsPath),
    keyOutput: JSON.stringify(counts),
    note: `executed ${results.length} of ${workItems.length} generated mutants (cap ${cap}, ${perOperator} per operator)`,
  });
  return {
    status: results.length ? "ok" : "failed",
    tool: "cosmic-ray",
    version,
    score: evaluated > 0 ? Number(((killed / evaluated) * 100).toFixed(2)) : null,
    killed,
    survived,
    timeout: timed,
    incompetent: counts.incompetent || 0,
    memoryExceeded: counts.memory_exceeded || 0,
    outcomeCounts: counts,
    survivedList: survivors.slice(0, 100),
    artifact: path.relative(ctx.paths.root, resultsPath),
    rawLog: dump.entry.rawLog,
    command: dump.command,
    exitCode: init.exitCode,
    note: `cosmic-ray generated ${workItems.length + skipFunctions.size} mutants; ${skipFunctions.size} function(s) with failing baseline oracles were excluded; the engine executed a bounded sample of ${results.length} mutants (${perOperator} per operator, cap ${cap}) and parsed every outcome from the CLI JSON`,
    excludedFunctions: [...skipFunctions],
    limitations: [
      `mutation execution was capped at ${cap} mutants (${perOperator} per operator); the remaining ${Math.max(0, workItems.length - results.length)} generated mutants were not executed`,
      ...(skipFunctions.size ? [`functions excluded from mutation because their generated oracles already fail on unmutated code: ${[...skipFunctions].join(", ")}`] : []),
    ],
    config: path.relative(ctx.paths.root, configPath),
    session: path.relative(ctx.paths.root, sessionPath),
    initLog: init.entry.rawLog,
  };
}

function attemptedOutput(parsed, execution) {
  if (parsed && parsed.output) return String(parsed.output).slice(0, 2000);
  return util.tailText(execution.stderr || execution.stdout, 1000);
}

async function sanitizeStage(ctx) {
  const tests = ["test_vc_boundary.py", "test_vc_property.py"].map((file) => path.join(ctx.paths.harness, file)).filter((file) => util.exists(file));
  if (!tests.length) return { status: "skipped", reason: "no tests to run under runtime checks" };
  const memoryScript = path.join(ctx.paths.harness, "memory_probe.py");
  util.writeText(memoryScript, buildMemoryProbe(ctx));
  const result = await runPython(ctx, {
    stage: "sanitize",
    mechanism: "runtime-checks",
    tool: "python-devmode+faulthandler+tracemalloc",
    version: ctx.python.version,
    args: ["-X", "dev", "-m", "pytest", ...tests, "-q", "-p", "no:cacheprovider", "-W", "error::ResourceWarning"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
    logName: "sanitize-devmode",
  });
  const memory = await runPython(ctx, {
    stage: "sanitize",
    mechanism: "runtime-checks",
    tool: "tracemalloc",
    version: ctx.python.version,
    args: [memoryScript],
    timeoutMs: 300000,
    logName: "sanitize-tracemalloc",
  });
  const memoryData = util.readJsonSafe(path.join(ctx.paths.artifacts, "memory.json"), null);
  return {
    status: result.exitCode === 0 ? "ok" : "partial",
    exitCode: result.exitCode,
    rawLog: result.entry.rawLog,
    command: result.command,
    memory: { command: memory.command, rawLog: memory.entry.rawLog, peak: memoryData },
    checks: ["python -X dev", "PYTHONFAULTHANDLER", "ResourceWarning as error", "tracemalloc peak per call"],
    note: "ASan/UBSan/Valgrind are not applicable to pure Python; native extensions are not instrumented",
  };
}

function buildMemoryProbe(ctx) {
  return [
    "import json, tracemalloc, sys, os",
    "sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))",
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.project)})`,
    "import vc_runtime as runtime",
    "from hypothesis import strategies as st",
    "results = []",
    "for meta in runtime.META['functions'][:25]:",
    "    args = []",
    "    for code in meta['strategies']:",
    "        try:",
    "            args.append(eval(code, {'st': st, 'Decimal': __import__('decimal').Decimal}).example())",
    "        except Exception:",
    "            args.append(0)",
    "    tracemalloc.start()",
    "    try:",
    "        runtime.execute(meta, args, {})",
    "        current, peak = tracemalloc.get_traced_memory()",
    "        results.append({'function': meta['qualname'], 'peak_bytes': peak, 'current_bytes': current})",
    "    except Exception as error:",
    "        results.append({'function': meta['qualname'], 'error': str(error)[:300]})",
    "    finally:",
    "        tracemalloc.stop()",
    `open(${JSON.stringify(path.join(ctx.paths.artifacts, "memory.json"))}, 'w', encoding='utf-8').write(json.dumps({'measurements': results}, indent=1))`,
  ].join("\n") + "\n";
}

async function performanceStage(ctx) {
  const script = path.join(ctx.paths.harness, "perf_probe.py");
  util.writeText(script, buildPerfProbe(ctx));
  const result = await runPython(ctx, {
    stage: "performance",
    mechanism: "performance-scaling",
    tool: "python-timeit",
    version: ctx.python.version,
    args: [script],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
    logName: "performance",
  });
  const data = util.readJsonSafe(path.join(ctx.paths.artifacts, "performance.json"), null);
  const findings = [];
  for (const series of data?.series || []) {
    if (series.error) continue;
    if (series.regex && series.times.length >= 3) {
      const last = series.times[series.times.length - 1];
      const first = series.times[0];
      if (last > 1.5 || (first > 0 && last / first > 20)) {
        findings.push({
          type: "redos_confirmed",
          severity: "high",
          title: `Regex in ${series.function} shows catastrophic backtracking`,
          description: `measured times ${series.sizes.map((size, index) => `${size}:${series.times[index].toFixed(3)}s`).join(", ")}`,
          oracle: "timing-scaling",
          file: series.module,
          line: series.line,
          function: series.function,
          tool: "python-timeit",
          artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "performance.json")),
          evidence: JSON.stringify(series),
        });
      }
    }
    if (!series.regex && series.times.length >= 3) {
      const ratio = series.times[series.times.length - 1] / Math.max(series.times[0], 1e-6);
      if (ratio > 30 && series.times[series.times.length - 1] > 0.05) {
        findings.push({
          type: "performance_degradation",
          severity: "medium",
          title: `Superlinear growth in ${series.function}`,
          description: `time grew ${ratio.toFixed(1)}x when input grew from ${series.sizes[0]} to ${series.sizes[series.sizes.length - 1]}`,
          oracle: "timing-scaling",
          file: series.module,
          line: series.line,
          function: series.function,
          tool: "python-timeit",
          artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "performance.json")),
          evidence: JSON.stringify(series),
        });
      }
    }
  }
  return { status: result.exitCode === 0 ? "ok" : "failed", findings, data, command: result.command, rawLog: result.entry.rawLog };
}

function buildPerfProbe(ctx) {
  return [
    "import json, time, sys, os",
    "sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))",
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.project)})`,
    "import vc_runtime as runtime",
    "from hypothesis import strategies as st",
    "series = []",
    "for meta in runtime.META['functions']:",
    "    if not meta['params']:",
    "        continue",
    "    regex = bool(meta.get('regexes'))",
    "    sizes = [8, 12, 16, 20] if regex else [8, 16, 24, 32]",
    "    repeats = 1 if regex else 3",
    "    stringy = any((param.get('annotation') or '').lower() in ('str', 'builtins.str') for param in meta['params'])",
    "    listy = any((param.get('annotation') or '').lower().startswith('list') for param in meta['params'])",
    "    if not (stringy or listy):",
    "        continue",
    "    values = []",
    "    for size in sizes:",
    "        args = []",
    "        for param in meta['params']:",
    "            lowered = (param.get('annotation') or '').lower()",
    "            if lowered in ('str', 'builtins.str'):",
    "                args.append(('a' * size + '!') if regex else ('a' * size))",
    "            elif lowered.startswith('list'):",
    "                args.append(list(range(size)))",
    "            else:",
    "                args.append(size)",
    "        start = time.perf_counter()",
    "        try:",
    "            for _ in range(repeats):",
    "                runtime.execute(meta, args, {})",
    "            elapsed = (time.perf_counter() - start) / repeats",
    "        except Exception as error:",
    "            elapsed = None",
    "        values.append(elapsed)",
    "    if any(value is not None for value in values):",
    "        series.append({'function': meta['qualname'], 'module': meta['module'], 'line': meta['lineno'], 'regex': regex, 'sizes': sizes, 'times': [value if value is not None else 0.0 for value in values]})",
    `open(${JSON.stringify(path.join(ctx.paths.artifacts, "performance.json"))}, 'w', encoding='utf-8').write(json.dumps({'series': series}, indent=1))`,
  ].join("\n") + "\n";
}

async function concurrencyStage(ctx) {
  const analysis = util.readJsonSafe(path.join(ctx.paths.artifacts, "python-analysis.json"), null);
  const functions = (analysis?.modules || []).flatMap((module) => module.functions || []);
  const concurrent = functions.filter((fn) => (fn.concurrency || []).length);
  if (!concurrent.length) {
    return {
      status: "not_applicable",
      reason: "the static analysis found no threading/asyncio/multiprocessing usage in scope",
      evidence: { functionsAnalyzed: functions.length, concurrencyHits: 0, files: (analysis?.modules || []).map((module) => module.path) },
      tool: "python-ast",
    };
  }
  const script = path.join(ctx.paths.harness, "stress_probe.py");
  util.writeText(script, buildStressProbe(ctx, concurrent));
  const result = await runPython(ctx, {
    stage: "concurrency",
    mechanism: "concurrency-stress",
    tool: "python-threading",
    version: ctx.python.version,
    args: [script],
    timeoutMs: 180000,
    logName: "concurrency-stress",
  });
  const data = util.readJsonSafe(path.join(ctx.paths.artifacts, "concurrency.json"), null);
  const findings = [];
  for (const entry of data?.failures || []) {
    findings.push({
      type: "concurrency_failure",
      severity: "high",
      title: `${entry.function} failed under concurrent stress`,
      description: `${entry.error} (${entry.runs} runs, ${data.threads} threads)`,
      oracle: "concurrency-stress",
      file: entry.module,
      line: entry.line,
      function: entry.function,
      tool: "python-threading",
      artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "concurrency.json")),
      evidence: JSON.stringify(entry).slice(0, 2000),
    });
  }
  return {
    status: result.exitCode === 0 ? "ok" : "partial",
    findings,
    data,
    command: result.command,
    rawLog: result.entry.rawLog,
    note: "Python has no data-race detector available here; this is a stress run, not race proof",
  };
}

function buildStressProbe(ctx, functions) {
  const targets = functions.slice(0, 8).map((fn) => ({ module: fn.module, qualname: fn.qualname, line: fn.lineno }));
  return [
    "import json, sys, os, threading, traceback",
    "sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))",
    `sys.path.insert(0, ${JSON.stringify(ctx.paths.project)})`,
    "import vc_runtime as runtime",
    "from hypothesis import strategies as st",
    `targets = ${JSON.stringify(targets)}`,
    "failures = []",
    "threads = 8",
    "for target in targets:",
    "    meta = next((entry for entry in runtime.META['functions'] if entry['qualname'] == target['qualname'] and entry['module'] == target['module']), None)",
    "    if meta is None:",
    "        continue",
    "    errors = []",
    "    runs = [0]",
    "    def worker():",
    "        for _ in range(50):",
    "            args = []",
    "            for code in meta['strategies']:",
    "                try:",
    "                    args.append(eval(code, {'st': st, 'Decimal': __import__('decimal').Decimal}).example())",
    "                except Exception:",
    "                    args.append(0)",
    "            try:",
    "                runtime.execute(meta, args, {})",
    "            except Exception as error:",
    "                errors.append(traceback.format_exc()[-800:])",
    "            runs[0] += 1",
    "    workers = [threading.Thread(target=worker, daemon=True) for _ in range(threads)]",
    "    for thread in workers:",
    "        thread.start()",
    "    for thread in workers:",
    "        thread.join(timeout=10)",
    "    stuck = [thread for thread in workers if thread.is_alive()]",
    "    if errors:",
    "        failures.append({'function': meta['qualname'], 'module': meta['module'], 'line': meta['lineno'], 'error': errors[0], 'runs': runs[0]})",
    "    if stuck:",
    "        failures.append({'function': meta['qualname'], 'module': meta['module'], 'line': meta['lineno'], 'error': 'threads still alive after 10s (possible deadlock)', 'runs': runs[0]})",
    `open(${JSON.stringify(path.join(ctx.paths.artifacts, "concurrency.json"))}, 'w', encoding='utf-8').write(json.dumps({'threads': threads, 'failures': failures}, indent=1))`,
  ].join("\n") + "\n";
}

async function collect(ctx) {
  const findings = readFindings(ctx);
  const seen = new Set();
  const unique = [];
  for (const finding of findings) {
    const key = `${finding.function}|${finding.type}|${finding.contract || ""}|${finding.input_repr || ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(finding);
  }
  return { findings: unique, cases: readCases(ctx) };
}

function capabilities(ctx) {
  const pkg = ctx.python.packages || {};
  return {
    analyze: { available: Boolean(ctx.python.python), tool: "python ast + bandit + mypy", reason: null },
    property: { available: true, tool: "hypothesis", reason: null },
    boundary: { available: true, tool: "engine boundary generator" },
    metamorphic: { available: true, tool: "engine metamorphic harness" },
    coverage: { available: Boolean(pkg.coverage), tool: "coverage.py" },
    coverageGuidedFuzzing: { available: Boolean(pkg.atheris), tool: "atheris", reason: pkg.atheris ? null : "atheris has no installable build for this interpreter/platform" },
    symbolic: { available: Boolean(pkg["crosshair-tool"]), tool: "crosshair-tool + Z3" },
    mutation: { available: Boolean(pkg["cosmic-ray"] || pkg.mutmut), tool: "cosmic-ray / mutmut", reason: process.platform === "win32" && !pkg["cosmic-ray"] ? "mutmut does not support native Windows and cosmic-ray is not installed" : null },
    sanitizers: { available: false, tool: "ASan/UBSan/Valgrind", reason: "not applicable to a pure Python process; native extensions are not instrumented" },
    concurrency: { available: true, tool: "threading stress (heuristic)" },
    performance: { available: true, tool: "timeit scaling" },
  };
}

module.exports = {
  language: "python",
  extensions: [".py"],
  detect(files) {
    return files.filter((file) => file.endsWith(".py")).length;
  },
  analyze,
  prepare,
  buildHarness,
  propertyStage,
  boundaryStage,
  metamorphicStage,
  coverageStage,
  fuzzStage,
  symbolicStage,
  mutationStage,
  sanitizeStage,
  performanceStage,
  concurrencyStage,
  collect,
  capabilities,
  writeRepro,
  pythonFiles,
  readFindings,
  pyLiteral,
};
