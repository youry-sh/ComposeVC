

/**
 * Per-cycle directives injected by agentLoop when forcing a think cycle.
 * Index corresponds to cycle number - 1; see PART XIV of the protocol.
 */
const CYCLE_DIRECTIVES = [
  "CYCLE 1 of the protocol — DIVERGENCE (protocol PART XIV). Run phases 0-5. " +
    "Reconstruct what the user actually wants one level above the literal ask. Inventory what you have verified " +
    "versus what you are assuming. Build the control-flow and data-flow model of the affected system. " +
    "Then generate at least three GENUINELY competing hypotheses — competing means each predicts a different " +
    "observation, not three phrasings of one idea. Include the boring hypothesis (stale build, wrong file, " +
    "cache, not restarted, wrong branch) and the assumption-is-wrong hypothesis. For each, state its prior, " +
    "what it uniquely predicts, and the cheapest discriminating test. Do not converge yet.",

  "CYCLE 2 of the protocol — ADVERSARIAL PRESSURE (protocol PART XIV, PART X). " +
    "Attack the leading hypothesis as if your job were to reject it. Hunt disconfirming evidence specifically, " +
    "not more confirming evidence. Find counterexamples, hidden assumptions, boundary cases, and failure modes. " +
    "Audit every assumption the conclusion rests on and label each verified / plausible / convenient — the " +
    "convenient ones are where the bug lives. Run the discriminating tests you identified in cycle 1 using real " +
    "tools. Kill the hypotheses that die. If the leader survives, say precisely what would still falsify it.",

  "CYCLE 3 of the protocol — CONSEQUENCES AND THE HUMAN (protocol PART XIV). " +
    "Shift from cause to effect. Reconstruct the user's perspective: what they will do with this, what would " +
    "annoy them about a technically-correct answer, what mode they are in (debugging, building, deciding). " +
    "Then trace practical consequences: edge cases (empty, null, zero, max, unicode, concurrent, error path), " +
    "dependencies, lifecycle and teardown, blast radius — every caller, test, type, and persisted shape the " +
    "change touches — plus second-order effects and what this approach forecloses. Weight by reversibility.",

  "CYCLE 4 of the protocol — SYNTHESIS AND COMMITMENT (protocol PART XIV, PART XV). " +
    "Converge. Resolve every conflict the previous cycles opened, or state explicitly that it stays open and why. " +
    "State the conclusion in one sentence and the causal mechanism that makes it true — if you cannot name the " +
    "mechanism, you are pattern-matching, go back. Separate what you VERIFIED with tools this turn from what you " +
    "INFERRED from what you ASSUMED. State your confidence and what would change it. Then state exactly what must " +
    "still be validated with tools before you answer, and run that validation.",
];


/**
 * Directive for any cycle beyond the scheduled four: work the open questions
 * list rather than restating a finished cycle.
 */
const EXTRA_CYCLE_DIRECTIVE =
  "ADDITIONAL CYCLE beyond the scheduled four (protocol PART XIV). Do not restate a completed cycle. " +
  "Take the open questions list and resolve whatever still gates the decision: an unverified load-bearing " +
  "assumption, a contradiction between two pieces of evidence, a surprising tool result, or a hypothesis that " +
  "was never properly eliminated. If nothing gates the decision anymore, say so and move to the answer.";


function getCycleDirective(cycleNumber) {
  const index = Number(cycleNumber) - 1;
  if (!Number.isInteger(index) || index < 0) return CYCLE_DIRECTIVES[0];
  return CYCLE_DIRECTIVES[index] || EXTRA_CYCLE_DIRECTIVE;
}
module.exports = { CYCLE_DIRECTIVES, EXTRA_CYCLE_DIRECTIVE, getCycleDirective };
