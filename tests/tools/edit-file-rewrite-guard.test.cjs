"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const editFile = require(path.join(__dirname, "../../electron/tools/editFile.cjs"));

function tmpFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-edit-"));
  const file = path.join(dir, "file.js");
  fs.writeFileSync(file, content, "utf8");
  return { dir, file };
}

test("small file: replacing its only line is a normal edit", async () => {
  const { dir, file } = tmpFile("export const add = (a, b) => a - b;\n");
  try {
    await editFile.execute({
      path: file,
      old_string: "export const add = (a, b) => a - b;",
      new_string: "export const add = (a, b) => a + b;",
    });
    assert.equal(fs.readFileSync(file, "utf8"), "export const add = (a, b) => a + b;\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("small file: whole body in a batch hunk is accepted", async () => {
  const body = "export function f(x) {\n  return x * 3600;\n}\n";
  const { dir, file } = tmpFile(body);
  try {
    await editFile.execute({
      path: file,
      edits: [{ old_string: body.trim(), new_string: "export function f(x) {\n  return x * 60;\n}" }],
    });
    assert.match(fs.readFileSync(file, "utf8"), /x \* 60;/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("large file: replacing the whole body is still refused", async () => {
  const body = Array.from({ length: 60 }, (_, i) => `export const v${i} = ${i};`).join("\n") + "\n";
  const { dir, file } = tmpFile(body);
  try {
    await assert.rejects(
      editFile.execute({ path: file, old_string: body, new_string: body.replace("v0 = 0", "v0 = 1") }),
      /Whole-file rewrite refused/
    );
    assert.equal(fs.readFileSync(file, "utf8"), body);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
