const { workTimerStore, chatSessions } = require("./00-requires.cjs");
const p02 = require("./normalize-message-tool-calls.cjs");
const p04 = require("./run-agent-loop-inner.cjs");


function toDisplayContent(data, toolName = "") {
  // Lazy require — avoid circular load with proxy helpers at boot.
  let sanitizeJsonSafeString = (s) => (s == null ? "" : String(s));
  let truncateUtf16Safe = (s, n) => {
    const t = String(s || "");
    return t.length <= n ? t : t.slice(0, n);
  };
  try {
    const fmt = require("../../proxy/openaiFormat.cjs");
    if (typeof fmt.sanitizeJsonSafeString === "function") {
      sanitizeJsonSafeString = fmt.sanitizeJsonSafeString;
    }
    if (typeof fmt.truncateUtf16Safe === "function") {
      truncateUtf16Safe = fmt.truncateUtf16Safe;
    }
  } catch {
    /* optional */
  }

  let text;
  try {
    if (typeof data === "string") {
      text = data;
    } else if (data && typeof data === "object" && typeof data.__toolText === "string") {
      // Tools may return preformatted dense text for the model
      text = data.__toolText;
    } else if (data && typeof data === "object" && toolName === "read_file" && typeof data.content === "string") {
      // Prefer dense numbered content over full JSON wrapper (saves quote escaping overhead).
      const parts = [];
      if (typeof data.path === "string") parts.push(`path: ${data.path}`);
      if (data.totalLines != null) parts.push(`totalLines: ${data.totalLines}`);
      if (data.offset != null) parts.push(`offset: ${data.offset}`);
      if (data.returnedLines != null) parts.push(`returnedLines: ${data.returnedLines}`);
      if (data.truncated === true) {
        parts.push(`truncated: true`);
        if (data.nextOffset != null) parts.push(`nextOffset: ${data.nextOffset}`);
      }
      if (typeof data.note === "string" && data.note.trim()) parts.push(data.note.trim());
      const header = parts.length ? `${parts.join("\n")}\n` : "";
      text = `${header}${data.content}`;
    } else {
      // Compact JSON — pretty-print wastes space under the char cap.
      // Reserved multimodal fields travel separately (never as base64 text).
      let safe = data;
      if (data && typeof data === "object" && !Array.isArray(data)) {
        const { __image, __images, ...rest } = data;
        safe = rest;
      }
      text = JSON.stringify(safe);
    }
  } catch {
    text = String(data);
  }
  // Browser/CDP dumps can inject lone surrogates / nulls; strip before transcript.
  text = sanitizeJsonSafeString(text);
  const limit = p02.toolResultCharLimit(toolName);
  if (text.length <= limit) return text;
  const omitted = text.length - limit;
  // UTF-16-safe truncate: never leave a dangling high surrogate (Codex JSON 400).
  const head = truncateUtf16Safe(text, limit);
  return (
    `${head}\n\n` +
    `…[TRUNCATED: showed ${limit}/${text.length} chars, omitted ${omitted}. ` +
    (toolName === "read_file"
      ? "Call read_file again with offset/limit for the rest.]"
      : "Request a smaller slice (offset/limit / narrower query) if you need the rest.]")
  );
}


async function runAgentLoop(opts) {
  if (!opts?.isSubagent) workTimerStore.clear();
  await chatSessions.acquireAgentLoopSlot();
  // Turn timing for the chat's end-of-answer summary (work time, TTFT, tok/s).
  const runStats = {
    startedAt: Date.now(),
    firstTokenMs: null,
    modelMs: 0,
    generationMs: 0,
    modelCalls: 0,
    toolMs: 0,
    toolCalls: 0,
  };
  try {
    const result = await p04.runAgentLoopInner({ ...opts, runStats });
    if (result && typeof result === "object") {
      result.stats = { ...runStats, totalMs: Date.now() - runStats.startedAt };
    }
    return result;
  } finally {
    chatSessions.releaseAgentLoopSlot();
  }
}
exports.toDisplayContent = toDisplayContent;
exports.runAgentLoop = runAgentLoop;
