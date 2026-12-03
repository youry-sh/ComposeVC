/**
 * Chat completions pipeline with smart multi-account failover.
 *
 * OpenAI:
 *   apikey → Platform chat/completions
 *   oauth  → Codex /codex/responses
 *
 * On rate_limit / quota / auth for one account → mark blocked, try next
 * (routing/accountRouter). When first account recovers, it is preferred again.
 */
const p01 = require("./pipeline/context-overflow-margin-tokens.cjs");
const p02 = require("./pipeline/ensure-boot.cjs");
const p03 = require("./pipeline/with-connect-timeout.cjs");
const p04 = require("./pipeline/handle-chat-completions.cjs");
const p05 = require("./pipeline/send-error.cjs");
const p06 = require("./pipeline/try-one-account.cjs");
const p07 = require("./pipeline/pick-usage-from-chunk.cjs");
const p08 = require("./pipeline/pipe-stream.cjs");
const p09 = require("./pipeline/process-sse-lines.cjs");
const p10 = require("./pipeline/consume-upstream-sse.cjs");
module.exports = {
  handleChatCompletions: p04.handleChatCompletions,
  ensureBoot: p02.ensureBoot,
};
