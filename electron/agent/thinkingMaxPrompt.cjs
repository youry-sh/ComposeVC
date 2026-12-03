/**
 * Thinking-max reasoning protocol.
 *
 * Injected into the system prompt when the user locks Thinking-max ON, and used
 * by agentLoop to drive the mandatory deep-thinking cycles. Kept in its own
 * module so main.cjs stays readable.
 */

/** Number of mandatory deep-thinking cycles before a final answer. */
const p01 = require("./thinking-max/required-cycles.cjs");
const p02 = require("./thinking-max/thinking-max-prompt.cjs");
const p03 = require("./thinking-max/cycle-directives.cjs");
module.exports = {
  REQUIRED_CYCLES: p01.REQUIRED_CYCLES,
  THINKING_MAX_PROMPT: p02.THINKING_MAX_PROMPT,
  CYCLE_DIRECTIVES: p03.CYCLE_DIRECTIVES,
  EXTRA_CYCLE_DIRECTIVE: p03.EXTRA_CYCLE_DIRECTIVE,
  getCycleDirective: p03.getCycleDirective,
};
