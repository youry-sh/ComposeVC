
const PROGRESS_IMMEDIATE_TYPES = new Set([
  "tool_start",
  "tool_end",
  "tool_limit",
  "status",
  "retry",
  "compact_start",
  "compact_end",
  "subagent_status",
  "skill_scout",
  "memory_dig",
  "user_injected",
  "assistant_text",
  "assistant_thinking",
  "ask_user",
  "ask_otp",
]);

const PROGRESS_COALESCE_TYPES = new Set([
  "context_usage",
]);
module.exports = { PROGRESS_IMMEDIATE_TYPES, PROGRESS_COALESCE_TYPES };
