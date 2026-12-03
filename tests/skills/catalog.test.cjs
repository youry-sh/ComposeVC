"use strict";

/**
 * tests/skills/catalog.test.cjs — unit tests for the single catalog builder.
 *
 * Covers
 *   M2  `electron/skills/catalog.cjs` builds BOTH catalogs, one line format
 *       `- <slug> — <name> — <description>`, filter `enabled && valid`,
 *       codePoint sort, agent budget 8 skills / 1500 chars.
 *   M3  `buildSkillsUsage` — backend-only shape, five agent statuses + `system`.
 *   D2  `text = lines.join("\n")`, `chars = text.length`, `included[i].chars = line.length`.
 *   D3  fixed `excluded` reason order.
 *   A3  scope='agent' ≤ 8 skills and ≤ 1500 characters, excluded carries reasons.
 *   A4  usage comes from the backend shape (the renderer's own recounting is a
 *       UI concern and is not testable here — only the payload is).
 *
 * Run: node tests/skills/catalog.test.cjs
 * Pure functions: no fs, no userData, no network.
 */

const assert = require("node:assert/strict");
const test = require("node:test");

const catalog = require("../../electron/skills/catalog.cjs");

const EM = "\u2014";
const AGENT_LIMIT_SKILLS = 8;
const AGENT_LIMIT_CHARS = 1500;

/* ------------------------------------------------------------- fixtures */

/** One snapshot record (D5). `name` defaults to the slug, like a real skill. */
function record(slug, options = {}) {
  const { description = "Does the thing.", enabled = true, valid = true, name = slug } = options;
  return {
    slug,
    name,
    description,
    enabled,
    valid,
    errors: [],
    frontmatter: { name },
    dir: `/tmp/skills/${slug}`,
  };
}

function snapshot(skills) {
  const entries = {};
  for (const skill of skills) {
    entries[skill.slug] = {
      enabled: skill.enabled,
      sourceUrl: "",
      subpath: "",
      contentHash: null,
      lastCheckedAt: null,
      installKind: null,
    };
  }
  return { version: 2, readOnly: false, entries, skills };
}

/** The one documented line format, written out literally on purpose. */
function lineOf(slug, description, name = slug) {
  const parts = [slug, name, description].filter((part) => part && part.length > 0);
  return `- ${parts.join(` ${EM} `)}`;
}

/**
 * Budget oracle — a transcription of D2/D3, deliberately NOT imported from the
 * module under test: `text = lines.join("\n")`, `chars = text.length`, the
 * count limit wins over the character limit, the catalog is a prefix.
 */
function budgetOracle(lines, limitCount, limitChars) {
  const included = [];
  const reasons = new Map();
  let chars = 0;
  let stop = lines.length;
  for (let index = 0; index < lines.length; index += 1) {
    if (included.length >= limitCount) {
      stop = index;
      break;
    }
    const next = included.length === 0 ? lines[index].length : chars + 1 + lines[index].length;
    if (next > limitChars) {
      stop = index;
      break;
    }
    included.push(index);
    chars = next;
  }
  for (let index = stop; index < lines.length; index += 1) {
    reasons.set(index, index >= limitCount ? "overflow-count" : "overflow-chars");
  }
  return { included, chars, reasons };
}

/** D3 order: reason priority, then name, then slug (codePoint). */
const REASON_RANK_VALUES = ["disabled", "invalid", "not-in-agent", "overflow-count", "overflow-chars"];

function codePointCompare(a, b) {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function expectedExcludedOrder(rows) {
  return rows
    .slice()
    .sort(
      (a, b) =>
        REASON_RANK_VALUES.indexOf(a.reason) - REASON_RANK_VALUES.indexOf(b.reason) ||
        codePointCompare(a.name, b.name) ||
        codePointCompare(a.slug, b.slug)
    )
    .map((row) => ({ slug: row.slug, reason: row.reason }));
}

/* --------------------------------------------------------------- format */

test("both scopes emit `- <slug> — <name> — <description>`", () => {
  const skills = [record("alpha", { description: "First." })];
  const system = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  const agent = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills: ["alpha"] });

  assert.equal(system.text, "- alpha \u2014 alpha \u2014 First.");
  assert.equal(agent.text, "- alpha \u2014 alpha \u2014 First.");
  assert.equal(system.text, agent.text, "one format, both catalogs (M2/Q3)");
});

test("name == slug duplicates the slug — accepted by Q3", () => {
  const built = catalog.buildSkillsCatalog(snapshot([record("unslop", { description: "Polish UI." })]), {
    scope: "system",
  });
  assert.equal(built.text, "- unslop \u2014 unslop \u2014 Polish UI.");
  assert.equal(built.text.split("\u2014").length, 3, "three components, two em dashes");
});

test("a description is flattened to one line so the format cannot break", () => {
  const built = catalog.buildSkillsCatalog(
    snapshot([record("alpha", { description: "line one\n\nline   two" })]),
    { scope: "system" }
  );
  assert.equal(built.text, "- alpha \u2014 alpha \u2014 line one line two");
  assert.equal(built.text.includes("\n"), false, "no newline inside a catalog line");
});

test("an empty description never leaves a dangling separator", () => {
  const built = catalog.buildSkillsCatalog(snapshot([record("alpha", { description: "" })]), { scope: "system" });
  assert.ok(built.text.startsWith("- alpha \u2014 alpha"), `got: ${built.text}`);
  assert.equal(built.text.endsWith("\u2014 "), false, "no trailing em dash");
  assert.equal(built.text.endsWith("\u2014"), false, "no trailing em dash");
});

test("description caps are per scope: 200 for system, 160 for agent", () => {
  const description = "D".repeat(300);
  const skills = [record("alpha", { description })];
  const system = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  const agent = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills: ["alpha"] });

  const systemDescription = system.text.slice("- alpha \u2014 alpha \u2014 ".length);
  const agentDescription = agent.text.slice("- alpha \u2014 alpha \u2014 ".length);
  assert.equal(systemDescription.length, 200, "system prompt cap stays at 200");
  assert.equal(agentDescription.length, 160, "agent section cap stays at 160");
  assert.ok(agentDescription.endsWith("\u2026"), "the cut is marked with an ellipsis");
  assert.ok(systemDescription.endsWith("\u2026"));
  assert.ok(systemDescription.startsWith(agentDescription.slice(0, -1)), "same text, different cut");
});

/* --------------------------------------------------------------- filter */

test("only enabled && valid skills reach either catalog", () => {
  const skills = [
    record("good"),
    record("off", { enabled: false }),
    record("bad", { valid: false }),
    record("off-and-bad", { enabled: false, valid: false }),
  ];
  for (const options of [{ scope: "system" }, { scope: "agent", agentSkills: ["good", "off", "bad", "off-and-bad"] }]) {
    const built = catalog.buildSkillsCatalog(snapshot(skills), options);
    assert.deepEqual(built.included.map((item) => item.slug), ["good"], `${options.scope}: only the good skill`);
    const reasons = Object.fromEntries(built.excluded.map((item) => [item.slug, item.reason]));
    assert.equal(reasons.off, "disabled");
    assert.equal(reasons.bad, "invalid");
    assert.equal(reasons["off-and-bad"], "disabled", "disabled outranks invalid (D3)");
  }
});

test("scope='agent' only lists the agent's own skills", () => {
  const skills = [record("alpha"), record("beta")];
  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills: ["beta"] });
  assert.deepEqual(built.included.map((item) => item.slug), ["beta"]);
  assert.deepEqual(built.excluded, [{ slug: "alpha", reason: "not-in-agent" }]);
});

test("agent scope keeps the agent's storage order", () => {
  const skills = [record("alpha"), record("beta"), record("gamma")];
  const built = catalog.buildSkillsCatalog(snapshot(skills), {
    scope: "agent",
    agentSkills: ["gamma", "alpha", "beta"],
  });
  assert.deepEqual(built.included.map((item) => item.slug), ["gamma", "alpha", "beta"]);
  assert.equal(
    built.text,
    ["- gamma \u2014 gamma \u2014 Does the thing.", "- alpha \u2014 alpha \u2014 Does the thing.", "- beta \u2014 beta \u2014 Does the thing."].join("\n")
  );
});

/* ------------------------------------------------------------ ordering */

test("system scope sorts by name then slug, compared by code point", () => {
  const skills = [
    record("zeta", { name: "Zebra" }),
    record("apple", { name: "apple" }),
    record("apple-2", { name: "Apple" }),
    record("same-b", { name: "Same" }),
    record("same-a", { name: "Same" }),
  ];
  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  // codePoint: "Apple" (A=65) < "Same" < "Zebra" (Z=90) < "apple" (a=97).
  // localeCompare would put "apple" next to "Apple" instead.
  assert.deepEqual(built.included.map((item) => item.slug), ["apple-2", "same-a", "same-b", "zeta", "apple"]);
});

test("system scope does not order by UTF-16 code units", () => {
  // U+FFFD (0xFFFD) < U+1F600 (0x1F600) by code point, but the astral
  // character starts with the surrogate 0xD83D, which UTF-16 sorting puts first.
  const skills = [record("astral", { name: "\u{1F600}" }), record("replacement", { name: "\uFFFD" })];
  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  assert.deepEqual(built.included.map((item) => item.slug), ["replacement", "astral"]);
});

test("a query only reorders, it never drops a skill", () => {
  const skills = [record("alpha", { description: "unrelated" }), record("beta", { description: "ui polish" })];
  const plain = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  const queried = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system", query: "polish" });
  assert.deepEqual(plain.included.map((item) => item.slug).sort(), ["alpha", "beta"]);
  assert.deepEqual(queried.included.map((item) => item.slug).sort(), ["alpha", "beta"]);
  assert.equal(queried.included[0].slug, "beta", "the matching skill comes first");
});

/* --------------------------------------------------------------- limits */

test("agent scope keeps at most 8 skills and reports overflow-count", () => {
  const skills = [];
  const agentSkills = [];
  for (let index = 0; index < 10; index += 1) {
    const slug = `s-${index}`;
    skills.push(record(slug, { description: "Short." }));
    agentSkills.push(slug);
  }
  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills });

  assert.equal(built.included.length, AGENT_LIMIT_SKILLS);
  assert.deepEqual(built.included.map((item) => item.slug), agentSkills.slice(0, AGENT_LIMIT_SKILLS));
  assert.deepEqual(built.excluded, [
    { slug: "s-8", reason: "overflow-count" },
    { slug: "s-9", reason: "overflow-count" },
  ]);
});

test("agent scope keeps the text at or below 1500 characters (D2: chars = text.length)", () => {
  const skills = [];
  const agentSkills = [];
  const longDescription = "D".repeat(160);
  for (let index = 0; index < 8; index += 1) {
    const slug = `skill-long-${String(index).padStart(3, "0")}`;
    skills.push(record(slug, { description: longDescription }));
    agentSkills.push(slug);
  }
  for (let index = 0; index < 4; index += 1) {
    const slug = `s-${index}`;
    skills.push(record(slug, { description: "Short." }));
    agentSkills.push(slug);
  }

  const lines = agentSkills.map((slug) => lineOf(slug, slug.startsWith("skill-long") ? longDescription : "Short."));
  const oracle = budgetOracle(lines, AGENT_LIMIT_SKILLS, AGENT_LIMIT_CHARS);

  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills });

  assert.equal(built.chars, built.text.length, "chars is exactly the length of the text the prompt gets (D2)");
  assert.ok(built.chars <= AGENT_LIMIT_CHARS, `chars ${built.chars} must stay within ${AGENT_LIMIT_CHARS}`);
  assert.equal(built.included.length, oracle.included.length, "same number of skills as the D2/D3 oracle");
  assert.equal(built.chars, oracle.chars, "same character count as the D2/D3 oracle");
  assert.deepEqual(built.included.map((item) => item.slug), oracle.included.map((index) => agentSkills[index]));

  // included[i].chars is the line length without separators (D2).
  for (const item of built.included) {
    const line = built.text.split("\n").find((candidate) => candidate.startsWith(`- ${item.slug} `));
    assert.equal(item.chars, line.length, `${item.slug}: included.chars is the line length`);
  }

  // The skill right after the cut would have broken the budget.
  const charsExcluded = built.excluded.filter((row) => row.reason === "overflow-chars");
  assert.equal(charsExcluded.length, 1, "exactly one skill is cut by the character budget here");
  assert.equal(charsExcluded[0].slug, agentSkills[built.included.length], "the cut starts at the next candidate");
  const nextLine = lines[built.included.length];
  assert.ok(built.chars + 1 + nextLine.length > AGENT_LIMIT_CHARS, "the next line really does not fit");

  // The rest of the excluded list uses the documented reasons only.
  for (const row of built.excluded) {
    assert.ok(["overflow-count", "overflow-chars"].includes(row.reason), `unexpected reason ${row.reason}`);
  }
});

test("system scope has no default count or character limit", () => {
  const skills = [];
  const agentSkills = [];
  for (let index = 0; index < 12; index += 1) {
    const slug = `s-${String(index).padStart(2, "0")}`;
    skills.push(record(slug, { description: "D".repeat(160) }));
    agentSkills.push(slug);
  }
  const system = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  assert.equal(system.included.length, 12, "the system catalog lists everything enabled and valid");
  assert.ok(system.chars > AGENT_LIMIT_CHARS, "and is allowed to exceed the agent budget");
  assert.deepEqual(system.excluded, []);

  const agent = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills });
  assert.equal(agent.included.length, AGENT_LIMIT_SKILLS);
});

test("explicit limitCount/limitChars overrides are applied", () => {
  const skills = [record("a"), record("b"), record("c")];
  const two = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system", limitCount: 2 });
  assert.deepEqual(two.included.map((item) => item.slug), ["a", "b"]);

  // Each line is "- X — X — Does the thing." (25 chars), so 60 fits two lines.
  const tight = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system", limitChars: 60 });
  assert.ok(tight.chars <= 60, `chars ${tight.chars} must respect the explicit limit`);
  assert.equal(tight.chars, tight.text.length);
  assert.deepEqual(tight.included.map((item) => item.slug), ["a", "b"]);
  assert.deepEqual(tight.excluded, [{ slug: "c", reason: "overflow-chars" }]);
});

/* ------------------------------------------------------- excluded order */

test("excluded order follows D3: reason priority, then name, then slug", () => {
  const skills = [];
  const agentSkills = [];
  const longDescription = "D".repeat(160);

  // 8 long candidates, but only 7 of them fit into 1500 characters.
  for (let index = 0; index < 8; index += 1) {
    const slug = `skill-long-${String(index).padStart(3, "0")}`;
    skills.push(record(slug, { description: longDescription }));
    agentSkills.push(slug);
  }
  // …then short candidates that lose on the count limit.
  for (let index = 0; index < 4; index += 1) {
    const slug = `short-${index}`;
    skills.push(record(slug, { description: "Short." }));
    agentSkills.push(slug);
  }

  skills.push(record("zz-disabled", { enabled: false }));
  skills.push(record("aa-disabled", { enabled: false }));
  skills.push(record("mm-invalid", { valid: false }));
  skills.push(record("nr-not-listed"));
  agentSkills.push("zz-disabled", "aa-disabled", "mm-invalid");

  const lines = agentSkills.slice(0, 12).map((slug) =>
    lineOf(slug, slug.startsWith("skill-long") ? longDescription : "Short.")
  );
  const oracle = budgetOracle(lines, AGENT_LIMIT_SKILLS, AGENT_LIMIT_CHARS);
  const overflowRows = [];
  for (const [index, reason] of oracle.reasons) {
    const slug = agentSkills[index];
    overflowRows.push({ slug, name: slug, reason });
  }
  assert.ok(
    overflowRows.some((row) => row.reason === "overflow-count") &&
      overflowRows.some((row) => row.reason === "overflow-chars"),
    "the fixture must produce both overflow reasons"
  );

  const rows = [
    { slug: "zz-disabled", name: "zz-disabled", reason: "disabled" },
    { slug: "aa-disabled", name: "aa-disabled", reason: "disabled" },
    { slug: "mm-invalid", name: "mm-invalid", reason: "invalid" },
    { slug: "nr-not-listed", name: "nr-not-listed", reason: "not-in-agent" },
    ...overflowRows,
  ];

  const built = catalog.buildSkillsCatalog(snapshot(skills), { scope: "agent", agentSkills });
  assert.deepEqual(built.excluded, expectedExcludedOrder(rows));
  assert.deepEqual(
    built.excluded.map((row) => row.reason).filter((reason, index, all) => all.indexOf(reason) === index),
    ["disabled", "invalid", "not-in-agent", "overflow-count", "overflow-chars"],
    "reasons appear in the fixed D3 priority"
  );
  for (const row of built.excluded) {
    assert.deepEqual(Object.keys(row).sort(), ["reason", "slug"], "excluded rows carry slug + reason only");
  }
});

/* ------------------------------------------------------------ signature */

test("signature is deterministic and independent of the snapshot order", () => {
  const skills = [record("alpha", { description: "A." }), record("beta", { description: "B." })];
  const first = catalog.buildSkillsCatalog(snapshot(skills), { scope: "system" });
  const second = catalog.buildSkillsCatalog(snapshot(skills.slice().reverse()), { scope: "system" });
  assert.match(first.signature, /^[0-9a-f]{40}$/, "sha1 hex");
  assert.equal(first.signature, second.signature, "the same text always yields the same signature");
  assert.equal(first.text, second.text, "and the same catalog text");
});

test("signature changes when the catalog text changes", () => {
  const base = catalog.buildSkillsCatalog(snapshot([record("alpha", { description: "A." })]), { scope: "system" });
  const edited = catalog.buildSkillsCatalog(snapshot([record("alpha", { description: "B." })]), { scope: "system" });
  const extra = catalog.buildSkillsCatalog(
    snapshot([record("alpha", { description: "A." }), record("beta", { description: "B." })]),
    { scope: "system" }
  );
  assert.notEqual(base.signature, edited.signature, "editing a description re-keys the cache");
  assert.notEqual(base.signature, extra.signature, "adding a skill re-keys the cache");
});

test("an empty catalog still returns a well-formed, stable signature", () => {
  const empty = catalog.buildSkillsCatalog({ skills: [] }, { scope: "system" });
  assert.equal(empty.text, "");
  assert.equal(empty.chars, 0);
  assert.deepEqual(empty.included, []);
  assert.deepEqual(empty.excluded, []);
  assert.match(empty.signature, /^[0-9a-f]{40}$/);
  assert.equal(empty.signature, catalog.buildSkillsCatalog(undefined, undefined).signature);
});

/* ----------------------------------------------------------------- usage */

function usageOracle(records, agentSkills) {
  const bySlug = new Map(records.map((item) => [item.slug, item]));
  const statuses = new Map();
  const ordered = [];
  for (const slug of agentSkills) {
    const item = bySlug.get(slug);
    if (!item) continue; // not installed: no usage row at all
    if (!item.valid) {
      statuses.set(slug, "invalid");
      continue;
    }
    if (!item.enabled) {
      statuses.set(slug, "disabled-globally");
      continue;
    }
    ordered.push({ slug, line: lineOf(slug, item.description) });
  }
  const budget = budgetOracle(ordered.map((item) => item.line), AGENT_LIMIT_SKILLS, AGENT_LIMIT_CHARS);
  for (const index of budget.included) statuses.set(ordered[index].slug, "in");
  for (const [index, reason] of budget.reasons) {
    statuses.set(ordered[index].slug, reason === "overflow-count" ? "over-count" : "over-chars");
  }
  return statuses;
}

test("usage reports the five agent statuses and the system status", () => {
  const skills = [
    record("good"),
    record("off", { enabled: false }),
    record("bad", { valid: false }),
    record("bad-off", { enabled: false, valid: false }),
  ];
  const usage = catalog.buildSkillsUsage(snapshot(skills), [{ id: "agent-1", skills: ["good", "off", "bad", "bad-off"] }]);

  assert.deepEqual(Object.keys(usage).sort(), ["bad", "bad-off", "good", "off"], "one row per installed skill");
  assert.equal(usage.good.system, "in");
  assert.equal(usage.off.system, "off");
  assert.equal(usage.bad.system, "invalid");
  assert.equal(usage["bad-off"].system, "invalid", "invalid wins over disabled for the system prompt");

  assert.equal(usage.good.agents["agent-1"], "in");
  assert.equal(usage.off.agents["agent-1"], "disabled-globally");
  assert.equal(usage.bad.agents["agent-1"], "invalid");
  assert.equal(usage["bad-off"].agents["agent-1"], "invalid");

  const allowedSystem = ["in", "off", "invalid"];
  const allowedAgents = ["in", "over-count", "over-chars", "disabled-globally", "invalid"];
  for (const [slug, row] of Object.entries(usage)) {
    assert.ok(allowedSystem.includes(row.system), `${slug}: system status ${row.system}`);
    for (const [agentId, status] of Object.entries(row.agents)) {
      assert.ok(allowedAgents.includes(status), `${slug}/${agentId}: agent status ${status}`);
    }
  }
});

test("usage for a skill no agent references has an empty agents map", () => {
  const usage = catalog.buildSkillsUsage(snapshot([record("alpha")]), [{ id: "agent-1", skills: [] }]);
  assert.deepEqual(usage, { alpha: { system: "in", agents: {} } });
});

test("usage ignores slugs that are not installed and agents without an id", () => {
  const usage = catalog.buildSkillsUsage(snapshot([record("alpha")]), [
    { id: "agent-1", skills: ["ghost", "alpha"] },
    { id: "", skills: ["alpha"] },
    { skills: ["alpha"] },
    null,
  ]);
  assert.deepEqual(Object.keys(usage), ["alpha"]);
  assert.deepEqual(Object.keys(usage.alpha.agents), ["agent-1"], "only real agent ids get a status");
});

test("usage agent statuses match the agent catalog for the same snapshot (A3/M3)", () => {
  const skills = [];
  const agentSkills = [];
  const longDescription = "D".repeat(160);
  for (let index = 0; index < 8; index += 1) {
    const slug = `skill-long-${String(index).padStart(3, "0")}`;
    skills.push(record(slug, { description: longDescription }));
    agentSkills.push(slug);
  }
  for (let index = 0; index < 4; index += 1) {
    const slug = `short-${index}`;
    skills.push(record(slug, { description: "Short." }));
    agentSkills.push(slug);
  }
  skills.push(record("off", { enabled: false }));
  skills.push(record("bad", { valid: false }));
  agentSkills.push("off", "bad");

  const snap = snapshot(skills);
  const built = catalog.buildSkillsCatalog(snap, { scope: "agent", agentSkills });
  const usage = catalog.buildSkillsUsage(snap, [{ id: "agent-1", skills: agentSkills }]);

  for (const item of built.included) {
    assert.equal(usage[item.slug].agents["agent-1"], "in", `${item.slug} is in the prompt for agent-1`);
  }
  const excludedMap = Object.fromEntries(built.excluded.map((row) => [row.slug, row.reason]));
  for (const [slug, reason] of Object.entries(excludedMap)) {
    const expected = { "disabled": "disabled-globally", "invalid": "invalid", "overflow-count": "over-count", "overflow-chars": "over-chars" }[reason];
    assert.equal(usage[slug].agents["agent-1"], expected, `${slug}: ${reason} → ${expected}`);
  }

  // …and the same statuses the D3/D2 oracle predicts.
  const oracle = usageOracle(skills, agentSkills);
  for (const [slug, status] of oracle) {
    assert.equal(usage[slug].agents["agent-1"], status, `${slug} matches the oracle`);
  }
  assert.ok(
    built.excluded.some((row) => row.reason === "overflow-chars"),
    "the fixture must actually hit the character budget"
  );
  assert.ok(
    built.excluded.some((row) => row.reason === "overflow-count"),
    "the fixture must actually hit the count budget"
  );
});

test("usage is JSON-safe and order-independent for the agents argument", () => {
  const skills = [record("alpha"), record("beta")];
  const agents = [
    { id: "z-agent", skills: ["alpha"] },
    { id: "a-agent", skills: ["beta"] },
  ];
  const forward = catalog.buildSkillsUsage(snapshot(skills), agents);
  const backward = catalog.buildSkillsUsage(snapshot(skills), agents.slice().reverse());
  assert.deepEqual(forward, backward, "agent array order does not change the usage index");
  assert.deepEqual(JSON.parse(JSON.stringify(forward)), forward, "the payload survives JSON");
  assert.deepEqual(Object.keys(forward.alpha.agents), ["z-agent"]);
});

test("usage keeps prototype-looking slugs as own keys", () => {
  const usage = catalog.buildSkillsUsage(snapshot([record("constructor")]), [{ id: "a", skills: ["constructor"] }]);
  const row = Object.getOwnPropertyDescriptor(usage, "constructor");
  assert.ok(row, "constructor is an own property of the usage index");
  assert.equal(row.value.system, "in");
  assert.equal(row.value.agents.a, "in");
  assert.equal(Object.getPrototypeOf(usage), Object.prototype, "the index prototype is untouched");
});
