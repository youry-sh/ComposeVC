"use strict";

/**
 * tests/skills/signature.test.cjs — the skills prompt-cache signature (A5/M4).
 *
 * `skillsSignature(userDataPath)` in `electron/agent/context.cjs` is the key
 * `buildSystemPrompt` mixes into its cache key. It must change exactly when the
 * *prompt-relevant* skills state changes:
 *
 *   M4a contentHash — an edited SKILL.md (indexed hash or, without an index hash,
 *                     the file content itself) rotates the key;
 *   M4b enabled     — toggling a skill rotates the key;
 *   M4d noise       — `skills.json` mtime, a byte-identical rewrite of the index
 *                     and the record order inside the index do NOT rotate it.
 *
 * Everything runs against the real `skillsStore` on an
 * `fs.mkdtemp` "userData" folder (see ./harness.cjs): no network, no real
 * profile, no stubbed store. Only `skillsSignature` is exercised from
 * `context.cjs`; the prompt builder itself is out of scope here.
 *
 * Run: node tests/skills/signature.test.cjs
 */

const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test, after } = require("node:test");

const h = require("./harness.cjs");

// Real store modules (the same instances `context.cjs` talks to: both are loaded
// from `<PROJECT_ROOT>/electron`, so Node's module cache hands out one copy).
h.loadSkills();
const { skillsSignature } = require("../../electron/agent/context.cjs");

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);
const SHA1_RE = /^[0-9a-f]{40}$/;

/** Every tmp "userData" folder made by this file, removed once the run ends. */
const created = [];
after(() => {
  for (const dir of created) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort: a leaked tmp folder must not fail the suite */
    }
  }
});

/**
 * One tmp profile: `<slug>/SKILL.md` on disk + `skills/skills.json`.
 *
 * @param {object} [options]
 * @param {string[]} [options.slugs]       folders to create (default alpha, beta)
 * @param {string[]} [options.entryOrder]  key order inside `entries`
 * @param {Record<string, string|null>} [options.hashes] contentHash per slug
 * @param {Record<string, boolean>} [options.enabled]    enabled per slug
 * @returns {string} the tmp userData path
 */
function profile(options = {}) {
  const ud = h.tmpUserData();
  created.push(ud);

  const slugs = options.slugs || ["alpha", "beta"];
  for (const slug of slugs) h.writeSkill(ud, slug);

  const order = options.entryOrder || slugs;
  const hashes = options.hashes || {};
  const enabled = options.enabled || {};
  const entries = {};
  for (const slug of order) {
    entries[slug] = h.indexEntry({
      // `undefined` => the default indexed hash; an explicit `null` means
      // "never hashed yet" and makes the file content the source of truth.
      contentHash: hashes[slug] === undefined ? HASH_A : hashes[slug],
      enabled: enabled[slug] !== false,
    });
  }
  h.writeIndex(ud, entries);

  return ud;
}

/* ------------------------------------------------------------ 0. shape */

test("M4: the signature is a deterministic sha1 of the prompt-relevant state", () => {
  const ud = profile();

  const first = skillsSignature(ud);
  const second = skillsSignature(ud);

  assert.match(first, SHA1_RE, `expected a sha1 hex digest, got: ${first}`);
  assert.equal(first, second, "two reads of an unchanged profile agree");
});

test("M4: no userDataPath is answered without touching the disk", () => {
  assert.equal(skillsSignature(""), "none");
  assert.equal(skillsSignature(undefined), "none");
  assert.equal(skillsSignature(null), "none");
});

/* -------------------------------------------------------- 1. contentHash */

test("M4a: a different indexed contentHash rotates the signature", () => {
  const before = profile({ hashes: { alpha: HASH_A } });
  const afterHash = profile({ hashes: { alpha: HASH_B } });

  assert.notEqual(
    skillsSignature(before),
    skillsSignature(afterHash),
    "the index contentHash is part of the key"
  );
});

test("M4a: without an indexed hash the SKILL.md content drives the signature", () => {
  const ud = profile({ hashes: { alpha: null, beta: null } });
  const before = skillsSignature(ud);
  assert.match(before, SHA1_RE);

  const file = path.join(h.skillDir(ud, "alpha"), h.SKILL_FILE);
  fs.writeFileSync(
    file,
    h.skillMarkdown({ name: "alpha", body: "# alpha v2\n\nFresh body.\n" }),
    "utf8"
  );
  const edited = skillsSignature(ud);
  assert.notEqual(before, edited, "an edited SKILL.md rotates the key");

  // Writing the very same bytes back is not a change.
  fs.writeFileSync(
    file,
    h.skillMarkdown({ name: "alpha", body: "# alpha v2\n\nFresh body.\n" }),
    "utf8"
  );
  assert.equal(skillsSignature(ud), edited, "identical content, identical key");
});

/* ------------------------------------------------------------ 2. enabled */

test("M4b: toggling a skill rotates the signature", () => {
  const on = profile({ enabled: { alpha: true } });
  const off = profile({ enabled: { alpha: false } });

  assert.notEqual(skillsSignature(on), skillsSignature(off), "enabled is part of the key");
});

test("M4b: toggling another skill is a different change, not a collision", () => {
  const alphaOff = profile({ enabled: { alpha: false } });
  const betaOff = profile({ enabled: { beta: false } });

  assert.notEqual(
    skillsSignature(alphaOff),
    skillsSignature(betaOff),
    "the flag is tied to its slug"
  );
});

/* -------------------------------------------------------------- 4. noise */

test("M4d: skills.json mtime and a byte-identical rewrite do not rotate the key", () => {
  const ud = profile();
  const before = skillsSignature(ud);

  // Touch the index: mtime far in the future, content untouched.
  const indexFile = h.indexFile(ud);
  fs.utimesSync(indexFile, new Date("2030-01-01T00:00:00.000Z"), new Date("2030-01-01T00:00:00.000Z"));
  assert.equal(skillsSignature(ud), before, "mtime alone is not a change");

  // Rewrite the same index (new mtime, same bytes) and touch every SKILL.md.
  const sameEntries = h.readIndexEntries(ud);
  h.writeIndex(ud, sameEntries);
  for (const slug of ["alpha", "beta"]) {
    const file = path.join(h.skillDir(ud, slug), h.SKILL_FILE);
    const now = new Date("2031-02-03T04:05:06.000Z");
    fs.utimesSync(file, now, now);
  }
  assert.equal(skillsSignature(ud), before, "a rewrite with identical content is not a change");
});

test("M4d: the record order inside skills.json does not rotate the key", () => {
  const forward = profile({ entryOrder: ["alpha", "beta"], slugs: ["beta", "alpha"] });
  const backward = profile({ entryOrder: ["beta", "alpha"], slugs: ["alpha", "beta"] });

  assert.equal(
    skillsSignature(forward),
    skillsSignature(backward),
    "the skills part of the key is sorted, so index order cannot rotate it"
  );
});

/* -------------------------------------------------------------- 5. oracle */

test("M4: the digest is sha1 over the documented line set", () => {
  const ud = profile({
    hashes: { alpha: HASH_A, beta: HASH_B },
  });

  // `slug|enabled|contentHash` per record, sorted. Nothing else.
  const expected = [
    `alpha|true|${HASH_A}`,
    `beta|true|${HASH_B}`,
  ].join("\n");
  const digest = crypto.createHash("sha1").update(expected, "utf8").digest("hex");

  assert.equal(skillsSignature(ud), digest, `unexpected key for:\n${expected}`);
});
