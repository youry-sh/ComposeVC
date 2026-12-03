/**
 * Skills IPC service (main process).
 *
 * Wires `electron/skills/*` to the renderer through a narrow, validated set of
 * channels. The main process owns every filesystem / child_process access; the
 * renderer only passes a slug, a relative path, or a git URL.
 *
 * Channels — legacy flat replies (A37: names and shape unchanged, additive
 * fields only):
 *   skills:list          → { ok, root, skills, version, readOnly, entries,
 *                            usage, reconcile, readOnlyReason?, notice?,
 *                            catalog? }
 *                          `catalog` is additive and only present when the call
 *                          carried `{agentId}` (M13/A18 counter, see
 *                          `buildAgentCatalogCounter`)
 *   skills:get           → { ok, slug, summary, markdown, frontmatter, body }
 *   skills:file          → { ok, slug, relPath, path, content, size, binary, truncated }
 *   skills:tree          → { ok, slug, tree: FileNode }
 *   skills:installCancel → { ok, cancelled, installId, data:{cancelled, jobId} }
 *   skills:remove        → { ok, slug, removed, usedBy } | { ok:false, error:{code,message,details} }
 *                          (the error half is typed: the delete dialog needs
 *                           `details.reason='preview-open'` / `details.step`)
 *   skills:toggle        → { ok, summary }   (without `enabled` it flips)
 *   skills:openFolder    → { ok, path }
 *   skills:gitCheck      → { ok, installed, version }
 *   event "skills:progress" → { jobId, installId, phase, message, line?, slug? }
 *
 * Channels in the typed M6 envelope `{ok,data}` / `{ok,error:{code,message,details}}`
 * (M7): too much new surface to keep squeezing into the flat form.
 *   skills:install       {url, subpath?, overwrite?, jobId?}
 *                        → {ok, data:{jobId, candidate, preview, warnings?}}  ← PREPARE only
 *   skills:installCommit {jobId, enable}   → {ok, data:{slug, enabled}}
 *   skills:importFolder  {jobId?, overwrite?}
 *                        → {ok, data:{jobId, candidate, preview}}
 *   skills:previewFile   {jobId, relPath}  → {ok, data:{text, totalChars, truncated}}
 *   skills:previewLock   {action:'open'|'close', slug} → {ok, data:{slug, owner, expiresAt}}
 *   skills:addToIndex    {slug}            → {ok, data:{slug, entry}}
 *                          (A41: `entry.contentHash` is the hash of the
 *                           SKILL.md that is on disk now — one file read,
 *                           the folder is never copied or walked)
 *   skills:removeRecord  {slug}            → {ok, data:{slug, removed}}
 *
 * Every handler resolves with `{ ok, … }` — an IPC rejection would reach the
 * renderer as an unreadable `Error: Error invoking remote method …` string.
 * Arguments are accepted both positionally (`slug, relPath`) and as one object
 * (`{ slug, relPath }`) so the UI cannot break the backend by shaping a call
 * differently.
 *
 * Nothing here writes a skill folder except `skills:remove`, and that one is a
 * rename-based transaction (M11, see the `skills:remove` handler). Everything
 * that mutates the index goes through `skillsStore`, which refuses with
 * `READ_ONLY` when `skills.json` carries a version this build cannot read.
 */
const p01 = require("./service/progress-channel.cjs");
const p02 = require("./service/contract-codes.cjs");
const p03 = require("./service/as-envelope.cjs");
const p04 = require("./service/invalidate-prompt-cache.cjs");
const p05 = require("./service/create-skills-service.cjs");
module.exports = {
  createSkillsService: p05.createSkillsService,
  PROGRESS_CHANNEL: p01.PROGRESS_CHANNEL,
  PREVIEW_LEASE_MS: p01.PREVIEW_LEASE_MS,
  CHANNELS: p01.CHANNELS.slice(),
};
