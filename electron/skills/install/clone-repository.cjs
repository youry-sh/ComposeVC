const { spawn, os } = require("./00-requires.cjs");
const { MAX_LOG_LINES, CLONE_TIMEOUT_MS, KILL_GRACE_MS } = require("./fsp.cjs");
const { killTree } = require("./kill-tree.cjs");


/**
 * Shallow clone (optionally of one branch/tag `ref`) into an existing empty directory. Resolves with
 * `{ ok:true }` or `{ ok:false, code, error }`; never rejects.
 */
function cloneRepository({ url, ref, tmpDir, record, emit }) {
  return new Promise((resolve) => {
    let child = null;
    let settled = false;
    let timer = null;
    let guard = null;
    const tail = [];
    let buffer = "";

    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (guard) clearTimeout(guard);
      if (record) record.finish = null;
      resolve(result);
    };

    if (record) {
      record.finish = (result) => {
        finish(result);
      };
    }

    try {
      child = spawn(
        "git",
        ["clone", "--depth", "1", "--single-branch", "--no-tags", ...(ref ? ["--branch", ref] : []), "--", url, tmpDir],
        {
          cwd: os.tmpdir(),
          windowsHide: true,
          detached: process.platform !== "win32",
          stdio: ["ignore", "pipe", "pipe"],
          env: { ...process.env, GIT_LFS_SKIP_SMUDGE: "1", GIT_TERMINAL_PROMPT: "0" },
        }
      );
    } catch (error) {
      finish({
        ok: false,
        code: "clone-failed",
        error: `Не удалось запустить git clone: ${error?.message || error}`,
      });
      return;
    }
    if (record) record.child = child;
    if (record && record.cancelled) {
      // Cancelled between activeJobs.set() and spawn — do not clone at all.
      killTree(child);
    }

    const consume = (chunk) => {
      buffer += String(chunk || "");
      const parts = buffer.split(/[\r\n]+/);
      buffer = parts.pop() || "";
      for (const raw of parts) {
        const line = raw.replace(/\s+$/, "").trim();
        if (!line) continue;
        tail.push(line);
        if (tail.length > MAX_LOG_LINES) tail.shift();
        emit("clone", { line });
      }
    };
    if (child.stdout) child.stdout.on("data", consume);
    if (child.stderr) child.stderr.on("data", consume);

    child.on("error", (error) => {
      const missing = error?.code === "ENOENT";
      finish({
        ok: false,
        code: missing ? "no-git" : "clone-failed",
        error: missing
          ? "Git не установлен"
          : `Не удалось запустить git clone: ${error?.message || error}`,
      });
    });

    timer = setTimeout(() => {
      if (settled) return;
      if (record) record.timedOut = true;
      killTree(child);
      // Even a wedged process must not hold the promise forever.
      guard = setTimeout(() => {
        finish({
          ok: false,
          code: "timeout",
          error: `git clone не завершился за ${Math.round(CLONE_TIMEOUT_MS / 1000)} с`,
        });
      }, KILL_GRACE_MS + 2_000);
      if (typeof guard.unref === "function") guard.unref();
    }, CLONE_TIMEOUT_MS);
    if (typeof timer.unref === "function") timer.unref();

    child.on("close", (code, signal) => {
      if (buffer.trim()) consume("\n");
      if (record && record.cancelled) {
        finish({ ok: false, code: "cancelled", error: "Установка отменена" });
        return;
      }
      if (record && record.timedOut) {
        finish({
          ok: false,
          code: "timeout",
          error: `git clone не завершился за ${Math.round(CLONE_TIMEOUT_MS / 1000)} с`,
        });
        return;
      }
      if (code === 0) {
        finish({ ok: true });
        return;
      }
      const detail = tail.slice(-6).join(" | ");
      finish({
        ok: false,
        code: "clone-failed",
        error: `git clone завершился с кодом ${code ?? "null"}${signal ? ` (${signal})` : ""}${detail ? `: ${detail}` : ""}`,
      });
    });
  });
}
module.exports = { cloneRepository };
