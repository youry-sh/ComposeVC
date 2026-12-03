const { chatSessions, ipcMain, rejectAllPending } = require("./00-requires.cjs");
const { SKILL_SCOUT_TIMEOUT_MS } = require("./create-throttled-progress-sender.cjs");


async function invokeSkillScout(handler, payload, signal) {
  const invoke = () =>
    Promise.resolve()
      .then(() => handler(payload))
      .catch((error) => ({
        ok: false,
        error: { code: "SCOUT_FAILED", message: error?.message || String(error) },
      }));
  if (!signal) {
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(
        () => resolve({ ok: false, error: { code: "SCOUT_TIMEOUT", message: "Skill scout timed out" } }),
        SKILL_SCOUT_TIMEOUT_MS
      );
    });
    try {
      return await Promise.race([invoke(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
  signal.throwIfAborted();
  let onAbort = null;
  const aborted = new Promise((resolve) => {
    onAbort = () => resolve({ ok: false, error: { code: "ABORTED", message: "Skill scout aborted" } });
    signal.addEventListener("abort", onAbort, { once: true });
  });
  let timer = null;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, error: { code: "SCOUT_TIMEOUT", message: "Skill scout timed out" } }),
      SKILL_SCOUT_TIMEOUT_MS
    );
  });
  try {
    return await Promise.race([invoke(), aborted, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
    if (onAbort) signal.removeEventListener("abort", onAbort);
    signal.throwIfAborted();
  }
}


function skillScoutFailureReason(envelope) {
  const error = envelope && envelope.error;
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error.message === "string" && error.message.trim()) return error.message.trim();
  return "skill scout failed";
}


function abortChatSession(sessionId) {
  return chatSessions.abort(sessionId);
}


function abortAllChatSessions() {
  return chatSessions.abortAll();
}


/** Dispose registered tool side effects immediately when a chat is stopped. */
function hardKillAgentRuntime() {
  try {
    return require("../tools/registry.cjs").disposeAllToolRuntime();
  } catch (e) {
    return { error: String(e?.message || e) };
  }
}


ipcMain.handle("chat:stop", (_event, sessionId) => {
  const sid = sessionId ? String(sessionId) : null;

  // Per-session stop: only abort THIS loop. ask_user waiters for this session
  // already listen to the AbortSignal — do NOT rejectAllPending (that kills other chats).
  // Dispose shared tool side effects only when no other MultiIDE sessions still run.
  if (sid) {
    const aborted = abortChatSession(sid);
    const othersRunning = chatSessions.hasOtherRunning(sid);
    let killReport = { skipped: true, reason: "other_sessions_running" };
    if (!othersRunning) {
      // Sole remaining / last session — safe to wipe hung side processes.
      rejectAllPending("Stopped by user");
      killReport = hardKillAgentRuntime();
    }
    return { ok: true, aborted, killReport, scoped: true, othersRunning };
  }

  // No sessionId: stop everything (legacy / global stop)
  rejectAllPending("Stopped by user");
  const aborted = abortAllChatSessions();
  const killReport = hardKillAgentRuntime();
  return { ok: true, aborted, killReport, scoped: false };
});


ipcMain.handle("chat:runningSessions", (_event, kind) => chatSessions.listIds(kind || null));


/**
 * Mid-turn inbox per running session. A queued message the user pushes "into
 * the turn" lands here; the agent loop takes it before its next model call (or
 * instead of finishing) and handles it on top of the current task.
 */
const chatInjectInboxes = new Map();


const INJECT_PREAMBLE =
  "[ADDED BY THE USER WHILE YOU WERE WORKING] The user sent this during your current turn. " +
  "Do NOT drop or restart the task you are on: keep going with it, and also do what this message asks " +
  "(right away if it is quick or blocks the current work, otherwise right after). Finish both before your final answer, " +
  "and cover both in it.";
module.exports = { invokeSkillScout, skillScoutFailureReason, abortChatSession, abortAllChatSessions, hardKillAgentRuntime, chatInjectInboxes, INJECT_PREAMBLE };
