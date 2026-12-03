const path = require("path");
const util = require("./util.cjs");
const proc = require("./proc.cjs");
const sandbox = require("./sandbox.cjs");

let sequence = 0;

function slug(value) {
  return String(value || "tool")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "tool";
}

function lookupVersion(ctx, tool) {
  if (!tool) return null;
  const source = ctx.versions || {};
  const key = String(tool).toLowerCase();
  const candidates = [key, key.replace(/-/g, ""), key.replace(/\./g, "")];
  for (const candidate of candidates) {
    if (source[candidate]) return source[candidate];
  }
  for (const [name, version] of Object.entries(source)) {
    if (name.toLowerCase() === key) return version;
  }
  return null;
}

function stageLogName(ctx, stage, tool) {
  sequence += 1;
  return path.join(ctx.paths.logs, `${String(sequence).padStart(3, "0")}-${slug(stage)}-${slug(tool)}.log`);
}

async function runTool(ctx, spec) {
  const {
    stage,
    mechanism = stage,
    tool,
    version = null,
    cmd,
    args = [],
    cwd = ctx.paths.project,
    timeoutMs = 120000,
    maxOutputBytes,
    allowNetwork = false,
    onLine = null,
    label = null,
    env = {},
    shell = false,
    record = true,
  } = spec;

  const logFile = spec.logFile || stageLogName(ctx, mechanism, tool);
  const maxMemoryMb = Number(ctx.maxMemoryMb || 650);
  const memoryMarker = path.join(ctx.paths.logs, "memory-guard.log");
  const memoryState = `${logFile}.mem.json`;
  const execArgs =
    cmd === process.execPath && !args.some((argument) => String(argument).startsWith("--max-old-space-size"))
      ? [`--max-old-space-size=${Number(ctx.nodeHeapMb || 320)}`, ...args]
      : args;
  const execEnv = {
    VC_MAX_MEMORY_MB: String(maxMemoryMb),
    VC_MEMORY_MARKER: memoryMarker,
    VC_MEMORY_STATE: memoryState,
    ...env,
  };
  ctx.emit({ stage: mechanism, status: "start", tool, version: version || lookupVersion(ctx, tool), command: util.formatCommand(cmd, execArgs), cwd, rawLog: path.relative(ctx.paths.root, logFile) });
  const result = await proc.runProc({
    cmd,
    args: execArgs,
    cwd,
    env: execEnv,
    timeoutMs,
    maxOutputBytes,
    logFile,
    signal: ctx.signal,
    allowNetwork,
    shell,
    maxMemoryMb,
    memoryState,
    label: label || `${stage}/${tool}`,
    onLine: onLine ? (line, stream) => onLine(line, stream) : null,
  });

  const status = result.aborted
    ? "aborted"
    : result.memoryExceeded
      ? "failed"
      : result.timedOut
        ? "timeout"
        : result.spawnError
          ? "failed"
          : result.exitCode === 0
            ? "ok"
            : "failed";
  const entry = {
    stage,
    mechanism,
    tool,
    version: version || lookupVersion(ctx, tool),
    command: result.command,
    cwd,
    durationMs: result.durationMs,
    exitCode: result.exitCode,
    signal: result.signal,
    status,
    rawLog: path.relative(ctx.paths.root, logFile),
    keyOutput: util.tailText(result.stdout || result.stderr, 1500),
    outputTruncated: result.outputTruncated,
    peakMemoryMb: result.peakMemoryMb,
    memoryLimitMb: result.memoryLimitMb,
  };
  if (result.memoryExceeded) {
    entry.reason = `the process exceeded the ${result.memoryLimitMb} MB memory ceiling and its process tree was killed`;
    entry.impact = "the stage did not finish; its evidence is missing";
  }
  if (record) ctx.toolsExecuted.push(entry);
  ctx.emit({
    stage: mechanism,
    status,
    tool,
    version: entry.version,
    command: entry.command,
    durationMs: entry.durationMs,
    exitCode: entry.exitCode,
    rawLog: entry.rawLog,
    line: util.tailText(result.stdout || result.stderr, 500).split("\n").filter(Boolean).slice(-1)[0] || "",
  });
  return { ...result, entry };
}

function skipped(ctx, spec) {
  const entry = {
    stage: spec.stage,
    mechanism: spec.mechanism || spec.stage,
    tool: spec.tool || null,
    version: spec.version || null,
    command: spec.command || null,
    cwd: null,
    durationMs: 0,
    exitCode: null,
    status: spec.status || "skipped",
    rawLog: null,
    reason: spec.reason,
    impact: spec.impact || null,
  };
  ctx.toolsExecuted.push(entry);
  ctx.emit({ stage: entry.mechanism, status: entry.status, tool: entry.tool, reason: entry.reason });
  return entry;
}

module.exports = { runTool, skipped, lookupVersion };
