const { PROGRESS_FLUSH_MS } = require("./main-window.cjs");
const { PROGRESS_IMMEDIATE_TYPES, PROGRESS_COALESCE_TYPES } = require("./progress-immediate-types.cjs");


/**
 * Batch high-frequency agent:progress IPC (context_usage / noise) so multi-chat
 * does not flood the renderer into a freeze.
 * Lifecycle events (tools / status / text) always deliver immediately —
 * never coalesce into a single pending slot (that dropped tool_start/tool_end).
 */
function createThrottledProgressSender(event, opts = {}) {
  const channel = opts.progressChannel || "agent:progress";
  const sessionId = opts.sessionId;
  const agentId = opts.agentId;
  const onProgressHook = typeof opts.onProgress === "function" ? opts.onProgress : null;
  let timer = null;
  let pendingCoalesce = null;
  let pendingNested = new Map();
  let closed = false;

  const deliver = (progress) => {
    if (closed || !progress) return;
    const payload = {
      ...progress,
      sessionId: progress.sessionId || sessionId,
      ...(agentId ? { agentId: progress.agentId || agentId } : {}),
    };
    try {
      if (event?.sender && !event.sender.isDestroyed?.()) {
        event.sender.send(channel, payload);
      }
    } catch {
      /* window gone */
    }
    if (onProgressHook) {
      try {
        onProgressHook(payload);
      } catch {
        /* */
      }
    }
  };

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingCoalesce) {
      const p = pendingCoalesce;
      pendingCoalesce = null;
      deliver(p);
    }
    if (pendingNested.size) {
      const updates = [...pendingNested.values()];
      pendingNested = new Map();
      for (const update of updates) deliver(update);
    }
  };

  const scheduleFlush = () => {
    if (!timer) timer = setTimeout(flush, PROGRESS_FLUSH_MS);
  };

  const send = (progress) => {
    if (closed || !progress) return;
    const type = progress.type || "";
    const nested = Boolean(progress.parentToolCallId);

    if (PROGRESS_IMMEDIATE_TYPES.has(type) || !type) {
      flush();
      deliver(progress);
      return;
    }

    if (nested) {
      if (
        type === "tool_end" ||
        (type === "subagent_status" &&
          ["done", "error", "stopped"].includes(String(progress.status || "")))
      ) {
        flush();
        deliver(progress);
        return;
      }
      const key = `${progress.parentToolCallId}:${progress.agentId || progress.index || "unit"}:${type}`;
      pendingNested.set(key, progress);
      scheduleFlush();
      return;
    }

    if (PROGRESS_COALESCE_TYPES.has(type)) {
      pendingCoalesce = progress;
      scheduleFlush();
      return;
    }

    flush();
    deliver(progress);
  };

  send.flush = flush;
  send.close = () => {
    closed = true;
    flush();
  };
  return send;
}


const SKILL_SCOUT_TIMEOUT_MS = 120_000;
module.exports = { createThrottledProgressSender, SKILL_SCOUT_TIMEOUT_MS };
