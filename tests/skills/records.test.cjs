/**
 * Index-record unit tests (spec M5 / M7, A41).
 *
 * Covered:
 *   • `skills:addToIndex` creates the index record WITH the current hash of the
 *     skill: `skillsCore.hashContent` over `<userData>/skills/<slug>/SKILL.md`
 *     (one file, one read) plus `lastCheckedAt` = now — so `skillsSignature`
 *     (M4) moves the moment a folder is adopted, instead of waiting for the
 *     first reconcile (A41);
 *   • that read is the whole footprint: no other path inside the skill folder
 *     is opened or stat'ed, `skills/` is never listed (no tree walk), the index
 *     is the only other file read, and the folder is neither copied, nor
 *     renamed, nor modified (entry names, mtimes and bytes compared);
 *   • an existing record is re-hashed from the SKILL.md that is on disk NOW —
 *     the stored `contentHash` is never trusted — while `enabled` is not
 *     toggled and `installKind` / `sourceUrl` / `subpath` / `installedAt` keep
 *     their values;
 *   • `skills:removeRecord` drops one record only — the folder stays on disk,
 *     no trash/backup folder appears, nothing is renamed.
 */

const assert = require("assert");
const fs = require("fs");
const path = require("path");

const h = require("./harness.cjs");

/** The real `skillsCore`: `hashContent` is the single hash definition (M1/D7). */
const core = h.loadSkills().core;

const pass = { count: 0 };

function ok(name) {
  pass.count += 1;
  console.log(`  ok ${pass.count} - ${name}`);
}

const SLUG = "orphan-skill";
const KEPT = "keep-me";
const HASH = "c".repeat(64);
const CHECKED_AT = "2026-02-03T04:05:06.000Z";

/** A canonical ISO-8601 UTC timestamp (`2026-11-05T09:30:00.000Z`). */
function isIsoTimestamp(value) {
  if (typeof value !== "string") return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  return Number.isFinite(Date.parse(value));
}

/**
 * Record every file-system touch the handler makes, in three buckets:
 *
 *   • `reads` — a path opened for reading (content APIs, and `open*` with an
 *     `r…` flag or no flag at all; a write-mode open is `skills.json` being
 *     saved and is deliberately not counted as a read);
 *   • `walks` — a directory listing (`readdir*` / `opendir*`) — a tree walk;
 *   • `stats` — `stat` / `lstat`.
 *
 * A41 is a negative contract ("exactly one read of SKILL.md, nothing else"), and
 * a trace is the only way to check a negative.
 */
function traceReads() {
  const reads = [];
  const walks = [];
  const stats = [];
  const undo = [];

  const note = (bucket, via, target) => {
    if (typeof target === "string") bucket.push({ path: path.resolve(target), via });
  };

  /** Patch `<target>[key]` so every call lands in `bucket` (unless `skip`). */
  const watch = (bucket, via, target, key, skip) => {
    undo.push(
      h.patch(target, key, (original) => (...args) => {
        if (typeof skip !== "function" || !skip(args)) note(bucket, via, args[0]);
        return original(...args);
      })
    );
  };

  // Content reads.
  watch(reads, "readFileSync", fs, "readFileSync");
  watch(reads, "readFile", fs, "readFile");
  watch(reads, "promises.readFile", fs.promises, "readFile");
  watch(reads, "openSync", fs, "openSync", ([, flags]) => isWriteFlags(flags));
  watch(reads, "promises.open", fs.promises, "open", ([, flags]) => isWriteFlags(flags));

  // Directory listings — walking a tree.
  watch(walks, "readdirSync", fs, "readdirSync");
  watch(walks, "readdir", fs, "readdir");
  watch(walks, "promises.readdir", fs.promises, "readdir");
  watch(walks, "opendirSync", fs, "opendirSync");
  watch(walks, "promises.opendir", fs.promises, "opendir");

  // `stat` / `lstat`: the existence check on the folder and the size guard on
  // SKILL.md are allowed; nothing deeper may be touched.
  watch(stats, "statSync", fs, "statSync");
  watch(stats, "lstatSync", fs, "lstatSync");
  watch(stats, "promises.stat", fs.promises, "stat");
  watch(stats, "promises.lstat", fs.promises, "lstat");

  return {
    reads,
    walks,
    stats,
    restore() {
      while (undo.length) undo.pop()();
    },
  };
}

/** `openSync(file, "w")` — a write, not a read. No flags at all means `"r"`. */
function isWriteFlags(flags) {
  return typeof flags === "string" && !flags.startsWith("r");
}

/** Everything an "adopt the folder" operation must not change. */
function snapshotFolder(ud, slug) {
  const dir = h.skillDir(ud, slug);
  const stat = fs.statSync(dir);
  const file = path.join(dir, h.SKILL_FILE);
  return {
    entries: h.listNames(dir),
    dirMtimeMs: stat.mtimeMs,
    fileMtimeMs: fs.statSync(file).mtimeMs,
    fileHash: h.hashFile(file),
  };
}

/**
 * A41 in one place: the handler's only access to the skill itself is exactly
 * ONE read of `<slug>/SKILL.md` — that read is the hash input. Nothing else
 * inside the folder is opened or stat'ed, `skills/` is never listed (no tree
 * walk), and `skills.json` is the only other file read.
 */
function assertSingleSkillMdRead(trace, ud, slug) {
  const dir = path.resolve(h.skillDir(ud, slug));
  const folderPrefix = `${dir}${path.sep}`;
  const skillFile = path.join(dir, h.SKILL_FILE);
  const skillsRoot = path.resolve(h.skillsDir(ud));
  const skillsRootPrefix = `${skillsRoot}${path.sep}`;
  const dump = () =>
    trace.reads.map((item) => `${item.via}:${item.path}`).join(", ") || "<no reads>";

  assert.deepStrictEqual(
    trace.reads.filter((item) => item.path.startsWith(folderPrefix) && item.path !== skillFile),
    [],
    `A41: no other path inside the skill folder is opened (${dump()})`
  );

  const skillMdReads = trace.reads.filter((item) => item.path === skillFile);
  assert.strictEqual(
    skillMdReads.length,
    1,
    `A41: SKILL.md is read exactly once — that single read is the hash input (${dump()})`
  );

  const filesReadUnderSkills = Array.from(
    new Set(trace.reads.map((item) => item.path).filter((file) => file.startsWith(skillsRootPrefix)))
  ).sort();
  assert.deepStrictEqual(
    filesReadUnderSkills,
    [path.resolve(h.indexFile(ud)), skillFile].sort(),
    `A41: the only files read under skills/ are skills.json and this SKILL.md (${dump()})`
  );

  assert.deepStrictEqual(
    trace.walks.filter((item) => item.path === skillsRoot || item.path.startsWith(skillsRootPrefix)),
    [],
    "A41: skills/ is never listed — the folder tree is not walked"
  );

  const folderStats = trace.stats.filter((item) => item.path === dir || item.path.startsWith(folderPrefix));
  assert.deepStrictEqual(
    folderStats.filter((item) => item.path !== dir && item.path !== skillFile),
    [],
    "A41: no path inside the folder is stat'ed except SKILL.md"
  );
  assert.ok(
    folderStats.some((item) => item.path === dir),
    "the folder itself is stat'ed — that is the existence check, not a walk"
  );
  assert.ok(
    folderStats.filter((item) => item.path === skillFile).length <= 1,
    "SKILL.md is stat'ed at most once (size guard) before it is read"
  );
}

(async () => {
  // 1. addToIndex writes the record with the hash of the SKILL.md that is on
  //    disk: one read of that file, no copy, no walk
  {
    const ud = h.tmpUserData();
    const service = h.openService(ud);
    const written = h.writeSkill(ud, SLUG, { body: "# Orphan\n\nAlready on disk.\n" });
    const skillFile = path.resolve(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE));

    // The one hash definition (M1): sha256 over the TRIMMED text of SKILL.md.
    const expectedHash = core.hashContent(written.text);
    assert.strictEqual(
      expectedHash,
      h.sha256(written.text.trim()),
      "the oracle is sha256 of the trimmed SKILL.md text"
    );

    const before = snapshotFolder(ud, SLUG);
    assert.strictEqual(h.readIndexJson(ud), null, "no index yet");

    const trace = traceReads();
    let result;
    let finishedAt = 0;
    const startedAt = Date.now();
    try {
      result = await h.call("skills:addToIndex", h.event(1), { slug: SLUG });
    } finally {
      finishedAt = Date.now();
      trace.restore();
    }

    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(result.data.slug, SLUG);
    const entry = result.data.entry;
    assert.ok(entry && typeof entry === "object", "the handler returns the new record");

    // The exact shape of a fresh record: nothing else sneaks in.
    const { lastCheckedAt, ...shape } = entry;
    assert.deepStrictEqual(
      shape,
      {
        enabled: true,
        sourceUrl: "",
        subpath: "",
        contentHash: expectedHash,
        installKind: null,
      },
      "A41: a fresh record is enabled, has no source/install kind and carries the current hash"
    );
    assert.match(entry.contentHash, /^[0-9a-f]{64}$/, "contentHash is a sha256 hex");

    // Same function the reconcile compares against — not a second hash dialect.
    assert.strictEqual(
      entry.contentHash,
      core.hashContent(fs.readFileSync(skillFile, "utf8")),
      "A41: contentHash === skillsCore.hashContent(the SKILL.md that is on disk)"
    );

    assert.ok(
      isIsoTimestamp(lastCheckedAt),
      `A41: lastCheckedAt is an ISO timestamp, got ${JSON.stringify(lastCheckedAt)}`
    );
    const checkedMs = Date.parse(lastCheckedAt);
    assert.ok(
      checkedMs >= startedAt - 1000 && checkedMs <= finishedAt + 1000,
      `lastCheckedAt is the moment of the call (${lastCheckedAt} vs ${startedAt}..${finishedAt})`
    );

    assert.strictEqual(h.readIndexJson(ud).version, 2, "the record lands in a v2 index (M5)");
    const onDisk = h.readIndexEntries(ud);
    assert.deepStrictEqual(Object.keys(onDisk), [SLUG], "the record landed in skills.json");
    assert.deepStrictEqual(onDisk[SLUG], entry, "the returned record is the stored one");

    // Read: exactly one, of SKILL.md; nothing else inside the folder, no walk.
    assertSingleSkillMdRead(trace, ud, SLUG);

    // Not copied: the folder is byte-identical, untouched and not duplicated.
    assert.deepStrictEqual(snapshotFolder(ud, SLUG), before, "the folder is untouched (names, mtimes, bytes)");
    assert.deepStrictEqual(
      h.listNames(h.skillsDir(ud)).sort(),
      [SLUG, "skills.json"].sort(),
      "nothing is copied next to the folder"
    );
    assert.deepStrictEqual(h.listNames(h.backupRoot(ud)), [], "no backup copy is made");
    assert.ok(!h.exists(h.trashRoot(ud)), "no trash folder is created");

    service.dispose();
    ok("addToIndex writes the current contentHash — one read of SKILL.md, no copy, no walk");
  }

  // 2. an existing record is RE-HASHED from the SKILL.md that is on disk now —
  //    the stored contentHash is not trusted, `enabled` is not toggled
  {
    const ud = h.tmpUserData();
    const service = h.openService(ud);
    const skillFile = path.resolve(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE));

    // The record was written while SKILL.md still had `oldText`…
    const oldText = h.skillMarkdown({ name: SLUG, body: "# Orphan\n\nOld body.\n" });
    h.writeSkill(ud, SLUG, { text: oldText });
    const staleHash = core.hashContent(oldText);
    const existing = h.indexEntry({
      enabled: false,
      contentHash: staleHash,
      lastCheckedAt: CHECKED_AT,
      installKind: "folder",
      sourceUrl: "git@example.invalid:acme/orphan-skill.git",
    });
    h.writeIndex(ud, { [SLUG]: existing });

    // …and SKILL.md was edited on disk afterwards: the index is stale.
    const newText = `${oldText}\nAn edit that happened after the record was written.\n`;
    fs.writeFileSync(skillFile, newText, "utf8");
    const expectedHash = core.hashContent(newText);
    assert.notStrictEqual(expectedHash, staleHash, "the fixture really does change the hash");

    const before = snapshotFolder(ud, SLUG);

    const trace = traceReads();
    let result;
    let finishedAt = 0;
    const startedAt = Date.now();
    try {
      result = await h.call("skills:addToIndex", h.event(1), { slug: SLUG });
    } finally {
      finishedAt = Date.now();
      trace.restore();
    }

    assert.strictEqual(result.ok, true, JSON.stringify(result));
    const entry = result.data.entry;

    assert.strictEqual(
      entry.contentHash,
      expectedHash,
      "A41: contentHash is recomputed from the SKILL.md that is on disk now"
    );
    assert.notStrictEqual(entry.contentHash, staleHash, "A41: the stored hash is NOT copied over");
    assert.strictEqual(
      entry.contentHash,
      core.hashContent(fs.readFileSync(skillFile, "utf8")),
      "…and it is the same skillsCore.hashContent the reconcile compares against"
    );

    assert.strictEqual(entry.enabled, false, "addToIndex never flips `enabled`");
    assert.strictEqual(entry.installKind, "folder", "installKind is preserved");
    assert.strictEqual(
      entry.sourceUrl,
      "git@example.invalid:acme/orphan-skill.git",
      "sourceUrl is preserved"
    );
    assert.strictEqual(entry.subpath, existing.subpath, "subpath is preserved");
    assert.strictEqual(entry.installedAt, existing.installedAt, "installedAt is preserved");

    assert.ok(
      isIsoTimestamp(entry.lastCheckedAt),
      `lastCheckedAt is an ISO timestamp, got ${JSON.stringify(entry.lastCheckedAt)}`
    );
    assert.notStrictEqual(entry.lastCheckedAt, CHECKED_AT, "lastCheckedAt is refreshed with the hash");
    const checkedMs = Date.parse(entry.lastCheckedAt);
    assert.ok(
      checkedMs >= startedAt - 1000 && checkedMs <= finishedAt + 1000,
      `lastCheckedAt is the moment of the call (${entry.lastCheckedAt} vs ${startedAt}..${finishedAt})`
    );

    assert.deepStrictEqual(h.readIndexEntries(ud)[SLUG], entry, "the returned record is the stored one");

    // The recomputed hash costs exactly one read of SKILL.md — and still no walk.
    assertSingleSkillMdRead(trace, ud, SLUG);

    assert.deepStrictEqual(snapshotFolder(ud, SLUG), before, "the folder is untouched (names, mtimes, bytes)");
    assert.deepStrictEqual(h.listNames(h.backupRoot(ud)), [], "no backup copy is made");
    assert.ok(!h.exists(h.trashRoot(ud)), "no trash folder is created");

    service.dispose();
    ok("addToIndex re-hashes the existing record from SKILL.md, enabled untouched");
  }

  // 3. addToIndex guards: missing folder → NOT_FOUND, bad slug → INVALID_SLUG
  {
    const ud = h.tmpUserData();
    const service = h.openService(ud);
    h.writeSkill(ud, KEPT);

    const missing = await h.call("skills:addToIndex", h.event(1), { slug: "no-such-folder" });
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.error.code, "NOT_FOUND");
    assert.strictEqual(missing.error.details.reason, "folder-missing");
    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), [], "no record for a missing folder");

    const invalid = await h.call("skills:addToIndex", h.event(1), { slug: "Not A Slug" });
    assert.strictEqual(invalid.ok, false);
    assert.strictEqual(invalid.error.code, "INVALID_SLUG");

    const empty = await h.call("skills:addToIndex", h.event(1), {});
    assert.strictEqual(empty.ok, false);
    assert.strictEqual(empty.error.code, "INVALID_SLUG");

    service.dispose();
    ok("addToIndex guards: NOT_FOUND (folder-missing) / INVALID_SLUG");
  }

  // 4. removeRecord drops the record only — the folder stays
  {
    const ud = h.tmpUserData();
    const service = h.openService(ud);
    h.writeSkill(ud, SLUG);
    h.writeIndex(ud, {
      [SLUG]: h.indexEntry({ contentHash: HASH }),
      [KEPT]: h.indexEntry({ enabled: false }),
    });
    const before = snapshotFolder(ud, SLUG);

    const result = await h.call("skills:removeRecord", h.event(1), { slug: SLUG });
    assert.strictEqual(result.ok, true, JSON.stringify(result));
    assert.strictEqual(result.data.slug, SLUG);
    assert.strictEqual(result.data.removed, true);

    assert.deepStrictEqual(Object.keys(h.readIndexEntries(ud)), [KEPT], "only the record is gone");
    assert.strictEqual(h.readIndexEntries(ud)[KEPT].enabled, false, "the other record is intact");
    assert.ok(h.exists(h.skillDir(ud, SLUG)), "the skill folder stays on disk");
    assert.deepStrictEqual(snapshotFolder(ud, SLUG), before, "the folder is untouched");
    assert.ok(!h.exists(h.trashRoot(ud)), "removeRecord moves nothing to the trash");
    assert.deepStrictEqual(h.listNames(h.backupRoot(ud)), [], "removeRecord makes no backup");

    // Removing again is a no-op, not an error.
    const again = await h.call("skills:removeRecord", h.event(1), { slug: SLUG });
    assert.strictEqual(again.ok, true);
    assert.strictEqual(again.data.removed, false, "a missing record reports removed:false");
    assert.ok(h.exists(path.join(h.skillDir(ud, SLUG), h.SKILL_FILE)), "the folder is still there");

    const invalid = await h.call("skills:removeRecord", h.event(1), { slug: "../etc" });
    assert.strictEqual(invalid.ok, false);
    assert.strictEqual(invalid.error.code, "INVALID_SLUG");

    service.dispose();
    ok("removeRecord drops only the record, the folder stays");
  }

  console.log(`\nskills/records: ${pass.count} tests passed`);
})().catch((error) => {
  console.error("\nskills/records test failed:", error);
  process.exit(1);
});
