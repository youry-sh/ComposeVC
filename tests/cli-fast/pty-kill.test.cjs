"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { guardConsoleListFork } = require(path.join(__dirname, "../../electron/cliFast/ptyKill.cjs"));

function fakeProc() {
  const forks = [];
  const agent = {
    _innerPid: 4242,
    _getConsoleProcessList() {
      forks.push("fork");
      return Promise.resolve([this._innerPid]);
    },
  };
  return { proc: { _agent: agent }, forks };
}

function fakeSpawn(calls) {
  return (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { on() {}, unref() {} };
  };
}

test("windows: console list lookup never forks the app exe", async () => {
  const { proc, forks } = fakeProc();
  const calls = [];
  guardConsoleListFork(proc, { platform: "win32", spawn: fakeSpawn(calls) });
  const list = await proc._agent._getConsoleProcessList();
  assert.deepEqual(forks, []);
  assert.deepEqual(list, []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, "taskkill");
  assert.deepEqual(calls[0].args, ["/pid", "4242", "/T", "/F"]);
  assert.equal(calls[0].opts.windowsHide, true);
});

test("windows: a spawn failure does not break closing", async () => {
  const { proc } = fakeProc();
  guardConsoleListFork(proc, {
    platform: "win32",
    spawn: () => {
      throw new Error("ENOENT");
    },
  });
  assert.deepEqual(await proc._agent._getConsoleProcessList(), []);
});

test("other platforms and non-pty processes are left untouched", async () => {
  const { proc, forks } = fakeProc();
  guardConsoleListFork(proc, { platform: "linux", spawn: fakeSpawn([]) });
  await proc._agent._getConsoleProcessList();
  assert.deepEqual(forks, ["fork"]);
  guardConsoleListFork(null, { platform: "win32" });
  guardConsoleListFork({}, { platform: "win32" });
});
