const { REQUIRED_CYCLES, normalizeToolName, getTool } = require("./00-requires.cjs");


const CONTEXT_OVERFLOW_RE =
  /maximum context length|context[_\s-]?length[_\s-]?exceeded|context window (?:is )?exceeded|exceeds? (?:the )?(?:model'?s? )?context (?:window|length)|prompt is too long|input is too long|reduce the length of the messages/i;


function isContextOverflowError(error) {
  return CONTEXT_OVERFLOW_RE.test(String(error?.message || error || ""));
}


/**
 * Emergency ceiling for one root turn — NOT a working budget. Claude Code has no
 * turn cap: the loop repeats until the model returns a message without tool calls
 * and the model decides on its own when the task is done. This number only exists
 * so a pathological runaway cannot loop forever; a normal long turn never reaches it.
 */
const MAX_TOTAL_ITERATIONS = 7777;

/** Subagent hard ceiling (worker automation needs long tool runs). */
const MAX_SUBAGENT_TOTAL_ITERATIONS = 250;

/**
 * Safety cap per model response: tool calls the model emits in a single message
 * beyond this are dropped instead of being executed. Applies per response, never
 * per turn, so it cannot throttle a long run.
 */
const MAX_TOOL_CALLS_PER_RESPONSE = 20;

const THINKING_MAX_REQUIRED_CYCLES = REQUIRED_CYCLES;

const DEFAULT_MAX_CONTEXT_TOKENS = 500000;

const DEFAULT_AUTO_COMPACT_TOKENS = 400000;

const ABSOLUTE_MAX_CONTEXT_TOKENS = 2_000_000;

// First text is delivered immediately; subsequent provider deltas are grouped
// into a smooth ~15 FPS stream. This removes most IPC/Markdown churn without a
// perceptible typing delay, and large bursts bypass the timer automatically.
const STREAM_DELTA_FLUSH_MS = 64;

const STREAM_DELTA_FORCE_CHARS = 8_192;


function clampTokenBudget(value, fallback, { min = 1_000, max = ABSOLUTE_MAX_CONTEXT_TOKENS } = {}) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(numeric)));
}


const WRAP_UP_NUDGE =
  "You have reached the maximum number of steps for this turn. Stop calling tools now and reply with a clear final summary of everything you completed, and what (if anything) still remains to be done.";


function getWorkTimerStatus(timer) {
  if (!timer?.deadlineAt) return { active: false, remainingSeconds: 0, remainingMinutes: 0 };
  const remainingSeconds = Math.max(0, Math.ceil((timer.deadlineAt - Date.now()) / 1000));
  return {
    active: remainingSeconds > 0,
    remainingSeconds,
    remainingMinutes: Math.ceil(remainingSeconds / 60),
  };
}


function buildWorkTimerNudge(timer) {
  const status = getWorkTimerStatus(timer);
  return (
    `The work timer is still active: ${status.remainingMinutes} minute(s) ` +
    `(${status.remainingSeconds} seconds) remain. Do not give a final answer yet. ` +
    "Look for patterns and non-obvious relationships; compare facts and requirements; form concrete hypotheses, " +
    "then validate or reject them with code, tests, logs, or other tools. " +
    "Build and update a risk map covering requirements, assumptions, dependencies, interfaces, data flow, edge cases, and failure points. " +
    "Check overlaps and contradictions between changes, current behavior, and future execution paths; " +
    "look for regressions, races, incomplete states, hidden dependencies, and error-handling gaps. " +
    "Revisit completed work from different angles to find weak assumptions, missed cases, test blind spots, and safeguards against future defects. " +
    "Prioritize by impact and evidence; do not invent work without a verifiable reason. " +
    "Do not repeat the same actions or fill time by waiting—every next step must produce new verifiable information or improve the result. " +
    "Use work_timer action=status to check the exact remaining time."
  );
}


/** Soft ceiling so code_impact blockers cannot trap the loop forever (host also caps). */
const MAX_CODE_IMPACT_NUDGES = 2;


function toolsByNameLength(tools) {
  return (tools || []).slice().sort((a, b) => b.name.length - a.name.length);
}


function hardNormalizeToolName(name, toolsSorted) {
  const normalized = normalizeToolName(name);
  if (getTool(normalized)) return normalized;
  const tools = toolsSorted || [];
  if (tools.some((tool) => tool.name === normalized)) return normalized;
  const compact = String(name || "").trim().replace(/[^a-zA-Z0-9_]/g, "");
  const byRepeat = tools.find(
    (tool) => compact.length > tool.name.length && compact.replaceAll(tool.name, "") === ""
  );
  if (byRepeat) return byRepeat.name;
  const byPrefix = tools.find((tool) => compact.startsWith(tool.name));
  if (byPrefix) return byPrefix.name;
  const byEmbedded = tools.find((tool) => compact.includes(tool.name));
  return byEmbedded ? byEmbedded.name : normalized;
}
module.exports = { CONTEXT_OVERFLOW_RE, isContextOverflowError, MAX_TOTAL_ITERATIONS, MAX_SUBAGENT_TOTAL_ITERATIONS, MAX_TOOL_CALLS_PER_RESPONSE, THINKING_MAX_REQUIRED_CYCLES, DEFAULT_MAX_CONTEXT_TOKENS, DEFAULT_AUTO_COMPACT_TOKENS, ABSOLUTE_MAX_CONTEXT_TOKENS, STREAM_DELTA_FLUSH_MS, STREAM_DELTA_FORCE_CHARS, clampTokenBudget, WRAP_UP_NUDGE, getWorkTimerStatus, buildWorkTimerNudge, MAX_CODE_IMPACT_NUDGES, toolsByNameLength, hardNormalizeToolName };
