#!/usr/bin/env node
// Runs every tests/**/*.test.{cjs,mjs} file in its own process and prints a summary.
// Usage: npm test            — all tests
//        npm test -- skills  — only files whose path contains "skills"
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_DIR = path.join(ROOT, "tests");
const TIMEOUT_MS = 180_000;
const filters = process.argv.slice(2).filter((a) => !a.startsWith("-"));

function collect(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "fixtures" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collect(full, out);
    else if (/\.test\.(cjs|mjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function run(file) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [file], { cwd: ROOT, env: process.env });
    let output = "";
    child.stdout.on("data", (d) => (output += d));
    child.stderr.on("data", (d) => (output += d));
    const timer = setTimeout(() => {
      output += `\n[run-tests] timed out after ${TIMEOUT_MS / 1000}s`;
      child.kill("SIGKILL");
    }, TIMEOUT_MS);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ file, code: code ?? 1, ms: Date.now() - started, output });
    });
  });
}

const files = collect(TEST_DIR)
  .sort()
  .filter((f) => filters.length === 0 || filters.some((q) => f.includes(q)));

if (files.length === 0) {
  console.error("[run-tests] no test files matched");
  process.exit(1);
}

const failed = [];
for (const file of files) {
  const result = await run(file);
  const rel = path.relative(ROOT, file);
  const ok = result.code === 0;
  console.log(`${ok ? "pass" : "FAIL"}  ${rel}  (${result.ms} ms)`);
  if (!ok) failed.push({ rel, output: result.output });
}

for (const { rel, output } of failed) {
  console.log(`\n----- ${rel} -----\n${output.trim().split("\n").slice(-40).join("\n")}`);
}
console.log(`\n${files.length - failed.length}/${files.length} test files passed`);
process.exit(failed.length ? 1 : 0);
