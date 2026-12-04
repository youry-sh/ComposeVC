"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const bash = require(path.join(__dirname, "../../electron/tools/bash.cjs"));

test("existing cwd is used as is", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-cwd-"));
  try {
    assert.deepEqual(bash.resolveCwd(undefined, dir), { cwd: dir, note: null });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("deleted project folder falls back to the nearest parent with a note", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-cwd-"));
  try {
    const gone = path.join(dir, "acc", "sub");
    const res = bash.resolveCwd(undefined, gone);
    assert.equal(res.cwd, dir);
    assert.match(res.note, /does not exist/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a command in a deleted folder still runs and says where", { skip: process.platform === "win32" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-cwd-"));
  try {
    const res = await bash.execute({ command: "echo shell-ok" }, { rootPath: path.join(dir, "gone") });
    assert.equal(res.exitCode, 0);
    assert.equal(res.stdout.trim(), "shell-ok");
    assert.equal(res.cwd, dir);
    assert.match(res.cwdNote, /The shell itself works/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
