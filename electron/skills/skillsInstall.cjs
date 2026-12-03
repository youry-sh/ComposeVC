/**
 * Skill installation — "quarantine → commit" state machine (spec M8–M10).
 *
 * Nothing reaches `<userData>/skills` before the user has seen what they are
 * about to trust, and the index never disagrees with the folders on disk:
 *
 *   prepare()       URL → `git --version` → shallow clone into
 *                   `<userData>/skills-quarantine/<jobId>/repo` → drop `.git`
 *                   → find SKILL.md (subpath | repo root | exactly one at
 *                   depth ≤ 2) → 100 MB guard → parse + validate through
 *                   `skillsCore` → move the skill folder to
 *                   `<userData>/skills-quarantine/<jobId>/<slug>`
 *                   → `{jobId, candidate, preview}`.
 *                   `skills/` stays untouched, the index is not written and the
 *                   skill is NOT enabled (no auto-enable, M8).
 *   commit()        (1) rename quarantine → `<userData>/skills/<slug>`
 *                       (EXDEV → copy onto the target filesystem, then rename);
 *                   (2) one atomic index write through skillsStore with
 *                       `contentHash` / `lastCheckedAt` / `installKind`.
 *                   A failed index write is rolled back by the reverse rename
 *                   → IO_ERROR, index unchanged. An existing slug is never
 *                   `rm -rf`'d: it is moved to
 *                   `<userData>/skills-backup/<slug>/<timestamp>/` first.
 *   cancel()        cancels by jobId, kills the clone, drops the late answer
 *                   (token is re-checked before the rename), deletes the
 *                   quarantine and answers CANCELLED — never IO_ERROR.
 *                   Cancel after a successful commit is impossible (job gone).
 *   importFolder()  the folder dialog lives here (main process), the copy goes
 *                   into the quarantine and follows the same validate/preview
 *                   path; a folder whose root has no SKILL.md → NO_SKILL_MD,
 *                   a symlink inside → INVALID_PATH.
 *   previewFile()   full text of one quarantine file (≤ 2 MB, else TOO_BIG).
 *   sweep()         startup cleanup of `skills-quarantine/*` and
 *                   `skills-trash/*` older than 24 h, one log line per folder.
 *
 * Safety properties:
 *   • git is always spawned with an argv array and `--` before the URL, so a
 *     hostile URL can never become another git option or a shell command;
 *   • `GIT_TERMINAL_PROMPT=0` prevents a hang on a private repo asking for
 *     credentials, `GIT_LFS_SKIP_SMUDGE=1` keeps LFS pointers instead of
 *     downloading gigabytes during a clone;
 *   • the clone has a hard 180 s timeout and can be cancelled
 *     (`cancel(jobId)` kills the whole process tree);
 *   • the quarantine folder is removed in `finally` on every failure path;
 *   • every path that comes from the renderer (subpath, relPath) goes through
 *     `path.resolve` → `fs.realpath` → `startsWith(root + path.sep)`; tree walks
 *     use `lstat` and never follow a symlink (M10); an absolute subpath/relPath
 *     (POSIX `/…`, `C:\…`, `\\server\share`, `file://`) is refused as
 *     INVALID_PATH instead of being re-based into the root;
 *   • one prepare per slug: `slugLocks` answers LOCKED until commit/cancel.
 *
 * Every entry point resolves with `{ok:true, data}` or
 * `{ok:false, error:{code, message, details}}` (M6) and never throws.
 */
const p01 = require("./install/fsp.cjs");
const p02 = require("./install/require-user-data.cjs");
const p03 = require("./install/move-directory.cjs");
const p04 = require("./install/acquire-slug-lock.cjs");
const p05 = require("./install/kill-tree.cjs");
const p06 = require("./install/clone-repository.cjs");
const p07 = require("./install/cancel.cjs");
const p08 = require("./install/is-insecure-http-url.cjs");
const p09 = require("./install/find-skill-candidates.cjs");
const p10 = require("./install/choose-slug.cjs");
const p11 = require("./install/stage-candidate.cjs");
const p12 = require("./install/prepare.cjs");
const p13 = require("./install/map-index-error-code.cjs");
const p14 = require("./install/commit.cjs");
const p15 = require("./install/load-electron.cjs");
const p16 = require("./install/scan-folder-for-symlinks.cjs");
const p17 = require("./install/import-folder.cjs");
const p18 = require("./install/preview-file.cjs");
const p19 = require("./install/sweep.cjs");
module.exports = {
  // M7/M8 flow — the names the IPC layer of the next wave expects.
  prepare: p12.prepare,
  commit: p14.commit,
  cancel: p07.cancel,
  importFolder: p17.importFolder,
  previewFile: p18.previewFile,
  sweep: p19.sweep,
  activeJobs: p01.activeJobs,
  // Preserved helpers (behaviour unchanged) for the IPC layer / diagnostics.
  checkGit: p04.checkGit,
  cloneRepository: p06.cloneRepository,
  normalizeRepoUrl: p07.normalizeRepoUrl,
  extractRepoName: p08.extractRepoName,
  safeSubpath: p08.safeSubpath,
  resolveSkillDir: p09.resolveSkillDir,
  MAX_SKILL_BYTES: p01.MAX_SKILL_BYTES,
  CLONE_TIMEOUT_MS: p01.CLONE_TIMEOUT_MS,
  // Legacy alias: the current `skills:installCancel` handler passes an id.
  cancelInstall: p07.cancel,
};
