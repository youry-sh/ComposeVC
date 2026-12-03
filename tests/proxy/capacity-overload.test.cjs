const assert = require("node:assert/strict");
const test = require("node:test");

const retryPolicy = require("../../electron/proxy/routing/retryPolicy.cjs");

test("gateway wording for a saturated model is classified as capacity", () => {
  assert.equal(
    retryPolicy.isCapacityErrorMessage(
      "The server is currently experiencing high load and could not process your request. Please retry in a few moments."
    ),
    true,
    "aiqou answers 503 with \"experiencing high load\""
  );
  assert.equal(retryPolicy.isCapacityErrorMessage("server_overloaded"), true);
  assert.equal(
    retryPolicy.isCapacityErrorMessage("The server had an error processing your request."),
    false
  );
  assert.equal(retryPolicy.isCapacityErrorMessage("Incorrect API key provided."), false);
});

test("a single credential is not recycled after a capacity refusal", () => {
  const base = {
    kind: "server",
    continueFailover: true,
    nextAttempt: 1,
    maxAttempts: 8,
    poolRecycles: 0,
  };
  assert.equal(retryPolicy.canRecyclePool({ ...base, poolSize: 1, capacity: true }), false);
  assert.equal(
    retryPolicy.canRecyclePool({ ...base, poolSize: 2, capacity: true }),
    true,
    "a real failover target still gets its bounded retry"
  );
  assert.equal(
    retryPolicy.canRecyclePool({ ...base, poolSize: 1, capacity: false }),
    true,
    "a generic 5xx on the only key keeps its bounded retry"
  );
});
