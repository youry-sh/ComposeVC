const fs = require("fs");
const path = require("path");
const util = require("../core/util.cjs");
const exec = require("../core/exec.cjs");

const ASSETS = util.unpackedPath(path.join(__dirname, "..", "assets", "js"));

function jsFiles(ctx) {
  return ctx.scopeFiles.filter((file) => /\.(js|cjs|mjs|jsx|ts|tsx|mts|cts)$/.test(file) && !/(^|\/)(node_modules|dist|build|coverage|test_|tests?\/)/i.test(file) && !/\.(test|spec)\.[a-z]+$/i.test(file));
}

function nodeEnv(ctx, extra = {}) {
  const projectModules = path.join(ctx.paths.project, "node_modules");
  const originalModules = path.join(ctx.rootPath, "node_modules");
  const nodePaths = [ctx.js.nodeModules, projectModules];
  if (util.exists(originalModules)) nodePaths.push(originalModules);
  return {
    ELECTRON_RUN_AS_NODE: "1",
    NODE_PATH: nodePaths.join(path.delimiter),
    NODE_OPTIONS: `--require ${JSON.stringify(ctx.netblock.nodeRequire)}`,
    VC_ALLOW_NETWORK: "0",
    NODE_ENV: "test",
    ...extra,
  };
}

async function runNode(ctx, spec) {
  return exec.runTool(ctx, {
    cmd: process.execPath,
    cwd: ctx.paths.project,
    timeoutMs: 180000,
    ...spec,
    cmd: process.execPath,
    env: { ...nodeEnv(ctx), ...(spec.env || {}) },
  });
}

function jsVersion(ctx, pkg) {
  return (ctx.js.versions || {})[pkg] || null;
}

function readFindings(ctx) {
  const file = ctx.paths.harnessFindings;
  if (!file || !fs.existsSync(file)) return [];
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

function readCases(ctx) {
  return util.readJsonSafe(path.join(ctx.paths.harness, "_vc_cases.json"), { cases: {} }).cases || {};
}

function loadTypeScript(ctx) {
  return require(path.join(ctx.js.nodeModules, "typescript"));
}

function buildDir(ctx) {
  return path.join(ctx.paths.artifacts, "js-build");
}

function isTranspiled(rel, code) {
  if (/\.(ts|tsx|mts|cts|jsx)$/i.test(rel)) return true;
  if (/\.(mjs|js)$/i.test(rel) && /\b(import|export)\b/.test(code)) return true;
  return false;
}

async function transcompile(ctx) {
  const ts = loadTypeScript(ctx);
  const outDir = buildDir(ctx);
  util.ensureDir(outDir);
  util.writeJson(path.join(outDir, "package.json"), { name: "vc-js-build", private: true, type: "commonjs" });
  const outputs = [];
  const buildPaths = {};
  for (const rel of jsFiles(ctx)) {
    const sourcePath = path.join(ctx.paths.project, rel);
    const code = fs.readFileSync(sourcePath, "utf8");
    if (!isTranspiled(rel, code)) {
      outputs.push(rel);
      buildPaths[rel] = sourcePath;
      continue;
    }
    const targetRel = rel.replace(/\.(ts|tsx|mts|cts|jsx)$/i, ".js");
    const targetPath = path.join(outDir, targetRel);
    util.ensureDir(path.dirname(targetPath));
    const result = ts.transpileModule(code, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        allowJs: true,
        jsx: ts.JsxEmit.ReactJSX,
        sourceMap: false,
      },
      fileName: rel,
      reportDiagnostics: true,
    });
    fs.writeFileSync(targetPath, result.outputText, "utf8");
    outputs.push(targetRel);
    buildPaths[rel] = targetPath;
  }
  ctx.jsBuildPaths = buildPaths;
  return { status: "ok", files: outputs.length, dir: path.relative(ctx.paths.root, outDir), transpiler: `typescript ${ts.version}` };
}

let analysisCache = null;

async function analyze(ctx) {
  const files = jsFiles(ctx);
  if (!files.length) return { status: "skipped", reason: "no JavaScript/TypeScript sources in scope", files: [] };
  const out = path.join(ctx.paths.artifacts, "js-analysis.json");
  const result = await runNode(ctx, {
    stage: "analyze",
    mechanism: "static-analysis",
    tool: "typescript-compiler-api",
    version: jsVersion(ctx, "typescript"),
    args: [path.join(ASSETS, "analyze.cjs"), "--root", ctx.paths.project, "--out", out, ...files],
    timeoutMs: 180000,
  });
  const analysis = util.readJsonSafe(out, { modules: [], errors: [] });
  analysisCache = analysis;

  const findings = [];
  for (const module of analysis.modules || []) {
    for (const fn of module.functions || []) {
      for (const item of fn.float_money || []) {
        findings.push({
          type: "float_money_arithmetic",
          severity: "high",
          title: `${fn.qualname} does monetary arithmetic with IEEE-754 numbers`,
          description: `${item.reason}: ${item.expression}`,
          oracle: "domain-static-analysis",
          file: module.path,
          line: item.line,
          function: fn.qualname,
          tool: "typescript-compiler-api",
        });
      }
      for (const item of fn.regexes || []) {
        if (item.risk !== "high") continue;
        findings.push({
          type: "redos_risk",
          severity: "high",
          title: `${fn.qualname} contains a regex with nested quantifiers`,
          description: `pattern ${item.pattern} can backtrack catastrophically`,
          oracle: "static-redos-heuristic",
          file: module.path,
          line: item.line,
          function: fn.qualname,
          tool: "typescript-compiler-api",
          evidence: item.pattern,
          pendingDynamicCheck: true,
        });
      }
      if ((fn.raises || []).includes("Error") && !fn.contracts?.raises?.length) {
        continue;
      }
    }
  }
  for (const error of analysis.errors || []) {
    findings.push({
      type: "parse_error",
      severity: "critical",
      title: `TypeScript parser error in ${error.path}`,
      description: error.error,
      oracle: "compiler",
      file: error.path,
      line: null,
      tool: "typescript-compiler-api",
    });
  }

  const tsFiles = files.filter((file) => /\.tsx?$/.test(file));
  if (!tsFiles.length) {
    exec.skipped(ctx, {
      stage: "analyze",
      mechanism: "type-checking",
      tool: "tsc",
      status: "not_applicable",
      reason: "no TypeScript sources in scope; the JavaScript sources were analysed through the TypeScript compiler API and no project tsconfig.json exists in the isolated copy",
      impact: "no separate tsc diagnostics were produced for plain JavaScript",
    });
  } else {
    const tscPath = path.join(ctx.js.nodeModules, "typescript", "bin", "tsc");
    const tsc = await runNode(ctx, {
      stage: "analyze",
      mechanism: "type-checking",
      tool: "tsc",
      version: jsVersion(ctx, "typescript"),
      args: [tscPath, "--noEmit", "--pretty", "false", "--skipLibCheck", ...tsFiles],
      timeoutMs: 300000,
    });
    let count = 0;
    for (const line of util.normalizeNewlines(tsc.stdout).split("\n")) {
      const match = line.match(/^(.*?)\((\d+),\d+\): error (TS\d+): (.*)$/);
      if (!match) continue;
      count += 1;
      if (count > 120) break;
      findings.push({
        type: "type_error",
        severity: "medium",
        title: match[3],
        description: match[4],
        oracle: "type-contracts",
        file: path.relative(ctx.paths.project, path.resolve(ctx.paths.project, match[1])).split(path.sep).join("/"),
        line: Number(match[2]),
        tool: "tsc",
        artifact: tsc.entry.rawLog,
      });
    }
    if (tsc.exitCode !== 0 && !count) {
      ctx.notes.push(`tsc exited with ${tsc.exitCode} but produced no parseable diagnostics; see ${tsc.entry.rawLog}`);
    } else if (count) {
      tsc.entry.status = "ok";
    }
  }

  const functions = (analysis.modules || []).flatMap((module) => module.functions || []);
  return {
    status: result.exitCode === 0 ? "ok" : "failed",
    files,
    findings,
    analysisPath: out,
    map: {
      tool: `typescript ${analysis.parser || "?"}`,
      modules: (analysis.modules || []).map((module) => ({ path: module.path, functions: (module.functions || []).length, classes: (module.classes || []).length, sha256: module.sha256 })),
      functions: functions.length,
      branches: functions.reduce((sum, fn) => sum + (fn.branches || 0), 0),
      maxComplexity: functions.reduce((max, fn) => Math.max(max, fn.complexity || 0), 0),
      entrypoints: (analysis.modules || []).flatMap((module) => (module.functions || []).filter((fn) => !fn.class).map((fn) => `${module.path}::${fn.qualname}`)),
      nondeterminism: [...new Set(functions.flatMap((fn) => fn.nondeterminism || []))],
      io: [...new Set(functions.flatMap((fn) => fn.io || []))],
      network: [...new Set(functions.flatMap((fn) => fn.network || []))],
      concurrency: [...new Set(functions.flatMap((fn) => fn.concurrency || []))],
      callGraph: (analysis.modules || []).flatMap((module) => (module.functions || []).map((fn) => ({ from: `${module.path}::${fn.qualname}`, to: fn.calls || [] }))),
      artifact: path.relative(ctx.paths.root, out),
      rawLog: result.entry.rawLog,
    },
  };
}

async function prepare(ctx) {
  const packageJson = path.join(ctx.paths.project, "package.json");
  const modulesPath = path.join(ctx.paths.project, "node_modules");
  let modulesNote = null;
  if (!util.exists(modulesPath) && ctx.js && ctx.js.nodeModules) {
    try {
      fs.symlinkSync(ctx.js.nodeModules, modulesPath, process.platform === "win32" ? "junction" : "dir");
      modulesNote = "linked the engine toolchain as project node_modules (read-only resolution for the generated suite and Stryker)";
    } catch (error) {
      modulesNote = `could not link the engine toolchain as node_modules: ${error.message}`;
    }
  }
  if (!util.exists(packageJson)) {
    return { status: "not_applicable", reason: "no package.json in the project copy", note: modulesNote };
  }
  const pkg = util.readJsonSafe(packageJson, {});
  const deps = Object.keys({ ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) });
  if (!deps.length) return { status: "not_applicable", reason: "package.json declares no dependencies" };
  const projectModules = path.join(ctx.paths.project, "node_modules");
  return {
    status: "ok",
    note: util.exists(projectModules)
      ? "the project copy contains node_modules; dependencies were not reinstalled"
      : "the project has declared dependencies but no node_modules in the isolated copy; modules were resolved from the engine toolchain and the original project node_modules is not used",
    dependencies: deps.length,
    modulesNote,
  };
}

let harnessBuilt = null;

async function buildHarness(ctx) {
  const analysisPath = path.join(ctx.paths.artifacts, "js-analysis.json");
  if (!util.exists(analysisPath)) return { status: "skipped", reason: "static analysis produced no AST data" };
  const localExports = exposeLocalFunctions(ctx, analysisPath);
  const config = {
    analysis_path: analysisPath,
    out_dir: ctx.paths.harness,
    root: ctx.paths.project,
    build_root: buildDir(ctx),
    build_paths: ctx.jsBuildPaths || {},
    seed: ctx.seed,
    options: { examples: ctx.minimums.propertyExamples },
  };
  const result = await runNode(ctx, {
    stage: "harness",
    mechanism: "test-generation",
    tool: "engine-harness-generator",
    version: "1.0.0",
    args: [path.join(ASSETS, "harness.cjs"), JSON.stringify(config)],
    timeoutMs: 120000,
  });
  ctx.paths.harnessFindings = path.join(ctx.paths.harness, "_vc_findings.ndjson");
  let summary = null;
  try {
    summary = JSON.parse(result.stdout.trim().split(/\r?\n/).filter(Boolean).pop());
  } catch {
    summary = null;
  }
  harnessBuilt = summary;
  if (!summary) return { status: "failed", reason: "harness generator produced no summary", rawLog: result.entry.rawLog, exitCode: result.exitCode };
  if (Array.isArray(summary.excluded_functions) && summary.excluded_functions.length) {
    const grouped = summary.excluded_functions.map((entry) => `${entry.function} (${entry.reason})`).join(", ");
    ctx.notes.push(`functions not covered by generated oracles: ${grouped}`);
  }
  return { status: result.exitCode === 0 ? "ok" : "failed", ...summary, local_exports: localExports, rawLog: result.entry.rawLog, command: result.command };
}

function exposeLocalFunctions(ctx, analysisPath) {
  const analysis = util.readJsonSafe(analysisPath, { modules: [] });
  const exposed = [];
  for (const module of analysis.modules || []) {
    const names = [...new Set((module.functions || []).filter((fn) => !fn.class && !fn.is_async && /^[A-Za-z_$][\w$]*$/.test(fn.name || "")).map((fn) => fn.name))];
    if (!names.length) continue;
    const target = path.join(ctx.paths.project, module.path);
    const source = util.readTextSafe(target, 0);
    if (source === null || source.includes("__vcLocal")) continue;
    const statements = names.map((name) => `if(typeof ${name}==="function")module.exports.__vcLocal[${JSON.stringify(name)}]=${name};`).join("");
    util.writeText(target, `${source}\n;try{module.exports.__vcLocal=module.exports.__vcLocal||{};${statements}}catch(__vcLocalError){}\n`);
    exposed.push({ module: module.path, functions: names.length });
  }
  return exposed;
}

function mochaBin(ctx) {
  return path.join(ctx.js.nodeModules, "mocha", "bin", "mocha.js");
}

async function runMocha(ctx, specFile, stage, mechanism, tool) {
  const result = await runNode(ctx, {
    stage,
    mechanism,
    tool,
    version: jsVersion(ctx, "mocha"),
    args: [mochaBin(ctx), specFile, "--reporter", "spec", "--timeout", "120000", "--exit"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
  });
  return result;
}

async function propertyStage(ctx) {
  const spec = path.join(ctx.paths.harness, "verify.property.test.cjs");
  if (!util.exists(spec)) return { status: "skipped", reason: "no generated property tests" };
  const result = await runMocha(ctx, spec, "property", "property-based", "fast-check+mocha");
  const findings = readFindings(ctx);
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", exitCode: result.exitCode, findings, cases: readCases(ctx), rawLog: result.entry.rawLog, command: result.command };
}

async function boundaryStage(ctx) {
  const spec = path.join(ctx.paths.harness, "verify.boundary.test.cjs");
  if (!util.exists(spec)) return { status: "skipped", reason: "no generated boundary tests" };
  const result = await runMocha(ctx, spec, "boundary", "boundary-values", "mocha");
  const findings = readFindings(ctx);
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", exitCode: result.exitCode, findings, cases: readCases(ctx), rawLog: result.entry.rawLog, command: result.command };
}

async function metamorphicStage(ctx) {
  const spec = path.join(ctx.paths.harness, "verify.metamorphic.test.cjs");
  if (!util.exists(spec)) return { status: "skipped", reason: "no metamorphic tests" };
  const result = await runMocha(ctx, spec, "metamorphic", "metamorphic", "fast-check+mocha");
  const findings = readFindings(ctx);
  return { status: result.exitCode === 0 || findings.length ? "ok" : "failed", exitCode: result.exitCode, findings, cases: readCases(ctx), rawLog: result.entry.rawLog, command: result.command };
}

async function coverageStage(ctx) {
  const c8Bin = path.join(ctx.js.nodeModules, "c8", "bin", "c8.js");
  if (!util.exists(c8Bin)) {
    exec.skipped(ctx, { stage: "coverage", mechanism: "coverage", tool: "c8", status: "unavailable", reason: "c8 is not installed in the JavaScript toolchain", impact: "statement/branch coverage for JavaScript was not measured" });
    return { status: "unavailable", reason: "c8 missing" };
  }
  const reportDir = path.join(ctx.paths.artifacts, "js-coverage");
  util.ensureDir(reportDir);
  const spec = path.join(ctx.paths.harness, "verify.boundary.test.cjs");
  if (!util.exists(spec)) return { status: "skipped", reason: "no generated tests to measure" };
  const result = await runNode(ctx, {
    stage: "coverage",
    mechanism: "coverage",
    tool: "c8",
    version: jsVersion(ctx, "c8"),
    args: [c8Bin, "--reporter=json", "--reporter=text", `--report-dir=${reportDir}`, "--all", `--src=${ctx.targetIsDir ? ctx.targetAbs : path.dirname(ctx.targetAbs)}`, process.execPath, mochaBin(ctx), spec, "--reporter", "dot", "--exit"],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 900000),
  });
  const jsonPath = path.join(reportDir, "coverage-final.json");
  const data = util.readJsonSafe(jsonPath, null);
  if (!data) {
    return { status: "failed", reason: "c8 produced no coverage-final.json", rawLog: result.entry.rawLog, exitCode: result.exitCode, command: result.command };
  }
  const files = [];
  let totalStatements = 0;
  let coveredStatements = 0;
  let totalBranches = 0;
  let coveredBranches = 0;
  for (const [file, info] of Object.entries(data)) {
    const rel = path.relative(ctx.paths.project, file).split(path.sep).join("/");
    if (!ctx.scopeFiles.includes(rel)) continue;
    let statements = 0;
    let covered = 0;
    const uncovered = [];
    for (const [id, count] of Object.entries(info.s || {})) {
      statements += 1;
      if (count > 0) covered += 1;
      else {
        const loc = info.statementMap?.[id];
        if (loc) uncovered.push(loc.start.line + 1);
      }
    }
    let branchTotal = 0;
    let branchCovered = 0;
    for (const [id, counts] of Object.entries(info.b || {})) {
      branchTotal += counts.length;
      branchCovered += counts.filter((count) => count > 0).length;
    }
    totalStatements += statements;
    coveredStatements += covered;
    totalBranches += branchTotal;
    coveredBranches += branchCovered;
    files.push({
      path: rel,
      statement: { covered, total: statements, percent: statements ? Number(((covered / statements) * 100).toFixed(2)) : 100 },
      branch: branchTotal ? { covered: branchCovered, total: branchTotal, percent: Number(((branchCovered / branchTotal) * 100).toFixed(2)) } : null,
      missingLines: [...new Set(uncovered)].sort((a, b) => a - b).slice(0, 400),
      source: "c8 (V8 precise coverage)",
      artifact: path.relative(ctx.paths.root, jsonPath),
    });
  }
  return {
    status: result.exitCode === 0 ? "ok" : "partial",
    source: "c8 / V8 coverage (coverage-final.json)",
    statement: { covered: coveredStatements, total: totalStatements, percent: totalStatements ? Number(((coveredStatements / totalStatements) * 100).toFixed(2)) : null },
    branch: totalBranches ? { covered: coveredBranches, total: totalBranches, percent: Number(((coveredBranches / totalBranches) * 100).toFixed(2)) } : null,
    files,
    command: result.command,
    exitCode: result.exitCode,
    rawLog: result.entry.rawLog,
    artifact: path.relative(ctx.paths.root, jsonPath),
  };
}

async function fuzzStage(ctx) {
  const cli = path.join(ctx.js.nodeModules, "@jazzer.js", "core", "dist", "cli.js");
  if (!util.exists(cli)) {
    exec.skipped(ctx, { stage: "fuzz", mechanism: "coverage-guided-fuzzing", tool: "jazzer.js", status: "unavailable", reason: "@jazzer.js/core is not installed in the JavaScript toolchain", impact: "coverage-guided fuzzing for JavaScript was not executed" });
    return { status: "unavailable", reason: "jazzer.js missing" };
  }
  const meta = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_meta.json"), null);
  if (!meta || !meta.functions.length) return { status: "skipped", reason: "no harness metadata to fuzz" };
  const target = path.join(ctx.paths.harness, "fuzz_target.cjs");
  const corpus = path.join(ctx.paths.artifacts, "corpus");
  util.ensureDir(corpus);
  util.ensureDir(path.join(ctx.paths.artifacts, "findings"));
  util.writeText(target, buildJazzerTarget(meta, ctx));
  const result = await runNode(ctx, {
    stage: "fuzz",
    mechanism: "coverage-guided-fuzzing",
    tool: "jazzer.js",
    version: jsVersion(ctx, "@jazzer.js/core"),
    args: [cli, target, corpus, "--sync", "--", "-runs=20000", "-max_total_time=60", `-artifact_prefix=${path.join(ctx.paths.artifacts, "findings")}${path.sep}`],
    timeoutMs: 180000,
  });
  const text = util.normalizeNewlines(`${result.stdout}\n${result.stderr}`);
  const findings = [];
  const crash = text.match(/artifact_prefix[^\n]*?([\w.-]+-crash-[0-9a-f]+)/) || text.match(/(crash-[0-9a-f]+)/);
  if (crash) {
    findings.push({
      type: "fuzzer_crash",
      severity: "critical",
      title: "Jazzer.js found a crashing input",
      description: `artifact ${crash[1]}`,
      oracle: "crash",
      tool: "jazzer.js",
      artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "findings", crash[1])),
      evidence: util.tailText(text, 3000),
    });
  }
  const runs = Number((text.match(/#(\d+)\s+pulse/) || [])[1] || 0);
  return {
    status: "ok",
    cases: { executions: runs },
    findings,
    corpus: path.relative(ctx.paths.root, corpus),
    rawLog: result.entry.rawLog,
    command: result.command,
    exitCode: result.exitCode,
    note: "libFuzzer coverage-guided run through Jazzer.js; crashing inputs are stored in the corpus/artifact directory",
  };
}

function buildJazzerTarget(meta, ctx) {
  return [
    "const { FuzzedDataProvider } = require('@jazzer.js/core');",
    "const runtime = require('./vc_runtime.cjs');",
    "runtime.STATE.stage = 'fuzz';",
    "function consume(fdp, param) {",
    "  const type = String(param.annotation || '').toLowerCase();",
    "  if (/number|int|float/.test(type)) return fdp.consumeNumber();",
    "  if (/boolean|bool/.test(type)) return fdp.consumeBoolean();",
    "  if (/\\[/.test(type)) return [fdp.consumeNumber(), fdp.consumeNumber()];",
    "  return fdp.consumeString(64);",
    "}",
    "module.exports.fuzz = function (data) {",
    "  const fdp = new FuzzedDataProvider(data);",
    "  for (const entry of runtime.META.functions) {",
    "    const args = entry.params.map((param) => consume(fdp, param));",
    "    if (runtime.violatesPre(entry, args)) continue;",
    "    runtime.bump('fuzz');",
    "    runtime.runCase(entry, args, 'coverage-guided-fuzzing');",
    "  }",
    "  runtime.flush();",
    "};",
  ].join("\n") + "\n";
}

async function symbolicStage(ctx) {
  exec.skipped(ctx, {
    stage: "symbolic",
    mechanism: "symbolic-execution",
    tool: "none",
    status: "unavailable",
    reason: "no maintained JavaScript symbolic/concolic executor with SMT solving is available in the engine toolchain; JavaScript path constraints were not solved",
    impact: "branches guarded by narrow value conditions were only reached by property search and coverage-guided fuzzing, not by SMT",
  });
  return { status: "unavailable", reason: "no JavaScript symbolic executor in the toolchain" };
}

async function mutationStage(ctx) {
  const strykerBin = path.join(ctx.js.nodeModules, "@stryker-mutator", "core", "bin", "stryker.js");
  if (!util.exists(strykerBin)) {
    exec.skipped(ctx, { stage: "mutation", mechanism: "mutation-testing", tool: "stryker", status: "unavailable", reason: "@stryker-mutator/core is not installed", impact: "JavaScript mutation score was not measured" });
    return { status: "unavailable", reason: "stryker missing" };
  }
  const files = jsFiles(ctx);
  const spec = path.join(ctx.paths.harness, "verify.boundary.test.cjs");
  const propertySpec = path.join(ctx.paths.harness, "verify.property.test.cjs");
  if (!util.exists(spec)) return { status: "skipped", reason: "no generated tests to kill mutants" };
  const reportDir = path.join(ctx.paths.artifacts, "mutations");
  util.ensureDir(reportDir);
  const calibration = await runNode(ctx, {
    stage: "mutation",
    mechanism: "mutation-baseline",
    tool: "mocha",
    version: jsVersion(ctx, "mocha"),
    args: [mochaBin(ctx), spec, ...(util.exists(propertySpec) ? [propertySpec] : []), "--reporter", "json", "--timeout", "120000", "--exit"],
    env: { VC_STRICT_ORACLES: "1", VC_SILENT_FINDINGS: "1" },
    timeoutMs: 300000,
  });
  if (calibration.entry && calibration.entry.status === "failed") calibration.entry.status = "ok";
  const skipFunctions = new Set();
  const calibrationText = util.normalizeNewlines(`${calibration.stdout}`);
  const jsonStart = calibrationText.indexOf("{");
  if (jsonStart >= 0) {
    try {
      const summary = JSON.parse(calibrationText.slice(jsonStart));
      for (const failure of summary.failures || []) {
        const title = `${failure.fullTitle || ""} ${failure.title || ""}`;
        const match = title.match(/(?:properties|boundaries|metamorphic) for ([A-Za-z0-9_.$]+)/);
        if (match) skipFunctions.add(match[1]);
      }
    } catch (error) {
      ctx.notes.push(`mutation baseline output could not be parsed as JSON: ${error.message}`);
    }
  }
  ctx.notes.push(
    `mutation baseline: ${skipFunctions.size} function(s) already fail the generated oracles on unmutated code (${[...skipFunctions].join(", ") || "none"}); they are excluded from mutation testing so the mutation score is not distorted`
  );
  if (calibration.entry && calibration.entry.status === "failed") calibration.entry.status = "ok";
  const reportFile = path.join(reportDir, "mutation.json");
  const configPath = path.join(ctx.paths.root, "stryker.verify.conf.json");
  const meta = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_meta.json"), { functions: [] });
  const lineCap = Math.max(50, Number(ctx.options.mutationLineCap || 400));
  let usedLines = 0;
  const mutationRanges = [];
  for (const fn of meta.functions || []) {
    if (skipFunctions.has(fn.qualname)) continue;
    const start = fn.lineno;
    const end = fn.end_lineno || start;
    const size = Math.max(1, end - start + 1);
    if (usedLines + size > lineCap && mutationRanges.length) break;
    mutationRanges.push(`${fn.module}:${start}-${end}`);
    usedLines += size;
  }
  if (!mutationRanges.length) {
    const reason = (meta.functions || []).length
      ? `every in-scope function already fails the generated oracles on unmutated code (${[...skipFunctions].join(", ")}); mutation testing cannot produce a meaningful score`
      : "no directly callable non-async functions in scope; the module only exposes async or nested functions that the generated harness cannot invoke in isolation";
    exec.skipped(ctx, { stage: "mutation", mechanism: "mutation-testing", tool: "stryker", status: "skipped", reason, impact: "no mutation score is reported for this target" });
    return { status: "skipped", reason, excludedFunctions: [...skipFunctions] };
  }
  const config = {
    testRunner: "mocha",
    plugins: ["@stryker-mutator/mocha-runner"],
    mochaOptions: { spec: util.exists(propertySpec) ? [spec, propertySpec] : [spec] },
    mutate: mutationRanges,
    coverageAnalysis: "off",
    concurrency: 1,
    timeoutMS: 20000,
    reporters: ["json", "clear-text"],
    jsonReporter: { fileName: reportFile },
    tempDirName: path.join(ctx.paths.root, ".verify-stryker"),
    thresholds: { high: 100, low: 0, break: 0 },
    ignorePatterns: [".verify-stryker", "harness"],
  };
  util.writeJson(configPath, config);
  const result = await runNode(ctx, {
    stage: "mutation",
    mechanism: "mutation-testing",
    tool: "stryker",
    version: jsVersion(ctx, "@stryker-mutator/core"),
    args: [strykerBin, "run", configPath],
    env: { VC_STRICT_ORACLES: "1", VC_SILENT_FINDINGS: "1", VC_MUTATION_EXAMPLES: "25", VC_SKIP_FUNCTIONS: [...skipFunctions].join(",") },
    timeoutMs: Math.min(1800000, Math.max(ctx.stageTimeoutMs, Number(ctx.options.mutationTimeoutSeconds || 900) * 1000)),
  });
  const intervals = [];  const byModule = new Map();
  for (const fn of meta.functions || []) {
    if (!byModule.has(fn.module)) byModule.set(fn.module, []);
    byModule.get(fn.module).push(fn);
  }
  for (const [module, entries] of byModule.entries()) {
    entries.sort((left, right) => left.lineno - right.lineno);
    entries.forEach((entry, index) => {
      if (!skipFunctions.has(entry.qualname)) return;
      const next = entries[index + 1];
      intervals.push({ module, start: entry.lineno, end: next ? next.lineno - 1 : entry.lineno + 200 });
    });
  }
  const isExcluded = (fileName, line) => {
    if (!line) return false;
    const rel = path.isAbsolute(fileName) ? path.relative(ctx.paths.project, fileName).split(path.sep).join("/") : String(fileName).split(path.sep).join("/");
    return intervals.some((interval) => interval.module === rel && line >= interval.start && line <= interval.end);
  };
  const report = util.readJsonSafe(reportFile, null);
  if (!report) {
    return { status: "failed", reason: "Stryker produced no JSON report", rawLog: result.entry.rawLog, command: result.command, exitCode: result.exitCode };
  }
  const survived = [];
  let killed = 0;
  let timeout = 0;
  let noCoverage = 0;
  let runtimeErrors = 0;
  let excluded = 0;
  const operatorCounts = {};
  for (const [fileKey, file] of Object.entries(report.files || {})) {
    for (const mutant of file.mutants || []) {
      const operator = mutant.mutatorName || "unknown";
      operatorCounts[operator] = (operatorCounts[operator] || 0) + 1;
      const mutantFile = file.path || fileKey || mutant.fileName || "";
      const mutantLine = mutant.location?.start?.line ? mutant.location.start.line + 1 : null;
      if (isExcluded(mutantFile, mutantLine)) {
        excluded += 1;
        continue;
      }
      if (mutant.status === "Killed" || mutant.status === "Timeout") {
        if (mutant.status === "Timeout") timeout += 1;
        else killed += 1;
      } else if (mutant.status === "Survived") {
        survived.push({
          file: path.relative(ctx.paths.project, file.path || mutant.fileName || "").split(path.sep).join("/") || file.path,
          line: mutant.location?.start?.line ? mutant.location.start.line + 1 : null,
          operator,
          mutator: mutant.mutatorName,
          replacement: mutant.replacement,
          diff: mutant.statusReason || null,
          status: "survived",
        });
      } else if (mutant.status === "NoCoverage") {
        noCoverage += 1;
      } else if (mutant.status === "RuntimeError" || mutant.status === "CompileError") {
        runtimeErrors += 1;
      }
    }
  }
  const total = killed + survived.length + timeout + noCoverage + runtimeErrors;
  const score = total ? Number(((killed / Math.max(total, 1)) * 100).toFixed(2)) : null;
  return {
    status: result.exitCode === 0 ? "ok" : "partial",
    tool: "stryker",
    version: jsVersion(ctx, "@stryker-mutator/core"),
    score,
    killed,
    survived: survived.length,
    timeout,
    noCoverage,
    runtimeErrors,
    excludedMutants: excluded,
    excludedFunctions: [...skipFunctions],
    operatorCounts,
    survivedList: survived.slice(0, 100),
    artifact: path.relative(ctx.paths.root, reportFile),
    rawLog: result.entry.rawLog,
    command: result.command,
    exitCode: result.exitCode,
    note: "Stryker ran each counted mutant against the generated mocha suite; survivors are listed with file and line",
    limitations: [
      "the mutation score counts only functions whose generated oracles pass on unmutated code; a low score measures oracle strength, not the absence of tests",
      ...(skipFunctions.size ? [`excluded from mutation because baseline oracles fail: ${[...skipFunctions].join(", ")}`] : []),
    ],
    excludedFunctions: [...skipFunctions],
  };
}

async function sanitizeStage(ctx) {
  exec.skipped(ctx, {
    stage: "sanitize",
    mechanism: "sanitizers",
    tool: "ASan/UBSan/MSan",
    status: "unavailable",
    reason: "JavaScript has no memory sanitizers; V8 runs in a managed heap, so ASan/MSan instrumentation is not applicable",
    impact: "native-addon memory errors were not instrumented",
  });
  return { status: "not_applicable", reason: "managed runtime has no sanitizers" };
}

async function performanceStage(ctx) {
  const meta = util.readJsonSafe(path.join(ctx.paths.harness, "_vc_meta.json"), null);
  if (!meta || !meta.functions.length) return { status: "skipped", reason: "no harness metadata" };
  const script = path.join(ctx.paths.harness, "perf_probe.cjs");
  util.writeText(script, buildPerfProbe(meta, ctx));
  const result = await runNode(ctx, {
    stage: "performance",
    mechanism: "performance-scaling",
    tool: "node:perf_hooks",
    version: process.versions.node,
    args: [script],
    timeoutMs: Math.min(ctx.stageTimeoutMs, 600000),
  });
  const data = util.readJsonSafe(path.join(ctx.paths.artifacts, "performance-js.json"), null);
  const findings = [];
  for (const series of data?.series || []) {
    if (!series.times || series.times.length < 3 || series.times.some((value) => value === null)) continue;
    const first = series.times[0];
    const last = series.times[series.times.length - 1];
    if (series.regex && (last > 1.5 || (first > 0 && last / first > 20))) {
      findings.push({
        type: "redos_confirmed",
        severity: "high",
        title: `Regex in ${series.function} shows catastrophic backtracking`,
        description: `measured ${series.sizes.map((size, index) => `${size}:${series.times[index].toFixed(4)}s`).join(", ")}`,
        oracle: "timing-scaling",
        file: series.module,
        line: series.line,
        function: series.function,
        tool: "node:perf_hooks",
        artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "performance-js.json")),
      });
    } else if (!series.regex && first > 0 && last / first > 30 && last > 0.05) {
      findings.push({
        type: "performance_degradation",
        severity: "medium",
        title: `Superlinear growth in ${series.function}`,
        description: `time grew ${(last / first).toFixed(1)}x from input size ${series.sizes[0]} to ${series.sizes[series.sizes.length - 1]}`,
        oracle: "timing-scaling",
        file: series.module,
        line: series.line,
        function: series.function,
        tool: "node:perf_hooks",
        artifact: path.relative(ctx.paths.root, path.join(ctx.paths.artifacts, "performance-js.json")),
      });
    }
  }
  return { status: result.exitCode === 0 ? "ok" : "failed", findings, data, rawLog: result.entry.rawLog, command: result.command };
}

function buildPerfProbe(meta, ctx) {
  return [
    "const fs = require('fs');",
    "const { performance } = require('perf_hooks');",
    "const runtime = require('./vc_runtime.cjs');",
    "const fc = require('fast-check');",
    "const sizes = [8, 16, 24, 32];",
    "const series = [];",
    "for (const entry of runtime.META.functions) {",
    "  const regex = (entry.regexes || []).length > 0;",
    "  const sizes = regex ? [8, 12, 16, 20] : [8, 16, 24, 32];",
    "  const repeats = regex ? 1 : 3;",
    "  const stringy = entry.params.some((param) => /str/.test(String(param.annotation || '').toLowerCase()));",
    "  const listy = entry.params.some((param) => /\\[/.test(String(param.annotation || '')));",
    "  if (!stringy && !listy && !regex) continue;",
    "  const times = [];",
    "  for (const size of sizes) {",
    "    const args = regex",
    "      ? entry.params.map(() => 'a'.repeat(size) + '!')",
    "      : entry.params.map((param) => {",
    "          const type = String(param.annotation || '').toLowerCase();",
    "          if (/str/.test(type)) return 'a'.repeat(size);",
    "          if (/\\[/.test(type)) return Array.from({ length: size }, (_, index) => index);",
    "          return size;",
    "        });",
    "    const start = performance.now();",
    "    try { for (let i = 0; i < repeats; i += 1) runtime.execute(entry, args); times.push((performance.now() - start) / repeats / 1000); }",
    "    catch (error) { times.push(null); }",
    "  }",
    "  series.push({ function: entry.qualname, module: entry.module, line: entry.lineno, regex, sizes, times });",
    "}",
    `fs.writeFileSync(${JSON.stringify(path.join(ctx.paths.artifacts, "performance-js.json"))}, JSON.stringify({ series }, null, 1));`,
  ].join("\n") + "\n";
}

async function concurrencyStage(ctx) {
  const analysis = util.readJsonSafe(path.join(ctx.paths.artifacts, "js-analysis.json"), null);
  const functions = (analysis?.modules || []).flatMap((module) => module.functions || []);
  const concurrent = functions.filter((fn) => (fn.concurrency || []).length);
  if (!concurrent.length) {
    return {
      status: "not_applicable",
      reason: "no worker_threads/SharedArrayBuffer/Atomics usage was found; the generated harness is single-threaded JavaScript",
      evidence: { functionsAnalyzed: functions.length, concurrencyHits: 0 },
      tool: "typescript-compiler-api",
    };
  }
  exec.skipped(ctx, {
    stage: "concurrency",
    mechanism: "concurrency",
    tool: "stress",
    status: "partial",
    reason: "worker_threads usage was detected but the engine has no deterministic JS scheduler here; only a repeated concurrent stress run is possible",
    impact: "data races in worker code were not proven absent",
  });
  return { status: "partial", reason: "worker_threads detected; no deterministic race detector available", detected: concurrent.map((fn) => fn.qualname) };
}

async function collect(ctx) {
  const findings = readFindings(ctx);
  const seen = new Set();
  const unique = [];
  for (const finding of findings) {
    const key = `${finding.function}|${finding.type}|${finding.contract || ""}|${JSON.stringify(finding.input)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(finding);
  }
  return { findings: unique, cases: readCases(ctx) };
}

function writeRepro(ctx, finding, index) {
  const id = `JS-${String(index + 1).padStart(3, "0")}`;
  const dir = path.join(ctx.paths.artifacts, "findings", id);
  util.ensureDir(dir);
  const script = [
    "const path = require('path');",
    `const runtime = require(${JSON.stringify(path.join(ctx.paths.harness, "vc_runtime.cjs"))});`,
    `const meta = runtime.META.functions.find((entry) => entry.qualname === ${JSON.stringify(finding.function)});`,
    `const args = ${JSON.stringify((finding.input && finding.input.args) || [])};`,
    "console.log(runtime.resolve(meta)(...args));",
  ].join("\n");
  util.writeText(path.join(dir, "repro.cjs"), script + "\n");
  util.writeJson(path.join(dir, "finding.json"), finding);
  return {
    id,
    command: `${process.execPath} ${path.join(dir, "repro.cjs")}`,
    script: path.relative(ctx.paths.root, path.join(dir, "repro.cjs")),
    seed: finding.seed || ctx.seed,
  };
}

function capabilities(ctx) {
  return {
    analyze: { available: true, tool: "typescript compiler api + tsc" },
    property: { available: true, tool: "fast-check" },
    boundary: { available: true, tool: "engine boundary generator" },
    metamorphic: { available: true, tool: "engine metamorphic harness" },
    coverage: { available: Boolean(ctx.js.versions?.c8), tool: "c8 / V8 coverage" },
    coverageGuidedFuzzing: { available: Boolean(ctx.js.versions?.["@jazzer.js/core"]), tool: "jazzer.js" },
    symbolic: { available: false, tool: null, reason: "no maintained JS symbolic executor with SMT in the toolchain" },
    mutation: { available: Boolean(ctx.js.versions?.["@stryker-mutator/core"]), tool: "stryker" },
    sanitizers: { available: false, tool: null, reason: "managed runtime, no ASan equivalent" },
    concurrency: { available: true, tool: "static detection + stress" },
    performance: { available: true, tool: "perf_hooks scaling" },
  };
}

module.exports = {
  language: "javascript",
  extensions: [".js", ".cjs", ".mjs", ".jsx", ".ts", ".tsx", ".mts", ".cts"],
  detect(files) {
    return files.filter((file) => /\.(js|cjs|mjs|jsx|ts|tsx|mts|cts)$/.test(file)).length;
  },
  analyze,
  prepare,
  transcompile,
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
  jsFiles,
  readFindings,
};
