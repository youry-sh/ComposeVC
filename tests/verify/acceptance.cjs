const fs = require("fs");
const path = require("path");
const { runEngine, engineRoot } = require("./run-engine.cjs");

const userDataPath = process.env.VERIFY_TEST_USERDATA || path.join(engineRoot, ".verify-userdata");
const fixtures = path.join(__dirname, "fixtures");

const expectations = [
  {
    fixture: "python-ledger",
    language: "python",
    expect: [
      { type: "uncaught_exception", function: "nth_smallest", label: "off-by-one / out-of-bounds" },
      { type: "uncaught_exception", function: "mean", label: "null/empty input" },
      { type: "float_money_arithmetic", function: "apply_interest", label: "float used for money" },
      { type: "contract_violation", function: "split_bill", label: "money split does not preserve the sum" },
      { type: "contract_violation", function: "transfer", label: "transfer does not preserve the total" },
      { type: "idempotency_violation", function: "charge", label: "repeated operation is not idempotent" },
      { type: "roundtrip_mismatch", label: "serialize/deserialize round-trip" },
      { type: "symbolic_counterexample", function: "risk_score", label: "branch reachable only for a narrow value" },
      { type: "redos_confirmed", function: "validate", label: "catastrophic regex" }
    ]
  },
  {
    fixture: "js-payments",
    language: "javascript",
    expect: [
      { type: "float_money_arithmetic", function: "applyInterest", label: "float used for money" },
      { type: "contract_violation", function: "splitBill", label: "money split does not preserve the sum" },
      { type: "contract_violation", function: "transfer", label: "transfer does not preserve the total" },
      { type: "idempotency_violation", function: "charge", label: "repeated operation is not idempotent" },
      { type: "roundtrip_mismatch", label: "serialize/deserialize round-trip" },
      { type: "redos_confirmed", function: "validate", label: "catastrophic regex" }
    ]
  },
  {
    fixture: "python-clean",
    language: "python",
    expect: []
  }
];

async function main() {
  const results = [];
  for (const spec of expectations) {
    const rootPath = path.join(fixtures, spec.fixture);
    const started = Date.now();
    const { report } = await runEngine({ rootPath, target: ".", options: { seed: 7 }, userDataPath });
    const types = new Set(report.findings.map((finding) => finding.type));
    const byFunction = (name) => report.findings.filter((finding) => finding.function === name);
    const checks = spec.expect.map((expectation) => {
      const found = report.findings.some(
        (finding) => finding.type === expectation.type && (!expectation.function || String(finding.function || "").includes(expectation.function))
      );
      return { ...expectation, found };
    });
    const mechanisms = [...new Set(report.toolsExecuted.map((entry) => entry.mechanism))];
    results.push({
      fixture: spec.fixture,
      durationMs: Date.now() - started,
      verdict: report.verdict.status,
      findings: report.findings.length,
      checks,
      missed: checks.filter((check) => !check.found),
      falsePositiveFunctions: spec.expect.length ? [] : report.findings.map((finding) => finding.function || finding.type),
      mechanisms,
      missingMechanisms: ["analyze", "property", "boundary", "metamorphic", "coverage", "fuzz", "symbolic", "mutation", "sanitize", "concurrency", "performance"].filter(
        (name) => !report.toolsExecuted.some((entry) => entry.mechanism.includes(name) || entry.stage === name)
      ),
      integrity: report.isolation.integrity.unchanged,
      peakMemoryMb: report.isolation.memory.peakObservedMb,
      report: report.artifacts.report
    });
    process.stderr.write(`${spec.fixture}: verdict=${report.verdict.status} findings=${report.findings.length} missed=${checks.filter((check) => !check.found).length}\n`);
  }
  const output = path.join(__dirname, "acceptance-results.json");
  fs.writeFileSync(output, JSON.stringify({ generatedAt: new Date().toISOString(), userDataPath, results }, null, 2));
  process.stdout.write(JSON.stringify({ output, results }, null, 2));
}

main().catch((error) => {
  process.stderr.write(String(error.stack || error) + "\n");
  process.exit(1);
});
