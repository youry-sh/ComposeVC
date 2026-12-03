const { store } = require("./00-requires.cjs");
const { state, MAX_CONCURRENT_RUNS, slotWaiters } = require("./poll-ms.cjs");


function summarizeText(text) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  return clean.length > 280 ? `${clean.slice(0, 280)}…` : clean;
}


function trimToolSteps(steps) {
  const list = Array.isArray(steps) ? steps : [];
  if (list.length <= store.MAX_TOOL_STEPS) return list;
  return list.slice(-store.MAX_TOOL_STEPS);
}


function sleep(ms) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (typeof timer.unref === "function") timer.unref();
  });
}


function acquireSlot() {
  if (state.activeRuns < MAX_CONCURRENT_RUNS) {
    state.activeRuns += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    slotWaiters.push(resolve);
  });
}


function releaseSlot() {
  state.activeRuns = Math.max(0, state.activeRuns - 1);
  const next = slotWaiters.shift();
  if (next) {
    state.activeRuns += 1;
    next();
  }
}


function runnerSystemPrompt() {
  return [
    "You are ComposeVC's background Runner agent.",
    "You have access to the agent toolset, including project files, shell commands, mail, and subagents.",
    "Complete the task end-to-end. Do not stop at a partial result. Ask the human only for a real OTP or CAPTCHA that specifically requires human input.",
    "When a step fails, inspect the failure, try appropriate alternatives, and continue until the goal is achieved or a concrete external blocker is proven.",
    "Work safely with concurrent changes: another agent may edit the same project while you run. Before editing, re-read the target region; after editing, validate only the files you changed and do not attribute unrelated syntax or test failures to your work.",
    "Use focused verification. Run syntax checks and relevant tests when available, report commands and outcomes accurately, and distinguish your confirmed results from concurrent-work uncertainty.",
    "Finish with a concise, actionable report: completed work, results, created paths or IDs, verification evidence, and remaining blockers or risks.",
  ].join(" ");
}
module.exports = { summarizeText, trimToolSteps, sleep, acquireSlot, releaseSlot, runnerSystemPrompt };
