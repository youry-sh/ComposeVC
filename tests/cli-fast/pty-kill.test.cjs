"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { killPty } = require(path.join(__dirname, "../../electron/cliFast/ptyKill.cjs"));

function fakeProc(ready = true) {
  const proc = { _isReady: ready, killedWith: [], kill() { this.killedWith.push(process.env.ELECTRON_RUN_AS_NODE); } };
  return proc;
}

test("windows: kill runs with ELECTRON_RUN_AS_NODE so the console-list fork is not a second app", () => {
  delete process.env.ELECTRON_RUN_AS_NODE;
  const proc = fakeProc();
  killPty(proc, { platform: "win32" });
  assert.deepEqual(proc.killedWith, ["1"]);
  assert.equal("ELECTRON_RUN_AS_NODE" in process.env, false, "variable is removed again");
});

test("windows: an existing ELECTRON_RUN_AS_NODE value is restored", () => {
  process.env.ELECTRON_RUN_AS_NODE = "keep";
  try {
    killPty(fakeProc(), { platform: "win32" });
    assert.equal(process.env.ELECTRON_RUN_AS_NODE, "keep");
  } finally {
    delete process.env.ELECTRON_RUN_AS_NODE;
  }
});

test("windows: the variable is restored even when kill throws", () => {
  const proc = { kill() { throw new Error("boom"); } };
  assert.throws(() => killPty(proc, { platform: "win32" }), /boom/);
  assert.equal("ELECTRON_RUN_AS_NODE" in process.env, false);
});

test("windows: a terminal that is not ready is killed under the guard once ready", async () => {
  const proc = fakeProc(false);
  killPty(proc, { platform: "win32" });
  assert.deepEqual(proc.killedWith, []);
  proc._isReady = true;
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(proc.killedWith, ["1"]);
  assert.equal("ELECTRON_RUN_AS_NODE" in process.env, false);
});

test("other platforms: plain kill, environment untouched", () => {
  const proc = fakeProc();
  killPty(proc, { platform: "linux" });
  assert.deepEqual(proc.killedWith, [undefined]);
  killPty(null, { platform: "win32" });
});
