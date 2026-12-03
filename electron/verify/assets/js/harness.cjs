const fs = require("fs");
const path = require("path");

const RUNTIME = String.raw`
const fs = require("fs");
const path = require("path");

const META = JSON.parse(fs.readFileSync(path.join(__dirname, "_vc_meta.json"), "utf8"));
const FINDINGS = META.findings_path;
const CASES = {};
const STATE = { stage: "unknown", seed: META.seed };
const STRICT = process.env.VC_STRICT_ORACLES === "1";
const SILENT = process.env.VC_SILENT_FINDINGS === "1";
const cache = new Map();

function load(meta) {
  if (cache.has(meta.module)) return cache.get(meta.module);
  const target = meta.build_path && fs.existsSync(meta.build_path) ? meta.build_path : path.join(META.root, meta.module);
  const module = require(target);
  cache.set(meta.module, module);
  return module;
}

function resolve(meta) {
  const module = load(meta);
  let current = module;
  for (const part of meta.qualname.split(".")) current = current === undefined || current === null ? undefined : current[part];
  if (typeof current !== "function" && module && module.__vcLocal) current = module.__vcLocal[meta.qualname];
  if (typeof current !== "function") throw new Error("resolved value is not a function: " + meta.qualname);
  return current;
}

function jsonable(value) {
  if (value === undefined) return null;
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
    return value;
  }
  if (typeof value === "bigint") return { __bigint__: value.toString() };
  if (typeof value === "function") return "[function]";
  try {
    return JSON.parse(JSON.stringify(value, (key, item) => (typeof item === "bigint" ? { __bigint__: item.toString() } : item)));
  } catch (error) {
    return String(value);
  }
}

function bump(kind) {
  CASES[kind] = (CASES[kind] || 0) + 1;
}

function flush() {
  fs.writeFileSync(path.join(__dirname, "_vc_cases.json"), JSON.stringify({ cases: CASES, stage: STATE.stage }));
}

function record(payload) {
  const entry = { seed: STATE.seed, stage: STATE.stage, ...payload };
  if (SILENT) return entry;
  const signature = [entry.function, entry.type, entry.contract, entry.description, entry.exception && entry.exception.type].join("|");
  if (!record.seen) record.seen = new Set();
  if (record.seen.has(signature) || record.seen.size >= 500) {
    CASES.suppressed_findings = (CASES.suppressed_findings || 0) + 1;
    return entry;
  }
  record.seen.add(signature);
  fs.appendFileSync(FINDINGS, JSON.stringify(entry) + "\n");
  return entry;
}

function expected(meta, args) {
  const names = meta.params.map((param) => param.name);
  const allowed = new Set();
  for (const spec of meta.contracts.raises || []) {
    let text = String(spec).trim();
    let condition = null;
    const index = text.indexOf(" if ");
    if (index >= 0) {
      text = text.slice(0, index);
      condition = text.slice(index + 4);
    }
    if (condition) {
      try {
        const local = Object.fromEntries(names.map((name, position) => [name, args[position]]));
        const fn = new Function(...names, "return Boolean(" + condition + ")");
        if (!fn(...names.map((name) => local[name]))) continue;
      } catch (error) {
        continue;
      }
    }
    allowed.add(text.trim());
  }
  return allowed;
}

function violatesPre(meta, args) {
  const names = meta.params.map((param) => param.name);
  for (const expression of meta.contracts.pre || []) {
    try {
      const fn = new Function(...names, "return Boolean(" + expression + ")");
      if (!fn(...names.map((name, position) => args[position]))) return true;
    } catch (error) {
      return false;
    }
  }
  return false;
}

function evaluateContracts(meta, args, result, before) {
  const names = meta.params.map((param) => param.name);
  const failures = [];
  for (const key of ["post", "invariant"]) {
    for (const expression of meta.contracts[key] || []) {
      try {
        const fn = new Function(...names, "result", "before", "return Boolean(" + expression + ")");
        if (!fn(...names.map((name, position) => args[position]), result, before)) failures.push({ contract: expression, kind: key });
      } catch (error) {
        failures.push({ contract: expression, kind: key, error: String(error && error.message) });
      }
    }
  }
  return failures;
}

function snapshot(meta, args) {
  const before = {};
  meta.params.forEach((param, position) => {
    try {
      before[param.name] = typeof structuredClone === "function" ? structuredClone(args[position]) : args[position];
    } catch (error) {
      before[param.name] = args[position];
    }
  });
  return before;
}

function execute(meta, args) {
  const before = snapshot(meta, args);
  try {
    return { ok: true, result: resolve(meta)(...args), before, args };
  } catch (error) {
    return { ok: false, error, before, args };
  }
}

function basePayload(meta, args, oracle) {
  return {
    function: meta.qualname,
    module: meta.module,
    line: meta.lineno,
    oracle,
    input: { args: args.map(jsonable), kwargs: {} },
    input_repr: jsonable(args),
  };
}

function runCase(meta, args, oracle) {
  bump("cases");
  const outcome = execute(meta, args);
  const allowed = expected(meta, args);
  const payload = basePayload(meta, args, oracle);
  if (!outcome.ok) {
    const name = outcome.error && outcome.error.constructor ? outcome.error.constructor.name : "Error";
    if (allowed.has(name)) return outcome;
    const entry = record({
      ...payload,
      type: "uncaught_exception",
      severity: "high",
      title: meta.qualname + " throws " + name + " for a generated input",
      description: String((outcome.error && outcome.error.message) || outcome.error).slice(0, 800),
      exception: { type: name, message: String((outcome.error && outcome.error.message) || "").slice(0, 2000), stack: String((outcome.error && outcome.error.stack) || "").slice(-8000) },
    });
    if (STRICT) throw new Error(meta.qualname + " throws " + name + ": " + String((outcome.error && outcome.error.message) || ""));
    return entry;
  }  const failures = evaluateContracts(meta, args, outcome.result, outcome.before);
  for (const failure of failures) {
    if (failure.error) {
      record({ ...payload, type: "contract_evaluation_error", severity: "low", title: "contract could not be evaluated for " + meta.qualname, description: failure.error, contract: failure.contract });
      continue;
    }
    record({
      ...payload,
      type: "contract_violation",
      severity: failure.kind === "invariant" ? "critical" : "high",
      title: meta.qualname + " violates " + failure.kind + " contract",
      description: failure.kind + " failed: " + failure.contract,
      contract: failure.contract,
    });
    if (STRICT) throw new Error(meta.qualname + " violates " + failure.kind + " contract: " + failure.contract);
  }
  return outcome;
}

function same(left, right) {
  if (typeof left === "number" && typeof right === "number" && Number.isNaN(left) && Number.isNaN(right)) return true;
  try {
    return JSON.stringify(jsonable(left)) === JSON.stringify(jsonable(right));
  } catch (error) {
    return false;
  }
}

function determinism(meta, args) {
  bump("determinism");
  const first = execute(meta, args);
  const second = execute(meta, args.map((value) => {
    try {
      return structuredClone(value);
    } catch (error) {
      return value;
    }
  }));
  if (!first.ok || !second.ok) return;
  if (!same(first.result, second.result)) {
    record({
      ...basePayload(meta, args, "determinism"),
      type: "nondeterminism",
      severity: "medium",
      title: meta.qualname + " is not deterministic",
      description: "two identical calls returned " + JSON.stringify(jsonable(first.result)) + " and " + JSON.stringify(jsonable(second.result)),
    });
    if (STRICT) throw new Error(meta.qualname + " is not deterministic");
  }
}

function idempotence(meta, args) {
  bump("idempotence");
  const first = execute(meta, args);
  const second = execute(meta, args.map((value) => {
    try {
      return structuredClone(value);
    } catch (error) {
      return value;
    }
  }));
  if (!first.ok || !second.ok) return;
  if (!same(first.result, second.result)) {
    record({
      ...basePayload(meta, args, "idempotency"),
      type: "idempotency_violation",
      severity: "critical",
      title: meta.qualname + " is not idempotent",
      description: "repeating the same operation returned a different result",
    });
    if (STRICT) throw new Error(meta.qualname + " is not idempotent");
  }
}

module.exports = { META, STATE, bump, flush, record, resolve, execute, runCase, determinism, idempotence, violatesPre, jsonable, same, FINDINGS, CASES, expected, evaluate: evaluateContracts };
`;

function strategyFor(param) {
  const annotation = String(param.annotation || "").toLowerCase();
  const optional = param.optional || annotation.includes("null") || annotation.includes("undefined");
  let base;
  if (/number|int|float|bigint/.test(annotation) || /count|amount|index|size|length|qty|id|age|num/.test(param.name)) base = "fc.integer({min: -1000000000, max: 1000000000})";
  else if (/string/.test(annotation) || /name|text|label|message|code|currency/.test(param.name)) base = "fc.string({maxLength: 64})";
  else if (/boolean|bool/.test(annotation)) base = "fc.boolean()";
  else if (/\[|\barray\b|\bReadonlyArray\b/.test(annotation)) base = "fc.array(fc.integer(), {maxLength: 16})";
  else if (/record|object|map/.test(annotation)) base = "fc.dictionary(fc.string({maxLength: 8}), fc.integer(), {maxKeys: 8})";
  else base = "fc.oneof(fc.integer({min: -1000000, max: 1000000}), fc.double(), fc.string({maxLength: 32}), fc.boolean(), fc.constant(null))";
  return optional ? `fc.oneof(fc.constant(null), ${base})` : base;
}

function boundaryLiterals(param) {
  const annotation = String(param.annotation || "").toLowerCase();
  const optional = param.optional || annotation.includes("null") || annotation.includes("undefined");
  let values;
  if (/number|int|float/.test(annotation)) values = ["0", "1", "-1", "2", "2147483647", "-2147483648", "Number.MAX_SAFE_INTEGER", "NaN", "Infinity", "-Infinity", "0.1 + 0.2"];
  else if (/string/.test(annotation)) values = ['""', '"a"', '"\\u0000"', '"\\uD83D\\uDE42"', '"a".repeat(512)', '"\\r\\n"'];
  else if (/boolean|bool/.test(annotation)) values = ["true", "false"];
  else if (/\[|\barray\b/.test(annotation)) values = ["[]", "[0]", "[1, -1]", "new Array(2048).fill(0)"];
  else if (/record|object|map/.test(annotation)) values = ["{}", "{a: 0}", "{a: 1, b: -1}"];
  else values = ["0", "1", "-1", '""', "null", "true", "[]", "{}"];
  if (optional && !values.includes("null")) values.push("null");
  if (/count|n|size|length|qty|quantity/.test(param.name)) values.push("1000000000");
  return [...new Set(values)];
}

function buildMeta(analysis) {
  const functions = [];
  const excluded = [];
  for (const module of analysis.modules) {
    for (const fn of module.functions) {
      if (fn.name.startsWith("_")) continue;
      if (fn.class) {
        excluded.push({ function: fn.qualname, module: module.path, reason: "instance-method" });
        continue;
      }
      if (fn.is_async) {
        excluded.push({ function: fn.qualname, module: module.path, reason: "async-function" });
        continue;
      }
      if (fn.params.length > 6) {
        excluded.push({ function: fn.qualname, module: module.path, reason: "too-many-parameters" });
        continue;
      }
      functions.push({
        id: `${module.path}::${fn.qualname}`,
        name: fn.name,
        qualname: fn.qualname,
        module: module.path,
        module_sha256: module.sha256,
        params: fn.params,
        returns: fn.returns,
        contracts: fn.contracts,
        lineno: fn.lineno,
        end_lineno: fn.end_lineno,
        calls: fn.calls,
        nondeterminism: fn.nondeterminism,
        io: fn.io,
        network: fn.network,
        concurrency: fn.concurrency,
        raises: fn.raises,
        regexes: fn.regexes,
        regexes: fn.regexes,
        strategies: fn.params.map(strategyFor),
        boundaries: fn.params.map(boundaryLiterals),
      });
    }
  }
  const pairs = [];
  const names = { serialize: "deserialize", encode: "decode", toJSON: "fromJSON", toJson: "fromJson", pack: "unpack", stringify: "parse" };
  const byModule = new Map();
  for (const fn of functions) {
    if (!byModule.has(fn.module)) byModule.set(fn.module, new Map());
    byModule.get(fn.module).set(fn.name, fn);
  }
  for (const entries of byModule.values()) {
    for (const [left, right] of Object.entries(names)) {
      const leftMatches = [...entries.keys()].filter((name) => {
        const lowered = name.toLowerCase();
        return lowered === left || lowered.endsWith(left) || lowered.startsWith(left);
      });
      const rightMatches = [...entries.keys()].filter((name) => {
        const lowered = name.toLowerCase();
        return lowered === right || lowered.endsWith(right) || lowered.startsWith(right);
      });
      for (const leftName of leftMatches) {
        for (const rightName of rightMatches) {
          if (leftName === rightName) continue;
          pairs.push({ serializer: entries.get(leftName).id, deserializer: entries.get(rightName).id });
        }
      }
    }
  }
  return { functions, pairs, excluded };
}

function generate(config) {
  const analysis = JSON.parse(fs.readFileSync(config.analysis_path, "utf8"));
  const outDir = config.out_dir;
  fs.mkdirSync(outDir, { recursive: true });
  const { functions, pairs, excluded } = buildMeta(analysis);
  const findingsPath = path.join(outDir, "_vc_findings.ndjson");
  if (fs.existsSync(findingsPath)) fs.rmSync(findingsPath);
  const buildRoot = config.build_root || null;
  const buildPaths = config.build_paths || {};
  for (const fn of functions) {
    if (buildPaths[fn.module]) fn.build_path = buildPaths[fn.module];
    else if (buildRoot) fn.build_path = path.join(buildRoot, fn.module.replace(/\.(ts|tsx|jsx|mts|cts)$/i, ".js"));
  }
  const meta = {
    root: config.root,
    harness_dir: outDir,
    findings_path: findingsPath,
    seed: config.seed,
    functions,
    modules: (analysis.modules || []).map((module) => module.path),
    roundtrip_pairs: pairs,
    excluded_functions: excluded,
    options: config.options || {},
  };
  fs.writeFileSync(path.join(outDir, "_vc_meta.json"), JSON.stringify(meta, null, 1));
  fs.writeFileSync(path.join(outDir, "vc_runtime.cjs"), RUNTIME);
  fs.writeFileSync(path.join(outDir, "verify.property.test.cjs"), PROPERTY);
  fs.writeFileSync(path.join(outDir, "verify.boundary.test.cjs"), BOUNDARY);
  fs.writeFileSync(path.join(outDir, "verify.metamorphic.test.cjs"), METAMORPHIC);
  return { functions: functions.length, roundtrip_pairs: pairs.length, excluded_functions: excluded, findings_path: findingsPath };
}

const PROPERTY = String.raw`
const fc = require("fast-check");
const runtime = require("./vc_runtime.cjs");

runtime.STATE.stage = "property";
const SKIP = new Set(String(process.env.VC_SKIP_FUNCTIONS || "").split(",").filter(Boolean));

function arbitrary(meta) {
  if (!meta.params.length) return fc.constant([]);
  const parts = meta.strategies.map((code) => {
    const factory = new Function("fc", "return (" + code + ")");
    return factory(fc);
  });
  return fc.tuple(...parts);
}

describe("generated property checks", () => {
  runtime.META.functions.forEach((meta) => {
    it("properties for " + meta.qualname, function () {
      this.timeout(120000);
      if (SKIP.has(meta.qualname)) return;
      const arb = arbitrary(meta);
      const result = fc.check(
        fc.property(arb, (values) => {
          const args = Array.isArray(values) ? values : [values];
          if (runtime.violatesPre(meta, args)) return true;
          runtime.bump("property");
          const outcome = runtime.execute(meta, args);
          const allowed = runtime.expected ? runtime.expected(meta, args) : new Set();
          if (!outcome.ok) {
            const name = outcome.error && outcome.error.constructor ? outcome.error.constructor.name : "Error";
            if (allowed.has(name)) return true;
            return false;
          }
          const failures = runtime.evaluate ? runtime.evaluate(meta, args, outcome.result, outcome.before) : [];
          return failures.length === 0;
        }),
        { numRuns: Number(process.env.VC_MUTATION_EXAMPLES || runtime.META.options.examples || 200), seed: runtime.META.seed }
      );
      if (result.failed) {
        const values = result.counterexample || [];
        runtime.runCase(meta, Array.isArray(values) ? values : [values], "property-based");
      }
      runtime.flush();
    });
  });
});
`;

const BOUNDARY = String.raw`
const path = require("path");
const runtime = require("./vc_runtime.cjs");

runtime.STATE.stage = "boundary";
const SKIP = new Set(String(process.env.VC_SKIP_FUNCTIONS || "").split(",").filter(Boolean));

describe("module load checks", () => {
  (runtime.META.modules || []).forEach((moduleRel) => {
    it("loads " + moduleRel, function () {
      this.timeout(60000);
      require(path.join(runtime.META.root, moduleRel));
    });
  });
});

describe("generated boundary checks", () => {
  runtime.META.functions.forEach((meta) => {
    it("boundaries for " + meta.qualname, function () {
      this.timeout(120000);
      if (SKIP.has(meta.qualname)) return;
      const pools = meta.params.map((param, position) => meta.boundaries[position] || []);
      let combinations = [[]];
      meta.params.forEach((param, position) => {
        const next = [];
        for (const combination of combinations) {
          for (const literal of pools[position]) next.push([...combination, literal]);
        }
        combinations = next.slice(0, 64);
      });
      if (!meta.params.length) combinations = [[]];
      for (const literals of combinations) {
        let args;
        try {
          args = literals.map((literal) => (0, eval)("(" + literal + ")"));
        } catch (error) {
          continue;
        }
        if (runtime.violatesPre(meta, args)) continue;
        runtime.runCase(meta, args, "boundary-values");
      }
      runtime.flush();
    });
  });
});
`;

const METAMORPHIC = String.raw`
const fc = require("fast-check");
const runtime = require("./vc_runtime.cjs");

runtime.STATE.stage = "metamorphic";
const SKIP = new Set(String(process.env.VC_SKIP_FUNCTIONS || "").split(",").filter(Boolean));

describe("generated metamorphic checks", () => {
  runtime.META.functions.forEach((meta) => {
    it("metamorphic for " + meta.qualname, function () {
      this.timeout(60000);
      if (SKIP.has(meta.qualname)) return;
      if (meta.nondeterminism.length || meta.io.length || meta.network.length || meta.concurrency.length) return;
      const args = [];
      for (let attempt = 0; attempt < 20; attempt += 1) {
        args.length = 0;
        for (const code of meta.strategies) {
          try {
            const factory = new Function("fc", "return (" + code + ")");
            args.push(fc.sample(factory(fc), 1)[0]);
          } catch (error) {
            args.push(0);
          }
        }
        if (!runtime.violatesPre(meta, args)) break;
      }
      if (runtime.violatesPre(meta, args)) return;
      runtime.determinism(meta, args);
      if (meta.contracts.idempotent) runtime.idempotence(meta, args);
      runtime.flush();
    });
  });

  const lookup = new Map(runtime.META.functions.map((entry) => [entry.id, entry]));
  (runtime.META.roundtrip_pairs || []).forEach((pair) => {
    const serializer = lookup.get(pair.serializer);
    const deserializer = lookup.get(pair.deserializer);
    if (!serializer || !deserializer) return;
    it("roundtrip " + serializer.qualname, function () {
      this.timeout(60000);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        const args = serializer.strategies.map((code) => {
          const factory = new Function("fc", "return (" + code + ")");
          return fc.sample(factory(fc), 1)[0];
        });
        runtime.bump("roundtrip");
        let encoded;
        try {
          encoded = runtime.resolve(serializer)(...args);
        } catch (error) {
          runtime.record({ function: serializer.qualname, module: serializer.module, line: serializer.lineno, oracle: "round-trip", type: "roundtrip_error", severity: "high", title: "serialize step threw", description: String(error && error.message).slice(0, 500), input: { args: args.map(runtime.jsonable), kwargs: {} }, input_repr: runtime.jsonable(args) });
          return;
        }
        let decoded;
        try {
          decoded = runtime.resolve(deserializer)(encoded);
        } catch (error) {
          runtime.record({ function: serializer.qualname, module: serializer.module, line: serializer.lineno, oracle: "round-trip", type: "roundtrip_error", severity: "high", title: "deserialize step threw", description: String(error && error.message).slice(0, 500), input: { args: args.map(runtime.jsonable), kwargs: {} }, input_repr: runtime.jsonable(args) });
          return;
        }
        if (!runtime.same(decoded, args[0])) {
          runtime.record({ function: serializer.qualname + " -> " + deserializer.qualname, module: serializer.module, line: serializer.lineno, oracle: "round-trip", type: "roundtrip_mismatch", severity: "high", title: "serialize/deserialize does not preserve the value", description: "original " + JSON.stringify(runtime.jsonable(args[0])) + " != decoded " + JSON.stringify(runtime.jsonable(decoded)), input: { args: args.map(runtime.jsonable), kwargs: {} }, input_repr: runtime.jsonable(args) });
          return;
        }
      }
      runtime.flush();
    });
  });
});
`;

function main() {
  const config = JSON.parse(process.argv[2]);
  const summary = generate(config);
  process.stdout.write(JSON.stringify(summary) + "\n");
}

main();
