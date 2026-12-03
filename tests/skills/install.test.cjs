/**
 * Install pipeline unit tests (spec M6 / M8 / M9 / M10, A11–A15, A44).
 *
 * Covered:
 *   • prepare() puts the skill in `<userData>/skills-quarantine/<jobId>/<slug>`
 *     — OUTSIDE skills/ — never writes into skills/, never touches the index,
 *     never enables anything, and drops `.git`;
 *   • `preview.truncated` / `preview.totalChars` for a SKILL.md larger than
 *     64 KiB (65536 chars cap, full length kept);
 *   • a second prepare of the same slug answers LOCKED and leaves nothing behind;
 *   • cancel(jobId) answers CANCELLED, empties the quarantine and leaves no
 *     index record — both for a prepared job and for a clone still in flight;
 *   • commit() without `overwrite` on an existing slug answers EXISTS and
 *     changes neither the folder nor the index;
 *   • an artificial index-write failure rolls the folder back into the
 *     quarantine, answers IO_ERROR and leaves the index byte-identical;
 *   • importFolder(): NO_SKILL_MD without SKILL.md, candidate.valid=false for
 *     name ≠ slug, INVALID_PATH for a symlink inside the folder;
 *   • previewFile(): full text, TOO_BIG above 2 MB, INVALID_PATH for `..`;
 *   • sweep(): quarantine/trash folders older than 24 h are removed, a live job
 *     is kept (one log line per removed folder).
 *
 * No network and no GitHub: `git` is a shell shim on PATH that answers
 * `--version` and copies a local fixture folder into the clone destination
 * (the same shape a real `git clone` produces for the installer: caller-owned
 * destination + `.git` at the root). All paths come from `fs.mkdtemp`.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./harness.cjs");

const { installer, store } = h.loadSkills();

/** M7/A44: `preview.text` cap; `totalChars` keeps the real length. */
const PREVIEW_MAX_CHARS = 65536;
/** M10: one previewed file may not exceed 2 MB. */
const MAX_FILE_BYTES = 2 * 1024 * 1024;
/** The fake `git` needs /bin/sh, so the clone-driven blocks are POSIX-only. */
const GIT_SHIM_SUPPORTED = process.platform !== "win32";

const GIT_SHIM = `#!/bin/sh
set -eu
if [ "\${1:-}" = "--version" ]; then
  echo "git version 2.43.0 (test shim)"
  exit 0
fi
if [ "\${1:-}" != "clone" ]; then
  echo "fake git: unsupported command: $*" >&2
  exit 2
fi
dest=""
for arg in "$@"; do
  dest="$arg"
done
if [ -z "\${FAKE_GIT_SOURCE:-}" ] || [ -z "$dest" ]; then
  echo "fake git: FAKE_GIT_SOURCE or destination missing" >&2
  exit 2
fi
echo "Cloning into '$dest'..."
if [ -n "\${FAKE_GIT_DELAY_SEC:-}" ]; then
  sleep "$FAKE_GIT_DELAY_SEC"
fi
mkdir -p "$dest"
cp -R "$FAKE_GIT_SOURCE/." "$dest/"
exit 0
`;

const pass = { count: 0, skipped: 0 };

function ok(name) {
  pass.count += 1;
  console.log(`  ok ${pass.count} - ${name}`);
}

function skip(name, why) {
  pass.skipped += 1;
  console.log(`  skip - ${name} (${why})`);
}

/** Run `fn` with the fake git first on PATH; always restores the environment. */
async function withFakeGit(options, fn) {
  const binDir = h.tmpDir("skills-fake-git-");
  const shim = path.join(binDir, "git");
  fs.writeFileSync(shim, GIT_SHIM, "utf8");
  fs.chmodSync(shim, 0o755);

  const savedPath = process.env.PATH;
  const savedSource = process.env.FAKE_GIT_SOURCE;
  const savedDelay = process.env.FAKE_GIT_DELAY_SEC;
  process.env.PATH = `${binDir}${path.delimiter}${savedPath || ""}`;
  process.env.FAKE_GIT_SOURCE = options.source;
  if (options.delaySec) process.env.FAKE_GIT_DELAY_SEC = String(options.delaySec);
  else delete process.env.FAKE_GIT_DELAY_SEC;
  try {
    return await fn({ binDir, shim });
  } finally {
    if (savedPath === undefined) delete process.env.PATH;
    else process.env.PATH = savedPath;
    if (savedSource === undefined) delete process.env.FAKE_GIT_SOURCE;
    else process.env.FAKE_GIT_SOURCE = savedSource;
    if (savedDelay === undefined) delete process.env.FAKE_GIT_DELAY_SEC;
    else process.env.FAKE_GIT_DELAY_SEC = savedDelay;
    fs.rmSync(binDir, { recursive: true, force: true });
  }
}

/**
 * One local "repository": SKILL.md + `.git/HEAD` (so the `rm -rf .git` of the
 * quarantine is observable). `extra` adds files by relative path.
 */
function makeRepo(options = {}) {
  const root = h.tmpDir("skills-repo-");
  const markdown = h.skillMarkdown({
    name: options.name || options.slug || "skill-x",
    description: options.description,
    body: options.body,
  });
  fs.writeFileSync(path.join(root, h.SKILL_FILE), markdown, "utf8");
  fs.mkdirSync(path.join(root, ".git"), { recursive: true });
  fs.writeFileSync(path.join(root, ".git", "HEAD"), "ref: refs/heads/main\n", "utf8");
  for (const [rel, content] of Object.entries(options.extra || {})) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return root;
}

/** A plain folder for importFolder(): no `.git`, no network. */
function makeFolder(options = {}) {
  const root = h.tmpDir("skills-folder-");
  const files = options.files || {};
  if (options.markdown !== false) {
    files[h.SKILL_FILE] =
      typeof options.markdown === "string"
        ? options.markdown
        : h.skillMarkdown({ name: options.name || options.slug || "skill-x", body: options.body });
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, "utf8");
  }
  return root;
}

function gitUrl(name) {
  return `https://example.invalid/acme/${name}`;
}

/** Poll `check` until it is true (used to cancel a clone that is in flight). */
async function waitFor(check, timeoutMs = 4000, stepMs = 25) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
  return false;
}

function ageMs(target, ms) {
  const when = (Date.now() - ms) / 1000;
  fs.utimesSync(target, when, when);
}

(async () => {
  // 1. prepare(): quarantine only, skills/ and the index untouched, no .git
  if (!GIT_SHIM_SUPPORTED) {
    skip("prepare()/clone blocks", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    // An existing index must survive prepare() untouched (M8: only commit writes it).
    h.writeIndex(ud, { "pre-existing": h.indexEntry({ enabled: false }) });
    const indexHashBefore = h.hashFile(h.indexFile(ud));
    const repo = makeRepo({ slug: "skill-x", extra: { "references/notes.md": "notes\n" } });
    // Read before prepare(): the installer MOVES the clone root into the
    // quarantine, so the source folder is gone afterwards.
    const markdown = fs.readFileSync(path.join(repo, h.SKILL_FILE), "utf8");
    const progress = [];
    const result = await withFakeGit({ source: repo }, async () => {
      // Fail with a precise message if the shim did not win the PATH lookup.
      const git = await installer.checkGit();
      assert.strictEqual(git.ok, true, JSON.stringify(git));
      assert.match(String(git.version), /test shim/, "the fake git must be first on PATH");
      return installer.prepare({
        userDataPath: ud,
        url: gitUrl("skill-x"),
        jobId: "job-prep",
        onProgress: (event) => progress.push(event),
      });
    });

    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(result.data.jobId, "job-prep");
    assert.strictEqual(result.data.candidate.slug, "skill-x");
    assert.strictEqual(result.data.candidate.name, "skill-x");
    assert.strictEqual(result.data.candidate.valid, true, JSON.stringify(result.data.candidate.errors));
    assert.deepStrictEqual(result.data.candidate.errors, []);

    assert.strictEqual(result.data.preview.truncated, false, "small SKILL.md is not truncated");
    assert.strictEqual(result.data.preview.totalChars, markdown.length);
    assert.strictEqual(result.data.preview.text, markdown, "preview is the raw SKILL.md");

    // Nothing landed in skills/ and the index was not touched.
    assert.deepStrictEqual(
      h.listNames(h.skillsDir(ud)),
      ["skills.json"],
      "prepare() adds nothing to <userData>/skills"
    );
    assert.strictEqual(
      h.hashFile(h.indexFile(ud)),
      indexHashBefore,
      "M8: prepare() does not touch the index"
    );
    assert.deepStrictEqual(
      Object.keys(h.readIndexEntries(ud)),
      ["pre-existing"],
      "the index records are unchanged"
    );

    // The skill sits in the quarantine, outside skills/.
    const jobDir = h.quarantineJobDir(ud, "job-prep");
    assert.deepStrictEqual(h.listNames(jobDir), ["skill-x"], "quarantine holds <jobId>/<slug> only");
    const quarantineReal = fs.realpathSync(jobDir);
    assert.ok(
      quarantineReal.startsWith(`${fs.realpathSync(ud)}${path.sep}`),
      "quarantine lives under userData"
    );
    assert.ok(
      !quarantineReal.startsWith(path.join(fs.realpathSync(ud), "skills") + path.sep),
      "quarantine is outside skills/"
    );
    assert.ok(h.exists(path.join(jobDir, "skill-x", h.SKILL_FILE)));
    assert.ok(
      h.exists(path.join(jobDir, "skill-x", "references", "notes.md")),
      "the whole skill folder travels into the quarantine"
    );
    assert.ok(!h.exists(path.join(jobDir, "skill-x", ".git")), "A11: .git is dropped");
    assert.ok(!h.exists(path.join(jobDir, "repo")), "the clone root itself is moved to <slug>");

    const phases = progress.map((event) => event.phase);
    assert.ok(phases.includes("clone"), `clone phase emitted (${phases.join(",")})`);
    assert.ok(phases.includes("validate"), `validate phase emitted (${phases.join(",")})`);
    assert.ok(
      progress.some((event) => event.message === "Cloning…"),
      "M9: the clone phase carries its label"
    );
    assert.ok(
      progress.every((event) => event.jobId === "job-prep"),
      "every progress event carries the jobId"
    );

    await installer.cancel("job-prep");
    ok("prepare() → quarantine only, no skills/ write, no index, .git dropped");
  }

  // 2. preview.truncated / totalChars for SKILL.md > 64 KiB (A44)
  if (!GIT_SHIM_SUPPORTED) {
    skip("preview truncation", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    const repo = makeRepo({ slug: "skill-big", body: `${"x".repeat(70_000)}\n` });
    const markdown = fs.readFileSync(path.join(repo, h.SKILL_FILE), "utf8");
    assert.ok(markdown.length > PREVIEW_MAX_CHARS, "fixture is larger than the preview cap");

    const result = await withFakeGit({ source: repo }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-big"), jobId: "job-big" })
    );
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(result.data.preview.truncated, true, "A44: truncated flag");
    assert.strictEqual(result.data.preview.totalChars, markdown.length, "A44: totalChars is the full length");
    assert.strictEqual(result.data.preview.text.length, PREVIEW_MAX_CHARS, "text is cut at 65536 chars");
    assert.ok(markdown.startsWith(result.data.preview.text), "the truncated text is a real prefix");
    await installer.cancel("job-big");

    const small = await withFakeGit({ source: makeRepo({ slug: "skill-small" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-small"), jobId: "job-small" })
    );
    assert.strictEqual(small.ok, true, JSON.stringify(small));
    assert.strictEqual(small.data.preview.truncated, false);
    assert.strictEqual(
      small.data.preview.totalChars,
      small.data.preview.text.length,
      "a short file is not truncated and both lengths agree"
    );
    await installer.cancel("job-small");
    ok("preview.truncated / totalChars for SKILL.md above 64 KiB");
  }

  // 3. LOCKED: a second prepare of the same slug while the first is alive
  if (!GIT_SHIM_SUPPORTED) {
    skip("LOCKED", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    const first = await withFakeGit({ source: makeRepo({ slug: "skill-x" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-lock-a" })
    );
    assert.strictEqual(first.ok, true, JSON.stringify(first));

    const second = await withFakeGit({ source: makeRepo({ slug: "skill-x", body: "# second\n" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x-again"), jobId: "job-lock-b" })
    );
    assert.strictEqual(second.ok, false, "the second prepare of the same slug must fail");
    assert.strictEqual(second.error.code, "LOCKED");
    assert.strictEqual(second.error.details.reason, "slug-locked");
    assert.strictEqual(second.error.details.value, "skill-x");
    assert.strictEqual(second.error.details.field, "slug");
    assert.ok(
      !h.exists(h.quarantineJobDir(ud, "job-lock-b")),
      "a refused prepare leaves no quarantine folder"
    );
    assert.ok(!h.exists(h.skillDir(ud, "skill-x")), "a refused prepare writes nothing to skills/");
    assert.strictEqual(h.readIndexJson(ud), null, "a refused prepare writes no index");

    const cancelled = await installer.cancel("job-lock-a");
    assert.strictEqual(cancelled.ok, true, JSON.stringify(cancelled));

    const third = await withFakeGit({ source: makeRepo({ slug: "skill-x" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-lock-c" })
    );
    assert.strictEqual(third.ok, true, "the lock is released by cancel");
    await installer.cancel("job-lock-c");
    ok("LOCKED on the second prepare of one slug, lock released by cancel");
  }

  // 4. CANCELLED by jobId: quarantine empty, no skills/, no index
  if (!GIT_SHIM_SUPPORTED) {
    skip("CANCELLED", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    const prepared = await withFakeGit({ source: makeRepo({ slug: "skill-x" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-cancel" })
    );
    assert.strictEqual(prepared.ok, true, JSON.stringify(prepared));
    assert.ok(h.exists(h.quarantineJobDir(ud, "job-cancel")), "quarantine exists before cancel");

    const cancelled = await installer.cancel("job-cancel");
    assert.strictEqual(cancelled.ok, true, JSON.stringify(cancelled));
    assert.strictEqual(cancelled.data.cancelled, true);
    assert.strictEqual(cancelled.data.jobId, "job-cancel");
    assert.ok(!h.exists(h.quarantineJobDir(ud, "job-cancel")), "A12: quarantine is empty after cancel");
    assert.deepStrictEqual(h.listNames(h.quarantineRoot(ud)), [], "no quarantine leftovers");
    assert.ok(!h.exists(h.skillsDir(ud)), "A12: nothing in skills/");
    assert.strictEqual(h.readIndexJson(ud), null, "A12: nothing in the index");

    const lateCommit = await installer.commit({ jobId: "job-cancel", enable: true });
    assert.strictEqual(lateCommit.ok, false, "a cancelled job cannot be committed");
    assert.strictEqual(lateCommit.error.code, "NOT_FOUND");

    const twice = await installer.cancel("job-cancel");
    assert.strictEqual(twice.ok, false);
    assert.strictEqual(twice.error.code, "NOT_FOUND");

    const emptyId = await installer.cancel("");
    assert.strictEqual(emptyId.ok, false);
    assert.strictEqual(emptyId.error.code, "NOT_FOUND");
    assert.strictEqual(emptyId.error.details.reason, "invalid-job-id");
    ok("CANCELLED by jobId → quarantine empty, no skills/, no index");
  }

  // 5. CANCELLED while the clone is still in flight (late clone answer dropped)
  if (!GIT_SHIM_SUPPORTED) {
    skip("CANCELLED in flight", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    await withFakeGit({ source: makeRepo({ slug: "skill-x" }), delaySec: 5 }, async () => {
      const pending = installer.prepare({
        userDataPath: ud,
        url: gitUrl("skill-x"),
        jobId: "job-inflight",
      });
      const started = await waitFor(() => h.exists(h.quarantineJobDir(ud, "job-inflight")));
      assert.strictEqual(started, true, "prepare() reached the quarantine step");

      const cancelled = await installer.cancel("job-inflight");
      assert.strictEqual(cancelled.ok, true, JSON.stringify(cancelled));

      const result = await pending;
      assert.strictEqual(result.ok, false, "a cancelled clone answers CANCELLED, not a skill");
      assert.strictEqual(result.error.code, "CANCELLED");
      assert.strictEqual(result.error.details.reason, "cancelled");
      assert.ok(!h.exists(h.quarantineJobDir(ud, "job-inflight")), "A12: quarantine removed");
      assert.ok(!h.exists(h.skillsDir(ud)), "A12: nothing in skills/");
      assert.strictEqual(h.readIndexJson(ud), null, "A12: nothing in the index");
    });
    ok("CANCELLED in flight → late clone answer dropped, quarantine empty");
  }

  // 6. EXISTS without overwrite: folder and index stay exactly as they were
  if (!GIT_SHIM_SUPPORTED) {
    skip("EXISTS", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    const first = await withFakeGit({ source: makeRepo({ slug: "skill-x" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-exists-1" })
    );
    assert.strictEqual(first.ok, true, JSON.stringify(first));

    const committed = await installer.commit({ jobId: "job-exists-1", enable: true });
    assert.strictEqual(committed.ok, true, JSON.stringify(committed));
    assert.deepStrictEqual(committed.data, { slug: "skill-x", enabled: true });
    assert.ok(h.exists(path.join(h.skillDir(ud, "skill-x"), h.SKILL_FILE)), "the folder reached skills/");
    assert.deepStrictEqual(h.listNames(h.quarantineRoot(ud)), [], "commit empties the quarantine");

    const entry = h.readIndexEntries(ud)["skill-x"];
    assert.ok(entry, "the index got a record");
    assert.strictEqual(entry.enabled, true);
    assert.strictEqual(entry.installKind, "git");
    assert.strictEqual(entry.sourceUrl, gitUrl("skill-x"));
    assert.match(entry.contentHash, /^[0-9a-f]{64}$/, "contentHash is a sha256 hex");
    assert.strictEqual(entry.lastCheckedAt, entry.installedAt, "commit stamps both timestamps");

    const indexHashBefore = h.hashFile(h.indexFile(ud));
    const second = await withFakeGit(
      { source: makeRepo({ slug: "skill-x", extra: { "marker.txt": "second copy\n" } }) },
      () => installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-exists-2" })
    );
    assert.strictEqual(second.ok, true, "prepare of an installed slug still succeeds");
    assert.strictEqual(second.data.candidate.slug, "skill-x");

    const clash = await installer.commit({ jobId: "job-exists-2", enable: true });
    assert.strictEqual(clash.ok, false, "commit without overwrite must not replace the skill");
    assert.strictEqual(clash.error.code, "EXISTS");
    assert.strictEqual(clash.error.details.reason, "already-installed");
    assert.ok(
      !h.exists(path.join(h.skillDir(ud, "skill-x"), "marker.txt")),
      "the installed folder was not replaced"
    );
    assert.strictEqual(h.hashFile(h.indexFile(ud)), indexHashBefore, "the index was not rewritten");

    await installer.cancel("job-exists-2");
    ok("EXISTS without overwrite → folder and index untouched");
  }

  // 7. commit with a failing index write → reverse rename, IO_ERROR, index unchanged
  if (!GIT_SHIM_SUPPORTED) {
    skip("commit index failure", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    h.writeIndex(ud, { "other-skill": h.indexEntry({ enabled: false }) });
    const indexHashBefore = h.hashFile(h.indexFile(ud));

    const prepared = await withFakeGit({ source: makeRepo({ slug: "skill-x" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-x"), jobId: "job-ix" })
    );
    assert.strictEqual(prepared.ok, true, JSON.stringify(prepared));

    const quarantineSkill = path.join(h.quarantineJobDir(ud, "job-ix"), "skill-x");
    const restore = h.patch(store, "setSkillMeta", () => () => {
      const error = new Error("simulated index write failure");
      error.code = "EACCES";
      throw error;
    });
    let failed;
    try {
      failed = await installer.commit({ jobId: "job-ix", enable: true });
    } finally {
      restore();
    }

    assert.strictEqual(failed.ok, false, "a failed index write must fail the commit");
    assert.strictEqual(failed.error.code, "IO_ERROR");
    assert.strictEqual(failed.error.details.reason, "index-write-failed");
    assert.strictEqual(failed.error.details.field, "skills.json");
    assert.ok(!h.exists(h.skillDir(ud, "skill-x")), "M8: the folder was renamed back out of skills/");
    assert.ok(
      h.exists(path.join(quarantineSkill, h.SKILL_FILE)),
      "M8: the skill is back in the quarantine"
    );
    assert.strictEqual(
      h.hashFile(h.indexFile(ud)),
      indexHashBefore,
      "M8: the index is unchanged (byte for byte)"
    );
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), ["other-skill"]);

    // The job stays usable: a retry with a healthy store installs the skill.
    const retry = await installer.commit({ jobId: "job-ix", enable: false });
    assert.strictEqual(retry.ok, true, JSON.stringify(retry));
    assert.deepStrictEqual(retry.data, { slug: "skill-x", enabled: false });
    assert.ok(h.exists(path.join(h.skillDir(ud, "skill-x"), h.SKILL_FILE)));
    assert.strictEqual(h.readIndexEntries(ud)["skill-x"].enabled, false, "no auto-enable (M8)");
    ok("commit index-write failure → reverse rename, IO_ERROR, index unchanged, retryable");
  }

  // 8. importFolder(): NO_SKILL_MD, name ≠ slug, symlink → INVALID_PATH
  {
    const ud = h.tmpUserData();

    const withoutMarkdown = await installer.importFolder({
      userDataPath: ud,
      folderPath: makeFolder({ markdown: false, files: { "notes.txt": "hi\n" } }),
      jobId: "job-imp-nomd",
    });
    assert.strictEqual(withoutMarkdown.ok, false);
    assert.strictEqual(withoutMarkdown.error.code, "NO_SKILL_MD");
    assert.ok(!h.exists(h.quarantineJobDir(ud, "job-imp-nomd")), "a refused import leaves no quarantine");

    const nameMismatch = await installer.importFolder({
      userDataPath: ud,
      folderPath: makeFolder({ markdown: h.skillMarkdown({ name: "Different Name" }) }),
      jobId: "job-imp-mismatch",
    });
    assert.strictEqual(nameMismatch.ok, true, JSON.stringify(nameMismatch));
    assert.strictEqual(nameMismatch.data.candidate.valid, false, "A14: name ≠ slug is invalid");
    assert.strictEqual(nameMismatch.data.candidate.slug, "different-name");
    const mismatch = nameMismatch.data.candidate.errors.find((item) => item.code === "NAME_MISMATCH");
    assert.ok(mismatch, `NAME_MISMATCH expected: ${JSON.stringify(nameMismatch.data.candidate.errors)}`);
    assert.strictEqual(mismatch.field, "name");
    assert.strictEqual(mismatch.value, "Different Name");
    assert.strictEqual(mismatch.expected, "different-name");
    assert.ok(!h.exists(h.skillsDir(ud)), "an invalid candidate writes nothing to skills/");

    const refusedCommit = await installer.commit({ jobId: "job-imp-mismatch", enable: true });
    assert.strictEqual(refusedCommit.ok, false);
    assert.strictEqual(refusedCommit.error.code, "NAME_MISMATCH");
    assert.strictEqual(refusedCommit.error.details.reason, "invalid-candidate");
    assert.ok(!h.exists(h.skillsDir(ud)), "an invalid candidate is never committed");
    await installer.cancel("job-imp-mismatch");

    // A symlink inside the imported folder (A14 / M10).
    const linked = makeFolder({ slug: "skill-link" });
    const linkPath = path.join(linked, "link.txt");
    let symlinkReady = false;
    try {
      fs.symlinkSync(path.join(linked, h.SKILL_FILE), linkPath);
      symlinkReady = true;
    } catch {
      symlinkReady = false;
    }
    if (!symlinkReady) {
      skip("importFolder symlink → INVALID_PATH", "this platform/filesystem refused to create a symlink");
    } else {
      const withLink = await installer.importFolder({
        userDataPath: ud,
        folderPath: linked,
        jobId: "job-imp-link",
      });
      assert.strictEqual(withLink.ok, false, "a symlink inside the folder must be refused");
      assert.strictEqual(withLink.error.code, "INVALID_PATH");
      assert.strictEqual(withLink.error.details.field, "path");
      assert.match(String(withLink.error.details.value), /link\.txt/);
      assert.ok(!h.exists(h.quarantineJobDir(ud, "job-imp-link")), "no quarantine for a refused import");
      assert.ok(!h.exists(h.skillsDir(ud)), "no skills/ write for a refused import");
    }

    // No folder selected: the dialog answers "cancelled" (stubbed main dialog).
    const noFolder = await installer.importFolder({ userDataPath: ud, jobId: "job-imp-dialog" });
    assert.strictEqual(noFolder.ok, false);
    assert.strictEqual(noFolder.error.code, "CANCELLED");
    ok("importFolder: NO_SKILL_MD, name≠slug invalid, symlink → INVALID_PATH");
  }

  // 9. importFolder happy path + previewFile (2 MB cap, `..` refusal)
  {
    const ud = h.tmpUserData();
    const folder = makeFolder({
      slug: "skill-imp",
      files: {
        "notes.md": "first line\nsecond line\n",
        "big.bin": "z".repeat(MAX_FILE_BYTES + 1),
      },
    });

    const imported = await installer.importFolder({
      userDataPath: ud,
      folderPath: folder,
      jobId: "job-imp-ok",
    });
    assert.strictEqual(imported.ok, true, JSON.stringify(imported));
    assert.strictEqual(imported.data.candidate.slug, "skill-imp");
    assert.strictEqual(imported.data.candidate.valid, true);
    assert.ok(
      h.exists(path.join(h.quarantineJobDir(ud, "job-imp-ok"), "skill-imp", h.SKILL_FILE)),
      "the imported folder is copied into the quarantine"
    );
    assert.ok(!h.exists(h.skillsDir(ud)), "import does not write into skills/");
    assert.strictEqual(h.readIndexJson(ud), null);

    const notes = await installer.previewFile({ jobId: "job-imp-ok", relPath: "notes.md" });
    assert.strictEqual(notes.ok, true, JSON.stringify(notes));
    assert.strictEqual(notes.data.text, fs.readFileSync(path.join(folder, "notes.md"), "utf8"));
    assert.strictEqual(notes.data.truncated, false, "previewFile never truncates (full text up to 2 MB)");
    assert.strictEqual(notes.data.totalChars, notes.data.text.length);

    const tooBig = await installer.previewFile({ jobId: "job-imp-ok", relPath: "big.bin" });
    assert.strictEqual(tooBig.ok, false);
    assert.strictEqual(tooBig.error.code, "TOO_BIG");
    assert.strictEqual(tooBig.error.details.field, "relPath");
    assert.strictEqual(tooBig.error.details.expected, MAX_FILE_BYTES);

    const escape = await installer.previewFile({ jobId: "job-imp-ok", relPath: "../SKILL.md" });
    assert.strictEqual(escape.ok, false);
    assert.strictEqual(escape.error.code, "INVALID_PATH");

    const missing = await installer.previewFile({ jobId: "job-imp-ok", relPath: "nope.md" });
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.error.code, "NOT_FOUND");

    const unknownJob = await installer.previewFile({ jobId: "job-unknown", relPath: "notes.md" });
    assert.strictEqual(unknownJob.ok, false);
    assert.strictEqual(unknownJob.error.code, "NOT_FOUND");
    assert.strictEqual(unknownJob.error.details.reason, "unknown-job");

    await installer.cancel("job-imp-ok");
    ok("importFolder copies to quarantine; previewFile full text, TOO_BIG > 2 MB, `..` → INVALID_PATH");
  }

  // 10. sweep(): 24 h quarantine/trash hygiene, one log line per removal
  if (!GIT_SHIM_SUPPORTED) {
    skip("sweep()", "the fake git shim needs /bin/sh");
  } else {
    const ud = h.tmpUserData();
    const oldQuarantine = h.quarantineJobDir(ud, "old-job");
    const oldTrash = path.join(h.trashRoot(ud), "old-skill-1");
    const freshQuarantine = h.quarantineJobDir(ud, "fresh-job");
    for (const dir of [oldQuarantine, oldTrash, freshQuarantine]) {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, "marker.txt"), "x\n", "utf8");
    }
    const dayAndHour = 25 * 60 * 60 * 1000;
    ageMs(oldQuarantine, dayAndHour);
    ageMs(oldTrash, dayAndHour);

    const logs = [];
    const swept = await installer.sweep({ userDataPath: ud, log: (line) => logs.push(line) });
    assert.strictEqual(swept.ok, true, JSON.stringify(swept));
    assert.deepStrictEqual(swept.data.removed.sort(), [oldQuarantine, oldTrash].sort());
    assert.ok(swept.data.kept.includes(freshQuarantine), "a fresh quarantine folder is kept");
    assert.deepStrictEqual(swept.data.failed, []);
    assert.strictEqual(logs.length, 2, "one log line per removed folder");
    assert.ok(logs.every((line) => line.includes("[skills] sweep")), `log lines: ${logs.join(" | ")}`);
    assert.ok(!h.exists(oldQuarantine) && !h.exists(oldTrash), "old folders are gone");
    assert.ok(h.exists(freshQuarantine), "the fresh folder survives");

    // A quarantine folder a live job still owns is never swept (M8).
    const live = await withFakeGit({ source: makeRepo({ slug: "skill-live" }) }, () =>
      installer.prepare({ userDataPath: ud, url: gitUrl("skill-live"), jobId: "job-live" })
    );
    assert.strictEqual(live.ok, true, JSON.stringify(live));
    ageMs(h.quarantineJobDir(ud, "job-live"), dayAndHour);
    const secondSweep = await installer.sweep({ userDataPath: ud, log: () => {} });
    assert.strictEqual(secondSweep.ok, true);
    assert.ok(
      !secondSweep.data.removed.includes(h.quarantineJobDir(ud, "job-live")),
      "a live job keeps its quarantine"
    );
    assert.ok(secondSweep.data.kept.includes(h.quarantineJobDir(ud, "job-live")));
    await installer.cancel("job-live");
    ok("sweep() removes > 24 h quarantine/trash folders, keeps fresh and live ones");
  }

  console.log(
    `\nskills/install: ${pass.count} tests passed${pass.skipped ? `, ${pass.skipped} skipped` : ""}`
  );
})().catch((error) => {
  console.error("\nskills/install test failed:", error);
  process.exit(1);
});
