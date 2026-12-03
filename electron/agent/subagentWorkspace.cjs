/**
 * Isolated working copies for write-capable subagents.
 *
 * Parallel subagents used to edit the same project folder at once and trample
 * each other. Now each one gets a private copy:
 *   - git project → `git worktree add --detach` at HEAD, plus the parent's
 *     uncommitted changes and untracked files, so it starts from what you see;
 *   - plain folder → a filtered copy with a throw-away git repo for diffing.
 * Heavy folders (node_modules, .venv) are symlinked, not copied.
 * When the subagent ends, its diff is applied back to the real project (one
 * merge at a time per project); a patch that does not apply cleanly is saved
 * to a file and reported instead of half-applied.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");

const BASE_DIR = path.join(os.tmpdir(), "composevc-subagents");
const SKIP_COPY = new Set([".git", "node_modules", ".venv", "venv", "dist", "build", "release", ".next", ".cache", "__pycache__", ".backup"]);
const LINK_DIRS = ["node_modules", ".venv", "venv"];
const GIT_ID = ["-c", "user.name=ComposeVC subagent", "-c", "user.email=subagent@composevc.local", "-c", "core.autocrlf=false"];
const mergeQueues = new Map();

function git(cwd, args, { input, timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile("git", [...GIT_ID, ...args], { cwd, timeout, maxBuffer: 256 * 1024 * 1024, encoding: "buffer" }, (error, stdout, stderr) => {
      if (error) {
        error.message = `git ${args[0]}: ${String(stderr || error.message).trim().slice(0, 600)}`;
        reject(error);
      } else {
        resolve(stdout);
      }
    });
    if (input != null) child.stdin.end(input);
  });
}

async function gitToplevel(dir) {
  try {
    return String(await git(dir, ["rev-parse", "--show-toplevel"], { timeout: 15_000 })).trim() || null;
  } catch {
    return null;
  }
}

function linkHeavyDirs(fromRoot, toRoot) {
  for (const name of LINK_DIRS) {
    const source = path.join(fromRoot, name);
    const target = path.join(toRoot, name);
    if (!fs.existsSync(source) || fs.existsSync(target)) continue;
    try {
      fs.symlinkSync(source, target, process.platform === "win32" ? "junction" : "dir");
    } catch {
      /* the subagent can still work without it */
    }
  }
}

/** Pathspec that keeps linked heavy dirs out of every diff. */
const EXCLUDES = LINK_DIRS.map((name) => `:(exclude)${name}`);

/**
 * Creates the private copy. Returns null when there is no project or git is
 * unavailable — the subagent then works in the project folder as before.
 */
async function createWorkspace(rootPath, agentId) {
  if (!rootPath || !fs.existsSync(rootPath)) return null;
  const top = await gitToplevel(rootPath);
  const dir = path.join(BASE_DIR, `${path.basename(rootPath)}-${agentId}`);
  await fs.promises.mkdir(BASE_DIR, { recursive: true });
  try {
    if (top) {
      await git(top, ["worktree", "add", "--detach", dir, "HEAD"]);
      // Bring over what the parent has not committed yet.
      const diff = await git(top, ["diff", "--binary", "HEAD"]);
      if (diff.length) await git(dir, ["apply", "--binary", "--whitespace=nowarn"], { input: diff });
      const untracked = String(await git(top, ["ls-files", "--others", "--exclude-standard", "-z"])).split("\0").filter(Boolean);
      for (const rel of untracked) {
        const target = path.join(dir, rel);
        await fs.promises.mkdir(path.dirname(target), { recursive: true });
        await fs.promises.copyFile(path.join(top, rel), target).catch(() => {});
      }
      const workRoot = path.join(dir, path.relative(top, rootPath));
      linkHeavyDirs(rootPath, workRoot);
      await git(dir, ["add", "-A", "--", ".", ...EXCLUDES]);
      await git(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "subagent base"]);
      const base = String(await git(dir, ["rev-parse", "HEAD"])).trim();
      return { kind: "worktree", dir, workRoot, rootPath, gitTop: top, base };
    }
    await fs.promises.cp(rootPath, dir, {
      recursive: true,
      filter: (source) => !SKIP_COPY.has(path.basename(source)) || source === rootPath,
    });
    linkHeavyDirs(rootPath, dir);
    await git(dir, ["init", "-q"]);
    await fs.promises.appendFile(path.join(dir, ".git", "info", "exclude"), `\n${LINK_DIRS.join("\n")}\n`);
    await git(dir, ["add", "-A"]);
    await git(dir, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "subagent base"]);
    const base = String(await git(dir, ["rev-parse", "HEAD"])).trim();
    return { kind: "copy", dir, workRoot: dir, rootPath, gitTop: null, base };
  } catch (error) {
    await removeWorkspace({ kind: top ? "worktree" : "copy", dir, gitTop: top }).catch(() => {});
    return { failed: error instanceof Error ? error.message : String(error) };
  }
}

/** Applies the subagent's changes to the real project; serialized per project. */
function mergeWorkspace(ws, agentId) {
  const key = ws.gitTop || ws.rootPath;
  const previous = mergeQueues.get(key) || Promise.resolve();
  const run = previous.catch(() => {}).then(async () => {
    await git(ws.dir, ["add", "-A", "--", ".", ...EXCLUDES]);
    const patch = await git(ws.dir, ["diff", "--binary", "--cached", ws.base]);
    if (!patch.length) return { merged: false, files: [] };
    const files = String(await git(ws.dir, ["diff", "--cached", "--name-only", ws.base])).split("\n").filter(Boolean);
    // Worktree paths are relative to the repo top; a copy's paths to the project root.
    const target = ws.kind === "worktree" ? ws.gitTop : ws.rootPath;
    try {
      await git(target, ["apply", "--binary", "--whitespace=nowarn", "--check"], { input: patch });
      await git(target, ["apply", "--binary", "--whitespace=nowarn"], { input: patch });
      return { merged: true, files };
    } catch {
      // Someone else touched some of these files: apply file by file, keep the
      // clean ones, and save only the clashing part as a patch.
      const applied = [];
      const failed = [];
      const leftovers = [];
      for (const file of files) {
        const part = await git(ws.dir, ["diff", "--binary", "--cached", ws.base, "--", file]);
        try {
          await git(target, ["apply", "--binary", "--whitespace=nowarn", "--check"], { input: part });
          await git(target, ["apply", "--binary", "--whitespace=nowarn"], { input: part });
          applied.push(file);
        } catch {
          failed.push(file);
          leftovers.push(part);
        }
      }
      const patchFile = path.join(BASE_DIR, `${agentId}.patch`);
      await fs.promises.writeFile(patchFile, Buffer.concat(leftovers));
      return { merged: applied.length > 0, files: applied, conflict: true, conflictFiles: failed, patchFile };
    }
  });
  mergeQueues.set(key, run);
  run.finally(() => {
    if (mergeQueues.get(key) === run) mergeQueues.delete(key);
  });
  return run;
}

async function removeWorkspace(ws) {
  if (!ws?.dir) return;
  if (ws.kind === "worktree" && ws.gitTop) {
    await git(ws.gitTop, ["worktree", "remove", "--force", ws.dir]).catch(() => {});
    await git(ws.gitTop, ["worktree", "prune"]).catch(() => {});
  }
  await fs.promises.rm(ws.dir, { recursive: true, force: true }).catch(() => {});
}

module.exports = { createWorkspace, mergeWorkspace, removeWorkspace };
