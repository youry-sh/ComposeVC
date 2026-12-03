"use strict";

/**
 * tests/skills/snapshot.test.cjs — snapshot (byte-level) tests for the unified
 * catalog against the P0 baseline in `tests/skills/fixtures/`.
 *
 * Covers
 *   A2 / D1  the SYSTEM catalog changes only by the inserted `- <slug> — `
 *            prefix on each line (order, filter, caps and limits unchanged) and
 *            matches `system-catalog.expected.txt` byte for byte.
 *   A2 / D1  the AGENT section matches `agent-catalog.expected.txt` (and the
 *            `agent-catalog.before.txt` baseline) — this profile's recorded diff
 *            is 0 changed lines, asserted explicitly below.
 *   M17      "порядок/фильтр/лимиты не изменились" — proved per record on a
 *            small multi-skill set (the real profile has exactly one skill, so
 *            ordering and limits are not observable on it).
 *
 * All expected values are read from the fixtures on disk. The only derived
 * input is the verbatim `unslop` description, taken from `profile-notes.md`
 * (the section marked `description (verbatim, 671 chars)`), because the fixture
 * `.txt` files hold the already-truncated line while a snapshot needs the full
 * frontmatter description. Nothing here is invented.
 *
 * Run: node tests/skills/snapshot.test.cjs
 */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const catalog = require("../../electron/skills/catalog.cjs");

const FIXTURES = path.join(__dirname, "fixtures");
const EM = "\u2014";
const SEP = ` ${EM} `;
const UNSLOP_DIR = path.join("userData", "skills", "unslop");

function fixtureBuffer(name) {
  return fs.readFileSync(path.join(FIXTURES, name));
}

function fixture(name) {
  return fixtureBuffer(name).toString("utf8");
}

/**
 * The verbatim `unslop` description recorded in the P0 notes.
 * Only its first 159 / 198 characters are observable in the two fixtures, so a
 * trailing-character difference in the notes cannot change the result — but the
 * flattening below proves the fixture bytes are reproducible from this text.
 */
function recordedDescription() {
  const lines = fixture("profile-notes.md").split("\n");
  const marker = lines.findIndex((line) => line.startsWith("description (verbatim"));
  assert.ok(marker >= 0, "profile-notes.md must contain the verbatim description marker");
  const description = lines[marker + 1];
  assert.ok(description.length >= 200, `the recorded description must be long enough to be truncated, got ${description.length}`);
  assert.equal(
    description.replace(/\s+/g, " ").trim(),
    description,
    "the catalog flattens whitespace, so the fixture text must already be flat"
  );
  return description;
}

/** Snapshot (D5) of the real P0 profile: one skill, enabled and valid. */
function unslopSnapshot() {
  const description = recordedDescription();
  return {
    version: 2,
    readOnly: false,
    root: path.join("userData", "skills"),
    entries: {
      unslop: {
        enabled: true,
        sourceUrl: "https://github.com/heydamir/unslop",
        subpath: "skills/unslop",
        installedAt: "2026-11-05T01:47:27.231Z",
        contentHash: null,
        lastCheckedAt: null,
        installKind: null,
      },
    },
    skills: [
      {
        slug: "unslop",
        name: "unslop",
        description,
        enabled: true,
        valid: true,
        errors: [],
        frontmatter: {
          name: "unslop",
          description,
          license: "CC-BY-4.0",
          compatibility: "",
          allowedTools: [],
          metadata: { author: "Damir Sokolovsky" },
        },
        dir: UNSLOP_DIR,
      },
    ],
  };
}

/* -------------------------------------------------- system catalog (A2) */

test("A2/D1: the system catalog is byte-for-byte system-catalog.expected.txt", () => {
  const expectedBuffer = fixtureBuffer("system-catalog.expected.txt");
  const expected = expectedBuffer.toString("utf8");
  assert.equal(expected.endsWith("\n"), false, "the fixture has no trailing newline (D2), so bytes compare exactly");

  const built = catalog.buildSkillsCatalog(unslopSnapshot(), { scope: "system" });

  assert.deepEqual(Buffer.from(built.text, "utf8"), expectedBuffer, "system catalog bytes differ from the fixture");
  assert.equal(built.chars, built.text.length, "D2: chars is text.length");
  assert.equal(built.chars, expected.length, "chars is the fixture length");
  assert.equal(built.included.length, 1, "exactly one skill in the profile");
  assert.equal(built.included[0].slug, "unslop");
  assert.equal(built.included[0].chars, expected.length, "included[].chars is the line length without separators");
  assert.deepEqual(built.excluded, [], "the only profile skill fits, nothing is excluded");
});

test("A2/D1: the system delta is exactly the inserted `- <slug> — ` prefix", () => {
  const before = fixture("system-catalog.before.txt");
  const expected = fixture("system-catalog.expected.txt");

  assert.notEqual(expected, before, "the format really changed (D1)");
  assert.ok(expected.startsWith(`- unslop${SEP}`), "the line now starts with `- <slug> — `");
  assert.equal(expected.slice(11), before.slice(2), "everything after the inserted prefix is unchanged");
  assert.equal(expected.length - before.length, 9, "the delta is `unslop — ` = 9 characters on this line");

  // Equivalently: the description component is identical before and after.
  const beforeParts = before.split(SEP);
  const expectedParts = expected.split(SEP);
  assert.equal(beforeParts.length, 2, "before: name + description");
  assert.equal(expectedParts.length, 3, "after: slug + name + description");
  assert.equal(expectedParts[0], beforeParts[0], "the leading `- ` and the first component are unchanged");
  assert.equal(expectedParts[2], beforeParts[1], "the description component is byte-identical");
});

/* --------------------------------------------------- agent catalog (A2) */

test("A2/D1: the agent section matches agent-catalog.expected.txt and the recorded diff is 0 lines", () => {
  const expected = fixtureBuffer("agent-catalog.expected.txt");
  const before = fixtureBuffer("agent-catalog.before.txt");
  const diffText = fixture("agent-catalog.diff");

  const built = catalog.buildSkillsCatalog(unslopSnapshot(), { scope: "agent", agentSkills: ["unslop"] });

  assert.deepEqual(Buffer.from(built.text, "utf8"), expected, "agent section bytes differ from the fixture");
  assert.equal(built.chars, built.text.length);
  assert.equal(built.included.length, 1);
  assert.equal(built.included[0].slug, "unslop");

  // The documented, explicit fact for this profile: nothing changed.
  assert.deepEqual(before, expected, "agent-catalog.before.txt == agent-catalog.expected.txt (0 changed lines)");
  const changedLines = diffText
    .split("\n")
    .filter((line) => line.trim() && !line.trim().startsWith("#"));
  assert.deepEqual(changedLines, [], `agent-catalog.diff records 0 changed lines, found: ${JSON.stringify(changedLines)}`);
  assert.ok(diffText.includes("changed_lines = 0"), "the fixture states the 0-line result explicitly");
});

test("A2: both catalogs keep their own description cap (200 / 160) and the same text", () => {
  const systemText = fixture("system-catalog.expected.txt");
  const agentText = fixture("agent-catalog.expected.txt");
  const prefix = `- unslop${SEP}unslop${SEP}`;
  const systemDescription = systemText.slice(prefix.length);
  const agentDescription = agentText.slice(prefix.length);

  assert.equal(systemText.slice(0, prefix.length), prefix, "system: `- <slug> — <name> — `");
  assert.equal(agentText.slice(0, prefix.length), prefix, "agent: `- <slug> — <name> — `");
  assert.ok(systemDescription.endsWith("\u2026"), "the cut is marked");
  assert.ok(agentDescription.endsWith("\u2026"), "the cut is marked");
  assert.ok(systemDescription.length > agentDescription.length, "system cap is wider than the agent cap");
  assert.ok(
    systemDescription.startsWith(agentDescription.slice(0, -1)),
    "both cuts come from the same description text"
  );

  const built = { system: catalog.buildSkillsCatalog(unslopSnapshot(), { scope: "system" }), agent: catalog.buildSkillsCatalog(unslopSnapshot(), { scope: "agent", agentSkills: ["unslop"] }) };
  assert.equal(built.system.text.slice(prefix.length), systemDescription);
  assert.equal(built.agent.text.slice(prefix.length), agentDescription);
});

/* ------------------------------------- delta per record, filter, limits */

function record(slug, options = {}) {
  const { name = slug, description = "Does the thing.", enabled = true, valid = true } = options;
  return { slug, name, description, enabled, valid, errors: [], frontmatter: { name }, dir: path.join("userData", "skills", slug) };
}

function snapshotOf(skills) {
  return { version: 2, readOnly: false, root: path.join("userData", "skills"), entries: {}, skills };
}

test("D1 per record: every line is the old line with `<slug> — ` inserted after `- `", () => {
  const skills = [
    record("charlie", { name: "Charlie", description: "Third skill." }),
    record("alpha", { name: "Alpha", description: "First skill." }),
    record("bravo", { name: "Bravo", description: "Second skill." }),
  ];
  const built = catalog.buildSkillsCatalog(snapshotOf(skills), { scope: "system" });
  const lines = built.text.split("\n");
  assert.equal(lines.length, 3);

  for (const [index, line] of lines.entries()) {
    const slug = built.included[index].slug;
    const skill = skills.find((item) => item.slug === slug);
    const oldLine = `- ${skill.name}${SEP}${skill.description}`;
    assert.equal(line, `- ${skill.slug}${SEP}${oldLine.slice(2)}`, `${slug}: only the slug prefix was added`);
    assert.equal(line.length, oldLine.length + skill.slug.length + 3, "delta = slug + ` — `");
  }

  // Order is by name (codePoint), exactly as before the unification.
  assert.deepEqual(built.included.map((item) => item.slug), ["alpha", "bravo", "charlie"]);
});

test("the filter (enabled && valid) is unchanged in both scopes", () => {
  const skills = [
    record("alpha", { name: "Alpha" }),
    record("off", { name: "Off", enabled: false }),
    record("bad", { name: "Bad", valid: false }),
  ];
  const system = catalog.buildSkillsCatalog(snapshotOf(skills), { scope: "system" });
  const agent = catalog.buildSkillsCatalog(snapshotOf(skills), { scope: "agent", agentSkills: ["alpha", "off", "bad"] });

  for (const [scope, built] of [["system", system], ["agent", agent]]) {
    assert.deepEqual(built.included.map((item) => item.slug), ["alpha"], `${scope}: only the good skill is listed`);
    const reasons = Object.fromEntries(built.excluded.map((row) => [row.slug, row.reason]));
    assert.equal(reasons.off, "disabled", `${scope}: disabled`);
    assert.equal(reasons.bad, "invalid", `${scope}: invalid`);
  }
});

test("the limits are unchanged: system unbounded, agent 8 skills / 1500 chars", () => {
  const skills = Array.from({ length: 12 }, (_, index) =>
    record(`s-${String(index).padStart(2, "0")}`, { name: `Skill ${index}`, description: "Short." })
  );
  const snap = snapshotOf(skills);
  const agentSkills = skills.map((skill) => skill.slug);

  const system = catalog.buildSkillsCatalog(snap, { scope: "system" });
  assert.equal(system.included.length, 12, "the system catalog lists every enabled, valid skill");
  assert.deepEqual(system.excluded, []);

  const agent = catalog.buildSkillsCatalog(snap, { scope: "agent", agentSkills });
  assert.equal(agent.included.length, 8, "the agent section keeps the pre-existing 8-skill limit");
  assert.ok(agent.chars <= 1500, `agent chars ${agent.chars} must stay within 1500`);
  assert.equal(agent.excluded.length, 4);
  for (const row of agent.excluded) assert.equal(row.reason, "overflow-count");

  // Same per-line format on the multi-skill set as well.
  for (const line of agent.text.split("\n")) {
    assert.match(line, /^- [a-z0-9-]+ \u2014 Skill \d+ \u2014 Short\.$/, `unexpected agent line: ${line}`);
  }
  for (const line of system.text.split("\n")) {
    assert.match(line, /^- [a-z0-9-]+ \u2014 Skill \d+ \u2014 Short\.$/, `unexpected system line: ${line}`);
  }
});
