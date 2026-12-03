"use strict";

/**
 * Fallback when no language server is installed for the file: a one-shot
 * syntax check with the language's own interpreter/compiler, if present
 * (python, gofmt, php, ruby, bash, luac, perl). Text goes through stdin, so it
 * behaves the same on Linux and Windows and needs no temp files.
 */

const childProcess = require("child_process");
const path = require("path");
const { findExecutable } = require("./servers.cjs");

const PY_CHECK =
  "import sys,json\n" +
  "src=sys.stdin.buffer.read().decode('utf-8','replace')\n" +
  "try:\n compile(src, sys.argv[1], 'exec')\n" +
  "except SyntaxError as e:\n print(json.dumps({'line':e.lineno or 1,'col':e.offset or 1,'msg':e.msg}))\n";

const CHECKERS = {
  python: {
    exts: [".py", ".pyi"],
    bins: [["python3"], ["python"], ["py", "-3"]],
    args: (file) => ["-c", PY_CHECK, file],
    parse: (out) => {
      const line = out.stdout.trim().split("\n").pop();
      if (!line) return [];
      try {
        const e = JSON.parse(line);
        return [{ line: e.line, col: e.col, message: e.msg }];
      } catch {
        return [];
      }
    },
  },
  go: { exts: [".go"], bins: [["gofmt"]], args: () => ["-e"], parse: (o) => byRegex(o.stderr, /:(\d+):(\d+):\s*(.+)$/) },
  php: { exts: [".php"], bins: [["php"]], args: () => ["-l"], parse: (o) => byRegex(o.stdout + o.stderr, /error:\s*(.+?) in .* on line (\d+)/i, true) },
  ruby: { exts: [".rb"], bins: [["ruby"]], args: () => ["-c"], parse: (o) => byRegex(o.stderr, /^-:(\d+):\s*(.+)$/) },
  shell: { exts: [".sh", ".bash"], bins: [["bash"]], args: () => ["-n"], parse: (o) => byRegex(o.stderr, /line (\d+):\s*(.+)$/) },
  lua: { exts: [".lua"], bins: [["luac"]], args: () => ["-p", "-"], parse: (o) => byRegex(o.stderr, /stdin:(\d+):\s*(.+)$/) },
  perl: { exts: [".pl", ".pm"], bins: [["perl"]], args: () => ["-c"], parse: (o) => byRegex(o.stderr, /^(.+) at - line (\d+)/, true) },
};

/** Lines matching `re` -> [{line, col?, message}]. `msgFirst` when the message group comes before the line. */
function byRegex(text, re, msgFirst = false) {
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = re.exec(raw.trim());
    if (!m) continue;
    if (msgFirst) out.push({ line: Number(m[2]), col: 1, message: m[1] });
    else if (m.length === 4) out.push({ line: Number(m[1]), col: Number(m[2]), message: m[3] });
    else out.push({ line: Number(m[1]), col: 1, message: m[2] });
  }
  return out;
}

function checkerFor(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return Object.entries(CHECKERS).find(([, c]) => c.exts.includes(ext)) || null;
}

function run(command, args, input, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      // English messages regardless of the user's locale, so the parsers match.
      child = childProcess.spawn(command, args, {
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, LC_ALL: "C", LANG: "C" },
      });
    } catch {
      resolve(null);
      return;
    }
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* gone */
      }
      resolve(null);
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  });
}

/** { engine, items } or null when no checker is installed for this file type. */
async function syntaxCheck(filePath, text, { rootPath, timeoutMs = 3000 } = {}) {
  const entry = checkerFor(filePath);
  if (!entry) return null;
  const [id, checker] = entry;
  for (const [bin, ...pre] of checker.bins) {
    const command = findExecutable(bin, { rootPath });
    if (!command) continue;
    const out = await run(command, [...pre, ...checker.args(filePath)], text, timeoutMs);
    if (!out) return null;
    const items = checker.parse(out).map((p) => ({ ...p, severity: "error", code: "" }));
    return { engine: `syntax:${id}`, items };
  }
  return null;
}

module.exports = { syntaxCheck, checkerFor };
