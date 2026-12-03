const path = require("path");
const util = require("./util.cjs");

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3, info: 4 };

function normalizeFinding(finding, index, ctx) {
  return {
    id: `F-${String(index + 1).padStart(3, "0")}`,
    type: finding.type || "unknown",
    severity: finding.severity || "medium",
    title: finding.title || finding.type || "finding",
    description: finding.description || "",
    oracle: finding.oracle || null,
    file: finding.file || null,
    line: finding.line || null,
    function: finding.function || null,
    stage: finding.stage || finding.oracle || null,
    tool: finding.tool || null,
    evidence: finding.evidence || finding.contract || null,
    artifact: finding.artifact || null,
    seed: finding.seed || ctx.seed,
    input: finding.input || null,
    minimized: Boolean(finding.minimized),
    stack: finding.exception?.stack || finding.stack || null,
    reproducible: finding.reproducible || null,
    raw: finding,
  };
}

function verdictOf(ctx, findings) {
  const failed = ctx.toolsExecuted.filter((entry) => entry.status === "failed");
  const unavailable = ctx.toolsExecuted.filter((entry) => entry.status === "unavailable");
  const skipped = ctx.toolsExecuted.filter((entry) => entry.status === "skipped");
  const partial = ctx.toolsExecuted.filter((entry) => entry.status === "partial" || entry.status === "timeout");
  const core = ctx.coreFailure || null;

  if (core) {
    return {
      status: "incomplete",
      statement: `The engine could not complete its pipeline: ${core}. Results below are partial and must not be read as a verdict on the code.`,
    };
  }
  if (findings.length) {
    return {
      status: "errors_found",
      statement: `Found ${findings.length} finding(s) by executing the recorded tools. This is not a quality verdict: only the recorded checks were run, within the stated limits.`,
      counts: {
        critical: findings.filter((item) => item.severity === "critical").length,
        high: findings.filter((item) => item.severity === "high").length,
        medium: findings.filter((item) => item.severity === "medium").length,
        low: findings.filter((item) => item.severity === "low").length,
      },
    };
  }
  return {
    status: "no_errors_within_limits",
    statement:
      `No errors were found within these checks: ${[...new Set(ctx.toolsExecuted.filter((entry) => entry.status === "ok").map((entry) => entry.mechanism))].join(", ") || "none executed"}. ` +
      `Not covered: ${[...unavailable, ...skipped, ...partial].map((entry) => `${entry.mechanism}${entry.reason ? ` (${entry.reason})` : ""}`).join("; ") || "nothing declared"}. ` +
      "This is bounded evidence, not proof of correctness.",
    counts: { critical: 0, high: 0, medium: 0, low: 0 },
    failedTools: failed.map((entry) => ({ mechanism: entry.mechanism, tool: entry.tool, exitCode: entry.exitCode, rawLog: entry.rawLog })),
  };
}

function buildReport(ctx, sections, integrity) {
  const rawFindings = [];
  for (const section of sections) {
    for (const finding of section.findings || []) rawFindings.push({ ...finding, stage: finding.stage || section.stage });
  }
  const seen = new Set();
  const deduped = [];
  for (const finding of rawFindings) {
    const signature = `${finding.type}|${finding.file || ""}|${finding.line || ""}|${finding.function || ""}|${finding.contract || ""}|${finding.exception?.type || ""}|${finding.description || ""}`;
    const key = signature.length > 900 ? signature.slice(0, 900) : signature;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(finding);
  }
  deduped.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
  const findings = deduped.map((finding, index) => normalizeFinding(finding, index, ctx));

  const coverage = sections.find((section) => section.coverage)?.coverage || {
    status: "unavailable",
    reason: "coverage was not produced by any adapter in this run",
  };
  const mutation = sections.find((section) => section.mutation)?.mutation || {
    status: "unavailable",
    reason: "mutation testing was not executed in this run",
  };
  const performance = sections.find((section) => section.performance)?.performance || { status: "unavailable", reason: "no performance measurements were produced" };

  const inputs = { methods: [], totalCases: 0 };
  for (const section of sections) {
    if (!section.inputs) continue;
    for (const method of section.inputs.methods || []) {
      inputs.methods.push(method);
      inputs.totalCases += Number(method.cases || 0);
    }
  }

  const limitations = [...new Set([...(ctx.limitations || []), ...sections.flatMap((section) => section.limitations || [])])];
  const unverified = [...(ctx.unverified || []), ...sections.flatMap((section) => section.unverified || [])];
  const needsSpec = [...new Set([...(ctx.needsSpec || []), ...sections.flatMap((section) => section.needsSpec || [])])];

  const failedStages = ctx.toolsExecuted.filter((entry) => entry.status === "failed" || entry.status === "timeout");
  const whatNotVerified = [];
  whatNotVerified.push(...(ctx.unverified || []));
  for (const entry of ctx.toolsExecuted) {
    if (entry.status === "unavailable" || entry.status === "skipped") {
      whatNotVerified.push(`${entry.mechanism}: ${entry.status}${entry.reason ? ` - ${entry.reason}` : ""}`);
    }
    if (entry.status === "failed" || entry.status === "timeout") {
      whatNotVerified.push(`${entry.mechanism}: ${entry.status}${entry.exitCode !== null && entry.exitCode !== undefined ? ` (exit ${entry.exitCode})` : ""} - its evidence is absent, so the related property is unproven; raw log ${entry.rawLog}`);
    }
  }
  for (const note of ctx.notes || []) whatNotVerified.push(note);

  const verdict = verdictOf(ctx, findings);

  return {
    engine: {
      name: "code-verify-engine",
      version: ctx.engineVersion,
      runId: ctx.run.runId,
      startedAt: new Date(ctx.run.startedAt).toISOString(),
      finishedAt: util.nowIso(),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      seed: ctx.seed,
      isolatedCopy: ctx.paths.project,
    },
    verdict,
    scope: {
      projectRoot: ctx.rootPath,
      target: ctx.run.relativeTarget,
      targetKind: ctx.run.targetKind,
      languages: ctx.languages,
      files: ctx.scopeFiles,
      filesExcluded: ctx.excludedFiles,
      functions: ctx.functionInventory || [],
      entrypoints: ctx.entrypoints || [],
      codeMap: ctx.codeMap || null,
      availableTests: ctx.availableTests,
    },
    toolsExecuted: ctx.toolsExecuted,
    coverage,
    mutation,
    inputs,
    findings,
    performance,
    isolation: {
      level: ctx.isolation.level,
      network: ctx.isolation.network,
      limits: ctx.isolation.limits,
      memory: {
        limitMb: ctx.maxMemoryMb,
        nodeHeapMb: ctx.nodeHeapMb,
        peakObservedMb: ctx.toolsExecuted.reduce((max, entry) => Math.max(max, Number(entry.peakMemoryMb || 0)), 0) || null,
        note: "peak observed is sampled from the direct child process working set; self-guards abort at the ceiling",
      },
      evidence: ctx.isolation.evidence,
      integrity,
    },
    planner: ctx.plannerDecisions,
    limitations,
    unverified,
    needsSpec,
    whatNotVerified,
    artifacts: {
      root: ctx.paths.root,
      report: path.join(ctx.paths.root, "report.json"),
      events: ctx.paths.events,
      logs: ctx.paths.logs,
      harness: ctx.paths.harness,
      artifacts: ctx.paths.artifacts,
      isolatedProject: ctx.paths.project,
      files: ctx.artifactFiles || [],
    },
    summary: {
      findings: findings.length,
      stagesExecuted: ctx.toolsExecuted.filter((entry) => entry.status === "ok").length,
      stagesUnavailable: ctx.toolsExecuted.filter((entry) => entry.status === "unavailable").length,
      stagesFailed: failedStages.length,
      isolatedCopyFiles: ctx.run.copy.count,
    },
  };
}

module.exports = { buildReport, verdictOf, normalizeFinding };
