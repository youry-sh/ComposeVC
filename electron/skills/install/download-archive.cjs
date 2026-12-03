"use strict";

const { path } = require("./00-requires.cjs");
const { fsp, MAX_SKILL_BYTES } = require("./fsp.cjs");

const ARCHIVE_TIMEOUT_MS = 120_000;
/** Whole-repo archive cap: a skill pack is small, a 4x skill budget is plenty. */
const MAX_ARCHIVE_BYTES = MAX_SKILL_BYTES * 4;
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/**
 * GitHub fallback when git is missing or the clone fails (Codex's installer does
 * the same): download `codeload.github.com/<o>/<r>/zip/<ref>` and unpack it into
 * `tmpDir` with the archive's top folder stripped. Symlinks and paths escaping
 * `tmpDir` are dropped. Resolves `{ok:true}` or `{ok:false, code, error}`.
 */
async function downloadGithubArchive({ owner, repo, ref, tmpDir, record, emit }) {
  const url = `https://codeload.github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/zip/${ref ? encodeURIComponent(ref) : "HEAD"}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ARCHIVE_TIMEOUT_MS);
  if (record) record.abortDownload = () => controller.abort();
  try {
    emit("clone", { line: `Downloading ${url}` });
    const response = await fetch(url, { headers: { "User-Agent": "ComposeVC" }, signal: controller.signal });
    if (!response.ok) return { ok: false, code: "clone-failed", error: `GitHub archive ${response.status}: ${url}` };
    const declared = Number(response.headers.get("content-length") || 0);
    if (declared > MAX_ARCHIVE_BYTES) return { ok: false, code: "clone-failed", error: "Archive of the repository is too large" };
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > MAX_ARCHIVE_BYTES) return { ok: false, code: "clone-failed", error: "Archive of the repository is too large" };
    if (record && record.cancelled) return { ok: false, code: "cancelled", error: "Установка отменена" };

    const JSZip = require("jszip");
    const zip = await JSZip.loadAsync(buffer);
    const root = path.resolve(tmpDir);
    await fsp.mkdir(root, { recursive: true });
    let unpacked = 0;
    for (const entry of Object.values(zip.files)) {
      const rel = entry.name.split("/").slice(1).join("/");
      if (!rel || entry.dir) continue;
      if (entry.unixPermissions && (Number(entry.unixPermissions) & S_IFMT) === S_IFLNK) continue;
      const target = path.resolve(root, rel);
      if (target !== root && !target.startsWith(root + path.sep)) continue;
      const content = await entry.async("nodebuffer");
      unpacked += content.length;
      if (unpacked > MAX_ARCHIVE_BYTES) return { ok: false, code: "clone-failed", error: "Unpacked repository is too large" };
      await fsp.mkdir(path.dirname(target), { recursive: true });
      await fsp.writeFile(target, content, { mode: entry.unixPermissions & 0o111 ? 0o755 : 0o644 });
    }
    emit("clone", { line: `Unpacked ${Object.keys(zip.files).length} entries` });
    return { ok: true };
  } catch (error) {
    if (record && record.cancelled) return { ok: false, code: "cancelled", error: "Установка отменена" };
    return { ok: false, code: "clone-failed", error: `GitHub archive download failed: ${error?.message || error}` };
  } finally {
    clearTimeout(timer);
    if (record) record.abortDownload = null;
  }
}

module.exports = { downloadGithubArchive };
