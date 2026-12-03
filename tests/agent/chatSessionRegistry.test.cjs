// Chat run registry: Coding and Studio runs share one registry but are scoped by kind,
// so leaving or stopping Coding never touches a Studio run (and the other way round).
const test = require("node:test");
const assert = require("node:assert/strict");

const registry = require("../../electron/agent/chatSessionRegistry.cjs");

function reset() {
  registry.abortAll();
}

test("runs are tagged with their kind and listed per kind", () => {
  reset();
  assert.equal(registry.tryRegister("c1", new AbortController(), "coding").ok, true);
  assert.equal(registry.tryRegister("s1", new AbortController(), "studio").ok, true);
  assert.deepEqual(registry.listIds("coding"), ["c1"]);
  assert.deepEqual(registry.listIds("studio"), ["s1"]);
  assert.deepEqual(registry.listIds().sort(), ["c1", "s1"]);
  assert.equal(registry.kindOf("s1"), "studio");
  reset();
});

test("unknown kind defaults to coding", () => {
  reset();
  registry.tryRegister("x", new AbortController());
  assert.equal(registry.kindOf("x"), "coding");
  assert.deepEqual(registry.listIds("coding"), ["x"]);
  reset();
});

test("aborting a coding run leaves the studio run alive", () => {
  reset();
  const coding = new AbortController();
  const studio = new AbortController();
  registry.tryRegister("c1", coding, "coding");
  registry.tryRegister("s1", studio, "studio");
  assert.equal(registry.abort("c1"), true);
  assert.equal(coding.signal.aborted, true);
  assert.equal(studio.signal.aborted, false);
  assert.deepEqual(registry.listIds("coding"), []);
  assert.deepEqual(registry.listIds("studio"), ["s1"]);
  assert.equal(registry.kindOf("c1"), null);
  reset();
});

test("unregister only removes the matching controller", () => {
  reset();
  const first = new AbortController();
  registry.tryRegister("c1", first, "coding");
  registry.unregister("c1", new AbortController());
  assert.deepEqual(registry.listIds(), ["c1"], "a stale controller must not remove the live run");
  registry.unregister("c1", first);
  assert.deepEqual(registry.listIds(), []);
  reset();
});

test("abortAll clears every run and kind", () => {
  reset();
  registry.tryRegister("a", new AbortController(), "coding");
  registry.tryRegister("b", new AbortController(), "studio");
  registry.abortAll();
  assert.deepEqual(registry.listIds(), []);
  assert.equal(registry.kindOf("a"), null);
});
