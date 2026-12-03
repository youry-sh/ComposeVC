"use strict";

/**
 * tests/skills/index.test.cjs — unit tests for the skills index lifecycle
 * (`<userData>/skills/skills.json`) as implemented by
 * `electron/skills/skillsStore.cjs`. This file tests the INDEX, not the IPC
 * facade (`electron/skills/index.cjs`).
 *
 * Covers
 *   M5   v2 schema, v1 → v2 migration with `skills.json.bak-v1`, corrupt JSON →
 *        `skills.json.corrupt` + empty v2 + one notice per session, unknown
 *        version → read-only, reconcile (missing / hidden / changed).
 *   D4   version detection: missing / null / 1 / "1" → migrate; 2 / "2" → v2;
 *        everything else → read-only.
 *   D5   `getSnapshot()` shape.
 *   D7   `setSkillMeta` keeps `contentHash` / `lastCheckedAt` / `installKind`.
 *   A6   one `.bak-v1`, a second run does not migrate again.
 *   A7   version 99 → READ_ONLY, empty reconcile, file untouched (hash before/after).
 *   A8   reconcile never changes `enabled` or the entry set, and re-hashes only
 *        when the mtime moved.
 *   A42  read-only refuses mutations and never rewrites the index.
 *   A43  corrupt index → `.corrupt` (kept) + empty v2 + notice told exactly once.
 *
 * Run: node tests/skills/index.test.cjs
 * Every case works in its own `fs.mkdtempSync` folder — nothing is mocked.
 */

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const store = require("../../electron/skills/skillsStore.cjs");
const core = require("../../electron/skills/skillsCore.cjs");

const FIXTURES = path.join(__dirname, "fixtures");
/** Real P0 baseline of the v1 index (version:1, entries.unslop, 4 fields). */
const V1_INDEX = fs.readFileSync(path.join(FIXTURES, "skills-json.before.json"), "utf8");

/* ------------------------------------------------------------- helpers */

function makeUserData() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skills-index-"));
  fs.mkdirSync(path.join(dir, "skills"), { recursive: true });
  return dir;
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

function skillsRoot(dir) {
  return path.join(dir, "skills");
}

function metaFile(dir) {
  return path.join(skillsRoot(dir), "skills.json");
}

function readRawIndex(dir) {
  return fs.readFileSync(metaFile(dir), "utf8");
}

function writeRawIndex(dir, text) {
  fs.writeFileSync(metaFile(dir), text, "utf8");
}

function readIndexJson(dir) {
  return JSON.parse(readRawIndex(dir));
}

function sha256(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/** Create `<userData>/skills/<slug>/SKILL.md` with a parseable frontmatter. */
function writeSkill(dir, slug, options = {}) {
  const { name = slug, description = "Does one thing well." } = options;
  const skillDir = path.join(skillsRoot(dir), slug);
  fs.mkdirSync(skillDir, { recursive: true });
  const file = path.join(skillDir, "SKILL.md");
  fs.writeFileSync(file, `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name}\n\nBody text.\n`, "utf8");
  return { dir: skillDir, file };
}

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 3600 * 1000);
}

/** Freeze the mtimes of a skill folder and its SKILL.md (mtime is the trigger). */
function setMtime(skillDir, file, date) {
  fs.utimesSync(file, date, date);
  fs.utimesSync(skillDir, date, date);
}

function assertReadOnly(fn, label) {
  assert.throws(
    fn,
    (error) => {
      assert.equal(error.code, "READ_ONLY", `${label}: code must be READ_ONLY`);
      assert.equal(error.details && error.details.reason, "unknown-version", `${label}: details.reason`);
      return true;
    },
    label
  );
}

/* ------------------------------------------------------------ migration */

test("v1 → v2 migration: defaults merged, version 2 written, .bak-v1 is the original bytes", () => {
  const dir = makeUserData();
  try {
    writeRawIndex(dir, V1_INDEX);
    writeSkill(dir, "unslop");

    const meta = store.readMeta(dir);

    assert.equal(meta.version, 2, "readMeta reports v2");
    assert.equal(meta.readOnly, false);
    const entry = meta.entries.unslop;
    assert.equal(entry.enabled, true, "v1 enabled kept");
    assert.equal(entry.sourceUrl, "https://github.com/heydamir/unslop", "v1 sourceUrl kept");
    assert.equal(entry.subpath, "skills/unslop", "v1 subpath kept");
    assert.equal(entry.installedAt, "2026-11-05T01:47:27.231Z", "v1 installedAt kept");
    assert.equal(entry.contentHash, null, "v2 default contentHash");
    assert.equal(entry.lastCheckedAt, null, "v2 default lastCheckedAt");
    assert.equal(entry.installKind, null, "v2 default installKind");

    const onDisk = readIndexJson(dir);
    assert.equal(onDisk.version, 2, "on disk: version 2 (M5/D4)");
    assert.deepEqual(Object.keys(onDisk.entries), ["unslop"], "no entry invented");
    assert.deepEqual(Object.keys(onDisk.entries.unslop).sort(), [
      "contentHash",
      "enabled",
      "installKind",
      "installedAt",
      "lastCheckedAt",
      "sourceUrl",
      "subpath",
    ]);

    const backupPath = `${metaFile(dir)}.bak-v1`;
    assert.equal(fs.readFileSync(backupPath, "utf8"), V1_INDEX, ".bak-v1 holds the untouched v1 bytes");
    assert.ok(!fs.existsSync(metaFile(dir) + ".corrupt"), "no corrupt copy for a healthy v1 file");
  } finally {
    cleanup(dir);
  }
});

test("migration is idempotent: a second run does not migrate again", () => {
  const dir = makeUserData();
  try {
    writeRawIndex(dir, V1_INDEX);
    writeSkill(dir, "unslop");

    store.readMeta(dir);
    const indexAfterFirst = readRawIndex(dir);
    const backupPath = `${metaFile(dir)}.bak-v1`;
    const backupAfterFirst = fs.readFileSync(backupPath, "utf8");
    const backupMtimeAfterFirst = fs.statSync(backupPath).mtimeMs;

    const second = store.readMeta(dir);
    assert.equal(second.version, 2, "still v2");
    assert.equal(readRawIndex(dir), indexAfterFirst, "the index is not rewritten");
    assert.equal(fs.readFileSync(backupPath, "utf8"), backupAfterFirst, ".bak-v1 is not rewritten");
    assert.equal(fs.statSync(backupPath).mtimeMs, backupMtimeAfterFirst, ".bak-v1 is not even touched");
  } finally {
    cleanup(dir);
  }
});

test("an existing .bak-v1 is never overwritten (A6: created once)", () => {
  const dir = makeUserData();
  try {
    writeRawIndex(dir, V1_INDEX);
    const backupPath = `${metaFile(dir)}.bak-v1`;
    fs.writeFileSync(backupPath, "sentinel-from-an-earlier-session", "utf8");

    store.readMeta(dir);

    assert.equal(fs.readFileSync(backupPath, "utf8"), "sentinel-from-an-earlier-session");
    assert.equal(readIndexJson(dir).version, 2, "the migration itself still happened");
  } finally {
    cleanup(dir);
  }
});

test("reading a v2 index never rewrites it (byte and mtime stable)", () => {
  const dir = makeUserData();
  try {
    const raw = '{\n  "version": 2,\n  "entries": {\n    "demo": { "enabled": false }\n  }\n}\n';
    writeRawIndex(dir, raw);
    writeSkill(dir, "demo");
    const mtimeBefore = fs.statSync(metaFile(dir)).mtimeMs;

    const snap = store.getSnapshot(dir);
    store.readMeta(dir);

    assert.equal(readRawIndex(dir), raw, "v2 bytes untouched");
    assert.equal(fs.statSync(metaFile(dir)).mtimeMs, mtimeBefore, "v2 mtime untouched");
    assert.equal(snap.entries.demo.enabled, false);
    assert.ok(!fs.existsSync(`${metaFile(dir)}.bak-v1`), "no backup for a v2 file");
  } finally {
    cleanup(dir);
  }
});

test("version detection follows D4", () => {
  const cases = [
    { label: "missing", raw: '{"entries":{}}', migrated: true, readOnly: false },
    { label: "null", raw: '{"version":null,"entries":{}}', migrated: true, readOnly: false },
    { label: "1", raw: '{"version":1,"entries":{}}', migrated: true, readOnly: false },
    { label: '"1"', raw: '{"version":"1","entries":{}}', migrated: true, readOnly: false },
    { label: "2", raw: '{"version":2,"entries":{}}', migrated: false, readOnly: false },
    { label: '"2"', raw: '{"version":"2","entries":{}}', migrated: false, readOnly: false },
    { label: "3", raw: '{"version":3,"entries":{}}', migrated: false, readOnly: true },
    { label: "99", raw: '{"version":99,"entries":{}}', migrated: false, readOnly: true },
    { label: '"99"', raw: '{"version":"99","entries":{}}', migrated: false, readOnly: true },
    { label: "2.5", raw: '{"version":2.5,"entries":{}}', migrated: false, readOnly: true },
    { label: "true", raw: '{"version":true,"entries":{}}', migrated: false, readOnly: true },
    { label: "{}", raw: '{"version":{},"entries":{}}', migrated: false, readOnly: true },
    { label: '"v2"', raw: '{"version":"v2","entries":{}}', migrated: false, readOnly: true },
  ];

  for (const item of cases) {
    const dir = makeUserData();
    try {
      writeRawIndex(dir, item.raw);
      const meta = store.readMeta(dir);
      assert.equal(meta.readOnly, item.readOnly, `version ${item.label}: readOnly`);
      if (item.migrated) {
        assert.equal(meta.version, 2, `version ${item.label}: migrated to v2`);
        assert.equal(readIndexJson(dir).version, 2, `version ${item.label}: v2 on disk`);
        assert.ok(fs.existsSync(`${metaFile(dir)}.bak-v1`), `version ${item.label}: .bak-v1 created`);
      } else {
        assert.equal(fs.existsSync(`${metaFile(dir)}.bak-v1`), false, `version ${item.label}: no backup`);
        if (item.readOnly) {
          assert.equal(readRawIndex(dir), item.raw, `version ${item.label}: file untouched`);
        }
      }
    } finally {
      cleanup(dir);
    }
  }
});

/* ------------------------------------------------------------ read-only */

test("version 99 → read-only, empty reconcile, no write, mutations refused (A7/A42)", () => {
  for (const versionLiteral of ["99", '"99"']) {
    const dir = makeUserData();
    try {
      writeSkill(dir, "demo");
      writeSkill(dir, "orphan");
      const raw = `{"version":${versionLiteral},"entries":{"demo":{"enabled":false}}}`;
      writeRawIndex(dir, raw);
      const hashBefore = sha256(readRawIndex(dir));

      const snapshot = store.getSnapshot(dir);
      assert.equal(snapshot.readOnly, true, `${versionLiteral}: snapshot is read-only`);
      assert.equal(snapshot.readOnlyReason, "unknown-version", `${versionLiteral}: reason is unknown-version`);
      assert.equal(snapshot.version, 2, "the snapshot still reports the store version");
      assert.equal(snapshot.entries.demo.enabled, false, "entries stay readable");

      // `orphan` has no entry: a real reconcile pass would report it as hidden,
      // so an empty report proves reconcile did not run at all.
      assert.deepEqual(store.reconcile(snapshot, dir), { missing: [], hidden: [], changed: [] }, "reconcile is skipped");
      assert.deepEqual(store.reconcile(snapshot, skillsRoot(dir)), { missing: [], hidden: [], changed: [] });

      assertReadOnly(() => store.setEnabled(dir, "demo", true), "setEnabled");
      assertReadOnly(() => store.setSkillMeta(dir, "demo", { enabled: true }), "setSkillMeta");
      assertReadOnly(() => store.writeMeta(dir, { version: 2, entries: {} }), "writeMeta");
      assertReadOnly(() => store.removeSkill(dir, "demo"), "removeSkill");

      assert.equal(sha256(readRawIndex(dir)), hashBefore, `${versionLiteral}: file hash unchanged (A7)`);
      assert.equal(readRawIndex(dir), raw, "not even reformatted");
      assert.ok(!fs.existsSync(`${metaFile(dir)}.bak-v1`), "no backup written");
      assert.ok(fs.existsSync(path.join(skillsRoot(dir), "demo", "SKILL.md")), "the skill folder is untouched");
    } finally {
      cleanup(dir);
    }
  }
});

/* -------------------------------------------------------------- corrupt */

test("broken JSON → skills.json.corrupt kept, empty v2 created, notice told once (A43)", () => {
  const dir = makeUserData();
  try {
    writeSkill(dir, "demo");
    const broken = '{"version":2,"entries":{"demo":';
    writeRawIndex(dir, broken);

    const first = store.getSnapshot(dir);
    const corruptPath = `${metaFile(dir)}.corrupt`;

    assert.deepEqual(first.entries, {}, "recovered index is empty");
    assert.equal(first.version, 2, "recovered index is v2");
    assert.ok(first.notice, "the user is told once");
    assert.equal(first.notice.code, "index-corrupt");
    assert.equal(first.notice.archivedTo, corruptPath);
    assert.equal(fs.readFileSync(corruptPath, "utf8"), broken, "the damaged bytes are preserved, not deleted");
    assert.equal(readIndexJson(dir).version, 2, "a fresh v2 index exists");
    assert.deepEqual(readIndexJson(dir).entries, {});

    const second = store.getSnapshot(dir);
    assert.equal(second.notice, undefined, "the notice is not repeated in the same session");
    assert.ok(fs.existsSync(corruptPath), "the corrupt copy is still there");

    // …and a second corruption never destroys the first rescue copy.
    const brokenAgain = "{ still not json";
    writeRawIndex(dir, brokenAgain);
    const third = store.getSnapshot(dir);
    assert.ok(third.notice, "a new corruption is a new notice");
    assert.notEqual(third.notice.archivedTo, corruptPath, "the second copy gets its own name");
    assert.match(path.basename(third.notice.archivedTo), /^skills\.json\.corrupt\.\d+$/);
    assert.equal(fs.readFileSync(corruptPath, "utf8"), broken, "the first rescue copy is untouched");
    assert.equal(fs.readFileSync(third.notice.archivedTo, "utf8"), brokenAgain);
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------ reconcile */

test("reconcile reports missing/hidden/changed without touching enabled or the entry set (A8)", () => {
  const dir = makeUserData();
  try {
    const alpha = writeSkill(dir, "alpha", { description: "Alpha: current text." });
    const gamma = writeSkill(dir, "gamma", { description: "Gamma text." });
    const delta = writeSkill(dir, "delta", { description: "Delta text." });
    const epsilon = writeSkill(dir, "epsilon", { description: "Epsilon text." });

    // Freeze mtimes two hours in the past so the assertions do not race the clock.
    const twoHoursAgo = hoursAgo(2);
    for (const skill of [alpha, gamma, delta, epsilon]) setMtime(skill.dir, skill.file, twoHoursAgo);

    const wrongHash = "b".repeat(64);
    writeRawIndex(
      dir,
      JSON.stringify(
        {
          version: 2,
          entries: {
            // folder exists, SKILL.md changed, lastCheckedAt older than mtime → changed
            alpha: { enabled: false, contentHash: core.hashContent("stale alpha text"), lastCheckedAt: hoursAgo(3).toISOString() },
            // no folder → missing
            beta: { enabled: true, contentHash: null, lastCheckedAt: hoursAgo(3).toISOString() },
            // folder exists, mtime older than lastCheckedAt → must NOT be re-hashed
            delta: { enabled: true, contentHash: wrongHash, lastCheckedAt: hoursAgo(1).toISOString() },
            // first observation → adopt hash, not a "change"
            epsilon: { enabled: true, contentHash: null, lastCheckedAt: hoursAgo(3).toISOString() },
          },
        },
        null,
        2
      )
    );

    const snapshot = store.getSnapshot(dir);
    const checkedAtBefore = JSON.parse(readRawIndex(dir)).entries.alpha.lastCheckedAt;
    const report = store.reconcile(snapshot, dir);

    assert.deepEqual(report, { missing: ["beta"], hidden: ["gamma"], changed: ["alpha"] });

    const after = readIndexJson(dir);
    assert.deepEqual(Object.keys(after.entries).sort(), ["alpha", "beta", "delta", "epsilon"], "entry set unchanged");
    assert.ok(!("gamma" in after.entries), "a hidden folder is never auto-adopted");
    assert.equal(after.entries.alpha.enabled, false, "enabled is never changed");
    assert.equal(after.entries.beta.enabled, true);
    assert.equal(after.entries.alpha.contentHash, core.hashContent(fs.readFileSync(alpha.file, "utf8")), "changed hash updated");
    assert.equal(after.entries.delta.contentHash, wrongHash, "unchanged mtime → no re-hash");
    assert.equal(after.entries.beta.contentHash, null, "a missing folder keeps its entry as-is");
    assert.equal(after.entries.epsilon.contentHash, core.hashContent(fs.readFileSync(epsilon.file, "utf8")), "first hash adopted");
    assert.equal(
      after.entries.alpha.lastCheckedAt === checkedAtBefore,
      false,
      "lastCheckedAt of a re-hashed skill was refreshed"
    );

    // A second pass with no disk change must not report anything and must not write.
    const bytesAfterFirstPass = readRawIndex(dir);
    const secondReport = store.reconcile(store.getSnapshot(dir), dir);
    assert.deepEqual(secondReport, { missing: ["beta"], hidden: ["gamma"], changed: [] });
    assert.equal(readRawIndex(dir), bytesAfterFirstPass, "no write when nothing changed");

    // reconcile also accepts the skills root itself.
    assert.deepEqual(store.reconcile(store.getSnapshot(dir), skillsRoot(dir)), {
      missing: ["beta"],
      hidden: ["gamma"],
      changed: [],
    });
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------- snapshot */

test("getSnapshot returns the D5 shape", () => {
  const dir = makeUserData();
  try {
    const good = writeSkill(dir, "good", { description: "A good skill." });
    writeSkill(dir, "mismatch", { name: "other-name" });
    fs.mkdirSync(path.join(skillsRoot(dir), "no-skill-md"), { recursive: true });
    // Folders that cannot be addressed by the API are ignored entirely.
    fs.mkdirSync(path.join(skillsRoot(dir), "Not A Slug"), { recursive: true });
    writeRawIndex(dir, JSON.stringify({ version: 2, entries: { good: { enabled: false } } }));

    const snapshot = store.getSnapshot(dir);

    assert.equal(snapshot.version, 2);
    assert.equal(snapshot.readOnly, false);
    assert.equal(snapshot.root, skillsRoot(dir));
    assert.equal(typeof snapshot.entries, "object");
    assert.equal(snapshot.entries.good.enabled, false);
    assert.deepEqual(snapshot.skills.map((skill) => skill.slug).sort(), ["good", "mismatch", "no-skill-md"]);

    for (const skill of snapshot.skills) {
      assert.equal(typeof skill.slug, "string");
      assert.equal(typeof skill.name, "string");
      assert.equal(typeof skill.description, "string");
      assert.equal(typeof skill.enabled, "boolean");
      assert.equal(typeof skill.valid, "boolean");
      assert.ok(Array.isArray(skill.errors), `${skill.slug}: errors is an array`);
      assert.equal(typeof skill.frontmatter, "object");
      assert.ok(Array.isArray(skill.frontmatter.allowedTools));
      assert.equal(typeof skill.frontmatter.metadata, "object");
      assert.equal(skill.dir, path.join(skillsRoot(dir), skill.slug), "dir is absolute and inside the root");
    }

    const bySlug = Object.fromEntries(snapshot.skills.map((skill) => [skill.slug, skill]));
    assert.equal(bySlug.good.valid, true, "a well-formed skill is valid");
    assert.equal(bySlug.good.enabled, false, "enabled comes from the index");
    assert.equal(bySlug.good.dir, good.dir);
    assert.equal(bySlug.mismatch.valid, false, "name != slug is invalid");
    assert.equal(bySlug.mismatch.errors[0].code, "NAME_MISMATCH");
    assert.equal(bySlug["no-skill-md"].valid, false);
    assert.equal(bySlug["no-skill-md"].errors[0].code, "NO_SKILL_MD");
    assert.ok(!("readOnlyReason" in snapshot), "no readOnlyReason on a writable index");
  } finally {
    cleanup(dir);
  }
});

test("getSnapshot on an empty userData folder is an empty v2 snapshot", () => {
  const dir = makeUserData();
  try {
    const snapshot = store.getSnapshot(dir);
    assert.deepEqual(
      { version: snapshot.version, readOnly: snapshot.readOnly, entries: snapshot.entries, skills: snapshot.skills },
      { version: 2, readOnly: false, entries: {}, skills: [] }
    );
    assert.equal(fs.existsSync(metaFile(dir)), false, "reading does not create the index");
  } finally {
    cleanup(dir);
  }
});

/* ------------------------------------------------------------- D7 fields */

test("setSkillMeta keeps the v2 fields and the real version (D7)", () => {
  const dir = makeUserData();
  try {
    writeSkill(dir, "demo");
    const checkedAt = "2026-11-05T10:00:00.000Z";
    const hash = core.hashContent("# demo\n");

    store.setSkillMeta(dir, "demo", { enabled: true, contentHash: hash, lastCheckedAt: checkedAt, installKind: "git" });
    let entry = readIndexJson(dir).entries.demo;
    assert.equal(entry.contentHash, hash);
    assert.equal(entry.lastCheckedAt, checkedAt);
    assert.equal(entry.installKind, "git");
    assert.equal(readIndexJson(dir).version, 2, "the index keeps version 2");

    // A patch that does not mention the v2 fields must not drop them.
    store.setSkillMeta(dir, "demo", { enabled: false });
    entry = readIndexJson(dir).entries.demo;
    assert.equal(entry.enabled, false);
    assert.equal(entry.contentHash, hash, "contentHash survived an unrelated patch");
    assert.equal(entry.lastCheckedAt, checkedAt, "lastCheckedAt survived an unrelated patch");
    assert.equal(entry.installKind, "git", "installKind survived an unrelated patch");

    // Impossible values are normalized away instead of being persisted.
    store.setSkillMeta(dir, "demo", { contentHash: "not-a-hash", installKind: "zip", lastCheckedAt: "yesterday" });
    entry = readIndexJson(dir).entries.demo;
    assert.equal(entry.contentHash, null);
    assert.equal(entry.installKind, null, "only git/folder are meaningful");
    assert.equal(entry.lastCheckedAt, null);

    const meta = store.readMeta(dir);
    assert.equal(meta.version, 2, "readMeta reports the real version, not a hardcoded 1");
  } finally {
    cleanup(dir);
  }
});
