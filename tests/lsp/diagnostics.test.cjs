"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const root = path.join(__dirname, "../../electron");
const lsp = require(path.join(root, "lsp/index.cjs"));
const { LspClient, uriToKey } = require(path.join(root, "lsp/client.cjs"));
const { findExecutable, serverFor, findRoot } = require(path.join(root, "lsp/servers.cjs"));
const editFile = require(path.join(root, "tools/editFile.cjs"));
const createFile = require(path.join(root, "tools/createFile.cjs"));

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cvc-lsp-"));
test.after(() => {
  lsp.shutdown();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("typescript: type and name errors come back with line:col", async () => {
  const file = path.join(dir, "a.ts");
  const res = await lsp.diagnoseFile(file, 'const x: number = "s";\nfoo();\n');
  assert.equal(res.engine, "typescript");
  assert.equal(res.errors, 2);
  assert.match(res.problems[0], /^1:7 error TS2322/);
  assert.match(res.problems[1], /^2:1 error TS2304/);
  const clean = await lsp.diagnoseFile(file, "export const x: number = 1;\n");
  assert.deepEqual(clean, { engine: "typescript", errors: 0, warnings: 0 });
});

test("javascript syntax error and strict json", async () => {
  const js = await lsp.diagnoseFile(path.join(dir, "b.js"), "function f() {\n  return (1;\n}\n");
  assert.ok(js.errors >= 1);
  const json = await lsp.diagnoseFile(path.join(dir, "c.json"), '{"a": 1,}');
  assert.equal(json.errors, 1);
  const jsonc = await lsp.diagnoseFile(path.join(dir, "tsconfig.json"), '{\n  // ok\n  "compilerOptions": {}\n}');
  assert.equal(jsonc.errors, 0);
});

test("unknown file types return null", async () => {
  assert.equal(await lsp.diagnoseFile(path.join(dir, "notes.xyz"), "anything"), null);
});

test("lsp client: initialize, answers server requests, push diagnostics on open and change", async () => {
  const file = path.join(dir, "m.fake");
  const client = new LspClient({ command: process.execPath, args: [path.join(__dirname, "fake-server.cjs")], rootPath: dir });
  try {
    const first = await client.diagnose(file, "ok\n  BAD\n", "fake", 5000);
    assert.equal(first.length, 1);
    const item = lsp.fromLsp(first[0]);
    assert.deepEqual(item, { line: 2, col: 3, severity: "error", code: "fake F1", message: "bad token" });
    const second = await client.diagnose(file, "ok\n", "fake", 5000);
    assert.deepEqual(second, []);
  } finally {
    client.dispose();
  }
});

test("summary lists errors before warnings and caps the list", () => {
  const items = [];
  for (let i = 20; i > 0; i -= 1) items.push({ line: i, col: 1, severity: i % 2 ? "warning" : "error", code: "", message: `m${i}` });
  const s = lsp.summarize("x", items);
  assert.equal(s.errors, 10);
  assert.equal(s.warnings, 10);
  assert.equal(s.problems.length, 12);
  assert.match(s.problems[0], /^2:1 error/);
  assert.equal(s.more, 8);
});

test("windows: file URIs from servers map to the same path key", () => {
  assert.equal(uriToKey("file:///c%3A/Users/Me/a.ts", "win32"), "c:\\users\\me\\a.ts");
  assert.equal(uriToKey("file:///C:/Users/Me/a.ts", "win32"), "c:\\users\\me\\a.ts");
  assert.equal(uriToKey("file:///home/me/a%20b.ts", "linux"), "/home/me/a b.ts");
});

test("windows: executables are found through PATHEXT (.cmd shims)", () => {
  const bin = path.join(dir, "winbin");
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "pyright-langserver.cmd"), "@echo off");
  const found = findExecutable("pyright-langserver", { platform: "win32", env: { PATH: bin, PATHEXT: ".EXE;.CMD" } });
  assert.equal(found, path.join(bin, "pyright-langserver.cmd"));
  assert.equal(findExecutable("nope-server", { platform: "win32", env: { PATH: bin, PATHEXT: ".EXE;.CMD" } }), null);
});

test("server registry and project root detection", () => {
  assert.equal(serverFor("/x/main.go").server.id, "go");
  assert.equal(serverFor("/x/Dockerfile").languageId, "dockerfile");
  assert.equal(serverFor("/x/a.ts"), null);
  const proj = path.join(dir, "proj", "src");
  fs.mkdirSync(proj, { recursive: true });
  fs.writeFileSync(path.join(dir, "proj", "go.mod"), "module x\n");
  assert.equal(findRoot(path.join(proj, "main.go"), ["go.mod"], dir), path.join(dir, "proj"));
});

test("edit_file and create_file return diagnostics of the written file", async () => {
  const file = path.join(dir, "tool.ts");
  const created = await createFile.execute({ path: file, content: "export const n: number = 1;\n" });
  assert.equal(created.diagnostics.errors, 0);
  const edited = await editFile.execute({ path: file, old_string: "= 1;", new_string: '= "one";' });
  assert.equal(edited.diagnostics.errors, 1);
  assert.match(edited.diagnostics.problems[0], /TS2322/);
});
